import { z } from 'zod';
import { db } from './firestoreAdmin';
import { logEvent } from './logger';

/**
 * #2725 ruling, 2026-12-01: there are two writing voices, Auntie and LAINA (the
 * owner's professional pen name), and the owner chooses, on each message she
 * writes and sends, which of them it teaches: Auntie, LAINA, or both.
 *
 * Ruling 2026-12-03: an email or text to someone outside the tribe (not a
 * household on the roster) teaches neither, unless she ticks one on that send.
 * Household sends still start on Auntie.
 *
 * The choice is stored on the owner-only row the voice reader reads
 * (`auntieos-admin/web/functions/ownWriting.js`, which keeps these same
 * literals; a test at each end pins them, because the two codebases deploy
 * separately). A portal reply, a KinTale and a KinTale comment sit on rows
 * others read, so their choice is kept apart (`lib/voiceChoices.ts`, #2932).
 * A row without the field is read as Auntie's, so every send made
 * before the choice existed still teaches Auntie. A row with an empty list
 * teaches no voice.
 */
export const VOICE_AUNTIE = 'auntie';
export const VOICE_LAINA = 'laina';
export const WRITING_VOICES = [VOICE_AUNTIE, VOICE_LAINA] as const;
export type WritingVoice = (typeof WRITING_VOICES)[number];

/** The default for a household send when no choice is made: Auntie only. */
export const DEFAULT_TRAINS_VOICES: readonly WritingVoice[] = [VOICE_AUNTIE];

/** The default for a send to someone outside the tribe: no voice. */
export const OUTSIDE_TRAINS_VOICES: readonly WritingVoice[] = [];

/** The optional argument on a broadcast (always households): one voice or both, never none. */
export const TrainsVoicesArg = z.array(z.enum(WRITING_VOICES)).min(1).max(2).optional();

/**
 * The optional argument on `sendExternalMessage`, which also reaches people
 * outside the tribe: none (an empty list, "not learned from"), one voice or both.
 */
export const SendTrainsVoicesArg = z.array(z.enum(WRITING_VOICES)).max(2).optional();

/**
 * The voices one broadcast teaches. LAINA is the owner's own name, so only the
 * owner's words teach her: anyone else's send teaches Auntie, whatever was
 * asked. No choice means Auntie. The list is de-duplicated and in a fixed
 * order, so the same choice is always stored the same way.
 */
export function trainsVoicesFor(requested: readonly WritingVoice[] | undefined, callerIsOwner: boolean): WritingVoice[] {
  if (!callerIsOwner || !requested || requested.length === 0) return [...DEFAULT_TRAINS_VOICES];
  return WRITING_VOICES.filter((v) => requested.includes(v));
}

/**
 * The voices one `sendExternalMessage` send teaches (ruling 2026-12-03).
 *
 * The owner's explicit choice is kept as sent, an empty list included. With no
 * choice from her, or for anyone else's send, a household send teaches Auntie
 * and a send to someone outside the tribe teaches nothing. `toHousehold` is
 * asked only in that case, so a send that carries the owner's choice costs no
 * roster read.
 */
export async function trainsVoicesForSend(
  requested: readonly WritingVoice[] | undefined,
  callerIsOwner: boolean,
  toHousehold: () => Promise<boolean>,
): Promise<WritingVoice[]> {
  if (callerIsOwner && requested !== undefined) return WRITING_VOICES.filter((v) => requested.includes(v));
  return (await toHousehold()) ? [...DEFAULT_TRAINS_VOICES] : [...OUTSIDE_TRAINS_VOICES];
}

/**
 * The shapes a US number may be saved in on a household. The admin forms take
 * "10 digits, or 11 starting with 1" in any punctuation (`lib/contactShape.ts`),
 * so a lookup on the E.164 form alone would miss most of them.
 */
export function phoneForms(e164: string, typed: string): string[] {
  const out = new Set<string>([e164, typed.trim()]);
  const m = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(e164);
  if (m) {
    const [, a, b, c] = m;
    for (const f of [
      `${a}${b}${c}`, `1${a}${b}${c}`, `(${a}) ${b}-${c}`, `(${a})${b}-${c}`, `${a}-${b}-${c}`, `${a}.${b}.${c}`,
      `${a} ${b} ${c}`, `1-${a}-${b}-${c}`, `+1 (${a}) ${b}-${c}`, `+1 ${a}-${b}-${c}`, `+1 ${a} ${b} ${c}`,
    ]) out.add(f);
  }
  return [...out].filter((f) => f !== '');
}

/**
 * Is this recipient a household on the roster? Yes when a `kinfolk` document
 * holds this address as its phone (`phoneNumber`, `secondaryPhone`) or email
 * (`email`, `secondaryEmail`). Only a hit counts: a miss, and a read that
 * fails, both answer "outside", so the send teaches no voice. It runs after the
 * provider took the message and never throws, so it cannot fail a send that
 * went out.
 */
export async function recipientIsOnRoster(channel: 'email' | 'sms', normalized: string, typed: string): Promise<boolean> {
  const fields = channel === 'email' ? ['email', 'secondaryEmail'] : ['phoneNumber', 'secondaryPhone'];
  const forms =
    channel === 'email'
      ? [...new Set([typed.trim(), typed.trim().toLowerCase(), normalized])].filter((f) => f !== '')
      : phoneForms(normalized, typed);
  try {
    const snaps = await Promise.all(
      fields.map((field) => db().collection('kinfolk').where(field, 'in', forms).limit(1).get()),
    );
    return snaps.some((s) => !s.empty);
  } catch (err) {
    logEvent({
      severity: 'warn',
      function: 'sendExternalMessage',
      event: 'voice.roster-lookup.failed',
      errorMessage: (err as Error)?.message,
    });
    return false;
  }
}

// Mailbox words an address is often made of that are not a person's name.
const NOT_NAMES = new Set([
  'info', 'office', 'team', 'support', 'contact', 'admin', 'mail', 'email', 'hello', 'hi', 'sales', 'billing',
  'accounts', 'account', 'noreply', 'no', 'reply', 'help', 'service', 'services', 'care', 'frontdesk', 'front',
  'desk', 'reception', 'booking', 'bookings', 'orders', 'news', 'home', 'the', 'and', 'mr', 'mrs', 'ms', 'dr',
]);

/**
 * The words a recipient's email address may carry a name in ("first.last@"),
 * kept beside the words on the owner-only send row so the voice reader can
 * replace that name wherever the message says it, in any case. Letters only,
 * two or more, mailbox words left out. A phone number carries none.
 */
export function nameWordsOfRecipient(channel: 'email' | 'sms', to: string): string[] {
  if (channel !== 'email') return [];
  const local = String(to || '').trim().split('@')[0] ?? '';
  const out: string[] = [];
  for (const word of local.toLowerCase().split(/[^\p{L}]+/u)) {
    if (word.length < 2 || NOT_NAMES.has(word) || out.includes(word)) continue;
    out.push(word);
  }
  return out.slice(0, 6);
}
