import { call } from '../lib/fns';
import { adminApiFetch, NotSignedInError } from '../lib/adminApiFetch';
import type { WritingVoice } from '../lib/voices';

/**
 * Communicate PERSONALIZE (1:1 AI-drafted note) write surface: the flow
 * `Communicate.tsx`'s module doc lists as "not-yet-built" alongside the
 * broadcast compose this repo already shipped (`api/communicateWrite.ts`).
 * This module is that flow's api layer: generate a Auntie-voice draft for one
 * kinfolk, then send the (possibly hand-edited) result to them.
 *
 * ── BOTH ENDPOINTS ARE `onRequest`, NOT `onCall` ────────────────────────────
 * Every other callable this app reaches (`broadcastMessage`, `listRecentSends`,
 * ...) is a Firebase `onCall` in MyTribe/functions, routed through
 * `lib/fns.ts`'s `httpsCallable` wrapper. `generate` and `sendMessage` are
 * different: both are `exports.generate` / `exports.sendMessage` in
 * AuntieOS/web/functions/index.js, declared `onRequest({ ..., cors: false })`
 * (generate.js / index.js, confirmed by direct read 2026-07-17), NOT
 * `onCall`. The wasm bridge (`N8nClient.kt`) reaches them the same way this
 * module does: a bare `fetch` with a `Bearer <idToken>` header, not the
 * Functions SDK's `httpsCallable`.
 *
 *   generate       OWNER-only (Firebase ID token, `requireStaffToken` in
 *                  index.js), reads admin-only Firestore context (dossiers /
 *                  kin / the_411 / visit_logs), builds the Auntie Voice Bible
 *                  prompt, calls Claude, writes a `generated_drafts` doc, and
 *                  returns a byte-compatible `GenerateResponse`. Confirmed
 *                  DEPLOYED (2026-06-17 memory: "/api/generate DEPLOYED
 *                  always-on").
 *                  #944: "owner-only" is now a narrower thing than
 *                  "admin-only" was, and this endpoint is one of the six that
 *                  REFUSE a caretaker. The dossier read on the line above is
 *                  the reason: dossiers are admin-only by the operator's
 *                  ruling, and this endpoint puts their prose into the draft
 *                  it returns. See web/functions/staffAccess.js.
 * SENDING is different, and no longer goes through this file's fetch path at
 * all. It used to POST `/api/send-message`, an AuntieOS `onRequest` that was a
 * bare proxy to the n8n `auntie-send-message` webhook. n8n was retired, so that
 * route pointed at a host which no longer answers and every Personalize send in
 * prod failed. `sendPersonalizedMessage` now calls MyTribe's
 * `sendExternalMessage` (`onCall`, Twilio + smtp2go), which is what the
 * broadcast path beside it was already using.
 *
 * ── WHY generate STILL USES A BARE fetch ────────────────────────────────────
 * `lib/fns.ts`'s `call()` is `httpsCallable`-only; an `onRequest` endpoint has
 * no callable name to resolve and does not speak the callable wire protocol
 * (no automatic CORS preflight handling, no automatic ID-token attachment).
 * `generate` is still an `onRequest`, reached through this app's own
 * `firebase.json` rewrite (`/api/generate -> generateAuntieCopy`), so it keeps
 * the fetch. The send does not, which is why only one endpoint constant remains.
 */

const GENERATE_ENDPOINT = '/api/generate';

/** Every `communication_type` the backend's `ALLOWED_TYPES` accepts (generate.js line 25). */
export const GENERATE_COMMUNICATION_TYPES = [
  'sms',
  'email',
  'push',
  'visit_report',
  'social_post',
  'blog_post',
  'general',
] as const;
export type GenerateCommunicationType = (typeof GENERATE_COMMUNICATION_TYPES)[number];

