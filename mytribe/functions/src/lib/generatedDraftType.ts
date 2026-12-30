/**
 * The type of a `generated_drafts` doc.
 *
 * The collection has two writers that never converged, so the type lives under
 * `communication_type` (the generator) or `communicationType` (migrated docs).
 * The value is compared exactly as stored: no trimming, no case folding, and a
 * value that is not a string matches nothing. `firestore.rules` compares it the
 * same way.
 *
 * A field that is present counts, whatever it holds. A draft whose two
 * spellings disagree has no type.
 */

type DraftData = Record<string, unknown>;

/** Every spelling of the type this draft carries, as stored. */
function storedTypes(draft: DraftData): unknown[] {
  return [draft['communication_type'], draft['communicationType']].filter((v) => v !== undefined);
}

/** True when the draft carries a type and every spelling of it is exactly `wanted`. */
export function draftTypeIsExactly(draft: DraftData, wanted: string): boolean {
  const types = storedTypes(draft);
  return types.length > 0 && types.every((v) => v === wanted);
}

/** A Push draft: what `sendHouseholdPush` sends. */
export function isPushDraft(draft: DraftData): boolean {
  return draftTypeIsExactly(draft, 'push');
}

/** The two message types `sendGeneratedDraft` sends, and the channel each goes out on. */
export type DraftMessageChannel = 'email' | 'sms';

/** The channel an Email or Text draft goes out on, or null for every other type. */
export function draftMessageChannel(draft: DraftData): DraftMessageChannel | null {
  if (draftTypeIsExactly(draft, 'email')) return 'email';
  if (draftTypeIsExactly(draft, 'sms')) return 'sms';
  return null;
}

