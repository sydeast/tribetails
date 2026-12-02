import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';
import { CallableRequest } from 'firebase-functions/v2/https';

const mocks = vi.hoisted(() => ({ dbFn: vi.fn() }));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn() }));
beforeEach(() => mocks.dbFn.mockReset());

import { listTemplatesHandler, listTemplateBindingsHandler } from '../src/admin/listTemplates';

function req(data: unknown = {}, uid: string | undefined = 'admin1'): CallableRequest<unknown> {
  return {
    data,
    auth: uid ? { uid, token: { admin: true } as any } : undefined,
    rawRequest: {} as any,
    instanceIdToken: undefined,
    acceptsStreaming: false,
  } as unknown as CallableRequest<unknown>;
}

/** Seed the emailTemplates collection with the given rows. */
function seed(rows: Array<{ id: string; data: Record<string, unknown> }>) {
  return buildDbMock({ queryDocs: { emailTemplates: rows } }).db;
}

describe('listTemplates', () => {
  it('HAPPY: returns every doc mapped to the summary shape, nextCursor null when unbounded', async () => {
    mocks.dbFn.mockReturnValue(
      seed([
        { id: 'booking.confirmed', data: { subject: 'S', body: 'B', category: 'Booking' } },
        { id: 'invoice.reminder', data: { subject: 'S2', body: 'B2' } },
      ]),
    );
    const res = await listTemplatesHandler(req());
    expect(res.nextCursor).toBeNull();
    expect(res.templates).toHaveLength(2);
    expect(res.templates[0]).toMatchObject({
      templateId: 'booking.confirmed',
      category: 'Booking',
    });
  });

  it('I9: defaults usageInstructions/sectionDefinitions for docs that lack them', async () => {
    mocks.dbFn.mockReturnValue(seed([{ id: 't1', data: { subject: 'S', body: 'B' } }]));
    const res = await listTemplatesHandler(req());
    expect(res.templates[0]).toMatchObject({ usageInstructions: '', sectionDefinitions: [] });
  });

  it('I9: returns usageInstructions/sectionDefinitions when present, normalizing each section', async () => {
    mocks.dbFn.mockReturnValue(
      seed([
        {
          id: 't1',
          data: {
            subject: 'S',
            body: 'B',
            usageInstructions: 'Use after first visit.',
            sectionDefinitions: [{ title: 'Greeting', description: 'Hello' }, { title: 'Body' }],
          },
        },
      ]),
    );
    const res = await listTemplatesHandler(req());
    expect(res.templates[0]?.usageInstructions).toBe('Use after first visit.');
    expect(res.templates[0]?.sectionDefinitions).toEqual([
      { title: 'Greeting', description: 'Hello' },
      { title: 'Body', description: '' },
    ]);
  });

  it('I8: a full page (docs.length === limit) hands back the last id as nextCursor', async () => {
    mocks.dbFn.mockReturnValue(
      seed([
        { id: 'a', data: { subject: 'S', body: 'B' } },
        { id: 'b', data: { subject: 'S', body: 'B' } },
      ]),
    );
    const res = await listTemplatesHandler(req({ limit: 2 }));
    expect(res.templates).toHaveLength(2);
    expect(res.nextCursor).toBe('b');
  });

  it('I8: a short page (fewer than the limit) exhausts the list, nextCursor null', async () => {
    mocks.dbFn.mockReturnValue(seed([{ id: 'a', data: { subject: 'S', body: 'B' } }]));
    const res = await listTemplatesHandler(req({ limit: 50 }));
    expect(res.nextCursor).toBeNull();
  });

  it('I8: accepts a startAfter cursor (does not throw when paging forward)', async () => {
    mocks.dbFn.mockReturnValue(seed([{ id: 'c', data: { subject: 'S', body: 'B' } }]));
    const res = await listTemplatesHandler(req({ limit: 50, startAfter: 'b' }));
    expect(res.templates[0]?.templateId).toBe('c');
  });

  it('#953: returns format, headline and content for a visual template, and nulls for an old one', async () => {
    mocks.dbFn.mockReturnValue(
      seed([
        { id: 'vis', data: { subject: 'S', format: 'visual', headline: 'H', content: '<p>c</p>' } },
        { id: 'old', data: { subject: 'O', body: 'b', html: null } },
      ]),
    );
    const res = await listTemplatesHandler(req());
    const vis = res.templates.find((t) => t.templateId === 'vis')!;
    const old = res.templates.find((t) => t.templateId === 'old')!;
    expect(vis).toMatchObject({
      format: 'visual',
      headline: 'H',
      content: '<p>c</p>',
      body: '',
      html: null,
    });
    expect(old).toMatchObject({ format: null, headline: null, content: null, body: 'b' });
  });

  describe('#2098: a notification whose email was deleted keeps an entry for its wording', () => {
    const CONFIRM = 'kincare.booking.confirm';
    const world = (docs: Record<string, Record<string, unknown> | null>, rows = [{ id: 'my.own', data: { subject: 'S' } }]) =>
      buildDbMock({ docs, queryDocs: { emailTemplates: rows } }).db;

    it('lists it after the real templates, by its name, marked, with no email in it', async () => {
      mocks.dbFn.mockReturnValue(world({ [`smsTemplates/${CONFIRM}`]: { text: 'Booked for {{kinName}}.' } }));
      const res = await listTemplatesHandler(req());
      const kept = res.templates.find((t) => t['templateId'] === CONFIRM)!;
      expect(kept).toMatchObject({ title: 'KinCare booking confirmed', emailDeleted: true, subject: '', body: '' });
      expect(res.templates[0]!['templateId']).toBe('my.own');
      expect(res.total).toBe(2);
    });

    it('push wording alone keeps the entry too', async () => {
      mocks.dbFn.mockReturnValue(world({ [`pushTemplates/${CONFIRM}`]: { title: 'Booked', body: 'Tap.' } }));
      const res = await listTemplatesHandler(req());
      expect(res.templates.some((t) => t['templateId'] === CONFIRM)).toBe(true);
    });

    it('no entry while the email is still there, or when no wording is kept', async () => {
      mocks.dbFn.mockReturnValue(
        world({ [`emailTemplates/${CONFIRM}`]: { subject: 'S' }, [`smsTemplates/${CONFIRM}`]: { text: 'Booked.' } }),
      );
      expect((await listTemplatesHandler(req())).templates.some((t) => t['emailDeleted'] === true)).toBe(false);
      mocks.dbFn.mockReturnValue(world({ [`smsTemplates/${CONFIRM}`]: { text: '   ' } }));
      expect((await listTemplatesHandler(req())).templates.some((t) => t['emailDeleted'] === true)).toBe(false);
    });

    it('a page with more to come leaves the entries for the last page', async () => {
      mocks.dbFn.mockReturnValue(world({ [`smsTemplates/${CONFIRM}`]: { text: 'Booked.' } }, [
        { id: 'a', data: { subject: 'A' } },
        { id: 'b', data: { subject: 'B' } },
      ]));
      const first = await listTemplatesHandler(req({ limit: 2 }));
      expect(first.nextCursor).toBe('b');
      expect(first.templates.some((t) => t['emailDeleted'] === true)).toBe(false);
    });
  });

  it('SAD: an invalid limit (0) is rejected', async () => {
    mocks.dbFn.mockReturnValue(seed([]));
    await expect(listTemplatesHandler(req({ limit: 0 }))).rejects.toThrow();
  });

  it('SAD: unauthenticated rejected', async () => {
    mocks.dbFn.mockReturnValue(seed([]));
    await expect(listTemplatesHandler({ data: {} } as CallableRequest<unknown>)).rejects.toThrow();
  });
});

