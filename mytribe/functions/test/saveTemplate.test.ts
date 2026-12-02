import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';
import { CallableRequest } from 'firebase-functions/v2/https';

const mocks = vi.hoisted(() => ({ dbFn: vi.fn() }));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn() }));
vi.mock('../src/lib/writeAuditEntry', () => ({ writeAuditEntry: vi.fn().mockResolvedValue('audit-1') }));
beforeEach(() => mocks.dbFn.mockReset());

import { saveTemplateHandler } from '../src/admin/saveTemplate';

function req(data: unknown, uid = 'admin1'): CallableRequest<unknown> {
  return {
    data,
    auth: { uid, token: { admin: true } as any },
    rawRequest: {} as any,
    instanceIdToken: undefined,
    acceptsStreaming: false,
  } as unknown as CallableRequest<unknown>;
}

describe('saveTemplate', () => {
  it('HAPPY: creates new template with createdAt + createdBy', async () => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await saveTemplateHandler(
      req({
        templateId: 'welcome.kinfolk',
        subject: 'Welcome to TribeTails',
        body: 'Hello {{firstName}}',
        category: 'Onboarding',
        tags: ['onboarding', 'welcome'],
      }),
    );
    expect(res.templateId).toBe('welcome.kinfolk');
    const write = ctx.writes.find((w) => w.path === 'emailTemplates/welcome.kinfolk');
    expect(write).toBeDefined();
    expect(write?.data.subject).toBe('Welcome to TribeTails');
    expect(write?.data.body).toBe('Hello {{firstName}}');
    expect(write?.data.createdBy).toBe('admin1');
    expect(write?.data.tags).toEqual(['onboarding', 'welcome']);
  });

  it('HAPPY: updates existing template (no createdAt overwrite)', async () => {
    const ctx = buildDbMock({
      docs: {
        'emailTemplates/welcome.kinfolk': {
          subject: 'old subject',
          body: 'old body',
          createdAt: 'preserved',
        },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await saveTemplateHandler(
      req({
        templateId: 'welcome.kinfolk',
        subject: 'New subject',
        body: 'New body',
      }),
    );
    expect(res.templateId).toBe('welcome.kinfolk');
    const write = ctx.writes.find((w) => w.path === 'emailTemplates/welcome.kinfolk');
    expect(write?.data.subject).toBe('New subject');
    expect(write?.data.updatedBy).toBe('admin1');
    expect(write?.data.createdBy).toBeUndefined();
  });

  it('HAPPY: upserts the chosen category into template_categories (grows the pool)', async () => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    await saveTemplateHandler(
      req({ templateId: 'welcome.kinfolk', subject: 's', body: 'b', category: 'Onboarding' }),
    );
    const catWrite = ctx.writes.find((w) => w.path === 'template_categories/onboarding');
    expect(catWrite).toBeDefined();
    expect(catWrite?.data.name).toBe('Onboarding');
    expect(catWrite?.merge).toBe(true);
  });

  it('HAPPY: no category => no template_categories write', async () => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    await saveTemplateHandler(req({ templateId: 'welcome.kinfolk', subject: 's', body: 'b' }));
    expect(ctx.writes.some((w) => w.path.startsWith('template_categories/'))).toBe(false);
  });

  it('SAD: invalid templateId chars rejected', async () => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(
      saveTemplateHandler(req({ templateId: 'bad id with spaces', subject: 's', body: 'b' })),
    ).rejects.toThrow();
  });

  it('SAD: unauthenticated rejected', async () => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(
      saveTemplateHandler({
        data: { templateId: 'x', subject: 's', body: 'b' },
      } as CallableRequest<unknown>),
    ).rejects.toThrow();
  });

  it('SAD: empty subject rejected', async () => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(
      saveTemplateHandler(req({ templateId: 'x', subject: '', body: 'b' })),
    ).rejects.toThrow();
  });

  // ── I9: usageInstructions + sectionDefinitions ──────────────────────────────

  it('I9 HAPPY: persists usageInstructions and sectionDefinitions when supplied', async () => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    await saveTemplateHandler(
      req({
        templateId: 'welcome.kinfolk',
        subject: 's',
        body: 'b',
        usageInstructions: 'Send after the first visit is confirmed.',
        sectionDefinitions: [
          { title: 'Greeting', description: 'Warm hello by first name.' },
          { title: 'Next steps', description: '' },
        ],
      }),
    );
    const write = ctx.writes.find((w) => w.path === 'emailTemplates/welcome.kinfolk');
    expect(write?.data.usageInstructions).toBe('Send after the first visit is confirmed.');
    expect(write?.data.sectionDefinitions).toEqual([
      { title: 'Greeting', description: 'Warm hello by first name.' },
      { title: 'Next steps', description: '' },
    ]);
  });

  it('I9 backward compat: omitting the new fields does NOT write them (merge preserves an older value)', async () => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    await saveTemplateHandler(req({ templateId: 'welcome.kinfolk', subject: 's', body: 'b' }));
    const write = ctx.writes.find((w) => w.path === 'emailTemplates/welcome.kinfolk');
    expect(write).toBeDefined();
    expect('usageInstructions' in (write!.data as object)).toBe(false);
    expect('sectionDefinitions' in (write!.data as object)).toBe(false);
  });

  it('I9 HAPPY: an explicit empty string / empty array IS written (so a save can clear them)', async () => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    await saveTemplateHandler(
      req({
        templateId: 'welcome.kinfolk',
        subject: 's',
        body: 'b',
        usageInstructions: '',
        sectionDefinitions: [],
      }),
    );
    const write = ctx.writes.find((w) => w.path === 'emailTemplates/welcome.kinfolk');
    expect(write!.data.usageInstructions).toBe('');
    expect(write!.data.sectionDefinitions).toEqual([]);
  });

  it('I9 SAD: a section with a blank title is rejected', async () => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(
      saveTemplateHandler(
        req({
          templateId: 'welcome.kinfolk',
          subject: 's',
          body: 'b',
          sectionDefinitions: [{ title: '', description: 'x' }],
        }),
      ),
    ).rejects.toThrow();
  });
});
// Issue #468. Two rules that had no test at all until now: the triple-stash
// guard, which is the only thing standing between an author and a raw-HTML
// merge field in a kinfolk inbox, and the create-versus-upsert distinction,
// which is why naming an existing key used to replace it in silence.
describe('saveTemplate: the triple-stash guard', () => {
  for (const field of ['subject', 'body', 'html'] as const) {
    it(`SAD: rejects {{{ in ${field}, and the message names the fix`, async () => {
      const ctx = buildDbMock({});
      mocks.dbFn.mockReturnValue(ctx.db);
      const base: Record<string, unknown> = {
        templateId: 'welcome.kinfolk',
        subject: 'Hello',
        body: 'Body copy.',
      };
      base[field] = `Hello {{{payload}}}`;
      await expect(saveTemplateHandler(req(base))).rejects.toThrow(
        /Change every \{\{\{name\}\}\} to \{\{name\}\}/,
      );
      expect(ctx.writes).toEqual([]);
    });
  }
  it('HAPPY: the ordinary double stash is untouched', async () => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    await saveTemplateHandler(
      req({ templateId: 'welcome.kinfolk', subject: 'Hi {{kinfolkName}}', body: 'Your {{kinName}}.' }),
    );
    expect(ctx.writes.find((w) => w.path === 'emailTemplates/welcome.kinfolk')).toBeDefined();
  });
});
// #892 review 2: the authoring door refuses a merge field in an unquoted
// attribute, the same rule the importer applies (lib/templateValidation.ts).
describe('saveTemplate: the unquoted-attribute guard', () => {
  it('SAD: rejects href={{link}} in html, names the fix, and writes nothing', async () => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(
      saveTemplateHandler(
        req({ templateId: 'welcome.kinfolk', subject: 'Hello', body: 'Body copy.', html: '<a href={{link}}>Go</a>' }),
      ),
    ).rejects.toThrow(/without quotes, like href=\{\{link\}\}/);
    expect(ctx.writes).toEqual([]);
  });

  it('HAPPY: a quoted href saves', async () => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    await saveTemplateHandler(
      req({ templateId: 'welcome.kinfolk', subject: 'Hello', body: 'Body copy.', html: `<a href='{{link}}'>Go</a>` }),
    );
    expect(ctx.writes.find((w) => w.path === 'emailTemplates/welcome.kinfolk')?.data.html).toBe(`<a href='{{link}}'>Go</a>`);
  });
});