function text(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

/** A type either spelling carries. Looser than `draftTypeIsExactly` on purpose: see `draftWentOut`. */
function carriesType(draft: DraftData, wanted: readonly string[]): boolean {
  return storedTypes(draft).some((v) => typeof v === 'string' && wanted.includes(v));
}

/**
 * #2428: where an Email or Text draft stands.
 *
 *   unsent    nobody has approved it. It can be sent.
 *   sending   `sendGeneratedDraft` holds it (`sendClaimedAt`) and has not
 *             stamped an answer. Either the send is in flight, or it got no
 *             answer (`sendUnconfirmedAt`, or a claim left by a call that
 *             died), so the provider may have taken the message.
 *   approved  approved with no stamp. Every client before #2428 approved a
 *             draft with its own write and sent it straight afterwards, so this
 *             is a message that went out the old way.
 *   sent      `sendGeneratedDraft` stamped `sentAt`: the provider took it.
 *
 * Only `unsent` is ever sent. The other three are the same answer to "may this
 * go out": no. There is nothing on the provider's side that would catch a
 * second copy, so a draft that might have gone is never tried again.
 */
export type DraftSendState = 'unsent' | 'sending' | 'approved' | 'sent';

export function draftSendState(draft: DraftData): DraftSendState {
  if (text(draft['sentAt']) !== '') return 'sent';
  if (text(draft['status']).toLowerCase() !== 'approved') return 'unsent';
  return text(draft['sendClaimedAt']) !== '' ? 'sending' : 'approved';
}

/** How long a claim reads as "being sent right now". A provider call is seconds. */
export const DRAFT_SEND_LEASE_MS = 120_000;
/**
 * #2452: `draftSendState`, with `sending` told apart by the stamps on the
 * draft, so "sent" is never said about a send nobody can vouch for.
 *
 *   in_flight    claimed under `DRAFT_SEND_LEASE_MS` ago and not marked: the
 *                send is running right now.
 *   unconfirmed  the send got no answer (`sendUnconfirmedAt`), or the claim was
 *                left by a call that died (its lease has passed, or its time
 *                cannot be read). The provider may have the message. It is
 *                not sent again from this draft.
 *
 * `sendGeneratedDraft` refuses by this, and `deleteGeneratedDraft` words its
 * refusal by it. The admin clients read the same stamps the same way.
 */
export type DraftSendStanding = 'unsent' | 'in_flight' | 'unconfirmed' | 'approved' | 'sent';

export function draftSendStanding(draft: DraftData, nowMs: number): DraftSendStanding {
  const state = draftSendState(draft);
  if (state !== 'sending') return state;
  if (text(draft['sendUnconfirmedAt']) !== '') return 'unconfirmed';
  const claimedMs = Date.parse(text(draft['sendClaimedAt']));
  return !Number.isNaN(claimedMs) && nowMs - claimedMs < DRAFT_SEND_LEASE_MS ? 'in_flight' : 'unconfirmed';
}

/** The standing of an Email or Text draft (either spelling), or null for every other type. */
export function messageDraftStanding(draft: DraftData, nowMs: number): DraftSendStanding | null {
  return carriesType(draft, ['email', 'sms']) ? draftSendStanding(draft, nowMs) : null;
}

/**
 * #2428: true when this draft is the record of something a household was sent,
 * or may have been. Such a draft is kept: `deleteGeneratedDraft` refuses it.
 *
 *   a KinTale          sent as a `kin_care_reports` doc (`publishedReportId`)
 *   an Email or Text   approved, which is when it goes out (`draftSendState`)
 *   a Push             on the household's notifications list or their phone
 *                      (`pushOutcome` `sent` or `listed`)
 *
 * A held Push, and one whose send never answered, reached nobody and stay
 * deletable. A type counts when EITHER spelling carries it: keeping a draft
 * that could have been deleted costs nothing, and deleting the record of a
 * message somebody received cannot be undone.
 */
export function draftWentOut(draft: DraftData): boolean {
  if (text(draft['publishedReportId']) !== '') return true;
  if (carriesType(draft, ['email', 'sms']) && draftSendState(draft) !== 'unsent') return true;
  const pushed = text(draft['pushOutcome']);
  return carriesType(draft, ['push']) && (pushed === 'sent' || pushed === 'listed');
}

/**
 * A KinTale draft as the rules define one for an Auntie (`isKinTaleDraftData`
 * in `firestore.rules`): the generator's spelling says exactly `visit_report`,
 * and the older spelling is absent or says the same.
 */
export function isKinTaleDraft(draft: DraftData): boolean {
  return draft['communication_type'] === 'visit_report' && draftTypeIsExactly(draft, 'visit_report');
}

/** How each kind of Communicate draft reads after "Deleted". Keys are the stored types. */
const DRAFT_KIND_WORDS: Readonly<Record<string, string>> = {
  visit_report: 'a KinTale draft',
  email: 'an email draft',
  sms: 'a text draft',
  push: 'a push draft',
  social_post: 'a social post draft',
  blog_post: 'a blog post draft',
  general: 'a general message draft',
};
/**
 * #2921: what kind of draft this is, in the Activity Log's words, and whether
 * it is a KinTale. A draft with no type at all is a KinTale, which is how every
 * client opens one. A type that is unknown, or two spellings that disagree, is
 * only "a message draft": the log never names a kind it cannot vouch for.
 */
export function draftKind(draft: DraftData): { kinTale: boolean; words: string; type: string | null } {
  const types = storedTypes(draft).filter((v) => v !== null && text(v) !== '');
  if (types.length === 0) return { kinTale: true, words: DRAFT_KIND_WORDS['visit_report']!, type: null };
  const type = Object.keys(DRAFT_KIND_WORDS).find((t) => types.every((v) => v === t)) ?? null;
  return { kinTale: type === 'visit_report', words: type === null ? 'a message draft' : DRAFT_KIND_WORDS[type]!, type };
}
/**
 * #2443 ruling, 2026-11-20: WHO MADE A DRAFT. Every path that creates a
 * `generated_drafts` doc stamps the signed-in caller's uid here, on the server:
 * the generator (`auntieos-admin/web/functions/generate.js`) and the
 * out-of-band `writeDraft` endpoint beside it. No client creates one, and the
 * rules refuse a create that names anybody but the caller.
 *
 * An Auntie works only the KinTale drafts she made: she reads, lists and sends
 * a draft only when this field is exactly her uid. A draft with no stamp was
 * made before the stamp existed, by the owner (the generator has only ever
 * admitted the owner), so it is the owner's. Compared exactly as stored, like
 * the type.
 */
export const DRAFT_CREATOR_FIELD = 'createdBy';

/** True when the draft carries a creator stamp that is exactly `uid`. */
export function draftMadeBy(draft: DraftData, uid: string): boolean {
  return uid !== '' && draft[DRAFT_CREATOR_FIELD] === uid;
}
