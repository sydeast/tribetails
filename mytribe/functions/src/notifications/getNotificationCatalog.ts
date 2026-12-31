import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { NOTIFICATION_CATALOG, requiredOnStream } from './catalog';
import { gateViewFor, resolveOverrideForKey } from './prefs';
import type {
  Channel,
  MarketingCategory,
  BusinessNotificationOverride,
  NotificationDef,
} from './types';
import { db } from '../lib/firestoreAdmin';
import { wrapCallable } from '../lib/wrapCallable';
import { TRIBETAILS_CORS } from '../lib/cors';
import { refuseAuntie } from '../lib/staffGate';
import { fillBusinessPlaceholders, loadBusinessName } from '../lib/businessName';

/**
 * Returns the kinfolk-facing notification catalog at runtime, closes the
 * long-standing TODO(E5b) in MyTribe `src/commonMain/.../notifications/
 * NotificationCatalog.kt` where the client mirrored the catalog by hand
 * and silently drifted whenever a new kinfolk-facing key landed.
 *
 * Filter rules (audience revamp 2026-07):
 *   - `audiences.kinfolk === true`   (business/staff-only keys hidden)
 *   - alwaysEnabled keys ARE included, presented fully locked, so the
 *     household can see what it is currently set to receive (they were hidden
 *     before). "Locked" here means the HOUSEHOLD cannot change it, not that it
 *     is guaranteed: the operator can still switch the row off in the gate, at
 *     which point the filter below drops it from this payload entirely (#451).
 *   - gate reads use the KINFOLK stream-effective override view; a key whose
 *     kinfolk stream the operator disabled (or gated to zero channels) hides.
 *   - except a confirmation locked on for the kinfolk stream (`lockedOnStreams`,
 *     ruling on #2382, 2026-11-20): `gateViewFor` drops a stored off for the
 *     row and its email, so it always shows with email locked on, exactly as
 *     `resolveChannels` will send it. Text and push stay the household's.
 *
 * Projected shape mirrors `KINFOLK_CATEGORIES` + `NotificationKey` in the
 * client so the consumer can swap the static const for a dynamic fetch
 * with zero rendering changes.
 *
 * Auth: any signed-in caller. Catalog is non-sensitive product config ,
 * not a leak vector, but we still require auth to keep crawler/replay
 * traffic off the function.
 */

export interface CategoryDescriptor {
  id: string;
  title: string;
  description: string;
}

export const CATEGORY_DESCRIPTORS: Record<string, CategoryDescriptor> = {
  visit: {
    id: 'visit',
    title: 'KinCare Updates',
    description: 'Real-time status as your Auntie arrives, departs, or a KinCare session cannot go ahead.',
  },
  kintale: {
    id: 'kintale',
    title: 'KinTales',
    description: 'Daily stories, photos, and notes from your Auntie.',
  },
  invoice: {
    id: 'invoice',
    title: 'Invoices & Payments',
    description: 'Invoice updates, reminders, and payment confirmations.',
  },
  schedule: {
    id: 'schedule',
    title: 'Upcoming Care',
    description: 'Reminders for KinCare sessions coming up on your calendar.',
  },
  home: {
    id: 'home',
    title: 'Home & Kin',
    description: "Notices when your home information or your Kin's details change.",
  },
  account: {
    id: 'account',
    title: 'Account',
    description: 'Account changes, security notices, and recovery messages.',
  },
  ratings: {
    id: 'ratings',
    title: 'Ratings & Feedback',
    description: 'Requests for feedback after KinCare.',
  },
  marketing: {
    id: 'marketing',
    title: 'Newsletters & Community',
    description: 'Opt-in announcements, surveys, and promotions. Disable any anytime.',
  },
  security: {
    id: 'security',
    title: 'Security',
    description: 'Alerts about your account security.',
  },
  messages: {
    id: 'messages',
    title: 'Messages',
    // #386: this bucket now also carries `broadcast.message`, the announcement
    // the office sends to a group of households at once, so the sentence names
    // both kinds of message rather than only the 1:1 thread.
    description: 'Messages and announcements from {business}.',
  },
};

