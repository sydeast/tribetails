import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { db } from '../lib/firestoreAdmin';
import { wrapAdminCallable } from '../lib/wrapAdminCallable';
import {
  contentDedupeKey,
  enqueueNotificationDetailed,
  type EnqueueOutcome,
} from '../notifications/dispatcher';
import { resolveKinfolkUid } from '../lib/resolveKinfolkUid';
import { loadHouseholdSendGate } from '../notifications/householdSendGate';
import { logEvent } from '../lib/logger';
import { resolveKinCareRef } from '../lib/resolveKinCareRef';
import { TRIBETAILS_CORS } from '../lib/cors';

const EventArg = z.enum(['on_my_way', 'arrived', 'departed', 'report_sent']);

const Args = z
  .object({
    familyId: z.string().min(1),
    batchId: z.string().min(1).optional(),
    visitId: z.string().min(1).optional(),
    /** Legacy flat id, accepted for back-compat mid-migration. */
    bookingId: z.string().min(1).optional(),
    event: EventArg,
    etaMinutes: z.number().int().nonnegative().optional(),
    reportPreviewUrl: z.string().url().optional(),
    /**
     * When the lifecycle step happened (ms epoch): the `onMyWayAt` / `arrivedAt`
     * / `departedAt` the caller just stamped. Every live caller sends it (the
     * web admin's lifecycle patch, `setVisitLifecycle`, Android `VisitNotifier`),
     * and it is what tells a re-arrival from a retry of the first (#832).
     * Optional so an older client still dispatches.
     */
    eventAtMs: z.number().int().nonnegative().optional(),
    /**
     * The KinTale a `report_sent` announces. Two reports for one visit are two
     * notifications; a retry of one report is one (#832).
     */
    reportId: z.string().min(1).max(200).optional(),
  })
  .refine((a) => (a.batchId && a.visitId) || a.bookingId, {
    message: 'Provide batchId+visitId (preferred) or a legacy bookingId.',
  });

/** Exported so `setVisitLifecycle` can name what it hands `dispatchVisitNotificationCore`. */
export type Args = z.infer<typeof Args>;

const EVENT_TO_KEY: Record<z.infer<typeof EventArg>, string> = {
  on_my_way: 'kincare.auntie.on_my_way',
  arrived: 'kincare.auntie.arrived',
  departed: 'kincare.auntie.departed',
  report_sent: 'kincare.report.sent',
};

/**
 * #832: the dispatcher identity of one visit notification. All of them target
 * the visit, so without this an Auntie's second "on my way" with a new ETA, or
 * an arrival after an undone arrival, inside the dispatcher window was dropped.
 *
 * Named by the step and what it says: the ETA, the step's stamped time, and
 * for a report the report id (or its link from an older client). A retry of one
 * tap carries the same stamped time and dedupes; a re-arrival carries a new one
 * and sends.
 */
export function visitDedupeKey(
  visitId: string,
  args: Pick<Args, 'event' | 'etaMinutes' | 'eventAtMs' | 'reportPreviewUrl' | 'reportId'>,
): string {
  return contentDedupeKey(`visit:${visitId}:${args.event}`, {
    eta: args.etaMinutes ?? null,
    at: args.eventAtMs ?? null,
    report: args.reportId ?? args.reportPreviewUrl ?? null,
  });
}

/**
 * #1794: why a visit notification reached nobody, by name.
 *
 * Every one of these is an ordinary state, not a failure, and the callers turn
 * each into a sentence the operator reads on the card (web
 * `lib/visitNotice.ts`, Android `domain/VisitNoticeWords.kt`). Before #1794 the
 * first one was a thrown `failed-precondition` that reached Sentry on every tap
 * for a household with no portal sign-in, and the other three were folded into
 * one `suppressed: true` that every client read as "prefs".
 *
 *   household_has_no_portal_account  nobody in the household has signed in to
 *                                    the portal, so there is no account to send to.
 *   household_notices_off            the pre-launch switch
 *                                    (`business_settings.householdNotificationsLive`)
 *                                    held the copy back.
 *   household_prefs_suppressed       this notice is turned off for the household.
 *   already_notified                 the same step already reached them (#832).
 *   no_recipient                     the dispatcher resolved nobody at all.
 *
 * THE ORDER IS FIXED AND SHARED WITH BOTH CLIENTS' CONFIRM TEXT: a household
 * with no portal account is named for that first, because turning the switch
 * on would not reach them either. Only a household that HAS an account is told
 * the switch is off.
 */
