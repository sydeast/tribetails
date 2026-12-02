import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { FieldValue } from 'firebase-admin/firestore';
import { z } from 'zod';
import { db } from '../lib/firestoreAdmin';
import { logEvent } from '../lib/logger';
import { initSentry } from '../lib/sentry';
import { wrapAdminCallable } from '../lib/wrapAdminCallable';
import { TRIBETAILS_CORS } from '../lib/cors';
import { writeAuditEntry } from '../lib/writeAuditEntry';
import { AUDIT_EVENTS } from '../lib/auditEvents';
import { sanitizeEmailContent } from '../lib/emailContent';
import {
  TEMPLATE_ID_MAX_LENGTH,
  TEMPLATE_ID_PATTERN,
  TEMPLATE_ID_RULE,
  TEMPLATE_MARKUP_REFUSAL,
  emailMarkupErrors,
  noTripleStash,
  type TemplateMarkupRefusalDetails,
  noUnquotedAttributeMerge,
  tripleStashMessage,
  unquotedAttributeMessage,
} from '../lib/templateValidation';

// The triple-stash guard and the id rule moved to `lib/templateValidation.ts`
// under issue #468, when the bulk importer became a second door into the same
// three collections. The rules are unchanged; they simply stopped being local
// to this file, so a template an operator cannot type here is also a template
// they cannot smuggle in through an import. The reasoning behind the guard
// itself now lives in that module.

/**
 * The machine-readable half of the "that key is taken" refusal, so a client can
 * branch on it without matching prose. Mirrors `deleteTemplate`'s
 * `LIVE_CATALOG_KEY_REFUSAL` convention.
 */
export const TEMPLATE_EXISTS_REFUSAL = 'template-exists';

export interface TemplateExistsDetails {
  reason: typeof TEMPLATE_EXISTS_REFUSAL;
  templateId: string;
}

/**
 * Firestore reports a losing `create()` as gRPC status 6, ALREADY_EXISTS. The
 * code arrives as a number from the real client and as a string from some
 * emulator and test doubles, so both are accepted.
 */
function isAlreadyExists(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return code === 6 || code === 'already-exists' || code === 'ALREADY_EXISTS';
}

/** #2084: the refusal for a section row saved without a title. */
export const SECTION_TITLE_REQUIRED = 'Every section needs a title. Give the untitled section a title, or remove it.';

// Exported for the recursive callable-contract freeze (nested/effects shape).
export const Args = z.object({
  templateId: z
    .string()
    .min(1)
    .max(TEMPLATE_ID_MAX_LENGTH)
    .regex(TEMPLATE_ID_PATTERN, { message: TEMPLATE_ID_RULE }),
  subject: z.string().min(1).max(500).refine(noTripleStash, {
    message: tripleStashMessage('subject'),
  }),
  // #953: optional because a visual save carries no body at all (generated at
  // send time from headline + content). The cross-field rule below still
  // requires it for an old-format save.
  body: z.string().min(1).max(20000).refine(noTripleStash, {
    message: tripleStashMessage('body'),
  }).optional(),
  html: z.string().max(50000).nullable().optional()
    .refine((s) => s == null || noTripleStash(s), {
      message: tripleStashMessage('html'),
    })
    // #892 review 2: the same unquoted-attribute rule the importer applies, so
    // the authoring door cannot store what the import door refuses.
    .refine((s) => s == null || noUnquotedAttributeMerge(s), {
      message: unquotedAttributeMessage('html'),
    }),
  title: z.string().max(200).optional(),
  description: z.string().max(1000).optional(),
  tags: z.array(z.string().max(60)).max(20).optional(),
  category: z.string().max(60).optional(),
  // I9: operator-authoring metadata. Not Handlebars-rendered to kinfolk (unlike
  // subject/body/html), so they carry no triple-stash guard, matching the
  // unguarded title/description/tags convention above.
  usageInstructions: z.string().max(2000).optional(),
  sectionDefinitions: z
    .array(
      z.object({
        // #2084: a section with no title is refused in words, never dropped:
        // its description is text the operator typed. Blank or spaces only.
        title: z
          .string()
          .min(1, { message: SECTION_TITLE_REQUIRED })
          .max(200)
          .refine((t) => t.trim() !== '', { message: SECTION_TITLE_REQUIRED }),
        description: z.string().max(1000),
      }),
    )
    .max(50)
    .optional(),
  // "I am creating this template, not editing one." Optional, because this
  // callable has always been an upsert and the superseded Compose clients still
  // call it without the flag; absent means the old behaviour exactly.
  //
  // Issue #468: the editors on both clients offer a New Template button that
  // lets the operator type the key, and neither checked whether that key was
  // already taken. Web checked nothing, so naming an existing template silently
  // replaced its subject and body. Android compared against the page of
  // templates it happened to have loaded, which misses anything further down
  // the list. Both are the same mistake at different depths: only the server
  // knows what exists. With this set, the write becomes `create()`, which fails
  // natively when the document is there, so there is no read-then-write window
  // for a second operator to land in.
  // #953: the visual format. Body and html are generated at send time, so a
  // visual save carries neither.
  format: z.literal('visual').optional(),
  headline: z.string().max(300).refine(noTripleStash, { message: tripleStashMessage('headline') }).optional(),
  content: z.string().max(50000).optional(),
  expectNew: z.boolean().optional(),
});

