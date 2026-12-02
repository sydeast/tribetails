import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';
import { CallableRequest } from 'firebase-functions/v2/https';

/**
 * #1990: a tag can be renamed. The list row keeps its colour and emoji, and
 * every household (or Kin) carrying the old name carries the new one.
 */

const mocks = vi.hoisted(() => ({ dbFn: vi.fn() }));

vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/writeAuditEntry', () => ({
  writeAuditEntry: vi.fn().mockResolvedValue('audit-1'),
}));
vi.mock('firebase-admin/firestore', async () => {
  const actual = await vi.importActual<any>('firebase-admin/firestore');
  return { ...actual, FieldValue: { serverTimestamp: () => '__TS__' } };
});

import {
  renameBusinessTagHandler,
  renamedTags,
  BUSINESS_SETTINGS_DOC,
  TAG_EXISTS_CODE,
  TAG_MISSING_CODE,
  TAG_UNCHANGED_CODE,
} from '../src/admin/renameBusinessTag';
import { writeAuditEntry } from '../src/lib/writeAuditEntry';

beforeEach(() => {
  mocks.dbFn.mockReset();
  (writeAuditEntry as any).mockClear();
});

function req(data: unknown, uid: string | null = 'owner-1'): CallableRequest<unknown> {
  return {
    data,
    auth: uid ? ({ uid, token: { admin: true } } as any) : undefined,
  } as unknown as CallableRequest<unknown>;
}

function def(name: string, token = 'teal', icon = '') {
  return { name, color: { token, css: `var(--${token})` }, icon };
}

function world(opts: {
  kinfolk?: Array<{ id: string; tags?: unknown }>;
  kin?: Array<{ id: string; tags?: unknown }>;
  householdTags?: unknown;
  petTags?: unknown;
  segments?: Array<{ id: string; criteria: unknown }>;
}) {
  return buildDbMock({
    docs: {
      [BUSINESS_SETTINGS_DOC]: {
        householdTags: opts.householdTags ?? [],
        petTags: opts.petTags ?? [],
      },
    },
    queryDocs: {
      kinfolk: (opts.kinfolk ?? []).map((r) => ({ id: r.id, data: { tags: r.tags } })),
      kin: (opts.kin ?? []).map((r) => ({ id: r.id, data: { tags: r.tags } })),
      audience_segments: (opts.segments ?? []).map((r) => ({ id: r.id, data: { criteria: r.criteria } })),
    },
  });
}

function tagsWrittenTo(ctx: ReturnType<typeof buildDbMock>, path: string): unknown {
  return ctx.writes.find((w) => w.path === path)?.data['tags'];
}

function listWritten(ctx: ReturnType<typeof buildDbMock>, field: string): unknown {
  return ctx.writes.find((w) => w.path === BUSINESS_SETTINGS_DOC)?.data[field];
}