export const VISIT_NOTICE_REASONS = [
  'household_has_no_portal_account',
  'household_notices_off',
  'household_prefs_suppressed',
  'already_notified',
  'no_recipient',
] as const;
export type VisitNoticeReason = (typeof VISIT_NOTICE_REASONS)[number];

/**
 * #1816, #1838, #2027, #1841: why the household was not told (or will not be)
 * about an admin action, by name. The clients turn each into a sentence: web
 * `lib/householdNoticeWords.ts`, Android `domain/HouseholdNoticeWords.kt`, the
 * desktop console's `screens/HouseholdNoticeWords.kt`. The rules that produce
 * them are `notifications/householdNotice.ts`; the shape lives here because
 * this module is already in the cold-start graph.
 *
 *   not_a_household_notice           this action sends the household nothing
 *                                    (the key has no household audience).
 *   household_has_no_portal_account  no member login to send to.
 *   household_prefs_suppressed       the notice is turned off for them.
 *   household_notices_off            the send gate (`householdNotificationsLive`) is shut.
 *   already_notified                 the same notice already reached them.
 *   session_has_no_routing_ids       the visit has no booking record to address.
 *   not_requested                    the admin chose not to send one (New visit).
 *   dispatch_failed                  the send threw.
 *   no_recipient                     the dispatcher resolved nobody.
 */
export const HOUSEHOLD_NOTICE_REASONS = [
  'not_a_household_notice',
  'household_has_no_portal_account',
  'household_prefs_suppressed',
  'household_notices_off',
  'already_notified',
  'session_has_no_routing_ids',
  'not_requested',
  'dispatch_failed',
  'no_recipient',
] as const;
export type HouseholdNoticeReason = (typeof HOUSEHOLD_NOTICE_REASONS)[number];

/** What happened to the household's copy of a notice an admin action sent. */
export const HouseholdNoticeSchema = z
  .object({
    /** True when a record reached the household (their notifications list, plus each channel below). */
    told: z.boolean(),
    reason: z.enum(HOUSEHOLD_NOTICE_REASONS).nullable(),
    /** Who, in words: the member's own name, else the household's. Never an email or an id. */
    name: z.string().nullable(),
    /** How it went out. Empty with `told` means the notifications list only. */
    channels: z.array(z.enum(['email', 'sms', 'push'])),
  })
  .strict();
export type HouseholdNotice = z.infer<typeof HouseholdNoticeSchema>;

export interface DispatchVisitNotificationOutcome {
  ok: true;
  dispatchIds: string[];
  /** True when nobody was told. Kept beside `reason` because older Android builds read only this. */
  suppressed: boolean;
  /** Why nobody was told, or null when a notification record was written. */
  reason: VisitNoticeReason | null;
  /** #1816: the household's copy, with who and how, for the KinTale send's result line. */
  notice: HouseholdNotice;
}

/**
 * PURE. The reason a dispatch wrote nothing, read off the dispatcher's own
 * per-recipient report. `gate` wins because it applies to every household at
 * once; `prefs` and `duplicate` follow.
 */
export function visitNoticeReasonFor(
  outcome: Pick<EnqueueOutcome, 'written' | 'suppressed'>,
): VisitNoticeReason | null {
  if (outcome.written.length > 0) return null;
  const reasons = new Set(outcome.suppressed.map((s) => s.reason));
  if (reasons.has('gate')) return 'household_notices_off';
  if (reasons.has('prefs')) return 'household_prefs_suppressed';
  if (reasons.has('duplicate')) return 'already_notified';
  return 'no_recipient';
}