/** One ticked care task: its label, and the Kin it was for (`''` for a once-a-visit task). */
export interface GenerateCareTask {
  text: string;
  kin_name: string;
}
export interface GenerateDraftArgs {
  communication_type: GenerateCommunicationType;
  /**
   * Display name of the household. The backend still resolves it with
   * `matchKinfolk` when no `kinfolk_id` is supplied; when one IS supplied this
   * is carried for the draft doc and the error copy only.
   */
  recipient: string;
  /**
   * The REAL `kinfolk` doc id, when the caller resolved one (the Personalize
   * typeahead always does). The backend looks the household up directly and
   * skips the fuzzy name scan entirely, so two households named Dana can no
   * longer collapse into whichever one `matchKinfolk` reached first.
   * Optional: the KinTale composer and the no-recipient types omit it.
   */
  kinfolk_id?: string;
  /**
   * #2079: the visit a KinTale recaps. With it the server writes from that
   * visit's own record (its Kin, its KinCare, its times) and from nothing else
   * about the household. Only a `visit_report` sends one.
   */
  session_id?: string;
  /**
   * #2052: the care tasks ticked in the composer. They live in the form until
   * the tale is saved, so the server cannot read them; a task not listed here
   * is one the draft may not claim was done.
   */
  care_tasks?: GenerateCareTask[];
  raw_notes: string;
  tone_hint?: string;
  max_length?: string;
  /** On regenerate: the previous draft's opening, so the model does not repeat it. */
  avoid_opening?: string;
  /**
   * Ask for a title alongside the body. Opt-in, not inferred from
   * `communication_type`: the second model call is only worth paying for when
   * the caller has somewhere to put the result. The KinTale composer sets it;
   * Communicate does not.
   */
  want_title?: boolean;
  /**
   * #2067: false keeps this draft out of `generated_drafts` (KinTales > Drafts,
   * Home). The KinTale composer sends false: its tale is its own draft, kept
   * only when the Auntie saves it. Left out, the row is written (Communicate).
   */
  keep_in_drafts?: boolean;
  /**
   * #2725: who writes the draft, Auntie (left out) or LAINA, the owner's
   * professional pen name.
   */
  voice?: WritingVoice;
}

/**
 * `generate`'s response, field-for-field (generate.js `runGenerate` /
 * index.js's `exports.generate` doc comment). `draft_id` is `null` when the
 * Firestore draft write failed (`draftWriteFailed: true`); the copy is still
 * returned and usable, callers must surface `draftWriteFailed` fail-loud
 * rather than silently treating a successful generation as a saved one.
 */
export interface GenerateDraftResult {
  generated_copy: string;
  /**
   * Blank unless `want_title` was set, and also blank when the title call
   * failed (the backend swallows that failure so a title problem never costs
   * the operator the body). Blank means "write your own", never an error.
   */
  generated_title: string;
  communication_type: string;
  kinfolk_name: string | null;
  kinfolk_id: string | null;
  draft_id: string | null;
  model: string | null;
  draftWriteFailed: boolean;
  warnings: string[];
  /** #2725: the voice that wrote it, as the generator says. */
  voice: WritingVoice;
}

/**
 * #2725: what Ask LAINA says when the generator answering is one that does not
 * write as LAINA yet (it answers as Auntie and names no voice). Her draft is
 * never shown under her name when Auntie wrote it.
 */
export const LAINA_NOT_READY_COPY = 'LAINA cannot write drafts yet. Ask Auntie for now.';

export class GenerateDraftError extends Error {}
/** What a failed generate says when the server sent nothing fit to show. */
export const GENERATE_FAILED_COPY = 'Auntie could not write a draft just now. Try again in a moment.';
const GENERATE_UNREACHABLE_COPY = 'Auntie could not be reached. Check the connection and try again.';
const GENERATE_DAILY_LIMIT_COPY = 'Auntie has written all she can for today. She can draft again tomorrow.';
/** The generator is the owner's alone (#944): it is refused to every other sign-in, and retrying will not change that. */
const GENERATE_OWNER_ONLY_COPY = 'Only the owner can ask Auntie for a draft.';
/**
 * #2052: the words a failed generate puts on screen.
 *
 * The generator now answers in plain sentences, and those are shown as sent.
 * This guards the other cases: a generator released before it learned to (it
 * answered with stored codes such as `generate_rate_limit_exceeded`, with the
 * provider's own error, and with a record id inside `No Kinfolk with id "..."`),
 * and a reply with no message at all. None of those is shown; each becomes one
 * plain line.
 */
export function plainGenerateError(error: string | null, code: string | null, status: number): string {
  if (code === 'generate_rate_limit_exceeded' || error === 'generate_rate_limit_exceeded' || status === 429) {
    return GENERATE_DAILY_LIMIT_COPY;
  }
  if (status === 403 || error === 'admin_required') return GENERATE_OWNER_ONLY_COPY;
  const text = (error ?? '').trim();
  if (text === '') return GENERATE_FAILED_COPY;
  // A stored code, never a sentence.
  if (/^[a-z0-9_]+$/i.test(text)) return GENERATE_FAILED_COPY;
  if (/^(Claude API error|Claude returned|No Kinfolk with id|Voice source file|communication_type must|raw_notes is required)/i.test(text)) {
    return GENERATE_FAILED_COPY;
  }
  return text;
}
export class SendMessageError extends Error {}