describe('saveTemplate: expectNew', () => {
  it('SAD: refuses to create over a key that is already taken', async () => {
    const ctx = buildDbMock({
      docs: { 'emailTemplates/welcome.kinfolk': { subject: 'theirs', body: 'theirs' } },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(
      saveTemplateHandler(
        req({ templateId: 'welcome.kinfolk', subject: 's', body: 'b', expectNew: true }),
      ),
    ).rejects.toThrow(/already exists/);
    // The existing template is untouched, which is the whole point.
    expect(ctx.writes).toEqual([]);
  });
  it('SAD: the refusal carries a machine-readable reason for the clients', async () => {
    const ctx = buildDbMock({
      docs: { 'emailTemplates/welcome.kinfolk': { subject: 'theirs', body: 'theirs' } },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const err = await saveTemplateHandler(
      req({ templateId: 'welcome.kinfolk', subject: 's', body: 'b', expectNew: true }),
    ).catch((e) => e);
    expect(err.code).toBe('already-exists');
    expect(err.details).toMatchObject({ reason: 'template-exists', templateId: 'welcome.kinfolk' });
  });
  it('HAPPY: creates when the key is free, stamping createdBy', async () => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await saveTemplateHandler(
      req({ templateId: 'brand.new', subject: 's', body: 'b', expectNew: true }),
    );
    expect(res).toEqual({ templateId: 'brand.new', warnings: [] });
    const write = ctx.writes.find((w) => w.path === 'emailTemplates/brand.new');
    expect(write?.data.createdBy).toBe('admin1');
  });
  it('HAPPY: without the flag the callable still upserts, as the older clients expect', async () => {
    const ctx = buildDbMock({
      docs: { 'emailTemplates/welcome.kinfolk': { subject: 'old', body: 'old' } },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    await saveTemplateHandler(req({ templateId: 'welcome.kinfolk', subject: 'new', body: 'new' }));
    const write = ctx.writes.find((w) => w.path === 'emailTemplates/welcome.kinfolk');
    expect(write?.data.subject).toBe('new');
    expect(write?.merge).toBe(true);
  });
  it('SAD: refuses when the key is claimed between the read and the write', async () => {
    // The read says the key is free and the create says otherwise, which is the
    // race two operators naming the same key at the same moment produce. The
    // handler must believe `create()`, not its own stale read: that is the whole
    // reason the write is a create rather than a set.
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    const ref = ctx.db.doc('emailTemplates/welcome.kinfolk');
    ref.create.mockRejectedValueOnce(
      Object.assign(new Error('ALREADY_EXISTS'), { code: 6 }),
    );
    const err = await saveTemplateHandler(
      req({ templateId: 'welcome.kinfolk', subject: 's', body: 'b', expectNew: true }),
    ).catch((e) => e);
    expect(err.code).toBe('already-exists');
    expect(ctx.writes).toEqual([]);
  });
  it('SAD: rejects an id with characters a document id cannot carry', async () => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    await expect(
      saveTemplateHandler(req({ templateId: 'has spaces', subject: 's', body: 'b', expectNew: true })),
    ).rejects.toThrow();
    expect(ctx.writes).toEqual([]);
  });

  // #2084: a section saved with text and no title was dropped while the editor
  // said Saved. The server refuses it in words and writes nothing.
  it.each([[''], ['   ']])('SAD: refuses a section whose title is %j, in one plain sentence', async (title) => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    const err = await saveTemplateHandler(
      req({
        templateId: 'k',
        subject: 's',
        body: 'b',
        sectionDefinitions: [{ title: 'Intro', description: 'x' }, { title, description: 'What this covers' }],
      }),
    ).catch((e) => e);
    expect(err.code).toBe('invalid-argument');
    expect(err.message).toBe('Every section needs a title. Give the untitled section a title, or remove it.');
    expect(ctx.writes).toEqual([]);
  });
  // Review of #2084: a client that does not edit sections (Android, the desktop
  // console) leaves them out, so an old stored untitled section never blocks
  // its save, and the stored sections are left as they were.
  it('HAPPY: an old template with an untitled section still saves when the sections are not sent', async () => {
    const ctx = buildDbMock({
      docs: {
        'emailTemplates/k': { subject: 'old', body: 'old', sectionDefinitions: [{ title: '', description: 'Old notes' }] },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    await saveTemplateHandler(req({ templateId: 'k', subject: 'New subject', body: 'b' }));
    const write = ctx.writes.find((w) => w.path === 'emailTemplates/k');
    expect(write?.data.subject).toBe('New subject');
    expect(write?.data).not.toHaveProperty('sectionDefinitions');
  });
  it('HAPPY: titled sections are stored as sent', async () => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    const sections = [{ title: 'Intro', description: '' }, { title: 'Close', description: 'Sign-off' }];
    await saveTemplateHandler(req({ templateId: 'k', subject: 's', body: 'b', sectionDefinitions: sections }));
    expect(ctx.writes.find((w) => w.path === 'emailTemplates/k')?.data.sectionDefinitions).toEqual(sections);
  });
  // #2251: a template the sender cannot fill in used to save, and then every
  // send of that notice threw and the household heard nothing.
  describe('markup the sender cannot fill in (#2251)', () => {
    it('SAD: refuses an unclosed {{#if}} in the subject, names the field, writes nothing', async () => {
      const ctx = buildDbMock({});
      mocks.dbFn.mockReturnValue(ctx.db);
      const err = await saveTemplateHandler(
        req({ templateId: 'invoice.new', subject: '{{#if isQuote}}Your quote is ready', body: 'Hello' }),
      ).catch((e) => e);
      expect(err.code).toBe('invalid-argument');
      expect(err.message).toBe(
        'The subject cannot be sent as written. {{#if}} is never closed. Add {{/if}} where that part ends.',
      );
      expect(err.details).toEqual({
        reason: 'template-markup-refused',
        fieldErrors: { subject: err.message },
      });
      expect(ctx.writes).toEqual([]);
    });
    it('SAD: a stray {{/if}} in the body and a half field in the html are each keyed to their box', async () => {
      const ctx = buildDbMock({});
      mocks.dbFn.mockReturnValue(ctx.db);
      const err = await saveTemplateHandler(
        req({ templateId: 'k', subject: 'ok', body: 'Paid{{/if}}', html: '<p>Hi {{kinName</p>' }),
      ).catch((e) => e);
      expect(Object.keys(err.details.fieldErrors).sort()).toEqual(['body', 'html']);
      expect(err.details.fieldErrors.body).toMatch(/^The body cannot be sent as written\. \{\{\/if\}\} closes a part/);
      expect(err.details.fieldErrors.html).toMatch(/^The HTML cannot be sent as written\./);
      expect(ctx.writes).toEqual([]);
    });
    it('SAD: a visual headline or content that does not pair up is refused', async () => {
      const ctx = buildDbMock({});
      mocks.dbFn.mockReturnValue(ctx.db);
      const err = await saveTemplateHandler(
        req({ templateId: 'k', subject: 'S', format: 'visual', headline: 'Hi', content: '<p>{{#if a}}x</p>' }),
      ).catch((e) => e);
      expect(err.details.fieldErrors).toEqual({
        content: 'The email cannot be sent as written. {{#if}} is never closed. Add {{/if}} where that part ends.',
      });
      expect(ctx.writes).toEqual([]);
    });
    it('HAPPY: paired block tags and {{else}} still save', async () => {
      const ctx = buildDbMock({});
      mocks.dbFn.mockReturnValue(ctx.db);
      await saveTemplateHandler(
        req({ templateId: 'k', subject: '{{#if isQuote}}Quote{{else}}Invoice{{/if}} for {{kinName}}', body: 'b' }),
      );
      expect(ctx.writes.find((w) => w.path === 'emailTemplates/k')).toBeDefined();
    });
  });
});

// #2081: a field no sender fills in is a warning on the save, never a refusal.
describe('saveTemplate field warnings (#2081)', () => {
  it('SAD: a made-up field saves, and the reply names it', async () => {
    const ctx = buildDbMock({});
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await saveTemplateHandler(
      req({ templateId: 'qa-r1.template', subject: 's', body: 'QA-R1 body {{nopeVar}} and {{kinName}}', expectNew: true }),
    );
    expect(ctx.writes.find((w) => w.path === 'emailTemplates/qa-r1.template')).toBeDefined();
    expect(res.warnings).toEqual([
      '{{nopeVar}} is not a field the app fills in, so it will be blank when it sends. Insert field lists the ones you can use.',
    ]);
  });
  it('HAPPY: a field the notification fills in draws no warning', async () => {
    const ctx = buildDbMock({ docs: { 'emailTemplates/kincare.cancel.declined': { subject: 'old', body: 'old' } } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await saveTemplateHandler(
      req({ templateId: 'kincare.cancel.declined', subject: 'For {{kinName}}', body: 'Declined {{serviceType}}' }),
    );
    expect(res.warnings).toEqual([]);
  });
  it('NEGATIVE: on a template a notification sends, a field only another notification fills is warned about', async () => {
    const ctx = buildDbMock({ docs: { 'emailTemplates/kincare.cancel.declined': { subject: 'old', body: 'old' } } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await saveTemplateHandler(
      req({ templateId: 'kincare.cancel.declined', subject: 's', body: 'Use {{claimUrl}} and {{nopeVar}}' }),
    );
    expect(res.warnings).toEqual([
      '{{claimUrl}} and {{nopeVar}} are not fields the app fills in for this email, so they will be blank when it sends. Insert field lists the ones you can use.',
    ]);
  });
  it('ERROR: a failed bindings read keeps the save and drops only the warning', async () => {
    const ctx = buildDbMock({});
    const db = ctx.db as unknown as { collection: (p: string) => unknown };
    const real = db.collection.bind(db);
    db.collection = (p: string) =>
      p === 'notificationTemplateBindings' ? { get: () => Promise.reject(new Error('down')) } : real(p);
    mocks.dbFn.mockReturnValue(ctx.db);
    const res = await saveTemplateHandler(req({ templateId: 'qa.x', subject: 's', body: '{{nopeVar}}', expectNew: true }));
    expect(res).toEqual({ templateId: 'qa.x', warnings: [] });
    expect(ctx.writes.find((w) => w.path === 'emailTemplates/qa.x')).toBeDefined();
  });
});