export interface NotificationKeyDto {
  key: string;
  /** Default title, client should overlay locale if/when localisation lands. */
  title: string;
  /** Operator-voice text. Households read `householdDescription` instead (#1359). */
  description: string;
  /** What the household reads under the title: addressed to them, never the operator. */
  householdDescription: string;
  /** The title the household reads: addressed to them. `title` stays the operator's (#1372). */
  householdTitle: string;
  allowedChannels: Channel[];
  required: Channel[];
  /**
   * Run-4 #13: channels the admin has LOCKED. The kinfolk can see these but must not
   * change them (render read-only); the dispatcher enforces the lock server-side too,
   * so a stale client that ignores this still can't override. `lockedEnabled` locks
   * every allowed channel. Catalog-required channels are here for the same reason:
   * `resolveChannels` ignores the household's preference for them.
   *
   * NOT alwaysEnabled keys (#491). That flag is advisory — `resolveChannels` has no
   * check for it (ruling #7), so the household's preference IS honored on those
   * channels, and rendering them read-only told a household they could not change
   * something they can. They carry a "meant to stay on" marker instead, which is
   * what the flag actually means.
   */
  lockedChannels: Channel[];
  /**
   * What `resolveChannels` will produce for each channel in `lockedChannels` (#491).
   *
   * Locked does not mean on. A channel locked by `lockedEnabled` that the operator
   * never gave a value to resolves to the catalog default — on for email and for a
   * required channel, OFF for sms and push — so a client that rendered every locked
   * channel as on was showing a household an sms switch pinned on while the
   * dispatcher sent nothing. The value travels with the lock so no client has to
   * re-derive it, which is how the four of them drifted apart in the first place.
   */
  lockedChannelValues: Partial<Record<Channel, boolean>>;
  marketingCategory: MarketingCategory | null;
  /** Operator-authored reason shown on locked/required rows (trimmed), null when unset. */
  lockReason: string | null;
}

export interface CategoryDto {
  id: string;
  title: string;
  description: string;
  keys: NotificationKeyDto[];
}

export interface GetNotificationCatalogResult {
  categories: CategoryDto[];
  /** Catalog version stamp, bump when shape changes; client can warn on mismatch. */
  schemaVersion: 1;
}

function titleCaseFromKey(key: string): string {
  // Default human title from dotted key when not specified elsewhere.
  // 'kincare.auntie.on_my_way' → 'On My Way'. Last segment, underscores → spaces.
  const tail = key.split('.').pop() ?? key;
  return tail
    .split('_')
    .map((s) => (s.length ? s[0].toUpperCase() + s.slice(1) : s))
    .join(' ');
}

/**
 * Audience revamp 2026-07: which of the gate-surviving channels render locked
 * (read-only) for the kinfolk.
 *   alwaysEnabled            → every surviving channel (the HOUSEHOLD cannot
 *                              silence the key; the operator still can, and a
 *                              row they silenced never reaches this function)
 *   effective lockedEnabled  → every surviving channel (operator pinned the row)
 *   otherwise                → operator per-channel locks UNION catalog-required
 *                              channels (required forces the channel on in
 *                              resolveChannels unless the operator disabled it,
 *                              and a disabled channel never survives the gate,
 *                              so a surviving required channel is user-immutable).
 * `effectiveOverride` must already be the kinfolk stream-effective view.
 */
export function lockedChannelsFor(
  def: NotificationDef,
  effectiveOverride: BusinessNotificationOverride | null,
  survivingChannels: Channel[],
): Channel[] {
  if (effectiveOverride?.lockedEnabled) return [...survivingChannels];
  return survivingChannels.filter(
    (ch) => effectiveOverride?.locked?.[ch] === true || requiredOnStream(def, ch, 'kinfolk'),
  );
}
/**
 * The value `resolveChannels` will produce for a LOCKED channel — the one a
 * client must render, since the household's own preference does not enter into
 * it (#491).
 *
 * This is `resolveChannels`'s locked branch, and it is deliberately the same
 * expression: the operator's explicit channel value when they gave one, else
 * the catalog default, which is on for a required channel and for email and off
 * for everything else. An explicit OFF never reaches here — such a channel is
 * dropped from the catalog entirely — so in practice this answers the case the
 * clients all got wrong: locked, never given a value, not required, not email,
 * which resolves OFF while every one of them drew it on.
 *
 * `effectiveOverride` must already be the kinfolk stream-effective view.
 */
export function lockedChannelValueFor(
  def: NotificationDef,
  effectiveOverride: BusinessNotificationOverride | null,
  channel: Channel,
): boolean {
  return (
    effectiveOverride?.channels?.[channel] ??
    (requiredOnStream(def, channel, 'kinfolk') || channel === 'email')
  );
}

