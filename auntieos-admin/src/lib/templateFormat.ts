import type { TemplateSummary, TemplateSection } from '../api/templates';
import { hasTextBlock } from './emailContent';
import type { NotificationCatalogEntry } from '../api/myNotifications';
import { humanizeKey } from './notificationsFeed';

/**
 * Pure Template Bank list classification + display helpers, kept out of the
 * screen so the mapping logic has direct vitest coverage (the
 * sessionFormat.ts / invoiceFormat.ts / kinTaleFormat.ts convention).
 *
 * Ported from the inline logic in `TemplateBankScreen.kt#TemplateBankBody`
 * (`templateBankSearchFilter`, the `filterOptions` category-chip counting,
 * `TemplateCard`'s subject/tag fallbacks, and the "Untagged" stat): the wasm
 * keeps this logic inline in the composable rather than in a model/service
 * file, so there is no existing Kotlin helper module to port 1:1; this file
 * is the equivalent the React port introduces, same role `kinTaleFormat.ts`
 * plays for KinTales.
 *
 * EXTENDED for the Template Editor (create/edit): the second half of this
 * file, below the "editor form" marker, has no wasm counterpart to port from
 * (`TemplateEditorScreen` keeps its own validation inline in Kotlin, same as
 * the list logic above did before this file existed). These are new, but kept
 * in this module rather than a separate one so every template-shaped pure
 * function lives in one place, matching the existing convention here.
 */

// ── row title / subject / tags ──────────────────────────────────────────────

/**
 * Row display title. The backend already falls back `title` to the doc id
 * when blank (`listTemplatesHandler`: `title: data.title ?? d.id`), so this is
 * a defensive second line of the SAME fallback, matching the
 * `row.name || row.id` convention `FormSchemas.tsx`'s row rendering uses for
 * its own server-guaranteed field: cheap insurance, not a sign the guarantee
 * is doubted.
 */
export function templateRowTitle(tpl: Pick<TemplateSummary, 'title' | 'templateId'>): string {
  // #1887: a stored key such as "account.welcome.kinfolk" is not a title. A
  // doc with no title comes back titled with its id, so that reads as words.
  const title = tpl.title.trim();
  return title !== '' && title !== tpl.templateId.trim() ? tpl.title : humanizeKey(tpl.templateId) || 'Untitled template';
}

/**
 * The notice after a template is saved (#1747): its title, or "the untitled
 * template" when it has none, never its id. Same words on Android and the
 * desktop console (`TemplateBankScreen.kt#templateSavedNotice`).
 */
export function templateSavedNotice(title: string): string {
  const name = title.trim();
  return name === '' ? 'Saved the untitled template.' : `Saved ${name}.`;
}

/** "No subject set" fallback, ported verbatim from `TemplateCard`'s `tpl.subject.ifBlank { "No subject set" }`. */
export function templateSubjectPreview(tpl: Pick<TemplateSummary, 'subject'>): string {
  return tpl.subject.trim() !== '' ? tpl.subject : 'No subject set';
}

/** First `max` tags for a row's chip strip, ported from `TemplateCard`'s `tpl.tags.take(4)`. */
export function previewTags(tags: string[], max = 4): string[] {
  return tags.slice(0, max);
}

/**
 * True when a template carries no tags at all. Backs the wasm's "Untagged"
 * stat card (`templates.count { it.tags.isEmpty() }`): this counts blank
 * TAGS, not a blank CATEGORY; the two facets are independent on this
 * collection, and the wasm's own label ("Untagged" / "no tags yet") is about
 * tags specifically, not the category classification below.
 */
export function isUntagged(tpl: Pick<TemplateSummary, 'tags'>): boolean {
  return tpl.tags.length === 0;
}

// ── search filter ───────────────────────────────────────────────────────────

/**
 * Client-side filter by title, templateId or subject, case-insensitive, the
 * same as `templateBankSearchFilter` on Android and the desktop console. A
 * blank query is a no-op. #2080: the subject is searched because card titles
 * are often stored keys, so the subject is the only plain wording on a card.
 */
export function filterTemplates(rows: TemplateSummary[], query: string): TemplateSummary[] {
  const q = query.trim().toLowerCase();
  if (!q) return rows;
  return rows.filter(
    (r) =>
      r.title.toLowerCase().includes(q) ||
      r.templateId.toLowerCase().includes(q) ||
      (r.subject ?? '').toLowerCase().includes(q),
  );
}