/**
 * Who in the household receives the notice (#1794, #1802, #1840): a login
 * that is an ACTIVE member of the household, as `resolveKinfolkUid` confirms
 * it (the login on `kinfolk/{id}.uid` when it is a member, the household's
 * ACTIVE PRIMARY when it is not, nobody when the household has no such
 * member). Every other household notification resolves through the same
 * function. The family envelope is keyed by the same id as the kinfolk doc.
 *
 * #1805 routed on `kinfolk.uid` alone. That field is a backwrite any client
 * record listing the household can stamp, and on an unclaimed demo household
 * it held the Admin's own login, so the Admin was sent the household's notice
 * and the card said the household had been told (#1840).
 *
 * NOT `families/{id}.primaryUid`, which no sign-up path fills, and NOT as a
 * fallback either: `revokeKinfolkClaim` unlinks a login by blanking
 * `kinfolk.uid` and never touches `primaryUid`, so a fallback would keep
 * sending to a revoked login.
 */
async function householdRecipientUid(familyId: string): Promise<string | null> {
  return resolveKinfolkUid(familyId);
}

/**
 * The dispatch itself, lifted out of the callable wrapper so a SECOND server
 * path can reach it (#397 L19).
 *
 * WHY IT WAS LIFTED. On Android the household message is a CLIENT decision:
 * `HomeViewModel.onMyWay/arrived/departed` each call `VisitNotifier`, which
 * calls the callable below. Nothing on `kin_care_sessions` triggers on a write,
 * so a lifecycle transition made anywhere ELSE notifies nobody. The web admin's
 * `setVisitLifecycle` therefore dispatches server-side, in the same call that
 * moves the status, rather than asking the browser to make a second one that a
 * closed tab or a failed round-trip would skip.
 *
 * #2037: THAT IS NO LONGER TRUE. `triggers/onKinCareSessionLifecycle.ts`
 * reads every session write and sends each clock step from the server, through
 * `lib/visitStepNotice.ts#announceVisitStep`, which calls this. The admin
 * clients no longer dispatch a clock step themselves. The callable below stays
 * for a KinTale (`report_sent`) and for installed clients from before #2037,
 * whose clock dispatch carries the same dedupe key and so is the duplicate.
 *
 * `actorDisplayNameFallback` is what the callable used to read straight off
 * `req.auth.token.name`; a non-callable caller passes its own or nothing.
 */