/**
 * The cross-field rules a plain `z.object` cannot express: a visual save must
 * carry neither `body` nor `html` (they are generated at send time) and must
 * carry both `headline` and `content`; an old-format save still requires
 * `body`. Kept separate from `Args` per the controller ruling, so
 * `test/callableContract.test.ts`'s frozen-signature check keeps reading the
 * plain object `Args` (and its `.shape`) rather than the `superRefine` result.
 */
export const SaveTemplateInput = Args.superRefine((a, ctx) => {
  if (a.format === 'visual') {
    if (a.body !== undefined || (a.html !== undefined && a.html !== null)) {
      ctx.addIssue({ code: 'custom', message: 'A visual template has no body or html; they are generated at send time.' });
    }
    if (!a.headline || a.headline.trim() === '') ctx.addIssue({ code: 'custom', message: 'The headline is empty.' });
    if (!a.content) ctx.addIssue({ code: 'custom', message: 'The email body is empty.' });
  } else if (!a.body) {
    ctx.addIssue({ code: 'custom', message: 'body is required.' });
  }
});

export async function saveTemplateHandler(
  req: CallableRequest<unknown>,
): Promise<{ templateId: string; warnings: string[] }> {
  initSentry();
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign-in required.');
  const parsed = SaveTemplateInput.safeParse(req.data);
  if (!parsed.success) {
    // Deduplicated: an empty section title fails two checks with one sentence (#2084).
    throw new HttpsError('invalid-argument', [...new Set(parsed.error.issues.map((i) => i.message))].join(' '));
  }
  const args = parsed.data;

  const visual = args.format === 'visual';
  let content: string | undefined;
  if (visual) {
    const cloud = process.env.CLOUDINARY_CLOUD_NAME ?? '';
    // #953 review fix: without a configured Cloudinary cloud name the sanitizer
    // cannot build a matching image-src prefix, so every <img> is silently
    // stripped as "not from your Cloudinary library" -- an issue this callable
    // deliberately does not treat as blocking (see the filter below). Left
    // alone, that means a save with an image "succeeds" but the image never
    // makes it into the stored template. Refuse outright so the operator learns
    // the server needs configuring, instead of finding out when the email goes
    // out with no picture.
    if (!cloud && /<img\b/i.test(args.content!)) {
      throw new HttpsError('failed-precondition', 'Image uploads are not configured on the server (CLOUDINARY_CLOUD_NAME).');
    }
    const r = sanitizeEmailContent(args.content!, cloud);
    // "Removed an image" is a silent best-effort cleanup, not a refusal: the
    // sanitizer already dropped the offending tag, so the save still succeeds.
    const blocking = r.issues.filter((i) => !i.startsWith('Removed an image'));
    if (blocking.length) throw new HttpsError('invalid-argument', blocking.join(' '));
    content = r.content;
  }

  // #2251: a field the sender cannot fill in is refused here, beside its box,
  // rather than stored to fail every send of the notice later. Checked on what
  // would be stored (the sanitized content), with the same scan the importer
  // and the text and push door run.
  const fieldErrors = visual
    ? emailMarkupErrors({ subject: args.subject, headline: args.headline, content })
    : emailMarkupErrors({ subject: args.subject, body: args.body, html: args.html });
  if (Object.keys(fieldErrors).length > 0) {
    const details: TemplateMarkupRefusalDetails = { reason: TEMPLATE_MARKUP_REFUSAL, fieldErrors };
    throw new HttpsError('invalid-argument', Object.values(fieldErrors).join(' '), details);
  }

  const ref = db().doc(`emailTemplates/${args.templateId}`);
  const snap = await ref.get();
  const isCreate = !snap.exists;

  const data: Record<string, unknown> = {
    subject: args.subject,
    ...(visual
      ? {
          format: 'visual' as const,
          headline: args.headline!.trim(),
          content,
          // A visual save replaces whatever old-format body/html were there,
          // so `sendPartsFor` never sees a document with both. `set(merge:
          // true)` needs these sentinels; `create()` on a brand-new doc has
          // nothing to delete, so they are stripped below before that call.
          body: FieldValue.delete(),
          html: FieldValue.delete(),
        }
      : {
          body: args.body,
          html: args.html ?? null,
          // Controller ruling (#953): an old-format save must also turn a
          // document that used to be visual back into an old-format one, or
          // `sendPartsFor` keeps reading the stale `format: 'visual'` /
          // `headline` / `content` at send time even though the operator just
          // replaced them with body/html. `set(merge: true)` needs these
          // sentinels; `create()` on a brand-new doc has nothing to delete, so
          // they are stripped below before that call.
          format: FieldValue.delete(),
          headline: FieldValue.delete(),
          content: FieldValue.delete(),
        }),
    title: args.title ?? args.templateId,
    description: args.description ?? null,
    tags: args.tags ?? [],
    category: args.category ?? null,
    updatedAt: FieldValue.serverTimestamp(),
    updatedBy: uid,
    ...(isCreate ? { createdAt: FieldValue.serverTimestamp(), createdBy: uid } : {}),
  };
  // I9 backward compat: write the two new fields ONLY when the caller supplied
  // them. Under {merge:true} this means an older client (the Compose web/android
  // apps, which do not know these fields) that omits them never clobbers a value
  // a newer client set. The React editor always sends them (a possibly-empty
  // string / array), so clearing them from that surface still works.
  if (args.usageInstructions !== undefined) data.usageInstructions = args.usageInstructions;
  if (args.sectionDefinitions !== undefined) data.sectionDefinitions = args.sectionDefinitions;

  if (args.expectNew) {
    // `create()` rather than the read above plus a set, so two operators naming
    // the same key at once cannot both believe they made it. The read is still
    // worth keeping for the friendlier message in the common case.
    // `create()` refuses a `FieldValue.delete()` sentinel outright (there is
    // nothing on a brand-new document to delete), unlike `set(merge: true)`.
    // Only one side ever holds sentinels here, matching whichever branch above
    // built `data`.
    if (visual) {
      delete data.body;
      delete data.html;
    } else {
      delete data.format;
      delete data.headline;
      delete data.content;
    }
    try {
      await ref.create(data);
    } catch (err) {
      if (!isCreate || isAlreadyExists(err)) {
        throw new HttpsError(
          'already-exists',
          `A template with the key ${args.templateId} already exists. ` +
            `Pick a different key, or close this and edit the existing template.`,
          { reason: TEMPLATE_EXISTS_REFUSAL, templateId: args.templateId },
        );
      }
      throw err;
    }
  } else {
    await ref.set(data, { merge: true });
  }

  // Hybrid category pool: persist the chosen category into `template_categories`
  // so it survives even if this template is later deleted, and so `listCategories`
  // surfaces admin-added categories before any template uses them. Idempotent
  // (doc id = slug). Best-effort: a pool-write failure must not fail the template
  // save (the category still surfaces via the distinct-on-templates half of the
  // union), but it is logged loudly rather than swallowed.
  if (args.category && args.category.trim()) {
    const name = args.category.trim();
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    if (slug) {
      try {
        await db().doc(`template_categories/${slug}`).set(
          { name, updatedAt: FieldValue.serverTimestamp(), updatedBy: uid },
          { merge: true },
        );
      } catch (e) {
        logEvent({
          severity: 'warn',
          function: 'saveTemplate',
          event: 'admin.category.upsert.failed',
          uid,
          extra: { category: name, error: e instanceof Error ? e.message : String(e) },
        });
      }
    }
  }

  // #2086: the Activity Log line. A line that fails to write does not undo
  // the change, which has already happened.
  const words = await import('../lib/activityWords.js');
  await writeAuditEntry({
    status: 'SUCCESS',
    event: isCreate ? AUDIT_EVENTS.TEMPLATE_CREATED : AUDIT_EVENTS.TEMPLATE_SAVED,
    severity: 'info',
    actorRole: 'AUNTIE',
    actorUid: uid,
    description: words.templateSavedWords(isCreate, words.templateName({ title: args.title, subject: args.subject })),
    payload: { templateId: args.templateId },
  }).catch((err) => {
    logEvent({
      severity: 'warn',
      function: 'saveTemplate',
      event: 'audit.write.failed',
      uid,
      errorMessage: (err as Error)?.message,
    });
  });
  logEvent({
    severity: 'info',
    function: 'saveTemplate',
    event: isCreate ? 'admin.template.created' : 'admin.template.updated',
    uid,
    extra: { templateId: args.templateId, category: args.category ?? null },
  });
  // #2081: a field no sender fills in is a warning, never a refusal. The save
  // above has already happened; a failed bindings read only costs the warning.
  const fieldCheck = await import('../lib/templateFieldWarnings.js');
  const warnings = await fieldCheck
    .templateFieldWarnings(
      args.templateId,
      visual
        ? { subject: args.subject, headline: args.headline, content }
        : { subject: args.subject, body: args.body, html: args.html },
    )
    .then(
      (r) => r.warnings,
      (err) => {
        logEvent({
          severity: 'warn',
          function: 'saveTemplate',
          event: 'admin.template.field_check.failed',
          uid,
          errorMessage: (err as Error)?.message,
        });
        return [] as string[];
      },
    );
  return { templateId: args.templateId, warnings };
}

export const saveTemplate = onCall(
  { region: 'us-central1', cors: TRIBETAILS_CORS, secrets: ['SENTRY_DSN', 'CLOUDINARY_CLOUD_NAME'] },
  wrapAdminCallable('saveTemplate', saveTemplateHandler),
);
