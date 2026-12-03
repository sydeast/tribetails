import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { businessLabel, loadBusinessName } from '../lib/businessName';
import { z, ZodError } from 'zod';
import { db } from '../lib/firestoreAdmin';
import { logEvent } from '../lib/logger';
import { initSentry } from '../lib/sentry';
import { wrapAdminCallable } from '../lib/wrapAdminCallable';
import { writeAuditEntry } from '../lib/writeAuditEntry';
import { AUDIT_EVENTS } from '../lib/auditEvents';
import { TRIBETAILS_CORS } from '../lib/cors';
import { sendTemplatedEmail } from '../lib/email';
import { getTwilio, getTwilioFromNumber } from '../lib/twilio';
import { providerFailureFields, providerFailureMessage } from '../lib/providerFailure';
import { isValidPhone } from '../lib/phoneNormalize';
import { isOwner, isOwnerClaim } from '../lib/staffGate';
import {
  SendTrainsVoicesArg,
  nameWordsOfRecipient,
  recipientIsOnRoster,
  trainsVoicesForSend,
  type WritingVoice,
} from '../lib/voiceTraining';
import {
  isHardBounced,
  normalizeRecipient,
  redactRecipient,
  suppressionDocId,
  RECIPIENT_HARD_BOUNCED,
} from '../lib/suppressions';
import { zeroCounters } from '../lib/engagement';
import {
  MIRROR_SKIPPED,
  findExistingThread,
  writeOutboundMirror,
  type MirrorSkippedReason,
} from '../lib/smsChannelMirror';

/**
 * Stage 2 step 5 (Communicate external send). Admin sends a one-off email or
 * SMS to an arbitrary recipient straight from the AuntieOS Communicate surface.
 * This is the server-bound vertical-slice backend: validation + consent gate +
 * audit + provider send, fail-loud throughout.
 *
 * Reuses the existing provider wrappers verbatim (no new SDK plumbing):
 *   - email: src/lib/email.ts `sendTemplatedEmail` (subject/body are passed
 *     as literal templates with an empty data map, so no Handlebars interpolation
 *     happens on admin-authored copy; needs SMTP2GO_API_KEY + EMAIL_FROM)
 *   - sms:   src/lib/twilio.ts `getTwilio` + `getTwilioFromNumber`
 *            (needs TWILIO_ACCOUNT_SID + TWILIO_AUTH_TOKEN + TWILIO_FROM_NUMBER)
 *
 * Compliance:
 *   - Before sending we check `message_suppressions/{normalizedRecipient}` for an
 *     opt-out. If present we throw failed-precondition 'recipient_opted_out' and
 *     send nothing (CAN-SPAM / CASL honor-the-opt-out).
 *   - An email address smtp2go reported as a HARD BOUNCE (#1077, reason
 *     `hard_bounce`) is refused with 'recipient_hard_bounced', even for a
 *     transactional reply. See lib/suppressions.ts.
 *   - Every email body gets an unsubscribe footer appended.
 *   - Every send is recorded in `external_messages` AND writeAuditEntry
 *     EXTERNAL_MESSAGE_SENT, with the recipient REDACTED (masked local-part /
 *     middle digits) so the activity_log never holds a plaintext one-off contact.
 *   - #2489: the `external_messages` row keeps the words the office typed
 *     (`body`, `wordsFrom: 'office'`) so Ask Auntie's voice can learn from them.
 *     The words go on that admin-only row alone, never in the audit entry.
 *
 * On provider failure we throw 'unavailable' with the provider error surfaced
 * (fail loud), never a silent success. The message names the provider and
 * carries its HTTP status and error code when the error has them (#1524, see
 * lib/providerFailure.ts); `details` carries the same as `providerStatus` /
 * `providerCode`.
 *
 * `mirrorToChannel` (opt-in, sms only) additionally mirrors the send into
 * `sms_messages` with `direction: 'outbound'`, so an Inbox Channels thread reads
 * as a conversation rather than one-sided. It is OFF by default, so the one-off
 * sends from ExternalSendPanel (people who are not kinfolk) never enter that
 * list. The redaction posture above is UNCHANGED by it: the audit entry and the
 * `external_messages` record still store only the masked recipient, and the
 * mirror is refused unless the number is already a known channel counterpart.
 * The full reasoning is in `src/lib/smsChannelMirror.ts` and is load-bearing.
 */

