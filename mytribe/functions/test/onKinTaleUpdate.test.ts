import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';

const mocks = vi.hoisted(() => ({
  dbFn: vi.fn(),
  enqueue: vi.fn().mockResolvedValue(undefined),
  resolveUid: vi.fn(),
  writeAuditEntryFn: vi.fn().mockResolvedValue(undefined),
  claim: vi.fn().mockResolvedValue(true),
}));
vi.mock('../src/lib/logger', () => ({ logEvent: vi.fn() }));
vi.mock('../src/lib/sentry', () => ({ initSentry: vi.fn(), captureFunctionError: vi.fn() }));
vi.mock('../src/lib/wrapTrigger', () => ({
  wrapTrigger: (_name: string, fn: (...args: unknown[]) => unknown) => fn,
}));
vi.mock('../src/notifications/dispatcher', async () => {
  const actual = await vi.importActual<typeof import('../src/notifications/dispatcher')>('../src/notifications/dispatcher');
  return {
    contentDedupeKey: actual.contentDedupeKey,
    enqueueNotification: mocks.enqueue,
    // #1816: the send goes through `sendHouseholdNotice`, which reads the
    // detailed report. Same calls are recorded on `mocks.enqueue`.
    enqueueNotificationDetailed: async (args: { recipientUid?: string }) => {
      const res = await mocks.enqueue(args);
      return res && typeof res === 'object' && 'written' in res
        ? res
        : { written: ['n1'], suppressed: [], unresolved: [], channelsByRecipient: { [args.recipientUid ?? '']: ['email'] } };
    },
  };
});
vi.mock('../src/lib/resolveKinfolkUid', () => ({ resolveKinfolkUid: mocks.resolveUid }));
vi.mock('../src/lib/writeAuditEntry', () => ({ writeAuditEntry: mocks.writeAuditEntryFn }));
// Only the Firestore-backed claim is mocked; `clientAlreadyAnnouncedSend` is a
// pure predicate and runs for real.
vi.mock('../src/lib/kinTalePublishClaim', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/lib/kinTalePublishClaim')>()),
  claimKinTalePublish: mocks.claim,
}));
// db() backs BOTH the HWM tracker (kinTaleNotifications/{reportId}) and the
// task-24a thumbs write-back (kin_care_reports/{reportId} + media_files
// getAll). Default fixture has no tracker doc ("no prior notification" -> the
// note-added path fires normally) and no media docs. Tests that care about
// the thumbs write build their own `buildDbMock` fixture.
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn }));

beforeEach(() => {
  mocks.enqueue.mockReset().mockResolvedValue(undefined);
  mocks.resolveUid.mockReset().mockResolvedValue('uid_kinfolk');
  mocks.writeAuditEntryFn.mockReset().mockResolvedValue(undefined);
  mocks.claim.mockReset().mockResolvedValue(true);
  mocks.dbFn.mockReset().mockReturnValue(buildDbMock({}).db);
});

import { kinTaleNoteDedupeKey, notifyDigest, onKinTaleUpdateHandler } from '../src/triggers/onKinTaleUpdate';

function makeEvent(before: any, after: any, reportId = 'r1') {
  return {
    params: { reportId },
    data: {
      before: { data: () => before },
      after: { data: () => after },
    },
  } as any;
}

/** Every key the handler enqueued, in order. */
function enqueuedKeys(): string[] {
  return mocks.enqueue.mock.calls.map((c) => (c[0] as { key: string }).key);
}

