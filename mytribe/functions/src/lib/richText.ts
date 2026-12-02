import sanitizeHtml from 'sanitize-html';
import { cutWhole } from './cutText';

/**
 * Allowlist for the rich-text subset MyTribe supports on kinfolk-authored
 * free text (messages, KinTale comments, booking notes). Deliberately small:
 * enough for a TipTap-style basic editor (S5), nothing that can carry script
 * or styling-based attacks. No `style`/`class` on any tag, no `img`/`iframe`.
 */
const ALLOWED_TAGS = ['b', 'strong', 'i', 'em', 'u', 'p', 'br', 'ul', 'ol', 'li', 'blockquote', 'a'];

const ALLOWED_ATTRIBUTES: sanitizeHtml.IOptions['allowedAttributes'] = {
  a: ['href'],
};

/**
 * Reverses the HTML-entity escaping sanitize-html applies to text content
 * (it must produce valid HTML, so a bare "&"/"<"/">" in ordinary prose gets
 * escaped even when there's no tag anywhere near it). Undoing that after
 * sanitizing is safe — not just cosmetic — because sanitize-html's parser
 * only ever emits a literal `<tag>` in its output for markup it genuinely
 * parsed as an element; text a user typed *as* entities (e.g. literally
 * typing "&lt;script&gt;") is treated as inert text throughout and
 * re-escaped on the way out, never converted into a live tag. So decoding
 * post-sanitize can restore "Bob & Sue" without ever resurrecting a tag
 * sanitize-html decided to strip. Order matters: decode `&amp;` last, or
 * "&amp;lt;" would wrongly become "<" instead of the literal "&lt;".
 */