/**
 * The mock's own empty-state line, verbatim
 * (`ui-ideas/auntieos-template-bank-2026-05-27.html` l.317), adopted under
 * #716. It covers both settled no-search cases: "All" is one of the mock's
 * category chips, so an empty bank and an empty category read the same
 * sentence there, and "New" is the heading's "New template" action.
 *
 * A constant because the screen needs the same words in two places: here, and
 * in the AsyncRegion empty slot for a bank with nothing in it at all.
 */
export const TEMPLATE_BANK_EMPTY_COPY = 'No templates in this category yet. Click New to create one.';

/**
 * What to say when the bank list has nothing to render, given WHY.
 *
 * The screen used to collapse three different facts into two strings ("No
 * templates yet." / "Nothing matches this filter."), and the second one was
 * dishonest twice over. It did not say whether the category chip or the
 * search box did the excluding, and it never admitted that the search only
 * ever sees the rows already loaded: `listTemplates` is paged
 * (TEMPLATE_PAGE_SIZE, doc-id cursor), so a template sitting on page two
 * matches nothing here no matter what the operator types, and "Nothing
 * matches" reads as "no such template exists".
 *
 * Hence the two forms. With the cursor closed (`hasMore: false`) the search
 * really did cover the whole collection and says "all N". With it open the
 * message names the bound and points at the Load more control that lifts it.
 *
 * `loaded` is the number of templates the screen has read so far (every page
 * appended), NOT the number the category chip left behind: the denominator
 * has to describe what was searched, not what survived.
 */
export function templateEmptyMessage({
  loaded,
  category,
  query,
  hasMore,
}: {
  loaded: number;
  /** The active category chip, or `null` for "All". */
  category: string | null;
  query: string;
  /** True while `nextCursor !== null`, i.e. the bank has unread pages. */
  hasMore: boolean;
}): string {
  if (loaded === 0) return TEMPLATE_BANK_EMPTY_COPY;

  const where = category === null ? '' : ` in ${category}`;
  const plural = loaded === 1 ? '' : 's';
  const q = query.trim();

  if (q === '') {
    // A category with nothing in it. The mock's copy is the settled case; with
    // pages still unread, "create one" would be advice given over a list this
    // screen has not finished reading, so that case keeps its own bounded line.
    return hasMore
      ? `No templates${where} among the ${loaded} loaded so far. Load more to check the rest.`
      : TEMPLATE_BANK_EMPTY_COPY;
  }

  const scope = hasMore
    ? `Searched the ${loaded} template${plural} loaded so far, by title, key and subject. Load more to search further.`
    : `Searched all ${loaded} template${plural}, by title, key and subject.`;
  return `Nothing${where} matches "${q}". ${scope}`;
}

// ── category classification (positive enumeration, no negation) ────────────

/**
 * Every state this module returns for the `category` facet. `category` is a
 * free-text, operator-entered field with no enum on the source doc (unlike
 * `kin_care_reports.status`/`invoices.status`), so this is a two-member
 * classification rather than a closed set of literal server codes: but the
 * same AO-12 rule applies: a blank/null category gets its own honest bucket
 * (`'uncategorized'`) instead of a fabricated category name, and the test is
 * always POSITIVE ("category is present and non-blank"), never "not one of
 * the known categories".
 */
export type TemplateCategoryState = 'categorized' | 'uncategorized';

export function templateCategoryState(category: string | null): TemplateCategoryState {
  return category !== null && category.trim() !== '' ? 'categorized' : 'uncategorized';
}

/**
 * The category text to actually show on a row, or `null` when there is none
 * to show: mirrors `TemplateCard`'s
 * `tpl.category?.takeIf { it.isNotBlank() }?.let { cat -> AuntieChip(...) }`:
 * the chip is omitted entirely for an uncategorized row (the
 * `ServicePill`-only-when-non-blank convention `KinTales.tsx` uses for
 * `serviceType`), never rendered with a fabricated "Uncategorized" label the
 * source doesn't have.
 */
export function templateCategoryDisplay(category: string | null): string | null {
  return templateCategoryState(category) === 'categorized' ? (category as string).trim() : null;
}