describe('onKinTaleUpdate trigger — the DRAFT → SENT publish', () => {
  it('HAPPY: the send fires kintale.published exactly once', async () => {
    await onKinTaleUpdateHandler(makeEvent(
      { kinfolkId: 'fam1', bodyCopy: 'narrative', status: 'DRAFT', mediaFileIds: ['m1'], sentVia: '' },
      { kinfolkId: 'fam1', bodyCopy: 'narrative', status: 'SENT', mediaFileIds: ['m1'], sentVia: 'pending' },
    ));

    expect(enqueuedKeys()).toEqual(['kintale.published']);
    expect(mocks.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'kintale.published',
        recipientUid: 'uid_kinfolk',
        targetType: 'kintale',
        targetId: 'r1',
        data: expect.objectContaining({ kinfolkId: 'fam1', taleId: 'r1' }),
      }),
    );
  });

  it('HAPPY: the send that also grows the body still emits ONLY kintale.published', async () => {
    await onKinTaleUpdateHandler(makeEvent(
      { kinfolkId: 'fam1', bodyCopy: 'draft text', status: 'DRAFT', mediaFileIds: [] },
      { kinfolkId: 'fam1', bodyCopy: 'draft text, plus a final polish', status: 'SENT', mediaFileIds: ['m1'] },
    ));

    expect(enqueuedKeys()).toEqual(['kintale.published']);
  });

  it('SAD: the Android/wasm send tap already dispatched (sentVia=catalog), so the trigger stays silent', async () => {
    await onKinTaleUpdateHandler(makeEvent(
      { kinfolkId: 'fam1', bodyCopy: 'narrative', status: 'DRAFT', mediaFileIds: ['m1'], sentVia: '' },
      {
        kinfolkId: 'fam1',
        bodyCopy: 'narrative',
        status: 'SENT',
        mediaFileIds: ['m1'],
        sentVia: 'catalog',
        deliveryReceiptId: 'disp_1',
      },
    ));

    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(mocks.claim).not.toHaveBeenCalled();
  });

  it('SAD: a lost publish claim (trigger replay of the same send) does not re-notify', async () => {
    mocks.claim.mockResolvedValue(false);

    await onKinTaleUpdateHandler(makeEvent(
      { kinfolkId: 'fam1', bodyCopy: 'narrative', status: 'DRAFT', mediaFileIds: [] },
      { kinfolkId: 'fam1', bodyCopy: 'narrative', status: 'SENT', mediaFileIds: [] },
    ));

    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('SAD: a send with no kinfolkId logs and returns without throwing', async () => {
    await expect(onKinTaleUpdateHandler(makeEvent(
      { bodyCopy: 'narrative', status: 'DRAFT', mediaFileIds: [] },
      { bodyCopy: 'narrative', status: 'SENT', mediaFileIds: [] },
    ))).resolves.toBeUndefined();

    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('SAD: an unsend (SENT → DRAFT) fires nothing', async () => {
    await onKinTaleUpdateHandler(makeEvent(
      { kinfolkId: 'fam1', bodyCopy: 'a', status: 'SENT', mediaFileIds: [] },
      { kinfolkId: 'fam1', bodyCopy: 'a b c', status: 'DRAFT', mediaFileIds: [] },
    ));

    expect(mocks.enqueue).not.toHaveBeenCalled();
  });
});

describe('onKinTaleUpdate trigger: the send outcome the web composer waits for (#1816)', () => {
  function sentEvent(reportId = 'r1') {
    return makeEvent(
      { kinfolkId: 'fam1', bodyCopy: 'narrative', status: 'DRAFT', mediaFileIds: [], sentVia: '' },
      { kinfolkId: 'fam1', bodyCopy: 'narrative', status: 'SENT', mediaFileIds: [], sentVia: 'pending' },
      reportId,
    );
  }
  function noticeWrite(writes: Array<{ path: string; data: Record<string, unknown> }>) {
    return writes.find((w) => w.path === 'visit_step_notices/kintale__r1');
  }

  it('HAPPY: a told household is recorded with who and how', async () => {
    const fake = buildDbMock({ docs: { 'clients/uid_kinfolk': { displayName: 'Dre East', email: 'catch@hanasamku.com' } } });
    mocks.dbFn.mockReturnValue(fake.db);
    await onKinTaleUpdateHandler(sentEvent());
    expect(noticeWrite(fake.writes)?.data).toMatchObject({
      kind: 'kintale',
      reportId: 'r1',
      notified: true,
      reason: null,
      notice: { told: true, reason: null, name: 'Dre East', channels: ['email'] },
    });
  });

  it('SAD: household notices off is recorded as the reason, not as a send', async () => {
    const fake = buildDbMock({ docs: { 'kinfolk/fam1': { kinfolkName: 'Dre East' } } });
    mocks.dbFn.mockReturnValue(fake.db);
    mocks.enqueue.mockResolvedValue({
      written: [],
      suppressed: [{ recipientUid: 'uid_kinfolk', reason: 'gate' }],
      unresolved: [],
      channelsByRecipient: {},
    });
    await onKinTaleUpdateHandler(sentEvent());
    expect(noticeWrite(fake.writes)?.data).toMatchObject({
      notified: false,
      reason: 'household_notices_off',
      notice: { told: false, name: 'Dre East', channels: [] },
    });
  });

  it('NEGATIVE: no member login is recorded as no portal account, and nothing claims a send', async () => {
    const fake = buildDbMock({ docs: {} });
    mocks.dbFn.mockReturnValue(fake.db);
    mocks.resolveUid.mockResolvedValue(null);
    mocks.enqueue.mockRejectedValue(Object.assign(new Error('none'), { name: 'NoRecipientsError' }));
    await onKinTaleUpdateHandler(sentEvent());
    expect(noticeWrite(fake.writes)?.data).toMatchObject({ notified: false, reason: 'household_has_no_portal_account' });
  });

  it('ERROR: a failed send is recorded as could not be sent, never as told', async () => {
    const fake = buildDbMock({ docs: {} });
    mocks.dbFn.mockReturnValue(fake.db);
    mocks.enqueue.mockRejectedValue(new Error('firestore down'));
    await expect(onKinTaleUpdateHandler(sentEvent())).resolves.toBeUndefined();
    expect(noticeWrite(fake.writes)?.data).toMatchObject({ notified: false, reason: 'dispatch_failed' });
  });

  it('a send the client announced itself (sentVia=catalog) records nothing: its callable answered', async () => {
    const fake = buildDbMock({ docs: {} });
    mocks.dbFn.mockReturnValue(fake.db);
    await onKinTaleUpdateHandler(
      makeEvent(
        { kinfolkId: 'fam1', bodyCopy: 'n', status: 'DRAFT', mediaFileIds: [] },
        { kinfolkId: 'fam1', bodyCopy: 'n', status: 'SENT', mediaFileIds: [], sentVia: 'catalog' },
      ),
    );
    expect(noticeWrite(fake.writes)).toBeUndefined();
  });
});

describe('onKinTaleUpdate trigger — post-publish notes', () => {
  it('HAPPY: post-publish bodyCopy edit fires kintale.note.added, never kintale.published', async () => {
    await onKinTaleUpdateHandler(makeEvent(
      { kinfolkId: 'fam1', bodyCopy: 'first note', status: 'SENT', mediaFileIds: [] },
      { kinfolkId: 'fam1', bodyCopy: 'first note. midway update.', status: 'SENT', mediaFileIds: [] },
    ));
    expect(enqueuedKeys()).toEqual(['kintale.note.added']);
    expect(mocks.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'kintale.note.added',
        recipientUid: 'uid_kinfolk',
        data: expect.objectContaining({ kinfolkId: 'fam1', taleId: 'r1', bodyChanged: true, mediaAdded: false }),
        // #832: named by the note's content, not just the tale.
        dedupeKey: kinTaleNoteDedupeKey('r1', 'first note. midway update.', []),
      }),
    );
    expect(mocks.writeAuditEntryFn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'CONTENT_KINTALE_NOTE_ADDED', actorRole: 'AUNTIE' }),
    );
  });

  it('HAPPY: post-publish media addition fires kintale.note.added', async () => {
    await onKinTaleUpdateHandler(makeEvent(
      { kinfolkId: 'fam1', bodyCopy: 'same', status: 'SENT', mediaFileIds: ['m1'] },
      { kinfolkId: 'fam1', bodyCopy: 'same', status: 'SENT', mediaFileIds: ['m1', 'm2', 'm3'] },
    ));
    expect(enqueuedKeys()).toEqual(['kintale.note.added']);
    expect(mocks.enqueue).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'kintale.note.added',
        data: expect.objectContaining({ mediaAdded: true, addedMediaCount: 2, bodyChanged: false }),
      }),
    );
  });

  it('HAPPY: a note on a tale sent from Android (sentVia=catalog) still fires', async () => {
    await onKinTaleUpdateHandler(makeEvent(
      { kinfolkId: 'fam1', bodyCopy: 'first', status: 'SENT', mediaFileIds: [], sentVia: 'catalog' },
      { kinfolkId: 'fam1', bodyCopy: 'first, and more', status: 'SENT', mediaFileIds: [], sentVia: 'catalog' },
    ));
    expect(enqueuedKeys()).toEqual(['kintale.note.added']);
  });

  it('SAD: DRAFT-side updates do NOT fire (kinfolk only sees SENT)', async () => {
    await onKinTaleUpdateHandler(makeEvent(
      { kinfolkId: 'fam1', bodyCopy: '', status: 'DRAFT', mediaFileIds: [] },
      { kinfolkId: 'fam1', bodyCopy: 'auntie typing...', status: 'DRAFT', mediaFileIds: [] },
    ));
    expect(mocks.enqueue).not.toHaveBeenCalled();
    expect(mocks.writeAuditEntryFn).not.toHaveBeenCalled();
  });

  it('SAD: status-only flip or unrelated edit does NOT fire', async () => {
    await onKinTaleUpdateHandler(makeEvent(
      { kinfolkId: 'fam1', bodyCopy: 'same', status: 'SENT', mediaFileIds: ['m1'], triageStatus: '' },
      { kinfolkId: 'fam1', bodyCopy: 'same', status: 'SENT', mediaFileIds: ['m1'], triageStatus: 'assigned' },
    ));
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('SAD: missing kinfolkId logs warn but does not crash', async () => {
    await onKinTaleUpdateHandler(makeEvent(
      { bodyCopy: 'a', status: 'SENT', mediaFileIds: [] },
      { bodyCopy: 'b', status: 'SENT', mediaFileIds: [] },
    ));
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  // #2266: the tracker's digest used the body's LENGTH, so a reworded body of
  // the same length as the last announced one counted as a duplicate.
  it('HAPPY: a reworded body of the same length as the last announced one still fires (#2266)', async () => {
    const announced = 'Rex had a calm walk.';
    const reworded = 'Rex had a quick nap.';
    expect(reworded.length).toBe(announced.length);
    mocks.dbFn.mockReturnValue(buildDbMock({
      docs: {
        'kinTaleNotifications/r1': {
          lastDigest: notifyDigest(announced, []),
          lastNotifiedAtMs: Date.now() - 5 * 60 * 1000,
        },
      },
    }).db);
    await onKinTaleUpdateHandler(makeEvent(
      { kinfolkId: 'fam1', bodyCopy: announced, status: 'SENT', mediaFileIds: [] },
      { kinfolkId: 'fam1', bodyCopy: reworded, status: 'SENT', mediaFileIds: [] },
    ));
    expect(enqueuedKeys()).toEqual(['kintale.note.added']);
  });

  it('SAD: the same words and photos as the last announced edit are a duplicate (#2266)', async () => {
    const announced = 'Rex had a calm walk.';
    mocks.dbFn.mockReturnValue(buildDbMock({
      docs: {
        'kinTaleNotifications/r1': {
          lastDigest: notifyDigest(announced, ['m2', 'm1']),
          lastNotifiedAtMs: Date.now() - 5 * 60 * 1000,
        },
      },
    }).db);
    await onKinTaleUpdateHandler(makeEvent(
      { kinfolkId: 'fam1', bodyCopy: 'Rex had a walk.', status: 'SENT', mediaFileIds: ['m1', 'm2'] },
      { kinfolkId: 'fam1', bodyCopy: announced, status: 'SENT', mediaFileIds: ['m1', 'm2'] },
    ));
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('the digest tells same-length bodies apart and ignores photo order (#2266)', () => {
    expect(notifyDigest('abcd', [])).not.toBe(notifyDigest('wxyz', []));
    expect(notifyDigest('abcd', ['b', 'a'])).toBe(notifyDigest('abcd', ['a', 'b']));
    expect(notifyDigest('abcd', ['a'])).not.toBe(notifyDigest('abcd', ['b']));
  });
});

/**
 * Denormalized feed thumbnails (task-24a): `onKinTaleUpdate` keeps
 * `kin_care_reports.thumbs` in sync with `mediaFileIds` on every update, not
 * just the SENT moment — media routinely changes while a tale is still a
 * DRAFT, and thumbs has to track that. This is the read-cost fix's actual
 * write path.
 */
describe('onKinTaleUpdate trigger — thumbs denormalization (task-24a)', () => {
  function mediaFixture(entries: Record<string, { url: string; contentType: string }>) {
    const docs: Record<string, Record<string, unknown>> = {};
    for (const [id, { url, contentType }] of Object.entries(entries)) {
      docs[`media_files/${id}`] = { storageUrl: url, mimeType: contentType };
    }
    return docs;
  }

  function thumbsWrite(ctx: ReturnType<typeof buildDbMock>, reportId = 'r1') {
    return ctx.writes.find((w) => w.path === `kin_care_reports/${reportId}`);
  }

  it('adding a photo to an existing tale updates thumbs', async () => {
    const ctx = buildDbMock({
      docs: mediaFixture({
        m1: { url: 'https://cdn/m1.jpg', contentType: 'image/jpeg' },
        m2: { url: 'https://cdn/m2.jpg', contentType: 'image/jpeg' },
      }),
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    await onKinTaleUpdateHandler(makeEvent(
      { kinfolkId: 'fam1', status: 'DRAFT', mediaFileIds: ['m1'], thumbs: [{ id: 'm1', url: 'https://cdn/m1.jpg', contentType: 'image/jpeg' }] },
      { kinfolkId: 'fam1', status: 'DRAFT', mediaFileIds: ['m1', 'm2'] },
    ));

    expect(thumbsWrite(ctx)?.data['thumbs']).toEqual([
      { id: 'm1', url: 'https://cdn/m1.jpg', contentType: 'image/jpeg' },
      { id: 'm2', url: 'https://cdn/m2.jpg', contentType: 'image/jpeg' },
    ]);
  });

  it('removing a photo removes it from thumbs — the stale-URL case', async () => {
    const ctx = buildDbMock({
      docs: mediaFixture({
        m1: { url: 'https://cdn/m1.jpg', contentType: 'image/jpeg' },
        m3: { url: 'https://cdn/m3.jpg', contentType: 'image/jpeg' },
      }),
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const before = {
      kinfolkId: 'fam1',
      status: 'SENT',
      mediaFileIds: ['m1', 'm2', 'm3'],
      thumbs: [
        { id: 'm1', url: 'https://cdn/m1.jpg', contentType: 'image/jpeg' },
        { id: 'm2', url: 'https://cdn/m2.jpg', contentType: 'image/jpeg' },
        { id: 'm3', url: 'https://cdn/m3.jpg', contentType: 'image/jpeg' },
      ],
    };
    const after = { kinfolkId: 'fam1', status: 'SENT', mediaFileIds: ['m1', 'm3'] };

    await onKinTaleUpdateHandler(makeEvent(before, after));

    expect(thumbsWrite(ctx)?.data['thumbs']).toEqual([
      { id: 'm1', url: 'https://cdn/m1.jpg', contentType: 'image/jpeg' },
      { id: 'm3', url: 'https://cdn/m3.jpg', contentType: 'image/jpeg' },
    ]);
  });

  it('reordering media without adding or removing any recomputes thumbs in the new order', async () => {
    const ctx = buildDbMock({
      docs: mediaFixture({
        m1: { url: 'https://cdn/m1.jpg', contentType: 'image/jpeg' },
        m2: { url: 'https://cdn/m2.jpg', contentType: 'image/jpeg' },
      }),
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const before = {
      kinfolkId: 'fam1',
      status: 'DRAFT',
      mediaFileIds: ['m1', 'm2'],
      thumbs: [
        { id: 'm1', url: 'https://cdn/m1.jpg', contentType: 'image/jpeg' },
        { id: 'm2', url: 'https://cdn/m2.jpg', contentType: 'image/jpeg' },
      ],
    };
    const after = { kinfolkId: 'fam1', status: 'DRAFT', mediaFileIds: ['m2', 'm1'] };

    await onKinTaleUpdateHandler(makeEvent(before, after));

    expect(thumbsWrite(ctx)?.data['thumbs']).toEqual([
      { id: 'm2', url: 'https://cdn/m2.jpg', contentType: 'image/jpeg' },
      { id: 'm1', url: 'https://cdn/m1.jpg', contentType: 'image/jpeg' },
    ]);
  });

  it('media changing during a DRAFT (before any send) still stamps thumbs, not just the SENT moment', async () => {
    const ctx = buildDbMock({
      docs: mediaFixture({ m1: { url: 'https://cdn/m1.jpg', contentType: 'image/jpeg' } }),
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    await onKinTaleUpdateHandler(makeEvent(
      { kinfolkId: 'fam1', status: 'DRAFT', mediaFileIds: [] },
      { kinfolkId: 'fam1', status: 'DRAFT', mediaFileIds: ['m1'] },
    ));

    expect(thumbsWrite(ctx)?.data['thumbs']).toEqual([
      { id: 'm1', url: 'https://cdn/m1.jpg', contentType: 'image/jpeg' },
    ]);
    // Still a DRAFT throughout: the kinfolk-facing notification path stays silent.
    expect(mocks.enqueue).not.toHaveBeenCalled();
  });

  it('writing thumbs back does NOT re-trigger the update trigger: unchanged media + already-stamped thumbs is a zero-Firestore-call no-op', async () => {
    const ctx = buildDbMock({
      docs: mediaFixture({ m1: { url: 'https://cdn/m1.jpg', contentType: 'image/jpeg' } }),
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    // This is exactly the before/after pair the trigger's own thumbs write
    // produces on re-entry: mediaFileIds unchanged, thumbs now present.
    const stamped = {
      kinfolkId: 'fam1',
      status: 'DRAFT',
      mediaFileIds: ['m1'],
      thumbs: [{ id: 'm1', url: 'https://cdn/m1.jpg', contentType: 'image/jpeg' }],
    };

    await onKinTaleUpdateHandler(makeEvent(stamped, stamped));

    expect(thumbsWrite(ctx)).toBeUndefined();
    expect(ctx.db.getAll).not.toHaveBeenCalled();
  });

  it('the loop terminates end to end: the write from a real media change does not itself cause a second write', async () => {
    const ctx = buildDbMock({
      docs: mediaFixture({ m1: { url: 'https://cdn/m1.jpg', contentType: 'image/jpeg' } }),
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    // Invocation 1: a real media change.
    await onKinTaleUpdateHandler(makeEvent(
      { kinfolkId: 'fam1', status: 'DRAFT', mediaFileIds: [] },
      { kinfolkId: 'fam1', status: 'DRAFT', mediaFileIds: ['m1'] },
    ));
    const firstWrite = thumbsWrite(ctx);
    expect(firstWrite).toBeDefined();
    expect(ctx.writes.filter((w) => w.path === 'kin_care_reports/r1')).toHaveLength(1);

    // Invocation 2: the re-entrant call Firestore fires from that write —
    // mediaFileIds unchanged, thumbs now carries what invocation 1 wrote.
    const selfTriggered = { kinfolkId: 'fam1', status: 'DRAFT', mediaFileIds: ['m1'], thumbs: firstWrite!.data['thumbs'] };
    await onKinTaleUpdateHandler(makeEvent(selfTriggered, selfTriggered));

    expect(ctx.writes.filter((w) => w.path === 'kin_care_reports/r1')).toHaveLength(1);
  });

  it('a thumbs-stamp failure is logged and does not block the post-publish note notification', async () => {
    const ctx = buildDbMock({
      docs: mediaFixture({ m2: { url: 'https://cdn/m2.jpg', contentType: 'image/jpeg' } }),
    });
    const originalDoc = ctx.db.doc.bind(ctx.db);
    ctx.db.doc = (path: string) => {
      const ref = originalDoc(path);
      if (path.startsWith('kin_care_reports/')) ref.set = vi.fn().mockRejectedValue(new Error('boom'));
      return ref;
    };
    mocks.dbFn.mockReturnValue(ctx.db);

    await onKinTaleUpdateHandler(makeEvent(
      { kinfolkId: 'fam1', bodyCopy: 'same', status: 'SENT', mediaFileIds: ['m1'] },
      { kinfolkId: 'fam1', bodyCopy: 'same', status: 'SENT', mediaFileIds: ['m1', 'm2'] },
    ));

    expect(enqueuedKeys()).toEqual(['kintale.note.added']);
  });
});
// #2058 (operator ruling 2026-11-12, stamp at send): the trigger keeps a sent
// tale's own copy of its care tasks in step. Through the real handler, so the
// wiring and the notification gates are proven together.
describe('onKinTaleUpdate trigger: the care-task copy (#2058)', () => {
  const TEMPLATE = {
    name: 'Dog Walk',
    checklistItems: [
      { key: 'walk', text: 'Long walk', scope: 'PER_PET', order: 0 },
      { key: 'mail', text: 'Brought the mail in', scope: 'PER_VISIT', order: 1 },
    ],
  };
  const walkTick = { 'dog1|walk': { fieldKey: 'walk', kinId: 'dog1', boolValue: true } };
  const base = { kinfolkId: 'fam1', bodyCopy: 'narrative', mediaFileIds: [], templateId: 'tpl', sentVia: 'pending' };
  async function stampedSent() {
    const { buildCareTaskStamp } = await import('../src/lib/careTaskStamp');
    return {
      ...base,
      status: 'SENT',
      sentAt: '2026-11-12T10:00:00.000Z',
      fieldResponses: walkTick,
      careTasks: buildCareTaskStamp({ templateId: 'tpl', template: TEMPLATE, fieldResponses: walkTick, now: 'x', by: 'send' }),
    };
  }
  it('a tick changed on a stamped sent tale relabels the copy and sends no notice', async () => {
    const before = await stampedSent();
    const after = { ...before, fieldResponses: { ...walkTick, mail: { fieldKey: 'mail', kinId: '', boolValue: true } } };
    // The template is gone: the copy is relabelled from its own items.
    const ctx = buildDbMock({ docs: { 'kin_care_reports/r1': after }, writeThrough: true });
    mocks.dbFn.mockReturnValue(ctx.db);
    await onKinTaleUpdateHandler(makeEvent(before, after));
    const write = ctx.writes.find((w) => w.path === 'kin_care_reports/r1' && 'careTasks' in w.data)!;
    expect(Object.keys(write.data)).toEqual(['careTasks']);
    const done = (write.data['careTasks'] as { done: Array<{ text: string }> }).done.map((d) => d.text);
    expect(done).toEqual(['Long walk', 'Brought the mail in']);
    expect(enqueuedKeys()).toEqual([]);
  });
  it('a body edit on a stamped sent tale leaves the copy alone', async () => {
    const before = await stampedSent();
    const after = { ...before, bodyCopy: 'narrative, and then a nap' };
    const ctx = buildDbMock({ docs: { 'kin_care_reports/r1': after }, writeThrough: true });
    mocks.dbFn.mockReturnValue(ctx.db);
    await onKinTaleUpdateHandler(makeEvent(before, after));
    expect(ctx.writes.some((w) => 'careTasks' in w.data)).toBe(false);
  });
  it('a DRAFT to SENT write by an installed app gets a copy and is announced once', async () => {
    const before = { ...base, status: 'DRAFT', sentAt: '', fieldResponses: walkTick };
    const after = { ...base, status: 'SENT', sentAt: '2026-11-12T10:00:00.000Z', fieldResponses: walkTick };
    const ctx = buildDbMock({
      docs: { 'kin_care_reports/r1': after, 'kintale_templates/tpl': TEMPLATE },
      writeThrough: true,
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    await onKinTaleUpdateHandler(makeEvent(before, after));
    const write = ctx.writes.find((w) => w.path === 'kin_care_reports/r1' && 'careTasks' in w.data)!;
    expect((write.data['careTasks'] as { stampedBy: string }).stampedBy).toBe('backstop');
    expect(enqueuedKeys()).toEqual(['kintale.published']);
  });
  it('an installed Android build that sends itself (sentVia catalog) gets a copy and no second notice, and the re-entered write stops', async () => {
    // The installed app already told the household through
    // dispatchVisitNotification, then wrote SENT itself with sentVia catalog.
    const before = { ...base, sentVia: '', status: 'DRAFT', sentAt: '', fieldResponses: walkTick };
    const after = { ...base, sentVia: 'catalog', status: 'SENT', sentAt: '2026-11-12T10:00:00.000Z', fieldResponses: walkTick };
    const ctx = buildDbMock({
      docs: { 'kin_care_reports/r1': { ...after }, 'kintale_templates/tpl': TEMPLATE },
      writeThrough: true,
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    await onKinTaleUpdateHandler(makeEvent(before, after));
    const stampWrites = () => ctx.writes.filter((w) => w.path === 'kin_care_reports/r1' && 'careTasks' in w.data);
    expect(stampWrites()).toHaveLength(1);
    const stamp = stampWrites()[0]!.data['careTasks'] as { stampedBy: string; done: Array<{ key: string; kinId: string }> };
    expect(stamp.stampedBy).toBe('backstop');
    expect(stamp.done).toEqual([expect.objectContaining({ key: 'walk', kinId: 'dog1' })]);
    expect(enqueuedKeys()).toEqual([]);

    // The stamp write re-enters the trigger: nothing more is written or sent.
    const stamped = { ...after, careTasks: stamp };
    await onKinTaleUpdateHandler(makeEvent(after, stamped));
    expect(stampWrites()).toHaveLength(1);
    expect(enqueuedKeys()).toEqual([]);
  });
  it('a tick changed for one Kin keeps every other Kin tick, each on its own Kin', async () => {
    const { buildCareTaskStamp } = await import('../src/lib/careTaskStamp');
    const twoKin = {
      'dog1|walk': { fieldKey: 'walk', kinId: 'dog1', boolValue: true },
      'dog2|walk': { fieldKey: 'walk', kinId: 'dog2', boolValue: true },
    };
    const before = {
      ...base,
      status: 'SENT',
      sentAt: '2026-11-12T10:00:00.000Z',
      fieldResponses: twoKin,
      careTasks: buildCareTaskStamp({ templateId: 'tpl', template: TEMPLATE, fieldResponses: twoKin, now: 'x', by: 'send' }),
    };
    // dog1's walk is unticked after the send; dog2's stays.
    const after = {
      ...before,
      fieldResponses: { ...twoKin, 'dog1|walk': { fieldKey: 'walk', kinId: 'dog1', boolValue: false } },
    };
    const ctx = buildDbMock({ docs: { 'kin_care_reports/r1': after }, writeThrough: true });
    mocks.dbFn.mockReturnValue(ctx.db);
    await onKinTaleUpdateHandler(makeEvent(before, after));
    const write = ctx.writes.find((w) => w.path === 'kin_care_reports/r1' && 'careTasks' in w.data)!;
    const done = (write.data['careTasks'] as { done: Array<{ key: string; kinId: string; text: string }> }).done;
    expect(done).toEqual([{ key: 'walk', kinId: 'dog2', text: 'Long walk', note: '' }]);
    expect(enqueuedKeys()).toEqual([]);
  });
  it('a draft edit never stamps', async () => {
    const before = { ...base, status: 'DRAFT', sentAt: '', fieldResponses: {} };
    const after = { ...before, fieldResponses: walkTick };
    const ctx = buildDbMock({ docs: { 'kin_care_reports/r1': after, 'kintale_templates/tpl': TEMPLATE }, writeThrough: true });
    mocks.dbFn.mockReturnValue(ctx.db);
    await onKinTaleUpdateHandler(makeEvent(before, after));
    expect(ctx.writes.some((w) => 'careTasks' in w.data)).toBe(false);
  });
});
