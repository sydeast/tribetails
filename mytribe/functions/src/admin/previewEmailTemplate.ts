import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { wrapAdminCallable } from '../lib/wrapAdminCallable';
import { TRIBETAILS_CORS } from '../lib/cors';
import { sanitizeEmailContent } from '../lib/emailContent';
import { sendPartsFor } from '../lib/emailFrame';
import { loadEmailFrame } from '../lib/emailFrameStore';
import { renderEmailParts } from '../lib/email';
import { TEMPLATE_FIELDS } from '../notifications/enrichTemplateData';

/**
 * #953: what the editor shows beside the content. Same sanitizer, same frame,
 * same renderer as a real send, so the preview cannot disagree with the inbox.
 *
 * Unlike `saveTemplate`, a sanitizer issue does not refuse the preview -- the
 * editor needs to render something to show the issue beside, not a thrown
 * error. `issues` is returned alongside the render so the caller can display
 * both at once.
 */
const Args = z.object({
  subject: z.string().max(500),
  headline: z.string().max(300),
  content: z.string().max(50000),
  catalogKey: z.string().max(200).optional(),
  // #2081: the template being edited, so the preview can say which of its
  // fields no sender fills in. Optional: an older client leaves it out.
  templateId: z.string().max(200).optional(),
});

const SAMPLE_URL = 'https://kinfolk.tribetails.com/sample';

/**
 * Writes `value` at a dotted path inside `target`, creating intermediate
 * objects as needed (`setPath(out, 'nextVisit.date', 'x')` ->
 * `out.nextVisit.date === 'x'`). `TEMPLATE_FIELDS` spells nested enrichment
 * fields (`nextVisit.date`, `nextVisit.time`, `nextVisit.weekday`, from
 * `visitDates.ts`'s `{ weekday, date, time }` shape) as dotted strings, and
 * Handlebars resolves `{{nextVisit.date}}` as a path into a nested object, not
 * a literal `"nextVisit.date"` key -- a flat key would leave the token
 * unresolved and the preview would render blank where a real send shows the
 * date.
 */
function setPath(target: Record<string, unknown>, path: string, value: unknown): void {
  const parts = path.split('.');
  let node = target;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i]!;
    const next = node[key];
    node = (next && typeof next === 'object' ? next : (node[key] = {})) as Record<string, unknown>;
  }
  node[parts[parts.length - 1]!] = value;
}

/**
 * #962: merge fields whose real value is a LIST, not a string. `visits`
 * (`notifications/visitDates.ts`'s `RenderedVisit[]`) is walked by
 * `{{#each visits}}` in both loop templates (assignment.assigned,
 * kincare.booking.confirm) -- sampling it as `[visits]` like every other
 * field left the loop with nothing to iterate, so the preview showed an
 * empty list while a real send renders every visit. Two rows, so the
 * preview also shows the loop repeating, not just firing once.
 */
const LIST_FIELDS: Readonly<Record<string, (field: string) => unknown>> = {
  visits: (field) =>
    Array.from({ length: 2 }, (_, i) => ({
      weekday: `[${field}.${i}.weekday]`,
      date: `[${field}.${i}.date]`,
      time: `[${field}.${i}.time]`,
    })),
  // #2954: the daily error digest's failures, one string each.
  failures: (field) => Array.from({ length: 3 }, (_, i) => `[${field}.${i}]`),
};

/** Sample merge data for a catalog key's known fields, so a preview never shows a raw `{{token}}`. */
export function sampleDataFor(catalogKey?: string): Record<string, unknown> {
  // #953 review fix: `catalogKey` is operator-typed free text (the editor's
  // catalog-key field), and `TEMPLATE_FIELDS[catalogKey]` on a plain object is
  // a prototype-chain lookup -- 'constructor' and '__proto__' both resolve to
  // something (a function, or the prototype itself) rather than `undefined`,
  // which `Array.isArray` then rejects, but only after the lookup already ran.
  // `Object.hasOwn` refuses anything not an OWN property before the lookup
  // happens at all, so a mistyped or malicious key can never reach a prototype
  // member.
  const raw = catalogKey && Object.hasOwn(TEMPLATE_FIELDS, catalogKey) ? TEMPLATE_FIELDS[catalogKey] : undefined;
  const fields = Array.isArray(raw) ? raw : [];
  const out: Record<string, unknown> = {};
  for (const f of fields) {
    if (Object.hasOwn(LIST_FIELDS, f)) {
      setPath(out, f, LIST_FIELDS[f]!(f));
      continue;
    }
    setPath(out, f, /link|url/i.test(f) ? SAMPLE_URL : `[${f}]`);
  }
  return out;
}

