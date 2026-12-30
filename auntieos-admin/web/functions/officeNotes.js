/**
 * #2911: a draft is only the message its reader gets.
 *
 * The model used to answer in plain text, and the whole answer was the draft.
 * When it opened with a word to the office (who is on file, where a fact came
 * from, how it chose to write), that paragraph sat above the greeting and
 * "Approve and send" would have sent it.
 *
 * Two things stop that now, and neither trusts the prompt:
 *
 *   1. The answer is JSON with two fields (`DRAFT_FORMAT`). What the model has
 *      to say to the office goes in `office_notes`, which is thrown away. Only
 *      `message` can become a draft, and an answer that is not that JSON is
 *      refused, never read as text.
 *   2. `officeNotesIn` reads `message` for words to the office anyway. One that
 *      has them is written again once, then thrown away.
 *
 * `mytribe/functions/src/lib/officeNotes.ts` holds the same check for the send
 * side, where a draft stored before this can still be opened. The block between
 * the two markers is the same in both files, and a test here compares them.
 */
const DRAFT_FORMAT = {
  type: 'json_schema',
  schema: {
    type: 'object',
    properties: {
      office_notes: {
        type: 'string',
        description:
          'Anything you want to tell the office: questions, doubts, what you left out, how you chose to write it. ' +
          'Never shown to the reader. Empty when there is nothing to say.',
      },
      message: {
        type: 'string',
        description: 'The communication itself, exactly as its reader will receive it, and nothing else.',
      },
    },
    required: ['office_notes', 'message'],
    additionalProperties: false,
  },
};

const TITLE_FORMAT = {
  type: 'json_schema',
  schema: {
    type: 'object',
    properties: { title: { type: 'string', description: 'The title itself and nothing else.' } },
    required: ['title'],
    additionalProperties: false,
  },
};

/**
 * One text field of a structured answer, or null when the answer is not the
 * JSON that was asked for. Never the raw text: that is what used to be sent.
 */
function fieldsOf(resp, names) {
  const texts = ((resp && resp.content) || []).filter((b) => b && b.type === 'text' && typeof b.text === 'string');
  if (!texts.length) return null;
  let parsed;
  try {
    parsed = JSON.parse(texts[texts.length - 1].text);
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const out = {};
  for (const name of names) {
    if (typeof parsed[name] !== 'string') return null;
    out[name] = parsed[name].trim();
  }
  return out;
}

// >>> shared with officeNotes.ts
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
// <<< shared with officeNotes.ts

/** The lines and sentences of a text, trimmed, without the empty ones. */
function piecesOf(text) {
  return String(text || '')
    .split(/\r?\n/)
    .flatMap((line) => line.split(/(?<=[.!?:])\s+/))
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * The passages of [text] written to the office and not to its reader. Empty
 * when there are none.
 *
 * `type` is the communication type. `notes` is what the model put in
 * `office_notes`: any sentence of it that is in the message too is in the
 * wrong place.
 */
function officeNotesIn(text, { type = '', notes = '' } = {}) {
  const lines = String(text || '').split(/\r?\n/).map((l) => l.trim());
  const found = [];
  const add = (passage) => {
    if (passage && !found.includes(passage)) found.push(passage);
  };
  if (GREETED_TYPES.includes(String(type).trim().toLowerCase())) {
    const greeting = lines.findIndex((l) => GREETING_LINE.test(l));
    if (greeting > 0) piecesOf(lines.slice(0, greeting).join('\n')).forEach(add);
    lines.filter((l) => RULE_LINE.test(l)).forEach(add);
  }
  const first = lines.find(Boolean) || '';
  if (HANDOVER_OPENING.test(first)) add(first);
  const pieces = piecesOf(text);
  for (const piece of pieces) if (OFFICE_WORDS.some((re) => re.test(piece))) add(piece);
  if (notes) {
    const said = new Set(piecesOf(notes).filter((s) => s.split(/\s+/).length >= 5).map((s) => s.toLowerCase()));
    for (const piece of pieces) if (said.has(piece.toLowerCase())) add(piece);
  }
  return found;
}

module.exports = { DRAFT_FORMAT, TITLE_FORMAT, fieldsOf, officeNotesIn };