export async function dispatchVisitNotificationCore(
  args: Args,
  actorUid: string,
  actorDisplayNameFallback?: string | undefined,
  opts: {
    /**
     * #2037: a fixed id for this step's Activity Log line, so the trigger and
     * `setVisitLifecycle` reaching the same clock step write it once.
     *
     * NO LONGER READ. Since #1819 this function writes one line only ("did not
     * send: nobody in the household has a MyTribe sign-in"), and that line is
     * named by the step's own identity so the callable, which has no such id,
     * names the same one. Kept on the signature for its callers.
     */
    auditDocId?: string;
    /**
     * #2037: how far back the duplicate check looks. The clock trigger passes a
     * day: its key names the step's stamped time, so a late redelivery is the
     * same step and a re-arrival is a new one whatever the window.
     */
    dedupeWindowMs?: number;
  } = {},
): Promise<DispatchVisitNotificationOutcome> {
  const resolved = await resolveKinCareRef({
    familyId: args.familyId,
    batchId: args.batchId,
    visitId: args.visitId,
    bookingId: args.bookingId,
  });
  if (!resolved) {
    throw new HttpsError('not-found', `kinCare for family ${args.familyId} not found`);
  }
  const bookingSnap = await resolved.ref.get();
  if (!bookingSnap.exists) {
    throw new HttpsError('not-found', `kinCare for family ${args.familyId} not found`);
  }
  const booking = bookingSnap.data() as {
    serviceType?: string;
    scheduledAtMs?: number;
    kinfolkId?: string;
  };
  const visitId = resolved.visitId;
  const batchId = resolved.batchId;

  const familySnap = await db().doc(`families/${args.familyId}`).get();
  if (!familySnap.exists) {
    throw new HttpsError('not-found', `families/${args.familyId} not found`);
  }
  const recipientUid = await householdRecipientUid(args.familyId);
  if (!recipientUid) {
    // #1794: a household nobody has signed in for is a normal state, not a
    // failure. This used to throw `failed-precondition`, which every client
    // logged as a failed dispatch and Sentry recorded on every tap.
    logEvent({
      severity: 'info',
      function: 'dispatchVisitNotification',
      event: 'visit.notification.skipped',
      uid: actorUid,
      extra: {
        familyId: args.familyId,
        batchId,
        visitId,
        event: args.event,
        reason: 'household_has_no_portal_account',
      },
    });
    // #1819: the Activity Log says the notice did not go, and why. The
    // dispatcher is never reached on this branch, so the line is written here.
    //
    // ITS ID IS THE STEP'S OWN IDENTITY (`visitDedupeKey`), the same one the
    // dispatcher gives a held line, and not `opts.auditDocId`. Only the clock
    // trigger passes that id; an installed client that still calls this
    // callable after its own write does not, so the two wrote a line each for
    // one tap. Every path to one step now names the same line.
    const { recordNoticeNotSent, noticeLineIdForEvent } = await import('../notifications/noticeAudit.js');
    const noAccountKey = EVENT_TO_KEY[args.event];
    await recordNoticeNotSent({
      key: noAccountKey,
      outcome: 'no_account',
      recipientUid: '',
      stream: 'kinfolk',
      familyId: args.familyId,
      docId: await noticeLineIdForEvent('no_account', noAccountKey, `key:${visitDedupeKey(visitId, args)}`, ''),
    });
    const { householdNoticeNotSent } = await import('../notifications/householdNotice.js');
    return {
      ok: true,
      dispatchIds: [],
      suppressed: true,
      reason: 'household_has_no_portal_account',
      notice: await householdNoticeNotSent(args.familyId, 'household_has_no_portal_account'),
    };
  }

  // #2037: the clock trigger may not know who made the write. With no actor
  // there is no staff record to read, and the notice says "Your Auntie".
  const [recipientSnap, actorSnap] = await Promise.all([
    db().doc(`clients/${recipientUid}`).get(),
    actorUid !== '' ? db().doc(`staff/${actorUid}`).get() : Promise.resolve(null),
  ]);
  const recipientDisplayName =
    (recipientSnap.data() as { displayName?: string } | undefined)?.displayName ?? null;
  const auntieDisplayName =
    (actorSnap?.data() as { displayName?: string } | undefined)?.displayName ??
    actorDisplayNameFallback ??
    'Your Auntie';

  const key = EVENT_TO_KEY[args.event];
  const data: Record<string, unknown> = {
    familyId: args.familyId,
    batchId,
    // `bookingId` retained for notification-template back-compat; now the visit id.
    bookingId: visitId,
    visitId,
    event: args.event,
    serviceType: booking.serviceType ?? null,
    scheduledAtMs: booking.scheduledAtMs ?? null,
    auntieDisplayName,
    recipientDisplayName,
  };
  if (args.etaMinutes !== undefined) data.etaMinutes = args.etaMinutes;
  if (args.reportPreviewUrl) data.reportPreviewUrl = args.reportPreviewUrl;
  // #2487: the KinTale a `report_sent` announces, so the notice opens that
  // KinTale (the dispatcher targets a `taleId` before a visit) and names its Kin.
  // Only this household's KinTale: the id comes from the caller, and a notice
  // must never carry another household's record id in its link.
  if (args.event === 'report_sent' && args.reportId && !args.reportId.includes('/')) {
    try {
      const tale = (await db().doc(`kin_care_reports/${args.reportId}`).get()).data() as
        | { kinfolkId?: unknown }
        | undefined;
      if (tale?.kinfolkId === args.familyId) data.taleId = args.reportId;
    } catch {
      // A failed read sends the notice about the visit instead, as before #2487.
    }
  }

  const enqueued = await enqueueNotificationDetailed({
    key,
    recipientUid,
    data,
    actorUid,
    dedupeKey: visitDedupeKey(visitId, args),
    ...(opts.dedupeWindowMs !== undefined ? { dedupeWindowMs: opts.dedupeWindowMs } : {}),
  });
  const dispatchIds = enqueued.written;
  const reason = visitNoticeReasonFor(enqueued);

  // #1819: NO ACTIVITY LOG LINE IS WRITTEN HERE ANY MORE. This used to write
  // "Notification dispatched", status SUCCESS, whatever the dispatcher had
  // done, so a notice the send switch held back read as sent. The dispatcher
  // and the delivery triggers now write the line for what happened to the
  // household's copy: "Sending ... to <name> by email" when it went to its
  // channels, or "Held back ..." / "Did not send ..." with the reason
  // (`notifications/noticeAudit.ts`). A repeat of a step the household already
  // heard about writes nothing, as before (#2037).
  logEvent({
    severity: 'info',
    function: 'dispatchVisitNotification',
    event: 'visit.notification.dispatched',
    ...(actorUid !== '' ? { uid: actorUid } : {}),
    extra: { key, familyId: args.familyId, batchId, visitId, dispatchCount: dispatchIds.length, reason },
  });

  const { householdNoticeFromOutcome, householdNoticeName, householdReach } = await import(
    '../notifications/householdNotice.js'
  );
  const notice = householdNoticeFromOutcome(
    enqueued,
    recipientUid,
    await householdNoticeName(args.familyId, recipientUid),
    await householdReach(recipientUid),
  );
  return { ok: true, dispatchIds, suppressed: dispatchIds.length === 0, reason, notice };
}

