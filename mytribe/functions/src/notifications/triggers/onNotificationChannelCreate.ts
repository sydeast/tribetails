import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { FieldValue } from 'firebase-admin/firestore';
import { wrapTrigger } from '../../lib/wrapTrigger';
import { logEvent } from '../../lib/logger';
import { failReasonOf } from '../../lib/pushFailure';
import { getNotificationDef } from '../catalog';
import { enrichTemplateData } from '../enrichTemplateData';

/**
 * #2252: true on the office's (and an Auntie's) copy of a notice, set here from
 * the copy's stream, never by an emitter. A template that reaches both sides
 * branches on it with `{{#if officeCopy}}`.
 */
export const OFFICE_COPY_TOKEN = 'officeCopy';
import { channelSenders } from '../senders';
import type { AudienceStream, Channel } from '../types';
import { writeAuditEntry } from '../../lib/writeAuditEntry';
import { AUDIT_EVENTS } from '../../lib/auditEvents';

const CHANNELS: ReadonlySet<Channel> = new Set(['email', 'sms', 'push']);

function isAudienceStream(v: unknown): v is AudienceStream {
  return v === 'kinfolk' || v === 'business' || v === 'staff';
}

/**
 * Processes a single channel subdoc. Looks up the parent WORK ORDER, resolves
 * the catalog def, and calls the channel sender. On success/failure, stamps
 * status + providerMessageId / error on the subdoc. Failures throw, which the
 * wrapTrigger wrap captures to Sentry and Cloud Functions retries.
 *
 * THE SUBDOCS MOVED (operator ruling R5, 2026-08-03). They used to hang off the
 * notification itself, at `notifications/{id}/channels/{channel}`, so an inbox
 * document carried a subcollection of per-channel `status` / `providerMessageId`
 * / `sentAt` / `errorMessage` / `attempts`. All of that is delivery plumbing, and
 * it now lives under the work order at
 * `notificationDispatch/{id}/channels/{channel}`. The parent doc carries `key`,
 * `recipientUid` and the merge `data` itself, so this handler still needs
 * exactly one parent read and never has to reach across into `notifications/`.
 *
 * The audit write below is UNCHANGED and was already correct: NOTIFICATION_RECEIVED
 * has always gone to the hash-chained `activity_log`, targeting the notification
 * id. That was the half of this that was already wired to the right home.
 *
 * Exported separately from the CloudFunction wrapper so it is unit-testable
 * without a real Firestore CloudEvent (matches the `...Handler` convention used
 * by the other notification triggers).
 */