/** Seed the notificationTemplateBindings collection with the given rows. */
function seedBindings(rows: Array<{ id: string; data: Record<string, unknown> }>) {
  return buildDbMock({ queryDocs: { notificationTemplateBindings: rows } }).db;
}

describe('listTemplateBindings', () => {
  // #965: listing used to decode a missing `active` field as off while
  // sending (resolveTemplateId, lib/sendFromTemplate.ts) treats it as on.
  // The listed value must match what a send actually does.
  it('#965: a doc with no active field reports active: true, matching sending', async () => {
    mocks.dbFn.mockReturnValue(
      seedBindings([{ id: 'booking.confirmed', data: { templateId: 't1' } }]),
    );
    const res = await listTemplateBindingsHandler(req());
    expect(res.bindings).toEqual([
      {
        catalogKey: 'booking.confirmed',
        templateId: 't1',
        audience: null,
        triggerKey: null,
        active: true,
      },
    ]);
  });

  it('#965: an explicit active: false still reports as paused', async () => {
    mocks.dbFn.mockReturnValue(
      seedBindings([{ id: 'invoice.reminder', data: { templateId: 't2', active: false } }]),
    );
    const res = await listTemplateBindingsHandler(req());
    expect(res.bindings[0]).toMatchObject({ catalogKey: 'invoice.reminder', active: false });
  });

  it('#965: an explicit active: true reports as active', async () => {
    mocks.dbFn.mockReturnValue(
      seedBindings([{ id: 'invoice.new', data: { templateId: 't3', active: true } }]),
    );
    const res = await listTemplateBindingsHandler(req());
    expect(res.bindings[0]).toMatchObject({ catalogKey: 'invoice.new', active: true });
  });

  it('SAD: unauthenticated rejected', async () => {
    mocks.dbFn.mockReturnValue(seedBindings([]));
    await expect(
      listTemplateBindingsHandler({ data: {} } as CallableRequest<unknown>),
    ).rejects.toThrow();
  });
});
describe('listTemplates total (#1614)', () => {
  it('returns the whole bank size alongside a bounded page', async () => {
    mocks.dbFn.mockReturnValue(
      seed([
        { id: 'a', data: { subject: 'S', body: 'B' } },
        { id: 'b', data: { subject: 'S', body: 'B' } },
        { id: 'c', data: { subject: 'S', body: 'B' } },
      ]),
    );
    const res = await listTemplatesHandler(req({ limit: 2 }));
    expect(res.templates).toHaveLength(2);
    expect(res.nextCursor).toBe('b');
    expect(res.total).toBe(3);
  });
  it('an unbounded read reports its own length as the total', async () => {
    mocks.dbFn.mockReturnValue(seed([{ id: 'a', data: { subject: 'S', body: 'B' } }]));
    const res = await listTemplatesHandler(req());
    expect(res.total).toBe(1);
  });
});