/** Why a confirm may not promise the household a notice, or null when it may. */
export type VisitNoticePreviewReason = Extract<
  VisitNoticeReason,
  'household_has_no_portal_account' | 'household_notices_off' | 'already_notified'
>;

export interface PreviewVisitNotificationOutcome {
  ok: true;
  /** True when a visit notice for this household would be handed to the dispatcher and pass the switch. */
  willNotify: boolean;
  reason: VisitNoticePreviewReason | null;
}

/**
 * #1816, #1838, #2027, #1841: the household notices an admin confirm can ask
 * about by key. Each is the key the action it confirms sends: a KinTale send,
 * a cancel, a move, a kinfolk-facing note, a New visit's confirmation, and
 * (#2919) the answers to a household's own requests: a request booked or
 * declined, a cancellation declined, a Kin removal archived or declined.
 */
export const PREVIEW_NOTICE_KEYS = [
  'kintale.published',
  'kincare.booking.cancel',
  'kincare.changed',
  'kincare.note.auntie',
  'kincare.booking.confirm',
  'kincare.request.declined',
  'kincare.cancel.declined',
  'kin.removal.archived',
  'kin.removal.declined',
] as const;

/** The answer for one key: who would be told, and how. */
export interface PreviewHouseholdNoticeOutcome {
  ok: true;
  willNotify: boolean;
  reason:
    | 'not_a_household_notice'
    | 'household_has_no_portal_account'
    | 'household_prefs_suppressed'
    | 'household_notices_off'
    | 'session_has_no_routing_ids'
    | null;
  /** The member's own name, else the household's. Never an email or an id. */
  name: string | null;
  /** The channels it would go out on. Empty with `willNotify`: the notifications list only. */
  channels: Array<'email' | 'sms' | 'push'>;
}

const PreviewArgs = z
  .object({
    familyId: z.string().trim().min(1).optional(),
    key: z.enum(PREVIEW_NOTICE_KEYS).optional(),
    /**
     * #1838/#2027: the visit a cancel or move confirm is about. With it the
     * answer also runs the visit's own checks the send makes (a booking record
     * to address, a move only of a confirmed visit), so the confirm and the
     * result cannot disagree about an unlinked or unconfirmed visit.
     */
    sessionId: z.string().trim().min(1).max(200).optional(),
    /**
     * #2339: the clock step an Arrived or Departed confirm is about. With a
     * `sessionId` (and no `key`) the answer also says whether this step is a
     * repeat of an undone one the household already heard about, the same
     * decision the send makes (`quietRepeatOf`).
     */
    step: z.enum(['arrived', 'departed']).optional(),
  })
  .refine((a) => a.familyId !== undefined || (a.sessionId !== undefined && a.key !== undefined), {
    message: 'Provide familyId, or a sessionId with a key.',
  });