describe('renameBusinessTag', () => {
  it('renames the list row, keeping its colour and emoji, and every household carrying it', async () => {
    const ctx = world({
      kinfolk: [
        { id: 'kf1', tags: ['VIP', 'Slow pyy'] },
        { id: 'kf2', tags: ['slow PYY'] },
        { id: 'kf3', tags: ['VIP'] },
      ],
      householdTags: [def('VIP'), def('Slow pyy', 'gold', '🐢')],
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    const res = await renameBusinessTagHandler(req({ scope: 'household', from: 'Slow pyy', to: '  Slow   pay ' }));

    expect(res).toMatchObject({ ok: true, scope: 'household', from: 'Slow pyy', to: 'Slow pay', recordsTouched: 2 });
    expect(tagsWrittenTo(ctx, 'kinfolk/kf1')).toEqual(['VIP', 'Slow pay']);
    expect(tagsWrittenTo(ctx, 'kinfolk/kf2')).toEqual(['Slow pay']);
    expect(ctx.writes.some((w) => w.path === 'kinfolk/kf3')).toBe(false);
    expect(listWritten(ctx, 'householdTags')).toEqual([def('VIP'), def('Slow pay', 'gold', '🐢')]);
  });

  it('a Kin rename rewrites kin and never households, even when both carry the name', async () => {
    const ctx = world({
      kinfolk: [{ id: 'kf1', tags: ['Meds'] }],
      kin: [{ id: 'k1', tags: ['Meds'] }],
      householdTags: [def('Meds')],
      petTags: [def('Meds')],
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    const res = await renameBusinessTagHandler(req({ scope: 'pet', from: 'Meds', to: 'Medication' }));

    expect(res.recordsTouched).toBe(1);
    expect(tagsWrittenTo(ctx, 'kin/k1')).toEqual(['Medication']);
    expect(ctx.writes.some((w) => w.path === 'kinfolk/kf1')).toBe(false);
    expect(listWritten(ctx, 'petTags')).toEqual([def('Medication')]);
    expect(listWritten(ctx, 'householdTags')).toBeUndefined();
  });

  it('allows a change of casing alone', async () => {
    const ctx = world({ kinfolk: [{ id: 'kf1', tags: ['vip'] }], householdTags: [def('vip')] });
    mocks.dbFn.mockReturnValue(ctx.db);

    await renameBusinessTagHandler(req({ scope: 'household', from: 'vip', to: 'VIP' }));

    expect(tagsWrittenTo(ctx, 'kinfolk/kf1')).toEqual(['VIP']);
    expect(listWritten(ctx, 'householdTags')).toEqual([def('VIP')]);
  });

  it('refuses a new name another tag already has, in any casing, and writes nothing', async () => {
    const ctx = world({
      kinfolk: [{ id: 'kf1', tags: ['Walks'] }],
      householdTags: [def('Walks'), def('VIP')],
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    await expect(renameBusinessTagHandler(req({ scope: 'household', from: 'Walks', to: 'vip' }))).rejects.toMatchObject({
      code: 'failed-precondition',
      message: 'A "VIP" tag already exists.',
      details: { code: TAG_EXISTS_CODE },
    });
    expect(ctx.writes).toHaveLength(0);
  });

  it('refuses an old name that is no longer on the list, and writes nothing', async () => {
    const ctx = world({ kinfolk: [{ id: 'kf1', tags: ['Gone'] }], householdTags: [def('VIP')] });
    mocks.dbFn.mockReturnValue(ctx.db);

    await expect(renameBusinessTagHandler(req({ scope: 'household', from: 'Gone', to: 'Back' }))).rejects.toMatchObject({
      code: 'failed-precondition',
      details: { code: TAG_MISSING_CODE },
    });
    expect(ctx.writes).toHaveLength(0);
  });

  it('refuses the same name', async () => {
    const ctx = world({ householdTags: [def('VIP')] });
    mocks.dbFn.mockReturnValue(ctx.db);

    await expect(renameBusinessTagHandler(req({ scope: 'household', from: 'VIP', to: ' VIP ' }))).rejects.toMatchObject({
      details: { code: TAG_UNCHANGED_CODE },
    });
    expect(ctx.writes).toHaveLength(0);
  });

  it('a retry after a lost reply reads as done: records finish, the list is left as it is', async () => {
    const ctx = world({
      kinfolk: [{ id: 'kf1', tags: ['Old'] }],
      householdTags: [def('New')],
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    const res = await renameBusinessTagHandler(req({ scope: 'household', from: 'Old', to: 'New' }));

    expect(res.recordsTouched).toBe(1);
    expect(tagsWrittenTo(ctx, 'kinfolk/kf1')).toEqual(['New']);
    expect(listWritten(ctx, 'householdTags')).toBeUndefined();
  });

  it('audits the rename with the record ids', async () => {
    const ctx = world({ kinfolk: [{ id: 'kf1', tags: ['A'] }], householdTags: [def('A')] });
    mocks.dbFn.mockReturnValue(ctx.db);

    await renameBusinessTagHandler(req({ scope: 'household', from: 'A', to: 'B' }));

    const entry = (writeAuditEntry as any).mock.calls[0][0];
    expect(entry.event).toBe('BUSINESS_TAG_RENAMED');
    expect(entry.description).toBe('Renamed the household tag "A" to "B" on 1 household');
    expect(entry.payload).toEqual({
      scope: 'household',
      from: 'A',
      to: 'B',
      recordsTouched: 1,
      recordIds: ['kf1'],
      segmentsTouched: [],
    });
  });

  it('renames the tag in every saved audience segment that names it (#2647)', async () => {
    const ctx = world({
      kinfolk: [{ id: 'kf1', tags: ['VIP'] }],
      householdTags: [def('VIP')],
      segments: [
        { id: 'seg1', criteria: { kind: 'tags', tags: ['vip', 'Slow pay'], tagMatch: 'all' } },
        { id: 'seg2', criteria: { kind: 'status', statuses: ['active'] } },
      ],
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    await renameBusinessTagHandler(req({ scope: 'household', from: 'VIP', to: 'Gold' }));

    const seg = ctx.writes.find((w) => w.path === 'audience_segments/seg1');
    expect(seg?.data['criteria']).toEqual({ kind: 'tags', tags: ['Gold', 'Slow pay'], tagMatch: 'all' });
    expect(seg?.data['description']).toBe('Tags (all): Gold, Slow pay');
    expect(ctx.writes.find((w) => w.path === 'audience_segments/seg2')).toBeUndefined();
  });

  it('leaves saved segments alone when a Kin tag is renamed (#2647)', async () => {
    const ctx = world({
      kin: [{ id: 'k1', tags: ['VIP'] }],
      petTags: [def('VIP')],
      segments: [{ id: 'seg1', criteria: { kind: 'tags', tags: ['VIP'] } }],
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    await renameBusinessTagHandler(req({ scope: 'pet', from: 'VIP', to: 'Gold' }));

    expect(ctx.writes.find((w) => w.path === 'audience_segments/seg1')).toBeUndefined();
  });

  it('refuses an unauthenticated caller, an unknown scope, a blank or long name, and an extra key', async () => {
    const ctx = world({ householdTags: [def('VIP')] });
    mocks.dbFn.mockReturnValue(ctx.db);

    await expect(renameBusinessTagHandler(req({ scope: 'household', from: 'VIP', to: 'A' }, null))).rejects.toMatchObject({
      code: 'unauthenticated',
    });
    for (const bad of [
      { scope: 'kinfolk', from: 'VIP', to: 'A' },
      { scope: 'household', from: 'VIP', to: '   ' },
      { scope: 'household', from: 'VIP', to: 'x'.repeat(41) },
      { scope: 'household', from: 'VIP', to: 'A', name: 'VIP' },
    ]) {
      await expect(renameBusinessTagHandler(req(bad))).rejects.toMatchObject({ code: 'invalid-argument' });
    }
    expect(ctx.writes).toHaveLength(0);
  });
});

describe('renamedTags', () => {
  it('replaces in place and drops a second copy of the new name', () => {
    expect(renamedTags(['a', 'OLD', 'b', 'new'], 'old', 'New')).toEqual(['a', 'New', 'b']);
  });
});