// Plain functional unsubscribe footer. No marketing copy (operator authors all
// customer-facing words elsewhere); this is the legally-required functional line
// only. Appended to every outbound email body.
// #1381: names the business from settings, "your Auntie" when unset.
export function unsubscribeFooter(businessName: string): string {
  return `\n\n---\nTo stop receiving these messages, reply STOP or contact ${businessLabel(businessName)} to be removed from this list.`;
}

export const Args = z
  .object({
    channel: z.enum(['email', 'sms']),
    to: z.string().min(1).max(320),
    subject: z.string().min(1).max(500).optional(),
    body: z.string().min(1).max(5000),
    transactional: z.boolean().default(false),
    /**
     * Opt-in: also record this send in `sms_messages` as an outbound row, so the
     * Inbox Channels thread shows the reply. Defaults FALSE, which is what keeps
     * ExternalSendPanel's non-kinfolk one-offs out of that list. Asking for it is
     * a request, not an instruction: the server still refuses unless the number
     * already has a row in that collection. See lib/smsChannelMirror.ts.
     */
    mirrorToChannel: z.boolean().default(false),
    /**
     * #2725 ruling: which writing voice this message teaches, Auntie, LAINA,
     * both, or none (an empty list). Only the owner's choice is kept. Left out
     * (or not the owner's), ruling 2026-12-03: a send to a household on the
     * roster teaches Auntie, and a send to someone outside the tribe teaches
     * nothing. See `trainsVoicesForSend` in lib/voiceTraining.ts.
     */
    trainsVoices: SendTrainsVoicesArg,
  })
  .superRefine((val, ctx) => {
    // Refuse rather than silently ignore. `emails` is a different collection with
    // a different schema, and quietly dropping the flag would tell the operator's
    // banner a reply was mirrored when nothing was written.
    if (val.mirrorToChannel && val.channel !== 'sms') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['mirrorToChannel'],
        message: 'mirrorToChannel is supported on the sms channel only',
      });
    }
    if (val.channel === 'email') {
      // RFC-ish email shape check; deliberately conservative (one @, dotted host).
      const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.to.trim());
      if (!emailOk) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['to'], message: 'invalid email address' });
      }
      if (!val.subject || val.subject.trim().length === 0) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['subject'], message: 'subject required for email' });
      }
    } else {
      // SMS: require an E.164-ish phone. isValidPhone never throws.
      if (!isValidPhone(val.to.trim())) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['to'], message: 'invalid phone number (E.164 expected)' });
      }
    }
  });

export type ParsedArgs = z.infer<typeof Args>;

// The recipient key helpers moved to lib/suppressions.ts (#1077) so the smtp2go
// webhook can key a hard bounce exactly as the send paths read it without
// importing this module's callable registrations. Re-exported for existing
// importers.
export { normalizeRecipient, suppressionDocId, redactRecipient };

/** What a send that reached the provider is known by. */
export interface ProviderSend {
  providerMessageId: string;
  /** The recipient as the provider was given it. Never stored or logged. */
  normalized: string;
  recipientRedacted: string;
}

/**
 * The consent gate and the provider send, with nothing recorded yet.
 *
 * Returning means the provider took the message.
 *
 * A THROW DOES NOT ALWAYS MEAN NOTHING WENT OUT. A refusal made here (a
 * recipient that cannot be normalized, a hard bounce, an opt-out) and the
 * provider saying no both happen before or instead of the send. A timeout or a
 * dropped connection is thrown as `unavailable` too, and that can follow a
 * request the provider accepted. A caller holding a claim on something, as
 * `admin/sendGeneratedDraft.ts` does on a draft, lets go of it only when
 * `nothingWentOut` there says so, never on a throw alone.
 */