/**
 * Does this template belong to filter chip `filterCategory` (a real category
 * name from `listTemplateCategories`, never blank)? Case-insensitive, and
 * ported from the Kotlin's own null-safe `tpl.category.equals(opt, ignoreCase
 * = true)`: Kotlin's `String?.equals(other: String?, ignoreCase)` extension
 * returns `false` whenever exactly one side is null, so an uncategorized
 * template never matches a specific category chip: it only ever shows under
 * "All". The screen short-circuits "All" before calling this (there is no
 * "All" case to handle here), matching the source, which also never calls
 * this comparison for its "All" chip.
 */
export function categoryMatchesFilter(category: string | null, filterCategory: string): boolean {
  if (templateCategoryState(category) === 'uncategorized') return false;
  return (category as string).trim().toLowerCase() === filterCategory.trim().toLowerCase();
}

/**
 * How many templates carry category `name`, ported from the wasm chip's
 * `templates.count { it.category.equals(opt, ignoreCase = true) }`.
 */
export function categoryCount(templates: TemplateSummary[], name: string): number {
  return templates.filter((t) => categoryMatchesFilter(t.category, name)).length;
}

// ── editor form (create/edit) ───────────────────────────────────────────────
//
// Everything below backs TemplateEditor.tsx. All of it is validation/payload
// shaping ONLY: no callable, no React, so it is unit-testable in isolation
// exactly like the list helpers above.

/**
 * Matches the backend's own `templateId` regex EXACTLY
 * (`MyTribe/functions/src/admin/saveTemplate.ts`'s `Args.templateId`:
 * `z.string().min(1).max(120).regex(/^[a-zA-Z0-9_.-]+$/)`). Validating the
 * same pattern client-side turns a guaranteed `invalid-argument` round trip
 * into an inline message the operator sees before they ever click Save.
 */
export const TEMPLATE_ID_PATTERN = /^[a-zA-Z0-9_.-]+$/;

/** Mirrors the backend's own `.max(120)` on `templateId`, so the inline error can name the same limit the server enforces. */
export const TEMPLATE_ID_MAX_LENGTH = 120;

/**
 * The raw field values TemplateEditor.tsx holds in state, one `useState` slot
 * of untouched operator input each. `tagsInput` and `html` are plain strings
 * (a comma-separated line, and a possibly-empty textarea) rather than the
 * `string[]` / `string | null` shapes the save payload needs: that shaping
 * happens in `buildSaveTemplatePayload` below, kept separate from what the
 * form fields themselves look like.
 */
export interface TemplateFormFields {
  templateId: string;
  title: string;
  subject: string;
  body: string;
  html: string;
  description: string;
  category: string;
  tagsInput: string;
  /** I9: free-text guidance for the operator. Plain string; `''` when unset. */
  usageInstructions: string;
  /**
   * I9: the editable section rows. Held as-typed (a row can be half-filled while
   * the operator works); `buildSaveTemplatePayload` trims and drops any row whose
   * title is blank, the same way `parseTagsInput` drops blank tags.
   */
  sections: TemplateSection[];
  /** #953, visual templates: the frame's header-bar line. `''` on an old-format template. */
  headline: string;
  /** #953, visual templates: the stored content fragment the editor reads and writes. `''` on an old-format template. */
  content: string;
}

/** A fresh, empty section row for the editor's "Add section" control. */
export function blankSection(): TemplateSection {
  return { title: '', description: '' };
}

/** An editor pre-filled from an existing row (edit mode). templateId is carried through but the editor renders it read-only. */
export function templateToFormFields(tpl: TemplateSummary): TemplateFormFields {
  return {
    templateId: tpl.templateId,
    title: tpl.title,
    subject: tpl.subject,
    body: tpl.body,
    html: tpl.html ?? '',
    description: tpl.description ?? '',
    category: tpl.category ?? '',
    tagsInput: formatTagsInput(tpl.tags),
    usageInstructions: tpl.usageInstructions ?? '',
    // Copy each row so editing form state never mutates the loaded template.
    sections: (tpl.sectionDefinitions ?? []).map((s) => ({ ...s })),
    headline: tpl.headline ?? '',
    content: tpl.content ?? '',
  };
}

/** A blank form for create mode. Every field starts empty; nothing is pre-filled from a prior edit. */
export function blankFormFields(): TemplateFormFields {
  return {
    templateId: '',
    title: '',
    subject: '',
    body: '',
    html: '',
    description: '',
    category: '',
    tagsInput: '',
    usageInstructions: '',
    sections: [],
    headline: '',
    content: '',
  };
}