const UNSAFE_PATH_PARTS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * #2081: every field the email uses gets a bracketed stand-in, not only the
 * key's own, so the preview shows where each one sits. A field no notification
 * fills in still renders blank on a real send; `fieldWarnings` says so beside
 * the preview.
 */
export function previewDataFor(catalogKey: string | undefined, used: readonly string[]): Record<string, unknown> {
  const out = sampleDataFor(catalogKey);
  for (const f of used) {
    // Operator-typed names: never a path into a prototype.
    if (f.split('.').some((part) => UNSAFE_PATH_PARTS.has(part))) continue;
    if (Object.hasOwn(LIST_FIELDS, f)) {
      if (!Object.hasOwn(out, f)) setPath(out, f, LIST_FIELDS[f]!(f));
      continue;
    }
    // Walk to the field. A sampled value on the way (a string, a list) is left
    // alone: replacing it with an object would blank the field it stands for.
    let node: unknown = out;
    let blocked = false;
    for (const part of f.split('.')) {
      if (node === undefined) break;
      if (node === null || typeof node !== 'object' || Array.isArray(node)) {
        blocked = true;
        break;
      }
      node = Object.hasOwn(node, part) ? (node as Record<string, unknown>)[part] : undefined;
    }
    if (!blocked && node === undefined) setPath(out, f, /link|url/i.test(f) ? SAMPLE_URL : `[${f}]`);
  }
  return out;
}
export async function previewEmailTemplateHandler(
  req: CallableRequest<unknown>,
): Promise<{ subject: string; html: string; text: string; issues: string[]; fieldWarnings: string[]; unknownFields: string[] }> {
  if (!req.auth?.uid) throw new HttpsError('unauthenticated', 'Sign-in required.');
  // safeParse + an explicit HttpsError, not `Args.parse` (which would throw a
  // raw ZodError that `wrapCallable`'s catch-all maps to `internal` and
  // reports to Sentry): this callable is called on a debounce, per keystroke,
  // from the editor, so an oversized/malformed body during normal typing must
  // read as an ordinary client-fault refusal, not a captured server error.
  const parsed = Args.safeParse(req.data);
  if (!parsed.success) {
    throw new HttpsError('invalid-argument', parsed.error.issues.map((i) => i.message).join(' '));
  }
  const args = parsed.data;
  const cloud = process.env.CLOUDINARY_CLOUD_NAME ?? '';
  // #953 review fix: without a configured Cloudinary cloud name, the sanitizer
  // cannot build a matching image-src prefix, so every <img> looks foreign and
  // is silently stripped (an "issue", not a refusal -- see saveTemplate's
  // filter). That left an operator previewing a template with an image
  // believing the picture would send, when in fact no server in this
  // deployment could ever validate one. Refuse outright instead.
  if (!cloud && /<img\b/i.test(args.content)) {
    throw new HttpsError('failed-precondition', 'Image uploads are not configured on the server (CLOUDINARY_CLOUD_NAME).');
  }
  const { content, issues } = sanitizeEmailContent(args.content, cloud);
  // #957: the stored frame, the same read a real send makes, so this preview
  // shows the operator's colors and footer rather than the defaults.
  const frame = await loadEmailFrame('previewEmailTemplate');
  const parts = sendPartsFor({ subject: args.subject, format: 'visual', headline: args.headline, content }, frame);
  const fieldCheck = await import('../lib/templateFieldWarnings.js');
  const used = fieldCheck.fieldsUsedIn({ subject: args.subject, headline: args.headline, content });
  const out = renderEmailParts({ ...parts, data: previewDataFor(args.catalogKey, used) });
  let check = { warnings: [] as string[], unknownFields: [] as string[] };
  if (args.templateId !== undefined) {
    // A failed bindings read costs the warning, never the preview.
    check = await fieldCheck
      .templateFieldWarnings(args.templateId, { subject: args.subject, headline: args.headline, content })
      .catch(() => check);
  }
  return {
    subject: out.subject,
    html: out.html ?? '',
    text: out.text,
    issues,
    fieldWarnings: check.warnings,
    unknownFields: check.unknownFields,
  };
}

export const previewEmailTemplate = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN', 'CLOUDINARY_CLOUD_NAME'] },
  wrapAdminCallable('previewEmailTemplate', previewEmailTemplateHandler),
);