export async function onNotificationChannelCreateHandler(event: any): Promise<void> {
    const snap = event.data;
    if (!snap) return;
    const channel = event.params.channel as Channel;
    if (!CHANNELS.has(channel)) {
      throw new Error(`onNotificationChannelCreate: invalid channel '${channel}'`);
    }
    const subData = snap.data() as { status?: string } | undefined;
    if (!subData || subData.status !== 'pending') return;

    const parentRef = snap.ref.parent.parent;
    if (!parentRef) {
      throw new Error('onNotificationChannelCreate: channel subdoc has no parent dispatch ref');
    }
    const parentSnap = await parentRef.get();
    const parent = parentSnap.data() as
      | {
          key?: string;
          recipientUid?: string;
          data?: Record<string, unknown>;
          notificationId?: string;
          stream?: unknown;
          targetType?: unknown;
          targetId?: unknown;
        }
      | undefined;
    if (!parent || !parent.key || !parent.recipientUid) {
      throw new Error(`onNotificationChannelCreate: parent dispatch ${parentRef.path} missing key/recipientUid`);
    }
    // Id-matched by construction (dispatcher writes the work order under the
    // notification's own id), but read the explicit field first so a future
    // change to that convention surfaces here instead of silently auditing
    // against the wrong document id.
    const notificationId = parent.notificationId ?? parentRef.id;

    const def = getNotificationDef(parent.key);
    const sender = channelSenders[channel];
    // CENTRAL enrichment: emitters pass mostly IDs (kinfolkId/invoiceId/bookingId);
    // hydrate the standard entities into the full {{token}} context here, once at
    // the single fan-out choke point, so every channel + delivery mode benefits.
    // Emitter-provided values win; a missing entity degrades to blank (never throws).
    // #2487: the copy's own stream, so a household's copy of a key that also
    // reaches the office is worded for the household (its visit time as the
    // window the portal shows, #1863), the way its notifications list line is.
    const enriched = await enrichTemplateData(
      parent.key,
      parent.recipientUid,
      parent.data ?? {},
      [],
      parent.stream === 'kinfolk',
    );
    // #2259, #2100: what this notice opens, from the work order's own data and
    // target, never the enriched context. Loaded here, not at the top, so it
    // adds no module to the cold-start graph.
    const [{ noticeOpenTarget }, { noticeLink }] = await Promise.all([
      import('../noticeOpenTarget.js'),
      import('../noticeLink.js'),
    ]);
    const stream = isAudienceStream(parent.stream) ? parent.stream : undefined;
    const open = noticeOpenTarget({
      key: parent.key,
      ...(stream ? { stream } : {}),
      data: parent.data ?? {},
      targetType: parent.targetType,
      targetId: parent.targetId,
      notificationId: parent.notificationId,
    });
    // #2487: `{{link}}`, the address of the item this notice is about, for
    // this reader: MyTribe for a household's copy, auntieOS for the office's
    // and an Auntie's. An emitter's own `link` (the password reset) wins.
    // A work order written before the stream was stamped is read by the
    // catalog's audience, so a household is never handed an AuntieOS link.
    const link = noticeLink({
      key: parent.key,
      stream: stream ?? (def.audience === 'kinfolk' ? 'kinfolk' : 'business'),
      auntie: def.recipientResolver === 'auntieAssignedToKincare' && stream !== 'kinfolk',
      data: parent.data ?? {},
      targetType: parent.targetType,
      targetId: parent.targetId,
      open,
    });
    const supplied = enriched['link'];
    const linked = typeof supplied === 'string' && supplied.trim() !== '' ? enriched : { ...enriched, link };
    // #2252: `{{#if officeCopy}}` lets one template word a key that reaches the
    // household and the office for each reader. Set only on a copy stamped for
    // the office or an Auntie; a work order with no stream keeps the household
    // words, so a household is never handed the office's.
    const enrichedData = stream === 'business' || stream === 'staff' ? { ...linked, [OFFICE_COPY_TOKEN]: true } : linked;
    try {
      const result = await sender({
        def,
        recipientUid: parent.recipientUid,
        data: enrichedData,
        // #2280: a household's text message and push are kept short with a link.
        ...(isAudienceStream(parent.stream) ? { stream: parent.stream } : {}),
        // #2259, #2100: a tap on the push opens what the notice is about.
        // #2371, #2487: a household's text message links to that item, or to
        // the notice's own entry when its message was cut. An email carries
        // its link as `{{link}}` in the data above.
        ...(channel === 'push' || channel === 'sms' ? { open } : {}),
      });
      // Fail-soft skip (e.g. recipient has no email on file): a permanent,
      // undeliverable-on-this-channel condition that must NOT throw — throwing
      // would Sentry-capture + retry an unfixable case (MYTRIBE-FUNCTIONS-8).
      // Record it visibly (status 'skipped' + a warning log) so it is never
      // silently swallowed, then return without the delivery audit entry.
      if (result.skipped) {
        await snap.ref.set(
          {
            status: 'skipped',
            skipReason: result.skipReason ?? 'unknown',
            skippedAt: FieldValue.serverTimestamp(),
          },
          { merge: true },
        );
        logEvent({
          severity: 'warn',
          function: 'onNotificationChannelCreate',
          event: 'notification.channel.skipped',
          uid: parent.recipientUid,
          extra: { key: parent.key, channel, reason: result.skipReason ?? 'unknown' },
        });
        // #1905: the Activity Log says this channel did not go, and why.
        const { recordNoticeNotSent, noticeLineId, noticeStream } = await import('../noticeAudit.js');
        await recordNoticeNotSent({
          key: parent.key,
          outcome: 'no_address',
          recipientUid: parent.recipientUid,
          stream: noticeStream(parent.stream),
          channels: [channel],
          skipReason: result.skipReason ?? 'unknown',
          data: parent.data ?? {},
          notificationId,
          docId: noticeLineId('no_address', notificationId, channel),
        });
        return;
      }
      await snap.ref.set(
        {
          status: 'sent',
          providerMessageId: result.providerMessageId ?? null,
          sentAt: FieldValue.serverTimestamp(),
          // It DID send, but with the generic wording, because the template
          // document does not exist yet. Stamped so the admin surface can badge
          // the row and so "why did the household get that vague email" is
          // answerable from the record rather than from the logs. This is what
          // makes the fallback disclosed rather than silent; the sender has
          // already logged it at `error`.
          usedFallback: result.usedFallback === true,
          fallbackReason: result.fallbackReason ?? null,
        },
        { merge: true },
      );
      // Audit: per-channel delivery acknowledgement. NOTIFICATION_RECEIVED is
      // fired the moment the sender returns success, provider delivery
      // semantics differ per channel (SendGrid = accepted, Twilio = queued,
      // FCM = enqueued for device) but this is the earliest confirmation we
      // have without channel-specific webhooks.
      await writeAuditEntry({
        status: 'SUCCESS',
        event: AUDIT_EVENTS.NOTIFICATION_RECEIVED,
        severity: 'info',
        actorRole: 'SYSTEM',
        // Audit target is the notification doc itself; recipientUid kept in
        // payload so admin Activity Log "Target" column stays consistent
        // (collection + doc id) per writeAuditEntry canonical schema.
        targetUid: notificationId,
        targetCollection: 'notifications',
        // #1752: the notification's name, not its catalog key; the key and the
        // notification id stay in the payload and target.
        description: (await import('../../lib/activityWords.js')).notificationDeliveredWords(
          (await import('../notificationName.js')).notificationName(parent.key),
          channel,
          // #1905: who it was delivered to, by name or "the office".
          await (async () => {
            const { noticeFamilyId, noticeRecipientWords, noticeStream } = await import('../noticeAudit.js');
            return noticeRecipientWords(
              noticeStream(parent.stream),
              parent.recipientUid ?? '',
              noticeFamilyId(parent.data),
            );
          })(),
        ),
        payload: {
          notificationId,
          key: parent.key,
          channel,
          recipientUid: parent.recipientUid,
          providerMessageId: result.providerMessageId ?? null,
        },
      }).catch(() => {
        // Audit failures here are non-fatal, sender already succeeded; the
        // wrapTrigger Sentry hook records audit-write exceptions separately.
      });
    } catch (err) {
      // #2910: which refusal it was, so the log line says more than "failed".
      const failReason = failReasonOf(err);
      await snap.ref.set(
        {
          status: 'failed',
          ...(failReason !== '' ? { failReason } : {}),
          errorMessage: (err as Error)?.message ?? String(err),
          failedAt: FieldValue.serverTimestamp(),
          attempts: FieldValue.increment(1),
        },
        { merge: true },
      );
      // #1905: a send that threw is a line too, written once however often
      // the trigger retries. `recordNoticeNotSent` never throws.
      const { recordNoticeNotSent, noticeLineId, noticeStream } = await import('../noticeAudit.js');
      await recordNoticeNotSent({
        key: parent.key,
        outcome: 'failed',
        recipientUid: parent.recipientUid,
        stream: noticeStream(parent.stream),
        channels: [channel],
        ...(failReason !== '' ? { failReason } : {}),
        data: parent.data ?? {},
        notificationId,
        docId: noticeLineId('failed', notificationId, channel),
      });
      throw err;
    }
}

export const onNotificationChannelCreate = onDocumentCreated(
  {
    // Repointed from `notifications/{id}/channels/{channel}` (R5). The export
    // name is kept so Firebase updates this trigger in place rather than
    // standing up a second one alongside the old path; see the note in
    // onNotificationCreate.ts for why that window would be harmful.
    document: 'notificationDispatch/{id}/channels/{channel}',
    secrets: [
      'SENTRY_DSN',
      'SMTP2GO_API_KEY',
      'EMAIL_FROM',
      'TWILIO_ACCOUNT_SID',
      'TWILIO_AUTH_TOKEN',
      'TWILIO_FROM_NUMBER',
    ],
  },
  wrapTrigger('onNotificationChannelCreate', onNotificationChannelCreateHandler),
);