/**
 * Trims each section row and drops any whose title is blank (a titleless section
 * is meaningless and the backend rejects it). `description` may be empty. Mirrors
 * `parseTagsInput`'s drop-the-blanks behaviour for the structured-list case.
 *
 * #2084: only a row with nothing typed in it is dropped here. A row with a
 * description and no title is held back by `sectionTitleErrors` first, so the
 * editor never reaches this with text it would lose.
 */
export function parseSections(sections: TemplateSection[]): TemplateSection[] {
  return sections
    .map((s) => ({ title: s.title.trim(), description: s.description.trim() }))
    .filter((s) => s.title !== '');
}

/** #2084: what a section row with text and no title says, beside its title box. */
export const SECTION_TITLE_REQUIRED = 'Give this section a title, or remove it.';

/**
 * #2084: the rows that would lose typed text on save, by index. A row with a
 * description and a blank title used to be dropped while the toast said Saved.
 * Now Save stops and the row says why. A row with nothing typed in it is still
 * dropped quietly: there is nothing to lose.
 */
export function sectionTitleErrors(sections: TemplateSection[]): Record<number, string> {
  const out: Record<number, string> = {};
  sections.forEach((s, i) => {
    if (s.title.trim() === '' && s.description.trim() !== '') out[i] = SECTION_TITLE_REQUIRED;
  });
  return out;
}

/**
 * Splits the editor's single comma-separated tags line into the trimmed,
 * non-blank tag list the backend expects, dropping any run of blank entries a
 * trailing/doubled comma would otherwise produce (`"a, , b,"` -> `["a", "b"]`).
 */
export function parseTagsInput(raw: string): string[] {
  return raw
    .split(',')
    .map((t) => t.trim())
    .filter((t) => t !== '');
}

/** The inverse of `parseTagsInput`, for pre-filling the editor from an existing row's `tags: string[]`. */
export function formatTagsInput(tags: string[]): string {
  return tags.join(', ');
}

/**
 * templateId field error, or `null` when it is valid. Only checked in CREATE
 * mode: the id is the Firestore doc path segment, so an edit never changes it
 * (see TemplateEditor.tsx), and re-validating an already-saved id on every
 * edit would risk rejecting a legacy id the backend already accepted under a
 * looser or since-changed rule.
 */
export function templateIdError(id: string): string | null {
  const trimmed = id.trim();
  if (trimmed === '') return 'Template key is required.';
  if (trimmed.length > TEMPLATE_ID_MAX_LENGTH) {
    return `Template key must be ${TEMPLATE_ID_MAX_LENGTH} characters or fewer.`;
  }
  if (!TEMPLATE_ID_PATTERN.test(trimmed)) {
    return 'Template key may only use letters, numbers, underscore, period, and hyphen.';
  }
  return null;
}

/**
 * The single blocking error for the whole form, or `null` when it is ready to
 * submit. Checked in this order because a missing/malformed key is the most
 * likely mistake on a brand-new template and the operator should see that
 * before anything else. Only `templateId` (create-only), `subject`, and
 * `body` are required: `title`/`description`/`category`/`tags`/`html` are all
 * optional on the backend (`Args` schema), and the editor does not invent a
 * stricter rule than the server enforces.
 */
export function templateFormError(
  fields: Pick<TemplateFormFields, 'templateId' | 'subject' | 'body'>,
  opts: { isCreate: boolean },
): string | null {
  return templateFieldErrors(fields, opts)[0]?.message ?? null;
}
/**
 * #1614: every blocking problem in the form at once, each tied to its field,
 * in the order the form reads (key, subject, body). The single-message
 * `templateFormError` above is the first of these. The editor draws each one at
 * its own field and clears it when that field is edited.
 */
export type TemplateErrorField = 'templateId' | 'subject' | 'body' | 'html' | 'headline' | 'content';
export interface TemplateFieldError {
  field: TemplateErrorField;
  message: string;
}

/** `{{!-- note --}}`, `{{! note}}` and an escaped `\{{field}}`: text the sender prints or drops, never fills. */
const NOT_MARKUP = /\{\{!--[\s\S]*?--\}\}|\{\{![\s\S]*?\}\}|\\\{\{[\s\S]*?\}\}/g;

