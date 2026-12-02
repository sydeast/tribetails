import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';
import { CallableRequest } from 'firebase-functions/v2/https';

/**
 * #2086: creating, saving, deleting, assigning and unassigning an email
 * template each leave an Activity Log line. The line names the template by its
 * title or subject, never its stored key, and a line that fails to write does
 * not undo the change.
 */

const mocks = vi.hoisted(() => ({ dbFn: vi.fn(), audit: vi.fn() }));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn() }));
vi.mock('../src/lib/writeAuditEntry', () => ({ writeAuditEntry: mocks.audit }));

import { saveTemplateHandler } from '../src/admin/saveTemplate';
import { deleteTemplateHandler } from '../src/admin/deleteTemplate';
import { assignTemplateHandler } from '../src/admin/assignTemplate';
import { unassignTemplateHandler } from '../src/admin/unassignTemplate';
import { catalogKeyLabel } from '../src/notifications/catalogKeys';
import { isServerOnlyAuditEvent } from '../src/lib/auditEvents';
import { logEvent } from '../src/lib/logger';

beforeEach(() => {
  mocks.dbFn.mockReset();
  mocks.audit.mockReset();
  mocks.audit.mockResolvedValue('audit-1');
  vi.mocked(logEvent).mockClear();
});

function req(data: unknown, uid = 'admin1'): CallableRequest<unknown> {
  return {
    data,
    auth: { uid, token: { admin: true } as any },
    rawRequest: {} as any,
    instanceIdToken: undefined,
    acceptsStreaming: false,
  } as unknown as CallableRequest<unknown>;
}

const lines = () => mocks.audit.mock.calls.map((c) => c[0] as Record<string, any>);

describe('template Activity Log lines (#2086)', () => {
  it('HAPPY: a new template reads "Created template" with its title', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock({}).db);
    await saveTemplateHandler(
      req({ templateId: 'qa.one', title: 'Spring hello', subject: 'Hello there', body: 'Hi {{firstName}}' }),
    );
    expect(lines()).toEqual([
      expect.objectContaining({
        event: 'TEMPLATE_CREATED',
        status: 'SUCCESS',
        actorUid: 'admin1',
        description: 'Created template "Spring hello"',
      }),
    ]);
  });

  it('HAPPY: a save of an existing template reads "Saved", by its subject when it has no title', async () => {
    mocks.dbFn.mockReturnValue(
      buildDbMock({ docs: { 'emailTemplates/invoice.reminder': { subject: 'Old', body: 'b' } } }).db,
    );
    await saveTemplateHandler(
      req({ templateId: 'invoice.reminder', subject: 'A friendly nudge on your invoice', body: 'b' }),
    );
    const [line] = lines();
    expect(line).toMatchObject({ event: 'TEMPLATE_SAVED', description: 'Saved template "A friendly nudge on your invoice"' });
    expect(line!.description).not.toContain('invoice.reminder');
  });

  it('HAPPY: a delete names the template it removed', async () => {
    mocks.dbFn.mockReturnValue(
      buildDbMock({
        docs: { 'emailTemplates/qa.one': { title: 'Spring hello', subject: 's', body: 'b' } },
        queryDocs: { notificationTemplateBindings: [] },
      }).db,
    );
    await deleteTemplateHandler(req({ templateId: 'qa.one' }));
    expect(lines()).toEqual([
      expect.objectContaining({ event: 'TEMPLATE_DELETED', description: 'Deleted template "Spring hello"' }),
    ]);
  });

  it('HAPPY: deleting a template a notification sent by name says that notification has no email now', async () => {
    mocks.dbFn.mockReturnValue(
      buildDbMock({
        docs: { 'emailTemplates/kincare.booking.confirm': { subject: 'Your visit is booked', body: 'b' } },
        queryDocs: { notificationTemplateBindings: [] },
      }).db,
    );
    await deleteTemplateHandler(req({ templateId: 'kincare.booking.confirm', acknowledgeLiveKey: true }));
    const label = catalogKeyLabel('kincare.booking.confirm');
    expect(label).toBeTruthy();
    expect(lines()[0]).toMatchObject({
      event: 'TEMPLATE_DELETED',
      description: `Deleted template "Your visit is booked"; "${label}" has no email now`,
    });
  });

  it('HAPPY: an assignment names the notification and the template', async () => {
    mocks.dbFn.mockReturnValue(
      buildDbMock({ docs: { 'emailTemplates/qa.one': { title: 'Spring hello', subject: 's', body: 'b' } } }).db,
    );
    await assignTemplateHandler(req({ catalogKey: 'kincare.booking.confirm', templateId: 'qa.one', active: true }));
    expect(lines()[0]).toMatchObject({
      event: 'TEMPLATE_ASSIGNED',
      description: `"${catalogKeyLabel('kincare.booking.confirm')}" now sends template "Spring hello"`,
    });
  });

  it('HAPPY: an unassignment that removed a binding leaves a line; one that removed nothing leaves none', async () => {
    mocks.dbFn.mockReturnValue(
      buildDbMock({
        docs: { 'notificationTemplateBindings/kincare.booking.confirm': { templateId: 'qa.one', active: true } },
      }).db,
    );
    await unassignTemplateHandler(req({ catalogKey: 'kincare.booking.confirm' }));
    expect(lines()).toEqual([
      expect.objectContaining({
        event: 'TEMPLATE_UNASSIGNED',
        description: `"${catalogKeyLabel('kincare.booking.confirm')}" no longer has a template assigned`,
      }),
    ]);

    mocks.audit.mockClear();
    mocks.dbFn.mockReturnValue(buildDbMock({}).db);
    await unassignTemplateHandler(req({ catalogKey: 'kincare.booking.confirm' }));
    expect(lines()).toEqual([]);
  });

  it('NEGATIVE: a refused save or delete leaves no line', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock({}).db);
    await expect(saveTemplateHandler(req({ templateId: 'bad id!', subject: 's', body: 'b' }))).rejects.toBeDefined();
    mocks.dbFn.mockReturnValue(buildDbMock({ docs: {}, queryDocs: { notificationTemplateBindings: [] } }).db);
    await expect(deleteTemplateHandler(req({ templateId: 'nope' }))).rejects.toMatchObject({ code: 'not-found' });
    expect(lines()).toEqual([]);
  });

  it('ERROR: a line that fails to write does not fail the save, and is logged', async () => {
    mocks.audit.mockRejectedValueOnce(new Error('audit down'));
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(saveTemplateHandler(req({ templateId: 'qa.two', subject: 'Hi', body: 'b' }))).resolves.toEqual({
      templateId: 'qa.two',
      warnings: [],
    });
    expect(ctx.writes.some((w) => w.path === 'emailTemplates/qa.two')).toBe(true);
    expect(logEvent).toHaveBeenCalledWith(expect.objectContaining({ event: 'audit.write.failed', function: 'saveTemplate' }));
  });

  it('every template key written here is server-only, so no client can add a second line', () => {
    for (const k of ['TEMPLATE_CREATED', 'TEMPLATE_SAVED', 'TEMPLATE_DELETED', 'TEMPLATE_ASSIGNED', 'TEMPLATE_UNASSIGNED']) {
      expect(isServerOnlyAuditEvent(k), k).toBe(true);
    }
  });
});
