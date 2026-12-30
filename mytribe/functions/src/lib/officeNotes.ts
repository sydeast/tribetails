/**
 * #2911: words to the office that a draft must not carry to its reader.
 *
 * The generator (`auntieos-admin/web/functions/officeNotes.js`) refuses a new
 * draft that has them. This is the same check for the send side, because a
 * draft stored before that fix can still be opened and sent. The two deploy in
 * different bundles, so the block between the markers is a copy, and
 * `officeNotes.test.js` over there compares them.
 */
// >>> shared with officeNotes.js
// Words that only make sense said to the office, wherever they stand.
const OFFICE_WORDS = [
  /\b(?:raw notes|dossiers?|tone hint|office[_ ]notes|DATA_START|DATA_END|system prompt|voice bible|visit_report|social_post|blog_post)\b/i,
  /\b(?:from|per|in|on|of|check|checked|see) (?:the|your|their|his|her|its) (?:the )?411s?\b/i,
  /\bas an? (?:AI|language model)\b/i,
  /\b(?:this|my|your) draft\b/i,
  /\b(?:drafted|rewrote|reworded) (?:this|it) (?:as|to|so|in|with|without)\b/i,
  /\b(?:the|your) (?:raw )?notes (?:don['’]?t|do not|didn['’]?t|did not|only) (?:say|mention|include|specify|give)\b/i,
  /\b(?:note|notes|message|question|heads[- ]up) (?:to|for) the (?:admin|office|owner|editor|reviewer)\b/i,
  /\bbefore (?:you )?(?:send|sending|approve|approving) (?:this|it)\b/i,
  /\b(?:I['’]?ll|I will|I['’]?m going to|I['’]?ve|I have|I) (?:write|written|wrote|writing) (?:this|it|the (?:message|email|text|push|post|kintale)) (?:as|to|so|without|in)\b/i,
  /\b(?:keep|kept|keeping) (?:this|the) (?:message|email|text|push|post|kintale)\b/i,
  /\bleft (?:it|that|this|them|those|these) out of (?:the|this) (?:message|email|text|push|post|kintale)\b/i,
  /\b(?:let me know if|if) you(?:['’]?d| would)? (?:like|want|prefer) (?:me to (?:adjust|change|tweak) the (?:message|tone|wording|length|opening|email|text|post)|me to (?:revise|shorten|rework|rewrite)|(?:a|an|another) (?:different|shorter|longer|warmer|other)? ?(?:version|take|tone))\b/i,
  /\b(?:want|would you like) me to (?:revise|shorten|rework|rewrite)\b/i,
];

// An opening that hands the message over instead of starting it.
const HANDOVER_OPENING =
  /^(?:(?:sure|okay|ok|certainly|absolutely|of course|got it)\b[^\n]{0,40}?)?(?:here(?:['’]s| is)|below is|this is) (?:the|a|an|your|my) (?:[\w-]+ ){0,4}(?:draft|version|message|email|text|push|post|kintale|reply)\b[^\n]{0,80}:\s*$/i;

const GREETING_LINE = /^(?:hi|hiya|hey|heya|hello|dear|howdy|greetings|good (?:morning|afternoon|evening))\b/i;
const RULE_LINE = /^(?:-{3,}|\*{3,}|_{3,}|={3,})$/;

// The kinds of message that open with a greeting when they have one.
const GREETED_TYPES = ['email', 'sms', 'text', 'push', 'general'];
// <<< shared with officeNotes.js

/** The lines and sentences of a text, trimmed, without the empty ones. */
function piecesOf(text: string): string[] {
  return text
    .split(/\r?\n/)
    .flatMap((line) => line.split(/(?<=[.!?:])\s+/))
    .map((s) => s.trim())
    .filter(Boolean);
}

/** The passages of `text` written to the office and not to its reader. `type` is the communication type. */
export function officeNotesIn(text: string, type: string): string[] {
  const lines = text.split(/\r?\n/).map((l) => l.trim());
  const found: string[] = [];
  const add = (passage: string): void => {
    if (passage && !found.includes(passage)) found.push(passage);
  };
  if (GREETED_TYPES.includes(type.trim().toLowerCase())) {
    const greeting = lines.findIndex((l) => GREETING_LINE.test(l));
    if (greeting > 0) piecesOf(lines.slice(0, greeting).join('\n')).forEach(add);
    lines.filter((l) => RULE_LINE.test(l)).forEach(add);
  }
  const first = lines.find(Boolean) ?? '';
  if (HANDOVER_OPENING.test(first)) add(first);
  for (const piece of piecesOf(text)) if (OFFICE_WORDS.some((re) => re.test(piece))) add(piece);
  return found;
}

/** The code on a refusal, for a screen that needs to tell it from another. */
export const DRAFT_HAS_OFFICE_NOTES = 'draft_has_office_notes';

const PASSAGE_SHOWN_CHARS = 140;
const flat = (s: string): string => s.replace(/\s+/g, ' ').trim().toLowerCase();

/**
 * Why a stored draft cannot go out as it stands, or null when it can (#2911).
 *
 * `body` is what is about to be sent. Only words the generator wrote are held
 * back: a passage has to stand in the draft's own `generated_copy`, so a
 * sentence the sender typed or reworded is hers and is never refused.
 */
export function officeNotesRefusal(draft: Record<string, unknown>, body: string): string | null {
  const text = (v: unknown): string => (typeof v === 'string' ? v : '');
  const written = flat(text(draft['generated_copy']).trim() !== '' ? text(draft['generated_copy']) : text(draft['generatedCopy']));
  const type = text(draft['communication_type']) || text(draft['communicationType']);
  const passage = officeNotesIn(body, type).find((p) => written.includes(flat(p)));
  if (passage === undefined) return null;
  const shown = passage.length > PASSAGE_SHOWN_CHARS ? `${passage.slice(0, PASSAGE_SHOWN_CHARS).trimEnd()}...` : passage;
  return `Nothing was sent. This draft has a note to the office in it: "${shown}" Delete that part or put it in your own words, then send.`;
}