/**
 * #1840: what a clock confirm may say about the household BEFORE the tap,
 * answered by the server with the same two checks the dispatch makes, in the
 * same order (`VISIT_NOTICE_REASONS`): is there a member login to send to, and
 * is the household-notices switch on.
 *
 * The admin clients used to predict this from `kinfolk.uid` on the record they
 * already held. That is the field #1840 found holding the Admin's own login on
 * a household nobody had claimed, and no client can check membership itself.
 *
 * Read-only. It does not predict a notice the household turned off for
 * themselves; the result line, which is the dispatch's own answer, names that.
 * With a `sessionId` and a `step` it does name a repeat of an undone step the
 * household already heard about (#2339), as `already_notified`.
 *
 * WITH A `key` (#1816, #1838, #2027, #1841) it answers for that notice in
 * full: the dispatcher's own dry run (`previewHouseholdCopy`) adds the
 * household's prefs and the channels, and the answer names the person. The
 * two fields above keep their meaning, so an installed client that reads only
 * them reads the same answer.
 */
export async function previewVisitNotificationHandler(
  req: CallableRequest<unknown>,
): Promise<PreviewVisitNotificationOutcome | PreviewHouseholdNoticeOutcome> {
  const { familyId: givenFamilyId, key, sessionId, step } = PreviewArgs.parse(req.data);
  if (key !== undefined) {
    const notices = await import('../notifications/householdNotice.js');
    if (sessionId !== undefined && (key === 'kincare.booking.cancel' || key === 'kincare.changed')) {
      const answer = await notices.previewVisitHouseholdNotice(sessionId, key);
      return { ok: true, willNotify: answer.willNotify, reason: answer.reason, name: answer.name, channels: answer.channels };
    }
    if (givenFamilyId === undefined) throw new HttpsError('invalid-argument', 'familyId is required for this notice.');
    return { ok: true, ...(await notices.previewHouseholdNotice(givenFamilyId, key)) };
  }
  const familyId = givenFamilyId!;
  // #2339: checked first, where the send checks it (`dispatchVisitNotificationHandler`,
  // `lib/visitStepNotice.ts`): a step the household already heard about is
  // not sent again, whatever the switch now says.
  if (step !== undefined && sessionId !== undefined && (await alreadyToldOfStep(step, sessionId, familyId))) {
    return { ok: true, willNotify: false, reason: 'already_notified' };
  }
  const recipientUid = await householdRecipientUid(familyId);
  if (!recipientUid) {
    return { ok: true, willNotify: false, reason: 'household_has_no_portal_account' };
  }
  const gate = await loadHouseholdSendGate(db());
  if (!gate.live) return { ok: true, willNotify: false, reason: 'household_notices_off' };
  return { ok: true, willNotify: true, reason: null };
}

/**
 * READ-ONLY. Would this Arrived or Departed tap, made now, be the quiet repeat
 * of an undone step the household was already told about (#2339)? Asks the
 * same `quietRepeatOf` the send does, with a time no step record holds (the
 * tap has not happened), and never hands the row over: only the send does that.
 * A visit of another household, a missing visit, or a failed read answers
 * false, which leaves the confirm's ordinary line.
 */
async function alreadyToldOfStep(step: 'arrived' | 'departed', sessionId: string, familyId: string): Promise<boolean> {
  try {
    const snap = await db().collection('kin_care_sessions').doc(sessionId).get();
    if (!snap.exists) return false;
    const data = (snap.data() ?? {}) as Record<string, unknown>;
    if (data['kinfolkId'] !== familyId) return false;
    const { quietRepeatOf } = await import('../lib/arrivalNoticeWithdrawal.js');
    return (await quietRepeatOf(step, sessionId, data, PREVIEW_STEP_AT_MS)) !== null;
  } catch (err) {
    logEvent({
      severity: 'warn',
      function: 'previewVisitNotification',
      event: 'visit.preview.repeat.failed',
      errorMessage: (err as Error)?.message,
    });
    return false;
  }
}
/** A step time no `visit_step_notices` record carries, for a tap not yet made. */
const PREVIEW_STEP_AT_MS = -1;
export const previewVisitNotification = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN'] },
  wrapAdminCallable('previewVisitNotification', previewVisitNotificationHandler),
);

/** The session field each clock step stamps, by the notice it sends. */
const CLOCK_STAMP_FIELD: Readonly<Record<string, string>> = {
  on_my_way: 'onMyWayAt',
  arrived: 'arrivedAt',
  departed: 'departedAt',
};

