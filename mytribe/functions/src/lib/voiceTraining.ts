import { z } from 'zod';

/**
 * #2725 ruling, 2026-12-01: there are two writing voices, Auntie and LAINA (the
 * owner's professional pen name), and the owner chooses, on each message she
 * writes and sends, which of them it teaches: Auntie, LAINA, or both.
 *
 * The choice is stored on the owner-only row the voice reader reads
 * (`auntieos-admin/web/functions/ownWriting.js`, which keeps these same
 * literals; a test at each end pins them, because the two codebases deploy
 * separately). A row without it is read as Auntie's, so every send made before
 * the choice existed, and every send that does not make one, teaches Auntie
 * only, as before.
 */
export const VOICE_AUNTIE = 'auntie';
export const VOICE_LAINA = 'laina';
export const WRITING_VOICES = [VOICE_AUNTIE, VOICE_LAINA] as const;
export type WritingVoice = (typeof WRITING_VOICES)[number];

/** The default when no choice is made: today's behaviour, Auntie only. */
export const DEFAULT_TRAINS_VOICES: readonly WritingVoice[] = [VOICE_AUNTIE];

/** The optional callable argument: one voice or both, never none. */
export const TrainsVoicesArg = z.array(z.enum(WRITING_VOICES)).min(1).max(2).optional();

/**
 * The voices one send teaches. LAINA is the owner's own name, so only the
 * owner's words teach her: anyone else's send teaches Auntie, whatever was
 * asked. No choice means Auntie. The list is de-duplicated and in a fixed
 * order, so the same choice is always stored the same way.
 */
export function trainsVoicesFor(requested: readonly WritingVoice[] | undefined, callerIsOwner: boolean): WritingVoice[] {
  if (!callerIsOwner || !requested || requested.length === 0) return [...DEFAULT_TRAINS_VOICES];
  return WRITING_VOICES.filter((v) => requested.includes(v));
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