export async function sendThroughProvider(args: ParsedArgs): Promise<ProviderSend> {
  let normalized: string;
  try {
    normalized = normalizeRecipient(args.channel, args.to);
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message);
  }
  const recipientRedacted = redactRecipient(args.channel, normalized);

  // Consent gate: refuse to send to a suppressed recipient. Skipped for a
  // transactional 1:1 reply (Inbox/Messaging): the recipient is an active
  // conversation, not marketing outreach, so the marketing opt-out does not
  // apply. Twilio still enforces a hard carrier-level STOP regardless.
  //
  // #1077: a HARD BOUNCE is refused even for a transactional reply. It is not a
  // preference the recipient expressed; the address does not exist, and every
  // further send bounces again and costs sender reputation.
  const suppressionSnap = await db().collection('message_suppressions').doc(suppressionDocId(normalized)).get();
  if (suppressionSnap.exists) {
    if (args.channel === 'email' && isHardBounced(suppressionSnap.data())) {
      throw new HttpsError('failed-precondition', RECIPIENT_HARD_BOUNCED);
    }
    if (!args.transactional) {
      throw new HttpsError('failed-precondition', 'recipient_opted_out');
    }
  }

  // Send via the existing provider wrapper. Fail loud on provider error.
  let providerMessageId: string;
  try {
    if (args.channel === 'email') {
      // The unsubscribe footer is the marketing/bulk-list functional line. A
      // transactional 1:1 reply is not bulk outreach, so it must not carry it.
      const emailBody = args.transactional ? args.body : `${args.body}${unsubscribeFooter(await loadBusinessName('sendExternalMessage'))}`;
      providerMessageId = await sendTemplatedEmail({
        to: args.to.trim(),
        // subject is guaranteed present for email by validation.
        subjectTemplate: args.subject as string,
        bodyTemplate: emailBody,
        // Empty data map: admin copy is literal, no interpolation expected.
        data: {},
      });
    } else {
      const statusCallback = process.env.TWILIO_STATUS_CALLBACK_URL;
      const twilio = await getTwilio();
      const message = await twilio.messages.create({
        from: getTwilioFromNumber(),
        to: normalized,
        body: args.body,
        // Engagement: Twilio POSTs delivery status to twilioStatusCallback when this
        // URL is set (operator config, post-deploy). Omitted when unset.
        ...(statusCallback ? { statusCallback } : {}),
      });
      providerMessageId = message.sid;
    }
  } catch (err) {
    // #1524: the message carries the provider's HTTP status and code when the
    // error has them (`Twilio send failed (HTTP 503, code 20500): ...`), because
    // wrapCallable logs the message alone and the real-services classifier
    // reads that line to tell an outage from a refused request. The provider's
    // text can quote the recipient (Twilio 21211 does); it is masked here so
    // the error and the log line stay as redacted as everything else.
    const provider = args.channel === 'email' ? 'smtp2go' : 'Twilio';
    const scrub = { plain: normalized, masked: recipientRedacted };
    throw new HttpsError('unavailable', providerFailureMessage(provider, err, scrub), {
      channel: args.channel,
      recipientRedacted,
      ...providerFailureFields(err),
    });
  }

  return { providerMessageId, normalized, recipientRedacted };
}

/**
 * #2489 ruling, 2026-12-01: where the words on an `external_messages` row came
 * from. `office` is a message the owner or an Auntie typed and sent herself
 * (Send outside the tribe, an Inbox reply), and the row keeps its words in
 * `body`, so Ask Auntie's voice can learn from it
 * (`auntieos-admin/web/functions/ownWriting.js`, which reads this literal).
 * `draft` is a Communicate draft Ask Auntie wrote (`sendGeneratedDraft`): it is
 * generated copy, its words stay on the draft, and the row keeps none (a Text
 * draft goes out as the short line and a link, not the words).
 */
export const WORDS_FROM_OFFICE = 'office';
export const WORDS_FROM_DRAFT = 'draft';