/**
 * #2037 review: the stamp an installed client from before #2037 left out.
 *
 * The server now sends every clock step from the committed session write
 * under a key that names the step's stamped time. A client that still
 * dispatches after its write is meant to be the duplicate, and it is when it
 * sends that time. Two kinds of installed client do not: the desktop console,
 * whose zone-less `nowIso()` stamp its own `Instant.parse` refused, and an
 * Android build from before #832. Their key carried no time, so without this
 * the household heard twice. The stamp is read off the visit's session, as the
 * trigger reads it (`stampMs`), so the two keys agree. When the visit does not
 * name exactly one session, or the field holds no time, nothing is filled.
 */
async function clockStampFromSession(args: Args): Promise<number | undefined> {
  const field = CLOCK_STAMP_FIELD[args.event];
  if (field === undefined) return undefined;
  const row = await clockSessionOf(args);
  if (row === undefined) return undefined;
  const { stampMs } = await import('../lib/visitStepNotice.js');
  return stampMs(row[field]) ?? undefined;
}
/** The one session this visit names, or undefined when it names none or several. */
async function clockSessionOf(args: Args): Promise<Record<string, unknown> | undefined> {
  return (await clockSessionDocOf(args))?.data;
}
/** The same session with its id. */
async function clockSessionDocOf(args: Args): Promise<{ id: string; data: Record<string, unknown> } | undefined> {
  try {
    const sessions = db().collection('kin_care_sessions');
    const query =
      args.batchId && args.visitId
        ? sessions.where('kinCareVisitId', '==', args.visitId)
        : sessions.where('sourceBookingId', '==', args.bookingId ?? '');
    const snap = await query.limit(2).get();
    const rows = snap.docs
      .map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }))
      .filter((row) => row.data['kinfolkId'] === args.familyId)
      .filter((row) => !(args.batchId && args.visitId) || row.data['kinCareBatchId'] === args.batchId);
    return rows.length === 1 ? rows[0] : undefined;
  } catch (err) {
    logEvent({
      severity: 'warn',
      function: 'dispatchVisitNotification',
      event: 'visit.stamp.lookup.failed',
      errorMessage: (err as Error)?.message,
    });
    return undefined;
  }
}

export async function dispatchVisitNotificationHandler(
  req: CallableRequest<unknown>,
): Promise<DispatchVisitNotificationOutcome> {
  const args: Args = Args.parse(req.data);
  if (args.eventAtMs === undefined && args.event !== 'report_sent') {
    const at = await clockStampFromSession(args);
    if (at !== undefined) args.eventAtMs = at;
  }
  // #2038, #2250: a real arrival or departure after an undone one is not
  // announced twice (`lib/arrivalNoticeWithdrawal.ts`). The server's own send
  // (`lib/visitStepNotice.ts`) puts the entry back on the household's list;
  // this call, from an installed client after its own write, only must not
  // become the second notice.
  // #2357: the same one decision the server's send makes (`quietRepeatOf`), so
  // a step that lands on a later business day than the undone one goes on to
  // the core here too, where its dedupe key makes whichever of this call and
  // the server's send is second the duplicate.
  if ((args.event === 'arrived' || args.event === 'departed') && args.eventAtMs !== undefined) {
    const session = await clockSessionDocOf(args);
    if (session !== undefined) {
      const { quietRepeatOf } = await import('../lib/arrivalNoticeWithdrawal.js');
      const told = await quietRepeatOf(args.event, session.id, session.data, args.eventAtMs).catch(() => null);
      if (told !== null) {
        const { householdNoticeNotSent } = await import('../notifications/householdNotice.js');
        return {
          ok: true,
          dispatchIds: [],
          suppressed: true,
          reason: 'already_notified',
          notice: await householdNoticeNotSent(args.familyId, 'already_notified'),
        };
      }
    }
  }
  return dispatchVisitNotificationCore(args, req.auth!.uid, req.auth?.token?.name);
}

export const dispatchVisitNotification = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN'] },
  wrapAdminCallable('dispatchVisitNotification', dispatchVisitNotificationHandler),
);