export async function getNotificationCatalogHandler(
  req: CallableRequest<unknown>,
): Promise<GetNotificationCatalogResult> {
  refuseAuntie(req.auth, 'getNotificationCatalog'); // docket Q1: an Auntie never uses the portal
  if (!req.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Sign-in required to read notification catalog.');
  }

  // #6: apply the admin's business-side overrides so a kinfolk only sees the notification
  // types + channels the business ENABLED. Missing doc = catalog defaults (fail-open; the
  // dispatcher still enforces the matrix at send time). A type the admin disabled, or one
  // whose channels the admin all disabled, is hidden from the kinfolk entirely.
  const overridesSnap = await db().collection('businessSettings').doc('notifications').get();
  // #1381: household copy names the business from settings; the catalog strings hold `{business}` placeholders.
  const businessName = await loadBusinessName('getNotificationCatalog');
  const byKey = (overridesSnap.data()?.byKey ?? {}) as Record<string, BusinessNotificationOverride>;

  // Group filtered entries by category, preserving catalog declaration order.
  const grouped = new Map<string, NotificationKeyDto[]>();
  for (const def of Object.values(NOTIFICATION_CATALOG)) {
    // Audience revamp 2026-07: surface every key whose audiences include the
    // kinfolk stream (was kinfolkFacing); alwaysEnabled keys are no longer
    // skipped, they render fully locked via lockedChannelsFor below.
    if (!def.audiences.kinfolk) continue;
    // All gate reads use the KINFOLK stream-effective override view, with the
    // confirmation lock applied (#2382): a locked confirmation is never hidden
    // and never loses email here, because the send ignores that stored off too.
    // #2483: read the stored row the way the send does (`loadBusinessOverride`),
    // so a setting left under a retired key shapes this screen as it shapes the send.
    const stored = resolveOverrideForKey(byKey, def.key);
    const ov = gateViewFor(def, stored, 'kinfolk');
    if (ov && ov.enabled === false) continue; // admin disabled this type for the kinfolk stream
    // Required for the household's copy: the catalog's `required`, plus email
    // on a confirmation locked on for Kinfolk (#2382, `requiredOnStream`).
    const required: Channel[] = (['email', 'sms', 'push'] as Channel[]).filter((c) =>
      requiredOnStream(def, c, 'kinfolk'),
    );
    // Drop any channel the admin disabled (explicit false in the override). #7
    // (2026-06-08): required channels are no longer force-kept — the operator may
    // turn off even a required channel business-wide, and that propagates here.
    const allowedChannels: Channel[] = def.allowedChannels.filter(
      (ch) => !(ov?.channels && ov.channels[ch] === false),
    );
    if (allowedChannels.length === 0) continue; // nothing left to choose -> hide it
    // Run-4 #13 + audience revamp 2026-07: surface everything the kinfolk must
    // render read-only (admin locks, alwaysEnabled keys, required channels).
    const lockedChannels: Channel[] = lockedChannelsFor(def, ov, allowedChannels);
    // The lock and its value travel together: locked says the household does not
    // decide this channel, and the value says what was decided (#491).
    const lockedChannelValues: Partial<Record<Channel, boolean>> = {};
    for (const ch of lockedChannels) lockedChannelValues[ch] = lockedChannelValueFor(def, ov, ch);
    // lockReason is flat (per-notification, never per-stream); trim, empty -> null.
    const rawLockReason = stored?.lockReason;
    const lockReason =
      typeof rawLockReason === 'string' && rawLockReason.trim() !== ''
        ? rawLockReason.trim()
        : null;
    const dto: NotificationKeyDto = {
      key: def.key,
      title: def.label || titleCaseFromKey(def.key),
      description: def.description,
      // Fall back to the operator text only for a row with no household copy;
      // the catalog test fails the build before that can ship.
      householdDescription: fillBusinessPlaceholders(def.householdDescription ?? def.description, businessName),
      householdTitle: fillBusinessPlaceholders(
        def.householdTitle ?? (def.label || titleCaseFromKey(def.key)),
        businessName,
      ),
      allowedChannels,
      required,
      lockedChannels,
      lockedChannelValues,
      marketingCategory: def.marketingCategory ?? null,
      lockReason,
    };
    if (!grouped.has(def.category)) grouped.set(def.category, []);
    grouped.get(def.category)!.push(dto);
  }

  const categories: CategoryDto[] = [];
  for (const [catId, keys] of grouped.entries()) {
    const descriptor = CATEGORY_DESCRIPTORS[catId] ?? {
      id: catId,
      title: catId,
      description: '',
    };
    categories.push({
      ...descriptor,
      description: fillBusinessPlaceholders(descriptor.description, businessName),
      keys,
    });
  }

  return { categories, schemaVersion: 1 };
}

export const getNotificationCatalog = onCall(
  {
    region: 'us-central1',
    cors: TRIBETAILS_CORS,
    secrets: ['SENTRY_DSN'],
  },
  wrapCallable('getNotificationCatalog', getNotificationCatalogHandler),
);