/**
 * #2725: what a typed send keeps for the voice reader, beside its words: the
 * voices it teaches, and the words of the recipient's address that may be a
 * name, so the reader replaces that name in any case. Both stay on the
 * owner-only row, never in the audit entry, the log or the Recent list.
 */
export interface SendVoice {
  trainsVoices: WritingVoice[];
  nameWords: string[];
}

/**
 * The record of a send that already went out: the `external_messages` row and
 * the audit entry, both with the recipient redacted. `extra` rides on the audit
 * payload (a draft send names its draft there), so the words never go in it:
 * they are kept on the row alone, never in the audit entry or the log.
 */
export async function recordExternalSend(
  uid: string,
  args: ParsedArgs,
  sent: Pick<ProviderSend, 'providerMessageId' | 'recipientRedacted'>,
  mirror: { mirrored: boolean; mirrorSkippedReason: MirrorSkippedReason | null },
  extra: Record<string, unknown> = {},
  voice: SendVoice | null = null,
): Promise<void> {
  const { providerMessageId, recipientRedacted } = sent;
  const { mirrored, mirrorSkippedReason } = mirror;
  const now = Date.now();
  // #2068: a send to a household (a Communicate draft) names the household, so
  // Recent titles the row by its name rather than by the masked address.
  const kinfolkId = typeof extra.kinfolkId === 'string' && extra.kinfolkId.trim() !== '' ? extra.kinfolkId : null;
  const fromDraft = typeof extra.draftId === 'string' && extra.draftId.trim() !== '';
  // Record every send. Store redacted recipient in the audit-facing doc too so
  // a plaintext one-off contact never lands in long-lived logs.
  await db()
    .collection('external_messages')
    .add({
      channel: args.channel,
      transactional: args.transactional,
      recipientRedacted,
      ...(kinfolkId !== null ? { kinfolkId } : {}),
      subject: args.channel === 'email' ? args.subject : null,
      bodyLength: args.body.length,
      wordsFrom: fromDraft ? WORDS_FROM_DRAFT : WORDS_FROM_OFFICE,
      ...(fromDraft ? {} : { body: args.body }),
      ...(!fromDraft && voice !== null ? { trainsVoices: voice.trainsVoices, nameWords: voice.nameWords } : {}),
      // An Inbox text kept in `sms_messages` too; the voice reads it there, once.
      mirrored,
      providerMessageId,
      actorUid: uid,
      sentAtMs: now,
      // Engagement counters, bumped by the provider webhooks (matched on providerMessageId).
      counts: zeroCounters(),
      lastEvent: null,
      createdAt: FieldValue.serverTimestamp(),
    });

  await writeAuditEntry({
    status: 'SUCCESS',
    event: AUDIT_EVENTS.EXTERNAL_MESSAGE_SENT,
    severity: 'info',
    actorRole: 'AUNTIE',
    actorUid: uid,
    targetCollection: 'external_messages',
    description: `External ${args.channel} sent to ${recipientRedacted}`,
    // `mirrored` records that an outbound row was written, NOT who it went to.
    // The recipient stays redacted here exactly as before.
    payload: {
      channel: args.channel,
      recipientRedacted,
      providerMessageId,
      transactional: args.transactional,
      mirrored,
      ...extra,
    },
  }).catch((err) => {
    logEvent({
      severity: 'warn',
      function: 'sendExternalMessage',
      event: 'audit.write.failed',
      uid,
      errorMessage: (err as Error)?.message,
    });
  });

  logEvent({
    severity: 'info',
    function: 'sendExternalMessage',
    event: 'admin.external.message.sent',
    uid,
    extra: { channel: args.channel, recipientRedacted, providerMessageId, mirrored, mirrorSkippedReason },
  });
}

