import { scanTemplate } from './templateValidation';
import { NOTIFICATION_CATALOG } from '../notifications/catalog';
import { DIRECT_SEND_KEYS } from '../notifications/catalogKeys';
import { TEMPLATE_FIELDS } from '../notifications/enrichTemplateData';

/**
 * #2081: a `{{field}}` no sender fills in renders as nothing, so the email goes
 * out with a gap where the operator expected a name. The email editor WARNS
 * about it and never refuses the save: the operator may be writing a template
 * ahead of the notification that will send it, and a warning is enough to
 * catch a typo. (The text and push door refuses, see `templateChannelWording`;
 * that door always knows its notification.)
 *
 * Loaded with `await import()` by `saveTemplate` and `previewEmailTemplate`, so
 * the notification catalog stays off their cold start.
 */

/** Filled on every send by `sendFromTemplate` itself (`businessTokens`). */
const ALWAYS_FILLED: readonly string[] = ['business', 'Business'];

/** The parts of an email template that can hold a field, old format or visual. */
export interface TemplateTextParts {
  subject?: string | null;
  headline?: string | null;
  content?: string | null;
  body?: string | null;
  html?: string | null;
}

/**
 * The top-level fields the template uses, in first-seen order. Names inside an
 * `each` or `with` block belong to the item and are left out, the same line
 * the save's markup check draws. A part that does not parse adds nothing: the
 * markup check refuses that save with its own sentence.
 */
export function fieldsUsedIn(parts: TemplateTextParts): string[] {
  const out: string[] = [];
  for (const text of [parts.subject, parts.headline, parts.content, parts.body, parts.html]) {
    if (!text) continue;
    for (const name of scanTemplate(text).fields) if (!out.includes(name)) out.push(name);
  }
  return out;
}

/**
 * The notification keys whose email is [templateId] right now: catalog rows
 * through their binding (or their own email when unbound or the binding is
 * off), and the keys code sends directly by name. Sorted.
 */
export function sendersOf(templateId: string, activeBindings: ReadonlyMap<string, string>): string[] {
  const keys = new Set<string>();
  for (const def of Object.values(NOTIFICATION_CATALOG)) {
    const effective = activeBindings.get(def.key) ?? def.templates.email ?? def.key;
    if (effective === templateId) keys.add(def.key);
  }
  for (const { key } of DIRECT_SEND_KEYS) {
    if ((activeBindings.get(key) ?? key) === templateId) keys.add(key);
  }
  return [...keys].sort();
}

/**
 * What the senders fill in. With no sender, every field the app fills in for
 * any email: the template is not wired to anything yet, so only a name no
 * notification knows is worth a warning.
 */
export function fillableFields(senders: readonly string[]): string[] {
  const keys = senders.length > 0 ? senders : Object.keys(TEMPLATE_FIELDS);
  const out = new Set<string>(ALWAYS_FILLED);
  for (const key of keys) {
    if (Object.hasOwn(TEMPLATE_FIELDS, key)) for (const f of TEMPLATE_FIELDS[key]!) out.add(f);
  }
  return [...out].sort();
}

function fieldList(fields: readonly string[]): string {
  const named = fields.map((f) => `{{${f}}}`);
  return named.length === 1 ? named[0]! : `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}`;
}

/** The one warning sentence for [unknown], or null when every field is filled in. */
export function unknownFieldWarning(unknown: readonly string[], hasSender: boolean): string | null {
  if (unknown.length === 0) return null;
  const one = unknown.length === 1;
  const what = one ? 'is not a field' : 'are not fields';
  const where = hasSender ? 'the app fills in for this email' : 'the app fills in';
  // "may": an emitter can still send a field its notification's list has
  // retired, so the warning never promises a gap it cannot see.
  const blank = one ? 'it may be blank' : 'they may be blank';
  return `${fieldList(unknown)} ${what} ${where}, so ${blank} when it sends. Insert field lists the ones you can use.`;
}

export interface TemplateFieldCheck {
  /** Fields the template uses that no sender fills in, in first-seen order. */
  unknownFields: string[];
  /** Zero or one sentence for the editor. */
  warnings: string[];
}

/** The check without a Firestore read, for callers that already hold the bindings. */
export function checkTemplateFields(
  templateId: string,
  parts: TemplateTextParts,
  activeBindings: ReadonlyMap<string, string>,
): TemplateFieldCheck {
  const senders = sendersOf(templateId.trim(), activeBindings);
  // A sender with no field list (a direct send such as the daily error digest
  // fills its own) gives nothing to compare against, so nothing is flagged.
  if (senders.some((k) => !Object.hasOwn(TEMPLATE_FIELDS, k))) return { unknownFields: [], warnings: [] };
  const fillable = new Set(fillableFields(senders));
  const unknownFields = fieldsUsedIn(parts).filter((f) => !fillable.has(f));
  const warning = unknownFieldWarning(unknownFields, senders.length > 0);
  return { unknownFields, warnings: warning ? [warning] : [] };
}

/** The check, reading the bindings collection once. */
export async function templateFieldWarnings(templateId: string, parts: TemplateTextParts): Promise<TemplateFieldCheck> {
  const { readTemplateBindings } = await import('./sendFromTemplate.js');
  const { activeBindings } = await readTemplateBindings();
  return checkTemplateFields(templateId, parts, activeBindings);
}