/** `{{#if x}}`, `{{^if x}}`, `{{else}}`, `{{/if}}`, read for pairing only. */
const BLOCK_TAG = /\{\{~?\s*(?:([#^])\s*([A-Za-z_][\w-]*)|\/\s*([A-Za-z_][\w-]*)|(else))\b[^}]*?~?\}\}/g;

/**
 * #2251: the sentence for a field whose `{{#if}}` blocks do not pair up, or
 * that holds half a merge field, or null. The same sentences the server's
 * `saveTemplate` refuses with (`lib/templateValidation.ts`), so a Save that is
 * refused here and one refused there read the same. Narrower than the server:
 * it only catches what it can be sure of, and the server is the last word on
 * the rest, which the editor draws at the same field.
 *
 * Before this a subject like `{{#if isQuote}}Your quote is ready` saved, and
 * every send of that notice then failed.
 */
export function templateMarkupError(label: string, value: string): string | null {
  if (!value.includes('{{') && !value.includes('}}')) return null;
  const fail = (detail: string) => `${label} cannot be sent as written. ${detail}`;
  // A comment or an escaped `\{{` is never filled in, so a tag written inside
  // one pairs with nothing and still sends (#2251 review).
  const read = value.replace(NOT_MARKUP, '');
  const open: string[] = [];
  for (const m of read.matchAll(BLOCK_TAG)) {
    const opener = m[2];
    const closer = m[3];
    if (opener) {
      open.push(opener);
    } else if (closer) {
      const top = open.pop();
      if (top === undefined) {
        return fail(`{{/${closer}}} closes a part that was never opened. Remove it, or add the {{#${closer}}} it belongs to.`);
      }
      if (top !== closer) return fail(`{{#${top}}} is closed with {{/${closer}}}. Close it with {{/${top}}}.`);
    } else if (open.length === 0) {
      return fail('{{else}} sits outside any {{#if}}. Move it between an {{#if}} and its {{/if}}, or remove it.');
    }
  }
  const last = open.pop();
  if (last !== undefined) return fail(`{{#${last}}} is never closed. Add {{/${last}}} where that part ends.`);
  // Half a field: `{{kinName` with no closing brackets before the next field.
  const opens = read.split('{{').slice(1);
  if (opens.some((rest) => !rest.includes('}}'))) {
    return fail('A field is not written correctly. Each field needs two curly brackets on both sides, like {{kinName}}.');
  }
  return null;
}

export function templateFieldErrors(
  fields: Pick<TemplateFormFields, 'templateId' | 'subject' | 'body'> & { html?: string },
  opts: { isCreate: boolean },
): TemplateFieldError[] {
  const out: TemplateFieldError[] = [];
  if (opts.isCreate) {
    const idError = templateIdError(fields.templateId);
    if (idError) out.push({ field: 'templateId', message: idError });
  }
  if (fields.subject.trim() === '') out.push({ field: 'subject', message: 'Subject is required.' });
  else pushMarkup(out, 'subject', 'The subject', fields.subject);
  if (fields.body.trim() === '') out.push({ field: 'body', message: 'Body is required.' });
  else pushMarkup(out, 'body', 'The body', fields.body);
  pushMarkup(out, 'html', 'The HTML', fields.html ?? '');
  return out;
}

function pushMarkup(out: TemplateFieldError[], field: TemplateErrorField, label: string, value: string): void {
  const message = templateMarkupError(label, value);
  if (message) out.push({ field, message });
}
/**
 * The exact `saveTemplate` callable payload for these form fields. Mirrors
 * `saveTemplateHandler`'s `Args` shape field-for-field
 * (`MyTribe/functions/src/admin/saveTemplate.ts`):
 *
 *  - `title` / `description` / `category` are OPTIONAL strings on the
 *    backend, not nullable (`z.string().optional()`, no `.nullable()`). A
 *    blank field is omitted from the payload entirely (`undefined`), never
 *    sent as `null`: an explicit `null` for any of these three would fail the
 *    server's zod parse with `invalid-argument`. Omitting `title` also lets
 *    the backend's own `title: args.title ?? args.templateId` fallback apply,
 *    matching `templateRowTitle`'s read-side fallback above.
 *  - `html` is the one field the backend DOES accept `null` for
 *    (`z.string().max(50000).nullable().optional()`), matching
 *    `TemplateSummary.html: string | null`. A blank html field is sent as
 *    `null`, not omitted, so a save that clears existing HTML actually clears
 *    it rather than leaving the old value (`{ merge: true }` on the backend
 *    would otherwise keep a field that is left out of the payload).
 *  - `tags` is always sent, including an empty array for "no tags": the
 *    backend does `args.tags ?? []` either way, and sending `[]` explicitly is
 *    what lets a save actually CLEAR a template's existing tags.
 *
 * Caller is expected to have already checked `templateFormError` returns
 * `null` before calling this: it does not re-validate.
 */
export interface SaveTemplatePayload {
  templateId: string;
  subject: string;
  body: string;
  html: string | null;
  title?: string;
  description?: string;
  tags: string[];
  category?: string;
  /**
   * I9: always sent (a possibly-empty string / array), the same as `tags` above,
   * so a save can CLEAR them. The backend writes them only because the field is
   * present; an older client that omits them leaves any existing value intact
   * (see `saveTemplate.ts`).
   */
  usageInstructions: string;
  sectionDefinitions: TemplateSection[];
  /**
   * Issue #468: sent as `true` only from the New Template path, where it makes
   * the server refuse a key that already exists instead of upserting over it.
   * Omitted when editing, so an edit stays the upsert it has always been.
   */
  expectNew?: boolean;
}

/**
 * #953: the `saveTemplate` payload for a visual template. No `body` and no
 * `html` key at all: the server generates both at send time, and PR 2's check
 * refuses a visual save that carries a body.
 */
export interface SaveVisualTemplatePayload {
  templateId: string;
  subject: string;
  format: 'visual';
  headline: string;
  content: string;
  title?: string;
  description?: string;
  tags: string[];
  category?: string;
  usageInstructions: string;
  sectionDefinitions: TemplateSection[];
  expectNew?: boolean;
}

export function buildSaveTemplatePayload(
  fields: TemplateFormFields,
  opts: { isCreate?: boolean } = {},
): SaveTemplatePayload {
  const title = fields.title.trim();
  const description = fields.description.trim();
  const category = fields.category.trim();
  const html = fields.html.trim();

  return {
    templateId: fields.templateId.trim(),
    subject: fields.subject.trim(),
    body: fields.body.trim(),
    html: html === '' ? null : html,
    ...(title !== '' ? { title } : {}),
    ...(description !== '' ? { description } : {}),
    ...(category !== '' ? { category } : {}),
    tags: parseTagsInput(fields.tagsInput),
    usageInstructions: fields.usageInstructions.trim(),
    sectionDefinitions: parseSections(fields.sections),
    ...(opts.isCreate ? { expectNew: true } : {}),
  };
}

// ── #953 visual templates ───────────────────────────────────────────────────

/**
 * Old format = no `format` at all (subject, body and optional html). The
 * Template Bank badges these; the editor offers Convert.
 *
 * #953 Ruling C13: a `format` that is set but is not `'visual'` is NOT old
 * format. It is a shape this admin does not know yet, and CALLABLE_CONTRACT.md
 * says any non-null value this client cannot handle opens read-only. Treating
 * it as old would offer Convert, and an old-format save deletes the visual
 * fields on the server.
 */
export function isOldFormat(tpl: Pick<TemplateSummary, 'format'>): boolean {
  return tpl.format == null;
}

/**
 * Which editor a template opens in. `null` is create mode, and new templates
 * are visual. `'readonly'` is a stored format this admin cannot edit (C13).
 */
export type TemplateEditorMode = 'visual' | 'old' | 'readonly';

export function templateEditorMode(tpl: Pick<TemplateSummary, 'format'> | null): TemplateEditorMode {
  if (tpl === null || tpl.format === 'visual') return 'visual';
  return isOldFormat(tpl) ? 'old' : 'readonly';
}

/** The single blocking error for a visual template, or null. Same order and key rules as `templateFormError`. */
export function visualFormError(
  fields: Pick<TemplateFormFields, 'templateId' | 'subject' | 'headline' | 'content'>,
  opts: { isCreate: boolean },
): string | null {
  return visualFieldErrors(fields, opts)[0]?.message ?? null;
}
/** #1614: every blocking problem in a visual template, per field. See `templateFieldErrors`. */
export function visualFieldErrors(
  fields: Pick<TemplateFormFields, 'templateId' | 'subject' | 'headline' | 'content'>,
  opts: { isCreate: boolean },
): TemplateFieldError[] {
  const out: TemplateFieldError[] = [];
  if (opts.isCreate) {
    const idError = templateIdError(fields.templateId);
    if (idError) out.push({ field: 'templateId', message: idError });
  }
  if (fields.subject.trim() === '') out.push({ field: 'subject', message: 'Subject is required.' });
  else pushMarkup(out, 'subject', 'The subject', fields.subject);
  if (fields.headline.trim() === '') out.push({ field: 'headline', message: 'Headline is required.' });
  else pushMarkup(out, 'headline', 'The headline', fields.headline);
  if (!hasTextBlock(fields.content)) out.push({ field: 'content', message: 'The email needs some content.' });
  else pushMarkup(out, 'content', 'The email', fields.content);
  return out;
}
/** The exact visual `saveTemplate` payload. Optional-field rules match `buildSaveTemplatePayload`. */
export function buildVisualSavePayload(
  fields: TemplateFormFields,
  opts: { isCreate?: boolean } = {},
): SaveVisualTemplatePayload {
  const title = fields.title.trim();
  const description = fields.description.trim();
  const category = fields.category.trim();
  return {
    templateId: fields.templateId.trim(),
    subject: fields.subject.trim(),
    format: 'visual',
    headline: fields.headline.trim(),
    content: fields.content,
    ...(title !== '' ? { title } : {}),
    ...(description !== '' ? { description } : {}),
    ...(category !== '' ? { category } : {}),
    tags: parseTagsInput(fields.tagsInput),
    usageInstructions: fields.usageInstructions.trim(),
    sectionDefinitions: parseSections(fields.sections),
    ...(opts.isCreate ? { expectNew: true } : {}),
  };
}

export interface TemplateFieldSet {
  /** The notification key the preview samples, or null when no notification sends this template. */
  catalogKey: string | null;
  fields: string[];
  /** Where `fields` came from: the notification catalog, or the template's own existing tokens. */
  source: 'catalog' | 'template';
}

/**
 * #953, carried to Task 7: `this`/`this.*` names a field local to an
 * `{{#each}}` loop body (`{{this.weekday}}`, `{{this.date}}` -- both seeded
 * in `assignment.assigned` and `kincare.booking.confirm`), not a top-level
 * merge field the operator can insert anywhere else in the email. `tokensIn`
 * cannot tell a loop-scoped name from a real one, so the fallback below
 * (built from a template's own already-used tokens, not the server's
 * catalog) filters them out here, at the source: "Insert field" must never be
 * built with `{{this}}` or `{{this.weekday}}` in its list.
 */
function isLoopScopedToken(name: string): boolean {
  return name === 'this' || name.startsWith('this.');
}

/**
 * The merge fields "Insert field" offers. A notification row names the
 * template that actually renders its email after bindings (`templates.email`),
 * and `mergeFields` is `TEMPLATE_FIELDS[key]` projected by the server. When no
 * notification sends the template (invites and recovery go through
 * `sendFromTemplate` by key), the only honest list is the fields the template
 * already uses.
 */
export function fieldsForTemplate(
  catalog: ReadonlyArray<Pick<NotificationCatalogEntry, 'key' | 'templates' | 'mergeFields'>>,
  templateId: string,
  alreadyUsed: readonly string[],
): TemplateFieldSet {
  const id = templateId.trim();
  const matches = catalog.filter((entry) => entry.templates['email'] === id);
  if (matches.length === 0) {
    const fields = [...new Set(alreadyUsed)].filter((name) => !isLoopScopedToken(name)).sort();
    return { catalogKey: null, fields, source: 'template' };
  }
  return {
    catalogKey: matches[0]!.key,
    fields: [...new Set(matches.flatMap((entry) => [...entry.mergeFields]))].sort(),
    source: 'catalog',
  };
}

/**
 * #2082: the merge-field chips an OLD FORMAT template offers. They used to be
 * one fixed list of twelve for every template, so the two portal invites showed
 * `kinName` and `serviceType` and none of the fields they use. A template now
 * offers its own: what the notification that sends it fills in, or when no
 * notification sends it the fields it already uses. Only a template that uses
 * no field yet and has no sender falls back to [fallback], so a new one still
 * has something to start from.
 */
export function oldFormatFieldKeys(set: TemplateFieldSet, fallback: readonly string[]): string[] {
  return set.fields.length > 0 ? [...set.fields] : [...fallback];
}