export async function sendExternalMessageHandler(req: CallableRequest<unknown>): Promise<{
  ok: true;
  channel: 'email' | 'sms';
  providerMessageId: string;
  recipientRedacted: string;
  mirrored: boolean;
  mirrorSkippedReason: MirrorSkippedReason | null;
}> {
  initSentry();
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign-in required.');

  let args: ParsedArgs;
  try {
    args = Args.parse(req.data);
  } catch (err) {
    if (err instanceof ZodError) {
      throw new HttpsError('invalid-argument', 'sendExternalMessage validation failed', {
        validationErrors: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    throw err;
  }

  const { providerMessageId, normalized, recipientRedacted } = await sendThroughProvider(args);
  // Ruling 2026-12-03: with no choice from the owner, the voice depends on who
  // the send went to. A household (the Inbox thread it joined names one, or the
  // roster holds this address) teaches Auntie; anyone else teaches nothing.
  // Worked out once, and only when it is needed.
  const callerIsOwner = isOwner(uid, isOwnerClaim(req.auth?.token), 'sendExternalMessage');
  let trainsVoices: WritingVoice[] | null = null;
  const voicesFor = async (threadKinfolkId: string | null): Promise<WritingVoice[]> =>
    (trainsVoices ??= await trainsVoicesForSend(
      args.trainsVoices,
      callerIsOwner,
      async () => threadKinfolkId !== null || recipientIsOnRoster(args.channel, normalized, args.to),
    ));

  // Mirror into the Channels thread, if asked AND if the server agrees the number
  // is already a known counterpart. This runs AFTER a successful provider send
  // and can never fail the call: the text really did go out, and reporting a
  // failure to an operator who has already sent it is how the same text gets sent
  // twice. Same reasoning the Inbox uses for its voicemail reply stamp.
  let mirrored = false;
  let mirrorSkippedReason: MirrorSkippedReason | null = MIRROR_SKIPPED.NOT_REQUESTED;
  // #2489: the household, when the server knows it (the thread the text joined).
  let household: string | null = null;
  if (args.mirrorToChannel && args.channel === 'sms') {
    try {
      const thread = await findExistingThread(normalized);
      if (!thread) {
        // No prior row, so the plaintext number is genuinely new and the
        // redaction posture applies. Write nothing and say why.
        mirrorSkippedReason = MIRROR_SKIPPED.NO_EXISTING_THREAD;
      } else if (!providerMessageId) {
        // Without a SID there is no idempotent key, and a retry would duplicate
        // the reply in the operator's own thread.
        mirrorSkippedReason = MIRROR_SKIPPED.WRITE_FAILED;
      } else {
        await writeOutboundMirror({
          counterpartNumber: normalized,
          body: args.body,
          providerMessageId,
          actorUid: uid,
          thread,
          nowIso: new Date().toISOString(),
          trainsVoices: await voicesFor(thread.kinfolkId),
        });
        mirrored = true;
        mirrorSkippedReason = null;
        household = thread.kinfolkId;
      }
    } catch (err) {
      mirrorSkippedReason = MIRROR_SKIPPED.WRITE_FAILED;
      logEvent({
        severity: 'warn',
        function: 'sendExternalMessage',
        event: 'channel.mirror.failed',
        uid,
        errorMessage: (err as Error)?.message,
        extra: { recipientRedacted, providerMessageId },
      });
    }
  }

  await recordExternalSend(
    uid,
    args,
    { providerMessageId, recipientRedacted },
    { mirrored, mirrorSkippedReason },
    household !== null ? { kinfolkId: household } : {},
    { trainsVoices: await voicesFor(household), nameWords: nameWordsOfRecipient(args.channel, args.to) },
  );

  return { ok: true, channel: args.channel, providerMessageId, recipientRedacted, mirrored, mirrorSkippedReason };
}

export const sendExternalMessage = onCall(
  {
    region: 'us-central1',
    cors: TRIBETAILS_CORS,
    secrets: [
      'SMTP2GO_API_KEY',
      'EMAIL_FROM',
      'TWILIO_ACCOUNT_SID',
      'TWILIO_AUTH_TOKEN',
      'TWILIO_FROM_NUMBER',
      'SENTRY_DSN',
    ],
  },
  wrapAdminCallable('sendExternalMessage', sendExternalMessageHandler),
);

/**
 * #2428: the one send of a Communicate Email or Text draft to its household.
 * The handler, its claim on the draft and the stamp that says the draft went
 * out live in `admin/sendGeneratedDraft.ts`, loaded here only when the call
 * arrives. It is exported from this module because it sends through the same
 * two providers and needs the same secrets.
 *
 * Owner-only: it is not on the Auntie list (`lib/auntieAccess.ts`).
 */
export const sendGeneratedDraft = onCall(
  {
    region: 'us-central1',
    cors: TRIBETAILS_CORS,
    secrets: [
      'SMTP2GO_API_KEY',
      'EMAIL_FROM',
      'TWILIO_ACCOUNT_SID',
      'TWILIO_AUTH_TOKEN',
      'TWILIO_FROM_NUMBER',
      'SENTRY_DSN',
    ],
  },
  wrapAdminCallable('sendGeneratedDraft', async (req: CallableRequest<unknown>) => {
    const { sendGeneratedDraftHandler } = await import('./sendGeneratedDraft.js');
    return sendGeneratedDraftHandler(req);
  }),
);

// ---------------------------------------------------------------------------
// suppressExternalRecipient: admin records an opt-out so future sends to this
// recipient are blocked at the source by sendExternalMessage's consent gate.
// ---------------------------------------------------------------------------

const SuppressArgs = z
  .object({
    channel: z.enum(['email', 'sms']),
    to: z.string().min(1).max(320),
  })
  .superRefine((val, ctx) => {
    if (val.channel === 'email') {
      const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val.to.trim());
      if (!emailOk) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['to'], message: 'invalid email address' });
      }
    } else if (!isValidPhone(val.to.trim())) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['to'], message: 'invalid phone number (E.164 expected)' });
    }
  });