/** Parses a fetch Response body as JSON, or `null` on a non-JSON/empty body (never throws). */
async function parseJsonBody(response: Response): Promise<Record<string, unknown> | null> {
  const text = await response.text();
  if (text.trim() === '') return null;
  try {
    const parsed: unknown = JSON.parse(text);
    return parsed !== null && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function stringField(body: Record<string, unknown> | null, key: string): string | null {
  const v = body?.[key];
  return typeof v === 'string' ? v : null;
}

/**
 * Calls `POST /api/generate`. Requires the site's own `firebase.json` to
 * carry the `/api/generate -> generate` rewrite (see this module's header
 * doc); without it this 404s against `index.html` and the JSON parse below
 * returns `null`, which this function correctly reports as a failure rather
 * than a fabricated empty draft.
 *
 * Throws `GenerateDraftError` on any failure (no sign-in, network failure,
 * non-2xx response, or an `error` field on the response body). The message is
 * what the operator reads, so it is always a plain sentence: the generator's
 * own when it sent one, else `plainGenerateError`'s (#2052).
 */
export async function generateDraft(args: GenerateDraftArgs): Promise<GenerateDraftResult> {
  let response: Response;
  try {
    // Token handling, including the refresh-and-retry when the generator
    // rejects a stale one, lives in adminApiFetch; see its header for the 401
    // this closes. Marks 3 and 12 of the 2026-08-17 walk are the same defect.
    response = await adminApiFetch(GENERATE_ENDPOINT, 'generating a draft', {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
    });
  } catch (err) {
    if (err instanceof NotSignedInError) throw new GenerateDraftError(err.message);
    // The browser's own network error ("Failed to fetch") names nothing the
    // operator can act on.
    throw new GenerateDraftError(GENERATE_UNREACHABLE_COPY);
  }

  const body = await parseJsonBody(response);
  const errorField = stringField(body, 'error');
  if (response.status === 401) {
    // Survived the retry, so the account is the problem. "invalid_bearer_token"
    // was reported as "generator down", which sent the operator looking at the
    // wrong thing entirely.
    throw new GenerateDraftError(
      'The generator refused this sign-in, even after refreshing it. Sign out and back in; if it keeps refusing, the account may have been revoked.',
    );
  }
  if (!response.ok || errorField !== null) {
    throw new GenerateDraftError(
      plainGenerateError(errorField, stringField(body, 'error_code'), response.status),
    );
  }

  const generatedCopy = stringField(body, 'generated_copy');
  if (generatedCopy === null || generatedCopy === '') {
    throw new GenerateDraftError(GENERATE_FAILED_COPY);
  }

  // #2725: a draft asked of LAINA is hers only when the generator says so.
  const voice: WritingVoice = stringField(body, 'voice') === 'laina' ? 'laina' : 'auntie';
  if (args.voice === 'laina' && voice !== 'laina') {
    throw new GenerateDraftError(LAINA_NOT_READY_COPY);
  }

  const warningsRaw = body?.['warnings'];
  // #1610: one subject. A generator deployed before it learned to drop its own
  // "Subject:" line still sends one, so the body loses it here too and a blank
  // title takes its text.
  const split = splitSubjectLine(generatedCopy);
  const title = stringField(body, 'generated_title') ?? '';
  return {
    generated_copy: split.body,
    generated_title: title !== '' ? title : split.subject,
    communication_type: stringField(body, 'communication_type') ?? args.communication_type,
    kinfolk_name: stringField(body, 'kinfolk_name'),
    kinfolk_id: stringField(body, 'kinfolk_id'),
    draft_id: stringField(body, 'draft_id'),
    model: stringField(body, 'model'),
    draftWriteFailed: body?.['draftWriteFailed'] === true,
    warnings: Array.isArray(warningsRaw) ? warningsRaw.filter((w): w is string => typeof w === 'string') : [],
    voice,
  };
}

/**
 * Pulls a short "opening" out of a draft (its first sentence, or its first
 * `maxWords` words if no sentence-ending punctuation appears within them),
 * for the `avoid_opening` field on a regenerate call. Ports the INTENT of the
 * wasm `GenerateRequest.avoid_opening` doc ("the reader rejected this
 * opener; the generator must not reuse it") without needing wasm's own
 * extraction code, which does not exist in this repo to port from; this is a
 * new, small, independently-testable helper rather than a guess dressed up as
 * a port.
 *
 * Deliberately does NOT pass the whole draft: `generate.js`'s prompt appends
 * `Do NOT open with "${avoidOpening}"...`, and a multi-paragraph value there
 * would read as "don't write any of this again", not "vary the opener".
 */
export function draftOpening(text: string, maxWords = 8): string {
  const trimmed = text.trim();
  if (trimmed === '') return '';
  const sentenceMatch = /^[^.!?\n]+[.!?]/.exec(trimmed);
  if (sentenceMatch) return sentenceMatch[0].trim();
  const words = trimmed.split(/\s+/).slice(0, maxWords);
  return words.join(' ');
}

// ── send ─────────────────────────────────────────────────────────────────

export type PersonalizeChannel = 'email' | 'sms';

export interface SendPersonalizedArgs {
  channel: PersonalizeChannel;
  message_body: string;
  /** Required when channel is 'email'; the backend rejects a blank subject. */
  subject?: string;
  kinfolk_id?: string;
  recipient_email?: string;
  recipient_phone?: string;
  /** #2725: the writing voices this message teaches. Left out, Auntie. */
  trainsVoices?: WritingVoice[];
}

export interface SendPersonalizedResult {
  ok: true;
  providerId: string | null;
}

/** Wire shape of the MyTribe `sendExternalMessage` callable. */
interface SendExternalMessageRequest {
  channel: PersonalizeChannel;
  to: string;
  body: string;
  subject?: string;
  transactional: boolean;
  trainsVoices?: WritingVoice[];
}

interface SendExternalMessageResponse {
  ok: true;
  channel: PersonalizeChannel;
  providerMessageId?: string | null;
  recipientRedacted?: string;
}

/**
 * Sends a 1:1 personalized message through MyTribe's `sendExternalMessage`
 * callable (Twilio for sms, smtp2go for email).
 *
 * This used to POST `/api/send-message`, which the hosting rewrite pointed at
 * an AuntieOS function that was a bare proxy to
 * `https://n8n.tribetails.com/webhook/auntie-send-message`. n8n was retired, so
 * every Personalize send in prod hit a host that no longer answers, while the
 * Broadcast path beside it already used this same callable. The proxy's
 * defensive `sid` / `message_sid` / `twilioMessageSid` / `id` unwrapping existed
 * because the n8n workflow's response shape varied by provider; the callable
 * returns one documented field, so that guesswork is gone.
 *
 * Behavior gained by moving, both deliberate: sends now pass the consent gate
 * (a recipient in `message_suppressions` is refused) and every send is recorded
 * in `external_messages` with an audit entry.
 *
 * Still throws `SendMessageError` on any failure and never fabricates success.
 */
export async function sendPersonalizedMessage(
  args: SendPersonalizedArgs,
): Promise<SendPersonalizedResult> {
  const to =
    args.channel === 'email'
      ? (args.recipient_email ?? '').trim()
      : (args.recipient_phone ?? '').trim();
  if (to === '') {
    throw new SendMessageError(
      args.channel === 'email'
        ? 'This Kinfolk has no email address on file.'
        : 'This Kinfolk has no phone number on file.',
    );
  }

  const body = args.message_body.trim();
  if (body === '') throw new SendMessageError('The message body is empty.');

  const subject = (args.subject ?? '').trim();
  if (args.channel === 'email' && subject === '') {
    throw new SendMessageError('A subject is required for an email.');
  }

  const payload: SendExternalMessageRequest = {
    channel: args.channel,
    to,
    body,
    // A personalized 1:1 message an operator wrote and confirmed is
    // transactional, not marketing: it must not be dropped by a bulk opt-out.
    transactional: true,
    ...(args.channel === 'email' ? { subject } : {}),
    ...(args.trainsVoices && args.trainsVoices.length > 0 ? { trainsVoices: args.trainsVoices } : {}),
  };

  let res: SendExternalMessageResponse;
  try {
    res = await call<SendExternalMessageRequest, SendExternalMessageResponse>(
      'sendExternalMessage',
      payload,
    );
  } catch (err) {
    throw new SendMessageError(err instanceof Error ? err.message : 'The send failed.');
  }

  return { ok: true, providerId: res.providerMessageId ?? null };
}
/**
 * #1610: cuts a leading `Subject: ...` line (optionally bold) and the blank
 * lines after it from generated copy, returning its text. Copy without one
 * comes back unchanged with subject ''. Mirrors `splitSubjectLine` in
 * auntieos-admin/web/functions/generate.js. Pure.
 */
export function splitSubjectLine(text: string): { subject: string; body: string } {
  const m = /^\s*(?:\*\*)?\s*subject\s*:\s*(.*?)\s*(?:\*\*)?\s*(?:\r?\n|$)/i.exec(text);
  if (!m) return { subject: '', body: text };
  return {
    subject: (m[1] ?? '').replace(/\*\*/g, '').trim(),
    body: text.slice(m[0].length).replace(/^\s*\n/, '').trimStart(),
  };
}