function decodeEntities(html: string): string {
  return html
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * A `<` that is not the start of a whole tag is just a less-than sign.
 * sanitize-html's parser would otherwise take `<b and more words` (or `x <y`)
 * as an unterminated tag and drop it and everything after it, so the typed
 * text is lost before it is ever stored. This rewrites such a `<` as `&lt;`
 * so the parser keeps it as text (and decodeEntities hands the `<` back).
 *
 * A `<` stays as it is only when it opens a complete tag: `<` + `/`? + a
 * letter, then no `<` or `>` up to a closing `>`. For one of the allowed
 * formatting tags the shape must also be exactly what the editor writes
 * (attributes only as `name=value` pairs, a self-closing slash only on
 * `br`), so a sentence such as `a <b and more words>` is not read as a tag.
 * Every other complete tag is left for sanitize-html to strip, as before,
 * unless `otherTagsAreText` is set: a message body (sanitizeMessageBody) keeps
 * `<script>`, `<pawsome@hanasamku.com>` or `<side gate>` as the text typed.
 */
const ALLOWED_TAG_SET: ReadonlySet<string> = new Set(ALLOWED_TAGS);
const COMPLETE_TAG = /^<(\/?)([A-Za-z][A-Za-z0-9]*)([^<>]*)>/;
const NAMED_ATTRS = /^(?:\s+[A-Za-z_:][-A-Za-z0-9_:.]*\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>=`]+))*\s*$/;

function startsWholeTag(text: string, at: number, otherTagsAreText: boolean): boolean {
  const m = COMPLETE_TAG.exec(text.slice(at, at + 4096));
  if (!m) return false;
  const closing = m[1] === '/';
  const name = (m[2] ?? '').toLowerCase();
  const rest = m[3] ?? '';
  if (!ALLOWED_TAG_SET.has(name)) return !otherTagsAreText;
  if (closing) return rest.trim() === '';
  const selfClosed = rest.trimEnd().endsWith('/');
  const attrs = selfClosed ? rest.trimEnd().slice(0, -1) : rest;
  if (selfClosed && name !== 'br') return false;
  if (attrs.trim() === '') return true;
  return NAMED_ATTRS.test(attrs);
}

export function escapeStrayLessThan(text: string, otherTagsAreText = false): string {
  if (!text.includes('<')) return text;
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text.charAt(i);
    out += c === '<' && !startsWholeTag(text, i, otherTagsAreText) ? '&lt;' : c;
  }
  return out;
}

/**
 * Sanitizes a free-text field before it's persisted somewhere another user
 * will render it (messages, KinTale comments, booking notes). Today's
 * clients render this as plain text, so this is a no-op for ordinary
 * input — it only bites if someone submits real markup, which it reduces
 * to the safe subset above (disallowed tags are unwrapped, their text
 * content kept; `<script>`, `<style>`, and event-handler attributes are
 * dropped entirely).
 */
export function sanitizeRichText(body: string): string {
  return sanitizeRich(escapeStrayLessThan(body));
}
/**
 * #2141: a free-text field a person types (KinTale comments from a household
 * or a guest, booking notes from a household or the office, visit rating
 * comments), saved exactly as typed. Only the twelve formatting tags are read
 * as formatting; every other `<` is a character someone typed, the rule
 * messages follow since #1873. sanitizeRichText used to strip anything shaped
 * like a tag, so `see you at the <side gate> tomorrow` was saved without
 * "<side gate>", and a typed `<script>` took every word up to `</script>`.
 *
 * The result is decoded text, as these fields have always been stored, and
 * every place that draws them draws text (React text nodes, Compose Text, the
 * shared KinTale page's escapeHtml, Handlebars `{{ }}`), never HTML. A
 * formatting tag a rich editor wrote is still filtered to the allowlist and
 * its attributes, as before.
 */
export function sanitizeTypedText(body: string): string {
  return sanitizeRich(escapeStrayLessThan(body, true));
}
const RICH_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: ALLOWED_ATTRIBUTES,
  allowedSchemes: ['http', 'https', 'mailto'],
  allowProtocolRelative: false,
  disallowedTagsMode: 'discard',
};
function sanitizeRich(escaped: string): string {
  return decodeEntities(sanitizeHtml(escaped, RICH_OPTIONS)).trim();
}

/**
 * Sanitizes a conversation message body (#1873) into the form it is stored
 * in: HTML that is safe to insert as HTML. Same formatting subset and
 * attribute rules as sanitizeRichText, but every `<` that does not open one of
 * the twelve formatting tags is a character someone typed and is kept as text,
 * never stripped with the words after it.
 *
 * The stored string is sanitize-html's own output, not decoded: every `<`,
 * `>` and `&` in the text is an entity (`&lt;`, `&gt;`, `&amp;`), and every
 * kept attribute value has its quotes and signs as entities. So a renderer
 * that inserts the body as HTML shows typed `<script>` as those characters,
 * and the clients that draw it from a fixed tag list decode the text once.
 *
 * The input is HTML. The portal editor sends HTML already; the plain-text
 * senders (admin web, admin Android, desktop console, MyTribe Android) escape
 * `&`, `<` and `>` first (plainTextToMessageBody on each client), so a typed
 * `&lt;` is kept as typed. A body from an older plain-text client still works:
 * its stray `<` is kept as text, and only a typed entity reads as its sign.
 *
 * Running it again over its own output gives the same string (sanitize-html
 * decodes on read and escapes on write), which the two write passes (the
 * callable, then appendMessage) rely on. A typed `<b>x</b>` from the editor is
 * real bold; from a plain-text sender it arrives escaped and stays text.
 */
export function sanitizeMessageBody(body: string): string {
  return sanitizeHtml(escapeStrayLessThan(body, true), RICH_OPTIONS).trim();
}
/**
 * #2143: the writing helper's answer as HTML the portal composer can load as
 * HTML. Same stripping as sanitizeRichText (a `<script>` or `<img>` the model
 * wrote is removed), but the output is NOT decoded: a less-than sign in the
 * text stays `&lt;`. sanitizeRichText hands back a raw `<`, and the composer,
 * which reads its content as HTML, took `x<y and more words` as the start of a
 * tag and dropped the words after it.
 */
export function sanitizeGeneratedHtml(raw: string): string {
  return sanitizeHtml(escapeStrayLessThan(raw), RICH_OPTIONS).trim();
}
/**
 * Plain typed text as a message body: `&`, `<` and `>` as entities, so every
 * character is kept as typed. The same rule as each plain-text client's
 * plainTextToMessageBody.
 */
export function plainTextToMessageBody(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
/**
 * Plain text of a stored message body, with the same rule: every word typed
 * stays. Entities are decoded exactly once, so this is the text as typed, for
 * plain-text uses (list preview, SMS, push, the email's text part). An HTML
 * use escapes it again (Handlebars does, in the email's HTML part).
 */
export function messagePlainText(body: string): string {
  const sanitized = sanitizeHtml(escapeStrayLessThan(body, true), { allowedTags: [], allowedAttributes: {} });
  return decodeEntities(sanitized).trim();
}
/** messagePlainText, cut to maxLength, for the messages list and the new-message notice. */
export function messagePreview(body: string, maxLength: number): string {
  const plain = messagePlainText(body);
  return cutWhole(plain, maxLength);
}

/**
 * Strips ALL markup — for fields that are never allowed to carry even the
 * rich-text subset (guest names, previews, notification/SMS text). A guest
 * name of `<a href="evil.example">tap here</a>` must never render as a live
 * link anywhere it's shown.
 */
export function sanitizePlainText(text: string): string {
  const sanitized = sanitizeHtml(escapeStrayLessThan(text), { allowedTags: [], allowedAttributes: {} });
  return decodeEntities(sanitized).trim();
}

/**
 * Plain-text projection of an already-sanitized rich-text body, for
 * previews/notifications that must not truncate mid-tag or carry markup
 * into an SMS/push payload. Safe to call on either raw or already-sanitized
 * input.
 */
export function toPlainTextPreview(richText: string, maxLength: number): string {
  const plain = sanitizePlainText(richText);
  return cutWhole(plain, maxLength);
}