export async function suppressExternalRecipientHandler(
  req: CallableRequest<unknown>,
): Promise<{ ok: true; channel: 'email' | 'sms'; recipientRedacted: string }> {
  initSentry();
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign-in required.');

  let args: z.infer<typeof SuppressArgs>;
  try {
    args = SuppressArgs.parse(req.data);
  } catch (err) {
    if (err instanceof ZodError) {
      throw new HttpsError('invalid-argument', 'suppressExternalRecipient validation failed', {
        validationErrors: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    throw err;
  }

  let normalized: string;
  try {
    normalized = normalizeRecipient(args.channel, args.to);
  } catch (err) {
    throw new HttpsError('invalid-argument', (err as Error).message);
  }
  const recipientRedacted = redactRecipient(args.channel, normalized);

  const now = Date.now();
  await db()
    .collection('message_suppressions')
    .doc(suppressionDocId(normalized))
    .set(
      {
        channel: args.channel,
        recipientRedacted,
        suppressedAtMs: now,
        actorUid: uid,
        createdAt: FieldValue.serverTimestamp(),
      },
      { merge: true },
    );

  await writeAuditEntry({
    status: 'SUCCESS',
    event: AUDIT_EVENTS.EXTERNAL_SUPPRESSION_ADDED,
    severity: 'info',
    actorRole: 'AUNTIE',
    actorUid: uid,
    targetCollection: 'message_suppressions',
    description: `External ${args.channel} suppression added for ${recipientRedacted}`,
    payload: { channel: args.channel, recipientRedacted },
  }).catch((err) => {
    logEvent({
      severity: 'warn',
      function: 'suppressExternalRecipient',
      event: 'audit.write.failed',
      uid,
      errorMessage: (err as Error)?.message,
    });
  });

  logEvent({
    severity: 'info',
    function: 'suppressExternalRecipient',
    event: 'admin.external.suppression.added',
    uid,
    extra: { channel: args.channel, recipientRedacted },
  });

  return { ok: true, channel: args.channel, recipientRedacted };
}

export const suppressExternalRecipient = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN'] },
  wrapAdminCallable('suppressExternalRecipient', suppressExternalRecipientHandler),
);
