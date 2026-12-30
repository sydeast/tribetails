# Cross-app callable contract (AO-8)

MyTribe callables are the contract. Three clients hand-mirror them: the AuntieOS
admin (React `auntieos-admin/src/api/*.ts`), the Compose app (`web/composeApp`
`FirestoreClient.kt`), and android (`AuntieRepository.kt`). This file is the
single human source those mirrors are built from.

`functions/test/callableContract.test.ts` freezes the REQUEST field set of the
widget callables below and fails on drift. When you change a shape on purpose:
edit that test's frozen set, edit this file, and edit all three client mirrors in
the same change.

**Responses on the INVOICE MONEY SURFACE are machine-checked as of 2026-07-28
(ADR-0001 step W3-1).** Every callable that reads or writes an invoice, a
payment or a quote exports a `Result` zod schema beside its `Args`, parses its
outbound value through it (`src/lib/callableResponse.ts`), and has that shape
frozen by the same recursive walker the deep request shapes use. That set is
21 on the invoice side (19 at W3-1, plus `getInvoiceLedger` in A1 and
`listPayments` beside it). **The
BOOKING family joined it on 2026-08-01 (ADR-0003's follow-up, once the
precondition ADR-0003 named was met):** `getMyBookings`, `requestBooking`,
`requestBookingCancellation`, `addBookingNote`, `addInternalBookingNote`,
`createMultiDateBookingRequest`, `rescheduleBooking`, `manageBookingSeries`,
`batchUpdateBookings` each export a `Result` (and, all but `getMyBookings`,
an `Args`), validate outbound the same way, and are generated into the
Contracts module through `scripts/contracts/registry.ts`'s
`BOOKING_CONTRACT_REGISTRY`, exactly as the 21 invoice callables are through
`INVOICE_CONTRACT_REGISTRY`. For those 30, this doc is documentation and the
schema is the authority. Every OTHER callable's response is still doc-only
and this file remains its review anchor; closing that gap is a later PR.

A response that fails its own schema is LOGGED AT ERROR AND RETURNED UNCHANGED,
never refused. The response is built after the write commits, these writes are
non-idempotent and carry no client request id, and every client renders a
failure as a retry affordance, so throwing would turn a description bug into a
double collection. The failure surfaces as `callable.response.contractViolation`
at `severity: 'error'` plus a Sentry exception naming the field PATHS (never the
values: these responses carry household names and addresses). The schemas are
`.strict()`, so an ADDED field is reported rather than absorbed.

Frozen request shapes:

- Widget callables (AO-35/39/40/41): `optimizeRoute`, `logExpense`, `listExpenses`,
  `adjustSupply`, `upsertSupply`, `upsertExpiration`. (`listSupplies` /
  `listExpirations` take no args.)
- Money + state mutations (added 2026-07-21): `createInvoice`, `createQuote`,
  `markInvoicePaid`, `assignTemplate`. Flat shapes, so a top-level key freeze is
  accurate.
- Billing data repair (added 2026-07-25): `repairInvoicePayments`. Frozen because
  its `mode` field is what separates a read-only report from a billing mass
  write.
- Operator preferences (added 2026-07-25): `saveDashboardLayout`. One field, but
  the VALUE is the contract (a "key:size" token), so the guard freezes the token
  regex alongside the key set.
- Staff Account profile (added 2026-11-14, #2287): `saveMyStaffProfile`. Six
  text keys and no uid. The absence of a uid is part of the contract: the
  record written is the caller's.
- Invoice write funnel W2-1 (added 2026-07-28, ADR-0002): `linkInvoiceSessions`,
  `recordPayment`. Frozen from birth: android's W2-2 mirror is built FROM these
  shapes rather than reverse-engineered later. Both are flat (`sessionIds` is an
  array of plain strings, like `createQuote`'s).
- Booking status transitions (added 2026-08-01, A3): `transitionBookingStatus`.
  Frozen from birth for the same reason the W2-1 pair was: it replaces a direct
  client write on two clients at once, so two hand-built mirrors are aimed at
  the shape the day it lands. The VALUES are frozen alongside the keys (the
  action set, each action's target status, each action's allowed-from set, and
  both refusal detail codes), because both clients send and branch on them and
  `shapeKeys` cannot see inside an enum.

The booking family (`getMyBookings`, `requestBooking`,
`requestBookingCancellation`, `addBookingNote`, `addInternalBookingNote`,
`createMultiDateBookingRequest`, `rescheduleBooking`, `manageBookingSeries`,
`batchUpdateBookings`) is NOT in the `shapeKeys`/`shapeSignature` list above;
it does not need to be. `contracts:check` regenerates the whole Contracts
module from these 9 `Args`/`Result` pairs and fails on any byte of diff, which
catches every rename or added/removed field `shapeKeys` would and also catches
the RESPONSE side, which `shapeKeys` never could. `requestBooking`'s `Args` is
a deliberate superset of the two shapes its handler actually parses
(`MultiArgs`/`LegacyArgs`, still separate and unexported); see the comment
beside `export const Args` in `src/portal/requestBooking.ts` for why that is
safe and what it costs.

Coverage reality, so nobody over-trusts this: the admin invokes ~50 MyTribe
callables; the above 13 are frozen by `shapeKeys`/`shapeSignature`, and the 28
invoice + booking callables are frozen more strongly by `contracts:check`
(overlapping zero: no callable is on both lists). The measured surface, not
the stale "~26":

- Nested / effects shapes (added 2026-07-21), frozen by RECURSIVE signature:
  `saveFormSchema` (3-level `schema.sections[].fields[]`), `saveTemplate`
  (`sectionDefinitions[]`, plus `expectNew` added under issue #468 so a create
  refuses an id that is already taken instead of upserting over it; #953 added
  the visual format's `format` (literal `'visual'`), `headline` and `content`,
  and made `body` optional, since a visual save carries neither `body` nor
  `html` — those are generated at send time. The cross-field rule (a visual
  save must omit `body`/`html` and supply both `headline` and `content`; an
  old-format save still needs `body`) lives in a `superRefine` wrapper,
  `SaveTemplateInput`, kept separate from the frozen `Args` object),
  `importSeedTemplates` (`dryRun`, `onlyIds[]`, `overwriteIds[]`, issue #468,
  frozen from birth because the React admin and the Android Templates screen
  both hand-mirror it), `broadcastMessage` (a `.superRefine` ZodEffects wrapping
  a nested `criteria`; it took an optional `idempotencyKey` in #814, shaped
  `bcast_<millis>_<suffix>`, which becomes the `broadcasts/{id}` document id,
  the row is now written BEFORE the fan-out so there is something for a second
  attempt to collide with, and a deduped reply carries `deduped: true` with the
  stored counts. An all-failed attempt leaves the row at `fanoutState: 'failed'`
  and is the one state a same-key retry may re-run from, because nobody heard
  anything). #825 gave the same treatment to the four MONEY callables —
  `recordPayment` (`pay_`), `markInvoicePaid` (`ipay_`), `createInvoice`
  (`inv_`) and `createQuote` (`quot_`) — and to `payInvoice`, whose key is
  handed to STRIPE as a request option rather than checked here, because the
  duplicate a replay makes is a second Checkout Session in Stripe's database
  and both stay payable. All five are optional, so every frozen shape stays a
  SUPERSET. The four Firestore ones use a TRANSACTION rather than #814's bare
  `create()` claim: each moves a second thing beside its anchor row (a family
  balance, an invoice's settlement, a sequence value from
  `counters/invoiceNumber`), so the read that finds a prior attempt and the
  writes it cancels have to share one snapshot. See
  `src/lib/moneyIdempotency.ts`. The `shapeSignature` walker unwraps optional/nullable/
  default/effects and descends arrays, so a rename at ANY depth (e.g.
  `schema.sections[].fields[].required`) fails the guard.
- `listTemplates` response gained `total` (#1614): the whole bank's size, so a paged client can show the true count. Additive; an unbounded read reports its own length.
- `listTemplates` response gained three fields per row (#953, doc-only: this
  response is not in `shapeKeys`/`contracts:check`):
  - `format`: `'visual'` for a visual template, the doc's raw value for
    anything else, `null` when absent. Any non-null value means READ_ONLY to
    admin clients.
  - `headline`: the visual template's headline, `null` on an old-format doc.
  - `content`: the visual template's sanitized body, `null` on an old-format
    doc.
- `previewEmailTemplate` (#953, net-new, admin-gated like `saveTemplate`, not
  in `shapeKeys`/`shapeSignature`: it takes no stored id and has no client
  mirror to protect):
  - req `{ subject: string; headline: string; content: string; catalogKey?: string }`
  - res `{ subject: string; html: string; text: string; issues: string[] }`
  - Runs the SAME sanitizer, frame and renderer as a real send
    (`sanitizeEmailContent` → `sendPartsFor` → `renderEmailParts`), so the
    preview cannot disagree with the inbox. Unlike `saveTemplate`, a sanitizer
    issue does not refuse the call; it comes back in `issues` so the editor can
    show it beside the render instead of losing the draft.
  - `catalogKey` selects sample merge data from
    `notifications/enrichTemplateData.ts`'s `TEMPLATE_FIELDS` map (the same
    table the real send-time enricher reads); a field named `link`/`url`
    samples as an `https://` URL so a button previews as clickable, everything
    else samples as `[fieldName]`. An unknown or omitted key samples no fields,
    and any token the content still carries is stripped by the renderer, same
    as a real send with a field the emitter never supplied.
- `convertTemplateToVisual` (#953, net-new, admin-gated like `saveTemplate`,
  not in `shapeKeys`/`shapeSignature` for the same reason as
  `previewEmailTemplate`: single client, no client-mirrored shape):
  - req `{ templateId: string }`
  - res `{ ok: true; subject: string; headline: string; content: string; warnings: string[] }`
    `| { ok: false; reason: 'unreadable'; subject: string; body: string }`
  - The web editor's Convert button. Reads the stored `emailTemplates/{id}`
    doc and runs it through `convertLegacyTemplate`, but WRITES NOTHING --
    Save is the only write, same split `previewEmailTemplate` draws between
    rendering and persisting. A template already stored as `format: 'visual'`
    with both `headline` and `content` is returned as-is rather than
    reconverted, so this can never turn a working visual template into an
    `unreadable` refusal (`warnings: []` on that path). `not-found` when the
    id has no document. `subject` falls back to `''` when the stored doc has
    none. `warnings` carries the sanitizer's non-blocking "Removed an
    image..." messages through on an `ok` response (empty when there are
    none), so a dropped non-Cloudinary image is never silent. When
    `CLOUDINARY_CLOUD_NAME` is not configured and the stored html has an
    `<img`, this throws `failed-precondition` instead of converting with the
    image silently gone -- same guard as `previewEmailTemplate`.
  - `convertLegacyTemplate` is loaded with `await import()` inside the
    handler, not a file-scope import: it is this callable's only caller and
    pulls in `dom-serializer`, which `coldStartImportGraph.test.ts` would
    otherwise charge to every deployed function's cold start.
- `getTemplateChannels`, `saveTemplateChannels` (#1935, net-new, owner-only:
  admin-gated and NOT in `AUNTIE_ALLOWED_CALLABLES`). The only way a client
  reads or writes `smsTemplates` / `pushTemplates`; `firestore.rules` keeps
  both closed.
  - `getTemplateChannels` req `{ templateId: string }`
  - `saveTemplateChannels` req
    `{ templateId: string; notificationKey?: string; sms?: { text: string }; push?: { title: string; body: string } }`,
    at least one of `sms` / `push`. Clients send only the channel that changed.
    when the template is routed to two or more; a key that does not send the
    template is `failed-precondition`.
  - Both respond
    `{ templateId; notices: Array<{ notificationKey; notificationLabel; fields; sms; push }>; notificationLabel: string | null; fields: string[];`
    `sms: { supported: boolean; set: boolean; text: string; maxLength: number };`
    `push: { supported: boolean; set: boolean; title: string; body: string; titleMaxLength: number; bodyMaxLength: number } }`.
  - `supported` is true only when a catalog row's EMAIL template is
    `templateId` and that row really sends the channel (`allowedChannels` and
    `templates.sms` / `templates.push`, not an `external` row). The catalog
    opens all three channels on every row at load, so that is every catalog
    notification except the `external` ones. A template that is not a
    catalog row's own email but is the target of exactly one active
    Template Routing override (`notificationTemplateBindings`, read through
    `readTemplateBindings`) answers for that override's notification. The
    documents read and written are the ids the senders read off that row, so
    an edit changes what is sent. A template no notification sends
    (operator-made with no override or with two or more, invites, recovery)
    comes back `supported: false` on both, and a save to an
    unsupported channel is `failed-precondition`. `set: false` with
    `supported: true` is "not set, can be added"; a save creates the document.
  - `fields` is `TEMPLATE_FIELDS[key]`, the same list `getNotificationMatrix`
    returns as `mergeFields` for the email editor.
  - Limits: text 1600 characters (Twilio's body cap), push title 100 and body
    500 (inside FCM's 4096-byte message). Returned on every response so no
    client hardcodes them.
  - A refused save is `invalid-argument` with
    `details = { reason: 'template-wording-refused'; fieldErrors: { smsText?; pushTitle?; pushBody? } }`,
    one operator sentence per field: empty, over the limit, three curly
    brackets, markup that would throw at send, or a `{{field}}` the
    notification does not fill. A field the stored copy already uses stays
    usable. `not-found` when `templateId` is neither a catalog email template
    nor an `emailTemplates` document.
  - The write is `set(merge: true)` of `text`, or `title` and `body`, trimmed,
    plus `updatedAt` / `updatedBy`. `dataRoute` on a push document is never
    touched. These are the fields `importPlanner` compares, so an edit reads
    as differing on the next import and is skipped unless that template is in
    `overwriteIds`. A save that changes nothing writes nothing.
  - Audited as `ADMIN_TEMPLATE_WORDING_UPDATED` with
    `{ templateId; channels: ('sms' | 'push')[]; added: ('sms' | 'push')[] }`
    (never the wording), described in words with the notification's label.
- `getEmailFrame`, `saveEmailFrame`, `previewEmailFrame` (#957, net-new,
  owner-only: admin-gated and NOT in `AUNTIE_ALLOWED_CALLABLES`). Spec:
  `docs/superpowers/specs/2026-09-28-email-frame-editor-design.md`. The frame
  fields are `pageBackground`, `cardBackground`, `textColor`,
  `headlineColor`, `accentColor`, `buttonTextColor`, `calloutBackground`,
  `footerBackground`, `footerTextColor` (each `#rrggbb`, stored lowercase),
  `headerText` (at most 80 chars, one line), `footerText` (at most 300 chars,
  one line), and `logoUrl` (a Cloudinary image in
  `tribetails/business/business_settings`). Text fields refuse `{{` and `}}`.
  Stored in `business_settings/email_frame`, which the rules deny to every
  client.
  - `getEmailFrame`: req `{}`; res `{ stored: Partial<Frame>; defaults: Frame;
    updatedAt: string | null; updatedBy: string | null }`. `stored` holds only
    the fields the operator set to something other than the default; `defaults`
    holds every field and is shown as placeholders, never saved. `updatedBy` is
    the saver's uid (`lib/savedByStamp.ts`); the screens show the staff member's
    name. Both stamps are `null` whenever `stored` is empty: the default frame
    carries no stamp (#1989).
  - `saveEmailFrame`: req `{ changes?: Record<field, string | null>;
    resetAll?: true }` (exactly one of the two). A value sets the field; `null`
    or a blank string resets it to its default; a field left out is untouched.
    `resetAll` removes every frame field. A value equal to the field's default
    is a reset (#1989), and when nothing is left the document is deleted and
    the answer carries no stamp. Res: the same shape as
    `getEmailFrame`. `invalid-argument` (with `details.field` when one field
    is at fault) on any bad value, unknown field or empty save, and nothing is
    written. `failed-precondition` for a logo when `CLOUDINARY_CLOUD_NAME` is
    not configured. Audits `EMAIL_FRAME_UPDATED` with
    `{ resetAll, fields: { [field]: newValue | null } }`.
  - `previewEmailFrame`: req `{ frame: Partial<Frame> }` (the draft's set
    fields, validated like a save); res `{ subject: string; html: string;
    text: string }`. Renders fixed sample content through the real
    `sendPartsFor` and `renderEmailParts`. Writes nothing.
  - Send routes (`emailChannel`, `sendFromTemplate`, `requestPasswordReset`)
    and `previewEmailTemplate` read the stored frame once per invocation with
    `loadEmailFrame`, which falls back to the default frame (and logs
    `email.frame.read_failed`) when the read fails.
- The remaining ~34 are lower-complexity (2 to 3 flat fields); freeze as they churn.

Two freeze levels now exist: `shapeKeys` (top-level, for flat shapes) and
`shapeSignature` (recursive dotted key-paths, for nested/effects shapes). Both
catch an added / removed / renamed field; neither checks a value-TYPE change
(string vs number on the same key). See
`auntieos-admin/docs/2026-07-18-AO5-AO8-shared-contract-design.md` for the
shared-package vs. guarded-mirror options.

## Warm calls (#1504, every callable behind `wrapCallable`)
- REQUEST: exactly `{ "__warm": true }`, no other key. Any other payload,
  including the marker plus one more field, is a real call and goes to the
  handler and its own schema.
- RESPONSE: `{ ok: true, warm: true }`. Clients drop it.
- GATE: the same pre-handler steps as any call (App Check observation, session
  revocation), then sign-in: an unauthenticated warm call is refused
  `unauthenticated`. The handler never runs, so its own checks (staff gate,
  rate limits, access) do not either: nothing is read past the session check,
  nothing is written, no notification goes out. A signed-in household that sent
  the marker to an admin callable gets the warm reply; that reveals nothing and
  changes nothing.
- LOG: `<name>.warm` at info, never `<name>.success`. No audit entry.
- CALLERS: the kinfolk portal (web `lib/useWarmOnOpen.ts`, Android
  `portal/WarmOnOpen.kt`), when a form opens, for that form's save:
  `saveMyAccount`, `saveTribeProfile` and `saveHomeAccess`,
  `saveMyNotificationPrefs`, `addBookingNote`, `requestBooking`, `addKin`,
  `updateKin`, `createShareLink`, `generate` and `sendKinfolkMessage`.
## Widget callables (admin-gated)

### optimizeRoute (AO-35)
- req `{ date: string /* YYYY-MM-DD */ }`
- res `{ stops: Array<{ order: number, sessionId: string, kinfolkId: string, household: string, address: string, arrivalEta: string /* HH:MM */ }>, totalMiles: number, totalMinutes: number, unroutable: Array<{ sessionId: string, household: string, reason: string }> }`

### logExpense (AO-40)
- req `{ kind: 'gas'|'parking'|'supplies'|'other', amountCents: number, note?: string, occurredAt?: string /* ISO */ }`
- res `{ id: string }`

### listExpenses (AO-40)
- req `{ sinceIso?: string }` (default: last 30 days)
- res `{ expenses: Array<{ _id: string, kind: string, amountCents: number, note: string, occurredAt: string }>, weekTotalCents: number, monthTotalCents: number }`

### listSupplies (AO-41)
- req `{}`
- res `{ supplies: Array<{ _id: string, name: string, onHand: number, par: number, unit: string }>, lowCount: number }`

### adjustSupply (AO-41)
- req `{ supplyId: string, delta: number }`
- res `{ onHand: number }` (clamped at 0)

### upsertSupply (AO-41)
- req `{ supplyId?: string, name: string, onHand: number, par: number, unit: string }`
- res `{ id: string }`

### listExpirations (AO-39)
- req `{}`
- res `{ expirations: Array<{ _id: string, label: string, dateIso: string, kinfolkId: string, kind: string }> }` (server-sorted by dateIso asc)

### upsertExpiration (AO-39)
- req `{ expirationId?: string, label: string, dateIso: string, kind: 'gateCode'|'vetRecord'|'card'|'license'|'other', kinfolkId?: string }`
- `kinfolkId` omitted or `''` stores `''` (no household), so an edit clears a household set before (#2285)
- res `{ id: string }`

### getLocalWeather (W16 Weather Watchdog / W17 Heat Stroke Index)
- req `{}`
- res `{ ok: true, city: string, state: string, tempF: number|null, humidityPct: number|null, shortForecast: string, isDaytime: boolean, alerts: Array<{ event: string, severity: string, headline: string }>, observedAtMs: number, source: 'NWS', cached: boolean }`

Deployed since the A8 widget round and mirrored by android from the start; the
React admin joined as the third mirror on 2026-08-01 (`src/api/weather.ts`),
which is why it is written down here now.

`tempF` and `humidityPct` are genuinely NULLABLE, not "absent means zero". NWS's
hourly endpoint is a separate fetch the handler treats as a bonus, so a reading
can be missing, and a client that defaulted either to 0 would render a freezing
day and flip every risk verdict on the card. Both mirrors keep the null.

THE SERVER RETURNS CONDITIONS, NEVER A VERDICT. The paw-burn level and the
canine heat index are computed client-side from identical thresholds
(`auntieos-admin/src/lib/weatherRisk.ts` and android `ui/home/WeatherRisk.kt`),
so the phone and the browser cannot disagree about whether it is safe to walk.

Two failures the clients must surface rather than swallow: `failed-precondition`
`weather_location_not_set` (Settings holds no service area; both mirrors turn
this one into a sentence naming Settings rather than showing the raw code) and
`geocode_failed`. Everything else is reported verbatim. NO EXTERNAL SECRET IS
OUTSTANDING: api.weather.gov is keyless, and the `MAPBOX_ACCESS_TOKEN` used to
geocode the service area once and cache it is the same one `optimizeRoute`
already runs on.

## Tribal Intel document mining (admin-gated)

`training_documents` is `allow write: if false` in `firestore.rules`, so these
three are the ONLY write path. Mirrored by the React admin
(`auntieos-admin/src/lib/tribalIntelDraftSchema.ts` for the rules,
`src/api/tribalIntelWrite.ts` for the wire call) and by android
(`AuntieRepository.createTrainingDocument` and siblings).
Two `.refine`s ride on both create and update, and both mirrors enforce them
client-side so the operator sees the failure before the round trip:
1. `title` OR `content` OR at least one attachment must be non-blank.
2. `targetKinId` is required when `targetType` is `KIN`.
A save leaves the doc at `reconcileStatus: 'pending'`. The nightly reconcile pass
is what folds it into the household Dossier and the pet Kin411, so client copy
must say "next reconcile pass", never "instantly".

Create and update both stamp `documentKind: 'note'` on the stored doc. It is not
a request field, and one a caller sends is dropped. The copy generator
(`auntieos-admin/web/functions/generate.js`) sends a `training_documents` row to
the model as a voice example only when the row carries
`documentKind: 'voice_example'` and names no household, so nothing these
callables write is ever one. `communicationType` is the label the list groups
by and decides nothing about where a note is read.

### createTrainingDocument
- req `{ title: string /* <=200 */, content: string /* <=20000 */, notes: string /* <=4000 */, communicationType: string /* <=120, clients send 'note' */, targetType: 'KINFOLK'|'KIN', targetKinfolkId: string /* 1..120 */, targetKinId?: string /* <=120, required when targetType is KIN */, attachments: Array<{ storageUrl: string /* url */, cloudinaryPublicId: string /* 1..300 */, fileType: string /* <=20 */, mimeType: string /* <=120 */, fileName: string /* <=300 */ }> /* <=25 */ }`
- res `{ ok: true, docId: string }`

### updateTrainingDocument
- req: identical to createTrainingDocument plus `docId: string /* 1..200 */`
- res `{ ok: true, docId: string }`
- Re-queues `reconcileStatus: 'pending'`. Does NOT re-stamp `uploadedAt`, so an
  edited row keeps its place in an `uploadedAt desc` list.

### deleteTrainingDocument
- req `{ docId: string /* 1..200 */ }`
- res `{ ok: true, docId: string }`
- Hard-deletes the source note only. Text a prior reconcile pass already folded
  into a Dossier or Kin411 is NOT unmerged; the handler's audit payload records
  that, and every client's delete confirm must state it before committing.

### getKinTaleTemplateUsage
- req `{ templateId: string /* 1..200 */ }`
- res `{ templateId: string, exists: boolean, name: string, isDefault: boolean, isActive: boolean, archived: boolean, kintaleCount: number, otherActiveTemplateCount: number }`
- Read only, owner-only. `kintaleCount` counts `kin_care_reports` docs whose `templateId` is this id (sent and draft). The built-in default has no doc and no id on a report, so it is never counted. `otherActiveTemplateCount` leaves out archived templates.
- #1591 (operator ruling 2026-11-05, "both"): Remove archives a template (`archived: true`, `archivedAt`; restorable, hidden from the list and from new KinTales). Deleting for good happens only from the archive, and every client's delete-for-good confirm reads this count first. `firestore.rules` refuses deleting a `kintale_templates` doc that is not archived.

## Invoices (admin-gated; the W2-1 pair also admits a scoped test admin, see each section's GATE line)

All three write the FLAT top-level `invoices` collection, the same one the
kinfolk portal (`portal/getMyInvoices.ts`), the Stripe webhook and the
`onInvoicesWrite` trigger read.

**MONEY UNITS, read this before mirroring any of them.** `total` and `amountDue`
on an invoice doc are DOLLARS as floating-point numbers. That is the legacy shape
of this collection, and it is NOT the convention used elsewhere in this file:
`logExpense` takes integer `amountCents`. Do not assume one from the other.

**A MISSING `amountDue` IS DERIVED, NOT ZERO (2026-09-22, #902).** A migrated
invoice carries a `total` and no balance field at all, and the two readings of
that document used to disagree: `invoiceStateOf` called it paid, while the
auto-apply trigger drew a household's account credit against it. One rule now
answers, `src/lib/amountDueRule.ts`, and every reader asks it: the classifier,
the edit policy, the auto-apply gate, the chase senders, `getMyInvoices` and
`payInvoice`. A STATED balance is returned untouched, whatever it says, so
`amountDue: 0` on a part-collected bill stays `repairInvoicePayments`' to fix. A
MISSING one is the total minus the recorded payments where a caller holds the
rows, and otherwise 0 for a `paid`/`cancelled`/`credit`/`redeemed` label and the
whole total for anything else. The derived figure never goes negative: an
overdraw clamps to 0 and is reported, because a negative `amountDue` is this
codebase's credit signal and a derivation must not issue one. `getMyInvoices`
therefore ships a real balance for these documents, and a client that mirrors
this collection DIRECTLY should ask the rule rather than read the field.
`backfill:invoice-amount-due` writes the derived figure down; it had not run
against production when this shipped.

`date`, `dueDate`, `status` and `discount` are FREE TEXT (`z.string()`), never
validated enums and never parsed dates. `status` in particular WAS whatever the
caller sent; since the state stamp (below, 2026-07-28) every callable write
canonicalizes it, and the one-shot backfill has since run against production
(18/18 docs stamped), so the stored value is reliable. The kinfolk portal
reads it verbatim (see the getMyInvoices note below); the admin and Android
retire legs ship as their own PRs, and any client classifier that remains
enumerates positively — never deciding "paid" by ruling out the other states
(the AO-12 defect).

### The persisted state stamp: `status` + `editScope` (ADR-0002)

Every money-touching invoice callable persists the Invoice State Classifier's
output onto the doc IN THE SAME WRITE that moves the money
(`src/lib/invoiceStateStamp.ts`, derived through `src/lib/invoiceEditPolicy.ts`
and the `payments` SUBCOLLECTION):

- `status` — one of exactly eight lowercase values, frozen in
  `test/callableContract.test.ts`:
  `quote | draft | cancelled | credit | redeemed | paid | zero | open`.
  This CANONICALIZES the field: a composer's `'QUOTE'`/`'sent'`/`''` stores as
  what every client classifier already resolved it to (`'quote'`/`'open'`/by
  the money). The point was always that clients could retire their read-side
  classifiers and render this field; the kinfolk portal did exactly that on
  2026-07-28 (W2-5, below), and the admin and Android W2-5 legs ship as their
  own PRs.
- `editScope` — `all | metadataOnly | none`, the edit affordance for the doc's
  state and payment standing (part-paid stays `all`; settled money freezes to
  `metadataOnly`; paid/cancelled/credit/redeemed freeze to `none`, except the
  corrupt paid-with-partial-evidence shape, which stays `all` so it remains
  repairable).

Who stamps: `createInvoice`, `createQuote`, `updateInvoice`, `markInvoicePaid`,
`postInvoiceEvent` (since #906 only through the `reviewAndSendDraftInvoice`
handler it delegates to), `reviewAndSendDraftInvoice`, `repairInvoicePayments`
(repair mode), `redeemCredit`, `stripeWebhook` (paid events), `writeOffInvoice`
(#2090, `written_off`/`none`). Who deliberately
does NOT: `archiveInvoice`/`unarchiveInvoice` (`archivedAt` is not a classifier
input), `sendInvoiceReminder`, `generateReceipt`, `payInvoice` (their writes
cannot change state; a writer that cannot change state does not stamp). Pure
readers (`getMyInvoices`, `getMyInvoicePdf`, `generateInvoicePdf`) never write
state at all.

Docs that predate the stamp got it from a one-shot runbook backfill
(`mytribe/scripts/backfillInvoiceStateStamp.ts`, DRY RUN by default), since
run against production (18/18 docs stamped, zero notification-guard refusals
— see PR #106). Every production doc now carries the stamp, so clients may
rely on it.

**getMyInvoices consumes the stamp (W2-5, 2026-07-28).** The portal reader's
response ships the doc's stored `status` VERBATIM — all eight states, no
longer its old 5-state `resolveStatus` money heuristic — plus the stored
`editScope` (or `null` when a doc carries none; the portal has no edit UI, the
field ships for stamp parity). The three response buckets are decided by a
TABLE over that stored string, not by re-classifying the money:
open/draft/quote/zero → `open`, paid → `paid`, credit/redeemed → `credits`,
cancelled → excluded entirely. A doc with no readable stamp fail-softs to
`open` (string-only — money is NEVER consulted) and is reported once per call
at warn (`portal.invoices.stampMissing`). Mirror:
`mytribe/web/src/api/invoicesApi.ts` (updated field-for-field with the
handler until ADR-0001 codegen replaces the hand-mirror).

**No checkout for a payment the invoice could not take (#2410).** `payInvoice`
asks `lib/cardPaymentApply.ts#cardCheckoutRefusal` before it touches Stripe:
the webhook's own three decisions (`duplicateCheckoutReason`,
`decideCardApply`, `cardHoldReason`) run on the balance it is about to charge.
A reason means the webhook would keep that payment off the invoice, so the
call is refused `failed-precondition` with `details.code`
`invoice_cannot_take_payment` and a plain sentence, and no session is created,
reused or stored. Refused this way: an invoice that states a balance while
nothing is owed on its total (no total, or its payment rows already cover it),
a credit that states a positive balance, and a quote the household has not
accepted (#2264). The earlier refusals (written off, cancelled, paid, no
balance) keep their order, sentences and codes. `payInvoice` now reads the
`payments` subcollection on every call. `getMyInvoices` ships the same answer
as `payBlockedReason: string | null` on each invoice: the sentence for an
invoice that is stamped `open`, has a balance and is not paid but would be
refused, with `payMethods: []` beside it; null on every other invoice. It reads
the `payments` rows of those candidate invoices only, in parallel; a read that
fails ships null and `payInvoice` still refuses. Both portals offer no way to
pay and print the sentence when it is set, and read an absent key (an older
server) as null.

**getMyInvoices ships what is left of a saved credit (#2922, 2026-12-30).** `creditRemainingCents: number|null`, cents, on a credit saved to the account balance: 0 once it is all spent, the whole credit while none of it is. It is the same FIFO figure `getAccountCreditHistory` shows for that credit, read off `families/{id}/creditLedger`, and the log is read only when the household has a saved credit. Null on every other invoice, and when the log cannot say: it would not load, it was cut at its limit, or the credit was saved before the log listed redemptions and only part of that earlier money is left. A client that gets null says the credit was saved and nothing about where it is now.
**getMyInvoices ships each invoice's Payment History (#2334, 2026-11-21).** `payments: Array<{ paymentId: string, methodLabel: string, paidDay: string|null /* YYYY-MM-DD on the business clock */, amountCents: number }>`, newest first, read off the invoice's own `payments` rows (the ones its balance is settled from). The household's view only: how it was paid (Card, Klarna, Affirm, a wallet, 'Online payment' for an old checkout row, 'Account credit', or the method the office recorded, capitalised and named as its pay option when it is one: 'venmo' and 'CASH' read 'Venmo' and 'Cash'), the day and the amount. Never the reference, fee, notes or who recorded it, and `paymentId` is the line's key (`p1`, `p2` in the order shown), never the stored row id, which for a card row is the Stripe reference. A bill brought over part paid (#2470) ends with one line `{ paymentId: 'paid-before', methodLabel: 'Paid before', paidDay: null, amountCents: broughtOverPaidCents }`, so the lines add up to `paidCents`; the admin ledger calls it 'Paid in the old system'. `[]` when there are no rows or they could not be read. Every visible invoice's rows are read for it, not only the open ones. The Stripe webhook stores the actual method beside the stored `stripe` as `onlineMethod`, off the charge it already reads for the fee.

**No second checkout while a finished payment is being recorded (#2437).**
After a household pays at Stripe, the invoice reads owed until the card webhook
records the payment. In that gap `payInvoice` opens nothing. It reads the
checkouts stored on the invoice back from Stripe (`pendingCheckoutSessionId`,
then `openCheckoutSessionIds` newest first without the closed ones, at most 4,
each read once and shared with the session reuse). When one is `complete` and
`paid` for this invoice and no `stripePayments/{paymentIntentId}` claim exists
yet, the call is refused `failed-precondition` with `details.code`
`payment_being_recorded` and the message "A payment on this invoice is still
being recorded. Check again in a minute." Nothing is created, reused or
written. The claim is what the webhook writes with its decision, for a payment
it put on the invoice and for one it held for the owner, so Pay works again for
whatever is still owed once the webhook has landed. The hold lasts 15 minutes
from the charge's own time at Stripe (`PAYMENT_RECORDING_WINDOW_MS`, one
`paymentIntents.retrieve` made only for a finished, unclaimed payment). After
that the checkout opens as before and `portal.invoice.checkout.recording.overdue`
is logged at warn. A stored checkout that cannot be read, one that expired or
finished unpaid, and a payment whose time cannot be read hold nothing. The
check runs after every earlier refusal and before the session reuse.
`getMyInvoices` does not ship this state, because it would cost a Stripe read
on a list read. The portals learn it from the refusal: they hold Pay back,
print the sentence in its place and read the bill again until the payment
shows. A portal build from before the change prints the message where it
prints any refusal. `lib/checkoutBeingRecorded.ts` has the rule.

### createInvoice
- req `{ familyId: string, kinfolkName?: string, invoiceNumber: string, client?: string, address?: string, date?: string, terms?: string, dueDate?: string, discount?: string, total: number, amountDue: number, status?: string, sessionIds?: string[], lineItems?: Array<{ description: string /* 1..200 */, qty: number /* >0, <=999 */, unitCents: number /* int 0..10_000_000 */, discountCents?: number /* int >=0 */ }> /* max 100 */, invoiceDiscountCents?: number /* int >=0 */, idempotencyKey?: string /* #825, `inv_<millis>_<suffix>`; becomes the `invoices/{key}` document id, and a replay never reaches the number counter */ }`
- res `{ ok: true, invoiceId: string }`
- Every `?` field above is a zod `.default('')` / `.default([])` or genuinely
  optional, so an omitted key validates. The freeze in
  `test/callableContract.test.ts` is the full SUPERSET, not the required subset.
- The freeze MOVED from the flat `shapeKeys` table to the recursive
  `shapeSignature` table in Task 5.1: `lineItems` is an array of objects, and a
  top-level key freeze would have gone on passing while `lineItems[].unitCents`
  was renamed underneath it.
- The SERVER mints the doc id; the composer does not invent one. Stamps
  `kinfolkId` from `familyId` (this is why the portal can see the invoice at all),
  plus `_id`, `createdAt`, `updatedAt`.
- #1901: EVERY VISIT IT BILLS IS MARKED AS BILLED BY IT, in the same
  transaction: the stored `sessionIds` is the request's ids plus any visit a
  line is bound to (blanks and repeats collapse), and each visit gets
  `invoiceId` = the new invoice (`_attribution: 'manual'`, ISO
  `_attributionAt`). A visit with no record (`session_not_found`), a cancelled
  one (`session_cancelled`) or one another invoice bills
  (`session_on_other_invoice`, naming that invoice's number, or "another
  invoice" with `invoiceNumber: ''` when it has none, never its id) is refused
  before anything is written, and before a number is drawn. A replay writes no visit.
  Rules shared with `linkInvoiceSessions` and `updateInvoice`
  (`lib/invoiceSessionLinks.ts`).
- `lineItems` IS ADDITIVE. Omit it and the behaviour is unchanged: the caller's
  `total` / `amountDue` are stored verbatim and NO cents field is written at all.
  That absence is load-bearing rather than cosmetic. `updateInvoice` reads the
  PRESENCE of `lineItems` to decide whether recomputing the money is safe, so
  writing an empty array onto an un-itemized invoice would re-arm the bug that
  guard exists to prevent: a later due-date edit would recompute a real invoice
  down to $0.
- Supply `lineItems` and the SERVER owns the money. It writes `lineItems`,
  `invoiceDiscountCents`, `subtotalCents`, `totalCents`, `amountDueCents`, and
  the legacy dollar `total` / `amountDue` as a projection of that same
  computation (`lib/invoiceMath.ts`). `paidCents` is 0 by construction: an
  invoice cannot have a payment recorded against it before it exists.
- A `total` or `amountDue` that DISAGREES with the sum of the lines is REFUSED:
  `failed-precondition`, `details.code` of `invoice_total_mismatch` or
  `invoice_amount_due_mismatch`, naming both figures. It is not silently
  overwritten, because quietly substituting the server's number would hide a
  client bug while changing what a household is billed. Unlike `updateInvoice`,
  this callable cannot simply omit `total` from its request: the field is
  required by the legacy shape and every un-migrated caller sends it.
- Invalid money (a line discount larger than its line, an invoice discount
  larger than the subtotal) is `failed-precondition` with
  `details.code: 'invoice_money_invalid'`.
- #1593: a typed due date (no `termsCode`, or `custom`) before the invoice
  `date` is `invalid-argument`, "The due date has to be on or after the invoice
  date.", `details: { code: 'invoice_due_before_date', field: 'dueDate' }`.
  Structured terms work their own date out and are not judged by it.
- `lineItems: []` is an ITEMIZED invoice worth zero, deliberately distinct from
  an ABSENT `lineItems`. It writes the cents fields, which is what lets a blank
  invoice later receive its first line through `updateInvoice`.
- Audit `BILLING_INVOICE_CREATED`, payload carrying `itemized` and `lineCount`.
  The `invoice.new` notification is best-effort: a dispatch failure is logged and
  swallowed, so a notification outage cannot fail an invoice that was already
  written.

### createQuote
- req: identical to `createInvoice` (including optional `lineItems` and
  `invoiceDiscountCents`), plus `sendToKinfolk?: boolean` (default false) and
  `idempotencyKey?: string` (#825), shaped `quot_<millis>_<suffix>` rather than
  `createInvoice`'s `inv_`: both callables write the same `invoices`
  collection, and a distinct prefix is what stops a key minted for one from
  answering at the other.
- res `{ ok: true, invoiceId: string }`
- A quote is NOT a separate model, it is an invoice in QUOTE status. The caller's
  `status` is IGNORED: the server always stamps `status: 'quote'` (lowercase
  since the state stamp; the admin chip still renders 'QUOTE' because it derives
  from the classifier, which lowercases), so no client can mint a quote that
  fails to read as one.
- `sendToKinfolk: true` dispatches the issued-quote notification immediately.
- `lineItems` and `invoiceDiscountCents` are ADDITIVE, with the same semantics as
  `createInvoice`: omit them and the caller's `total` / `amountDue` are stored
  verbatim; supply them and the server owns the money, refusing a disagreement
  rather than silently dropping the lines. Fixed issue #118.
- #2156: A QUOTE HOLDS ITS VISITS FROM THE START (operator ruling
  2026-11-13). Exactly as `createInvoice` (#1901), in the same transaction: the
  stored `sessionIds` is the request's ids plus any visit a line is bound to,
  each visit gets `invoiceId` = the quote, so it leaves the un-invoiced list at
  once, and the same refusals apply (`session_not_found`, `session_cancelled`,
  `session_on_other_invoice`). A refusal over a visit a QUOTE holds reads
  "Already on another quote or invoice: the visit on <day> is on quote <n>.
  Remove it there first." A decline (`denyQuote`) lets the visits go.
- Audit `BILLING_QUOTE_CREATED`, payload carrying `itemized`, `lineCount`,
  `sendToKinfolk` and `sessionsLinked`.

### acceptQuote / denyQuote
- req `{ invoiceId: string, kinfolkId?: string }` (both)
- res `{ ok: true, invoiceId: string, status: InvoiceState }` (both)
- THE HOUSEHOLD'S ANSWER TO A QUOTE, and the only emitters of the
  `quote.accepted` / `quote.denied` catalog keys. Until 2026-08-18 neither
  callable existed: the catalog carried both keys, `createQuote`'s header
  claimed the flow was "handled elsewhere", and nothing anywhere emitted
  either. Issue #385.
- Auth: the invoice's `kinfolkId` must be one of the caller's, then billing
  access (`requireBillingActor`, the same gate `payInvoice` and `redeemCredit`
  use; D-2026-09-28-BILLING-ACCESS-PAYS): the PRIMARY, or a SECONDARY granted
  `billing_full`. Otherwise `permission-denied`. The audit entry's `actorRole`
  is the caller's real role, so a secondary's answer is recorded as SECONDARY.
- The decision is recorded on the invoice as `quoteDecision`
  (`accepted` | `denied`), `quoteDecidedAt`, `quoteDecidedByUid`, inside ONE
  transaction that re-reads `quoteDecision` first, so two racing taps cannot
  both land.
- ACCEPT re-stamps the doc: `status` / `invoiceStatus` move off `quote` and the
  Invoice State Classifier decides what they become (normally `open`, or `zero`
  for a quote billed at nothing). That is what makes the invoice payable.
- DENY leaves `status: quote` on purpose. `cancelled` means the OPERATOR
  withdrew a bill, which is a different fact, and it would also drop the row out
  of every `getMyInvoices` bucket, off the household's screen as the immediate
  result of their own tap.
- Refusals, all `failed-precondition` with a `details.code` unless noted:
  `quote_not_a_quote` (the doc is not in QUOTE status),
  `quote_already_decided` (a decision is terminal; the office sends a declined
  quote back out with `resendQuote`), `quote_archived` (#2195: the office
  archived it; it cannot be answered until restored), `quote_withdrawn` (#2088:
  the office withdrew it, `withdrawQuote`), and `quote_not_found`, raised as
  `not-found` (#2087: a quote saved unsent, or one turned into an invoice not
  sent yet, is answered exactly as a quote that does not exist). A quote does
  not expire (#2088, operator ruling 2026-11-12): there is no date refusal.
- #2156: THE VISITS MOVE WITH THE ANSWER, in the same transaction. DENY puts
  every visit the quote holds back on the un-invoiced list (back-link `''`,
  `'manual_unlink'`; a visit another invoice bills is left alone), empties
  `sessionIds` and keeps the set in `releasedSessionIds`. ACCEPT keeps them:
  the quote is now the invoice that bills them. A quote that does not hold a
  visit yet (made before #2156) claims the free ones on accept, and an accept
  is refused with `quote_visits_billed_elsewhere` ("This quote can no longer
  be accepted, because some of the work on it has been billed on another
  invoice since it was sent. Ask your Auntie for an up-to-date quote.") when
  another invoice bills a visit one of its lines is for. Nothing is written on
  a refusal.
- Audit `BILLING_QUOTE_ACCEPTED` / `BILLING_QUOTE_DENIED`, actorRole `PRIMARY`,
  payload carrying `sessionsLinked` / `sessionsReleased`.
  The notification is best-effort: a dispatch failure is logged and swallowed,
  so a notification outage cannot undo a decision that was already recorded.

### markInvoicePaid
- req `{ invoiceId: string /* 1..200 */, amount?: number /* DOLLARS, MAY BE PARTIAL; defaults to what the recorded payments leave outstanding */, method?: string /* 1..200 */, reference?: string /* 1..200 */, paidAt?: string /* ISO-8601, defaults to now */, idempotencyKey?: string /* #825, `ipay_<millis>_<suffix>`; becomes the id of the `invoices/{invoiceId}/payments/{key}` row, so a retried PARTIAL lands once */ }`
- res `{ ok: true, invoiceId: string, paymentId: string, state: 'unpaid'|'partial'|'settled'|'overpaid', totalCents: number, paidCents: number, amountDueCents: number, overpaidCents: number }`
- Writes an `invoices/{invoiceId}/payments/{paymentId}` entry (amount,
  amountCents, method, reference, paidAt, recordedBy) in the SAME batch as the
  invoice's money fields, so "marked paid, with no record of who recorded it" is
  unrepresentable.
- **THE STATE IS DERIVED FROM THE SUM OF EVERY RECORDED PAYMENT**, not from the
  `amount` in this request. A partial leaves the invoice `status: 'open'` with a
  real `amountDue`, so it stays in Outstanding and the balance can still be
  collected; only a settling payment writes `paid`. Fixed 2026-07-25: the flip
  used to set `status: 'paid', amountDue: 0` unconditionally, so $20 against a
  $40 invoice read as settled, dropped out of Outstanding, and the second call
  was then REFUSED as already-paid, leaving the balance uncollectable.
- Writes integer cents alongside the legacy float dollars: `totalCents`,
  `paidCents`, `amountDueCents`, `overpaidCents`. The dollar `amountDue` is a
  projection of `amountDueCents` written in the same pass, never an input.
- OVERPAYMENT: settles the invoice, `amountDueCents` CLAMPS AT 0 (never
  negative, which is this codebase's credit signal and would silently turn an
  over-collected invoice into a credit owed back to the household), and the
  excess is reported as `overpaidCents` for the operator to act on. It is never
  converted into a credit automatically.
- A PARTIAL stamps `lastPaymentAt`/`lastPaymentBy`; only a settling payment
  stamps `paidAt`/`paidBy`.
- Error surface, all fail-loud, with `details.code` for clients to branch on:
  `not-found` for an unknown id; `failed-precondition` `invoice_already_settled`
  when the recorded payments already cover the total; `failed-precondition`
  `invoice_already_paid` when the invoice is marked paid and carries NO recorded
  payments to reconcile against (the Stripe path records into the ROOT `payments`
  collection, so believing the label is what stops a double-collection there);
  `failed-precondition` `invoice_not_payable` for a cancelled invoice or a
  credit; `failed-precondition` when the invoice is still a draft or quote.
  An invoice LABELLED paid whose recorded payments fall short is deliberately NOT
  refused: that is the 2026-07-25 corruption, and it is the invoice whose balance
  is owed.
- The `invoice.payment.applied` notification is deliberately NOT enqueued here.
  `onInvoicesWrite` fires it off the resulting Firestore write, so this callable,
  the Stripe webhook and a direct admin write each notify exactly once. It does
  NOT fire for a partial, because the invoice is not paid.
- req `{ mode?: 'detect'|'repair' /* default 'detect' */, limit?: number /* int 1..500, default 200 */, startAfterId?: string /* 1..200 */ }`
- res `{ ok: true, mode, scanned: number, findings: Array<{ invoiceId, invoiceNumber, kinfolkId, totalCents, paidCents, claimedAmountDueCents, correctAmountDueCents, understatedCents, status }>, repaired: number, skipped: Record<reason, number>, nextCursor: string|null }`
- Finds, and optionally repairs, invoices wrecked by the pre-2026-07-25
  partial-payment write: a doc claiming less is owed than its own `payments`
  subcollection says. `detect` READS AND REPORTS ONLY and is the default;
  `repair` must be named explicitly.
- IDEMPOTENT, and it NEVER LOWERS A BALANCE: only an understated balance is
  raised, so re-running is safe and the worst case is that it declines to fix
  something. An overstated balance is reported (`would_lower_balance`), never
  silently reduced.
- Detection is BY ARITHMETIC, not by status, because status casing is unenforced
  and Firestore equality skips documents missing the field. Pages by document id
  for the same completeness reason; loop until `nextCursor` is null.

### updateInvoice
- req `{ invoiceId: string /* 1..200 */, patch: { invoiceNumber?: string /* 1..60 */, date?: string /* YYYY-MM-DD */, dueDate?: string /* YYYY-MM-DD */, terms?: string /* <=2000 */, kinfolkName?: string /* <=200 */, client?: string /* <=200 */, address?: string /* <=500 */, discount?: string /* legacy FREE TEXT, <=200 */, lineItems?: Array<{ description: string /* 1..200 */, qty: number /* >0, <=999 */, unitCents: number /* int, 0..10_000_000 */, discountCents?: number /* int, >=0 */ }> /* <=100 */, invoiceDiscountCents?: number /* int, >=0 */ } }`
- res `{ ok: true, invoiceId: string, totals: { subtotalCents: number, totalCents: number, paidCents: number, amountDueCents: number /* SIGNED, and NOT what was persisted; read the next bullet */ } }`
- **`totals` IS NOT THE INVOICE'S STORED MONEY**, and until W3-1 (2026-07-28)
  nothing said so: not this doc, not the React admin's `InvoiceTotalsResult`
  mirror. It is the raw signed `computeInvoiceTotals` arithmetic; the DOC is
  written from `settleInvoice`, which clamps the balance at 0 and moves the
  excess into an `overpaidCents` field this response does not carry. Two live
  consequences:
  1. An edit dropping an itemized invoice BELOW what was already collected
     answers with a NEGATIVE `totals.amountDueCents` while the doc stores
     `amountDueCents: 0` + `overpaidCents`. A negative balance is this
     codebase's credit signal everywhere else, so do not feed this figure to a
     classifier.
  2. On an UN-ITEMIZED invoice patched without lines (the money is
     deliberately not recomputed, and every invoice predating the line-item
     editor is un-itemized), `totals` is the ZERO-LINE computation:
     `subtotalCents: 0`, `totalCents: 0`, `paidCents` as recorded, and
     `amountDueCents: -paidCents`. The invoice is untouched and still worth
     what it was worth; `totals` simply does not describe it.
  The W3-1 response schema DESCRIBES this rather than correcting it, because
  three clients are deployed against it. Clamping the wire, or adding
  `overpaidCents` to it, is a shape change and belongs to its own PR.
- #1970: A VISIT'S LINE AND ITS LINK MOVE TOGETHER. When `patch.lineItems`
  drops a line bound to a visit, that visit leaves the invoice's `sessionIds`
  and its own `invoiceId` is cleared (`''`, `'manual_unlink'`) in the same
  transaction, unless its back-link names another invoice (#1259). A line
  newly bound to a visit claims it by the `createInvoice` rules. A delta, not
  "the set is the lines": a visit linked with no line of its own is left
  alone. Structured terms resolve from the set the edit leaves. Audit payload
  carries `sessionsLinked` / `sessionsUnlinked`.
- #2156: a quote waiting for an answer follows the rule above (it holds its
  visits). A DECLINED quote holds none, so an edit of its lines takes no
  hold (a dropped line's visit still linked to it is let go) and records the visits its lines now name in `releasedSessionIds`,
  which `resendQuote` takes back.
- #2168: AN ARCHIVED INVOICE IS READ-ONLY. Any edit of one, in any state, is
  `failed-precondition` / `invoice_archived` ("This invoice is archived.
  Restore it before sending or changing it."), decided on the transaction's
  read, nothing written. `unarchiveInvoice` is the way back.
- **There is no `total` or `amountDue` in the request, and `patch` is `.strict()`.**
  The server recomputes every money field from the stored line items and the
  recorded payments and IGNORES anything else. A client that tries to assert what
  an invoice is worth gets `invalid-argument`, not a silently dropped field.
- An EMPTY patch is `invalid-argument`, not a no-op: it would stamp `updatedAt`
  and write an audit entry describing a change that never happened.
- Money is stored in INTEGER CENTS (`unitCents`, `subtotalCents`, `totalCents`,
  `amountDueCents`). The legacy dollar scalars `total` / `amountDue` are rewritten
  in the same pass as a PROJECTION of those cents figures. Never send them, never
  edit one of the two by hand. See `src/lib/invoiceMath.ts`.
- An invoice with NO line items, patched without any, does NOT get its money
  recomputed. "Sum of zero lines" is not the same statement as "worth nothing",
  and every invoice predating this callable is un-itemized.
- Edit gating, enforced HERE and not in any UI, because `firestore.rules` grants
  `allow update: if isAuntie()` on this whole collection. Rule in
  `src/lib/invoiceEditPolicy.ts` (the 2026-07-25 three-standing rule; this
  section previously described the older any-payment-freezes version):
  - `draft` / `quote`: fully editable.
  - `open` / `zero`: fully editable until the `payments` subcollection SETTLES
    the invoice. A PART-PAID invoice stays fully editable — freezing on the
    first payment of any size is what once left a part-collected balance
    unrepairable. Once settled, the money freezes and only metadata may change.
  - `paid`: no edits — EXCEPT a doc labelled paid whose recorded payments fall
    short of its total (the pre-fix corruption), which stays fully editable so
    it can be repaired.
  - `cancelled` / `credit` / `redeemed`: no edits at all.
- Error surface, all `failed-precondition`, clients branch on `details.code`:
  `invoice_not_editable` (a settled or withdrawn invoice),
  `invoice_money_locked` (a payment exists, so lines and discounts are frozen),
  `invoice_money_invalid` (a discount larger than what it discounts; the message
  names both figures). Plus `not-found` for an unknown id.
- #1593: an edit that touches `date`, `dueDate` or `termsCode` and leaves a
  typed due date before the invoice date is `invalid-argument`
  (`details.code: 'invoice_due_before_date'`, `field: 'dueDate'`). An edit
  that touches neither is not judged, so an old invoice already in that state
  still takes other edits.
- W2-1 (ADR-0002) added the four descriptive fields android's whole-model
  merge-set writes that the patch could not previously express: `kinfolkName`,
  `client`, `address`, `discount`. `discount` here is the LEGACY FREE-TEXT
  display field ("10%"); it never enters the arithmetic (`invoiceDiscountCents`
  is the computed one), so it does not count as touching money and stays
  editable on a settled invoice. Still deliberately absent from the patch:
  `status` (the classifier owns it, ADR-0002), `sessionIds`/`_attribution`
  (not settable: since #1970 the set follows the visit-bound lines, see
  below, and `linkInvoiceSessions` owns links with no line), `archivedAt`/`archivedBy`
  (`archiveInvoice`/`unarchiveInvoice`), and `kinfolkId` (re-homing an invoice
  to another household is not an edit).

### postInvoiceEvent (payload narrowed 2026-09-22, #906)
- req `{ familyId: string /* >=1 */, invoiceId: string /* >=1 */, payload: { status: 'sent' } /* .strict() */ }`
- res `{ ok: true }` — the bare ack, unchanged and frozen in
  `test/callableContract.test.ts`.
- **It no longer merges an arbitrary payload.** It used to take
  `payload: z.record(z.string(), z.unknown())` and merge it onto
  `invoices/{invoiceId}` verbatim, so an admin payload carrying `status` and
  `amountDue` could move an invoice from open into paid with no payment row,
  rewrite the total with no audit of the amounts, and — because this path wrote
  no `paymentAppliedNoticeOwner` stamp — make `onInvoicesWrite` send
  `invoice.payment.applied` to the household and the office about money nobody
  had paid. Same class as #884, different path.
- **The payload comes from the caller inventory, not from what the merge
  allowed.** Every caller in the monorepo sends the draft send and nothing
  else: admin Android (`InvoiceRepository.reviewAndSendDraftInvoice`) and the
  desktop console (`FirestoreClient.reviewAndSendDraftInvoice`), both
  `{ status: 'sent' }`. The admin React web moved to the dedicated callables
  long ago; `mytribe/scripts` and n8n never called it.
- **The one lifecycle change a real caller makes is DELEGATED**, not rebuilt:
  the handler validates, checks the invoice exists and belongs to `familyId`,
  then calls `reviewAndSendDraftInvoiceHandler`, which owns the draft
  precondition, the sendability check (total, household, invoice number), the
  state stamp, the pay-method snapshot, the `BILLING_DRAFT_INVOICE_SENT` audit
  entry and the `invoice.new` dispatch. So the notice from this path is
  `invoice.new`, not the old `invoice.updated`, and the audit event is
  `BILLING_DRAFT_INVOICE_SENT`, not `BILLING_INVOICE_CREATED`.
- **It no longer CREATES an invoice.** A missing doc is `not-found` naming
  `createInvoice` / `createQuote`, which are the only two that mint one.
- **It no longer re-homes an invoice.** `kinfolkId: familyId` used to ride
  every merge, so a mismatched `familyId` moved the bill to another household
  silently. `familyId` is now a precondition (`permission-denied` on a
  mismatch) and never a write.
- **Refusals**, all `invalid-argument`, message naming where the key belongs,
  `details.refusedKeys = [{ key, use }]`, and EVERY refused key in one answer:

  | Payload key | Refused because | Use instead |
  |---|---|---|
  | `total`, `totalCents`, `amountDue`, `amountDueCents`, `amountPaid`, `amountPaidCents`, `paidCents`, `amountMinor`, `currency`, `discount`, `invoiceDiscountCents`, `lineItems` | money | `recordPayment`, `markInvoicePaid`, `updateInvoice` |
  | `paymentAppliedNotice*` (owner, pending, claim, attempts, …) | only the path that took the payment writes one; a forged stamp silences a real notice | `recordPayment`, `markInvoicePaid` |
  | `status` with any value but `'sent'`, `invoiceStatus`, `editScope`, `invoiceEditRevision`, `sentAt`, `sentBy`, `archivedAt`, `cancelledAt`, `receiptIssuedAt`, `receiptIssuedBy` | lifecycle | `reviewAndSendDraftInvoice`, `markInvoicePaid`, `recordPayment`, `updateInvoice` |
  | anything else | the arbitrary merge is gone | `updateInvoice` |

- **Old clients.** Both installed clients send `{ status: 'sent' }` and keep
  working unchanged; the generated `PostInvoiceEventArgs.payload` is now a
  typed nested shape (`PostInvoiceEventArgsPayload` in the Kotlin and React
  contracts) rather than a free map, so a client that recompiles is told at
  build time. No shipped build sends a refused key: the React admin stopped
  calling this callable when `markInvoicePaid` and
  `reviewAndSendDraftInvoice` got their own endpoints, and nothing else ever
  called it. A client that did would see `invalid-argument` with the message
  above, surfaced verbatim by all three clients' fail-loud error banners, and
  the write would NOT happen — no silent drop.
- **`invoice.updated` now has no emitter at all.** This callable was its only
  one, and it sent it for any write onto an invoice that already existed — a
  first send included, which is why the draft send used to announce a new bill
  as an update. `updateInvoice` deliberately tells nobody (#884: an edit moves
  no money and the audit entry is the office's record). The catalog row, its
  template and its toggles are UNTOUCHED; the key is listed in
  `notifications/provenance.ts` NEVER_FIRES so the gate screen badges it
  "Never fires" rather than showing the operator a switch that does nothing.
  Whether an edit should tell a household is a product question, not this
  issue's, and the row is there for the day it is answered.
- `INVOICE_RENDERED_FIELDS`, `sameValue` and `isUnchanged` stay exported in
  `src/admin/postInvoiceEvent.ts` and are now unreferenced. Kept, not deleted:
  they are the #832 edit-identity machinery, and the rule on payment code is to
  report an orphan rather than remove it. A repeat draft send is refused by the
  draft precondition now, which is stronger than the content comparison was.

### linkInvoiceSessions
- req `{ invoiceId: string /* 1..200 */, sessionIds: string[] /* each 1..200, max 200; duplicates collapsed */ }`
- res `{ ok: true, invoiceId: string, sessionIds: string[], added: string[], removed: string[], linkedWithoutLine: string[] /* #2091: linked visits no line on this invoice bills */, status: string /* classifier state */, editScope: 'all'|'metadataOnly'|'none' }`
- W2-1 (ADR-0002): replaces android's two direct writes,
  `AuntieRepository.updateInvoiceSessionIds` (invoice side) and the per-session
  `updateSessionInvoiceId` loop. ONE TRANSACTION owns both directions: the
  invoice's `sessionIds` and every touched session's `invoiceId` change
  together or not at all. Android's loop logged and continued on a per-session
  failure, which could leave the invoice claiming a session that still pointed
  elsewhere.
- `sessionIds` is the invoice's FULL new set, not a delta. The delta is derived
  server-side inside the transaction against the stored set. Link and unlink
  are one operation; `[]` unlinks everything.
- Attribution stamps are android's, byte for byte: the invoice gets
  `_attribution: 'manual'` (on an unlink too: the operator curated the set
  either way); an added session gets `'manual'`; a removed session gets
  `'manual_unlink'` with `invoiceId: ''`, an EMPTY STRING, never a field delete,
  because `listUninvoicedSessions` treats absent/empty/whitespace as one
  unclaimed state. `_attributionAt` is an ISO-8601 STRING (android's `Invoice`
  model decodes it as a non-null Kotlin String; a Timestamp there is the
  Class B decode crash). `updatedAt` is a server Timestamp, both models
  tolerate it.
- Persists the classifier's `status` + `editScope` onto the invoice on every
  write (ADR-0002 decision 2). Linking changes none of the classifier's
  inputs, so this normalizes (a stored `'QUOTE'` re-stamps as `'quote'`; every
  reader lowercases before comparing). Linking is NOT gated on `editScope`:
  attributing sessions to a paid or cancelled invoice moves no money and
  android permits it today.
- GATE: staff (admin claim) pass unscoped; a TEST ADMIN (`testTribeId` claim,
  `lib/testMode.ts`) passes scoped: the invoice and every touched session
  must carry `kinfolkId == testTribeId`, else `permission-denied` with nothing
  written. There is deliberately NO invoice/session kinfolk-equality check on
  the staff path: legacy rows carry blank kinfolkIds and android performs no
  such check today.
- #2091: linking moves NO money. A linked visit leaves the un-invoiced list
  without its price being added (the callable runs on paid, cancelled and
  typed-total invoices, and an unpriceable visit has no line to add), so the
  response names every linked visit with no line on this invoice
  (`linkedWithoutLine`) and every client says so at the moment of linking.
  The other direction is strict: a visit a line on this invoice bills cannot
  be unlinked here (`session_billed_on_line`, `details.sessionIds`); removing
  the line in `updateInvoice` unlinks it (#1970).
- The claim and release rules are shared with `createInvoice` and
  `updateInvoice` (`lib/invoiceSessionLinks.ts`): a claim on a visit with no
  record (`session_not_found`), a cancelled one (`session_cancelled`) or one
  another invoice bills (`session_on_other_invoice`, `details.conflicts[]`
  with that invoice's number, `''` when it has none, never its id) is refused;
  a release leaves a back-link naming another invoice alone (#1259), and a
  release of a visit whose record is gone just drops it from the set.
- #2168: an archived invoice links and unlinks nothing:
  `failed-precondition` / `invoice_archived`, the same refusal as
  `updateInvoice`.
- #2156: a DECLINED quote holds no visits until it is sent back out, so it
  links nothing either: `failed-precondition` /
  `quote_declined_holds_no_visits`, "This quote was declined, so it holds no
  visits for now. Send it back out first, then link visits to it." A call
  that only unlinks is still allowed, so a visit linked to it before declines
  let go of visits can be freed.
- Errors: `not-found` for an unknown invoice; `failed-precondition` with the
  codes above. Atomic: nothing written.
- Audit `BILLING_INVOICE_SESSIONS_LINKED` with the full added/removed delta.

### recordPayment
- req `{ amount: number /* DOLLARS, float, the legacy shape of this collection. THE WHOLE TRANSACTION, gross tip included */, kinfolkId?: string /* <=120, default '' */, kinfolkName?: string, client?: string, address?: string, date?: string /* free text */, paymentMethod?: string, referenceNumber?: string, email?: string, tip?: number /* default 0. GROSS: what the client tipped, BEFORE the processor fee */, fee?: number /* default 0. The processor's cut, off the business's proceeds. NOT part of amount */, notes?: string /* STAFF ONLY */, invoiceId?: string /* '' = standalone payment. A DISPLAY LINK, never an apply */, invoiceNumber?: string, apply?: { invoiceId: string, invoiceNumber?: string, amount: number, settleBalance?: boolean /* #2299: the Amount box was left blank. The server applies the balance its transaction reads; `amount` here must be 0. The top-level `amount` may be 0 (the server makes it balance + tip + credit) and `tip` may be 0 (the server makes it the rest of a typed amount); both typed must add up or the call is refused with details.amountDueCents */ } /* the "Apply: $" box. ONE invoice; omitted = no balance is touched */, autoApply?: boolean /* default false. #988: recorded only, moves no money */, creditToAccountCents?: number /* #988: integer CENTS, the account credit the admin chose; refused above amount - applied - tip, with no household, or when the applied part cannot be read. Omitted = no credit */, sendConfirmationEmail?: boolean /* default false */, idempotencyKey?: string /* #825, `pay_<millis>_<suffix>`; becomes the `payments/{key}` row id, so a retry records neither a second payment nor a second account credit */, settledByInvoicePaymentId?: string /* #866: the paymentId markInvoicePaid returned to this submission; only with it (or, from an older client, within 5 minutes of the settlement) may this call claim that settlement and tell the office "paid" */ }` (every `?` defaults to `''`/`0`/`false`; `apply` and `idempotencyKey` are omitted, not defaulted)
- res `{ ok: true, paymentId: string, kinfolkId: string /* what was actually stored; the sandbox id for a test admin */, amountCents: number, tipCents: number, feeCents: number, tipBasis: 'gross'|'net'|'unknown', appliedCents: number, unappliedCents: number /* SIGNED */, proceedsCents: number, tipNetCents: number /* SIGNED */, autoApply: boolean /* #988: creditedToAccountCents > 0, stored the same way on the row */, application: { invoiceId, invoiceNumber, paymentId, appliedCents, state, totalCents, paidCents, amountDueCents, overpaidCents }|null, creditedToAccountCents: number /* #988: exactly creditToAccountCents */, confirmationEmailSent: boolean, householdNoPortalAccount: boolean /* #866: ticked, and the household has no portal account */, officeNoticePending: boolean /* #866: the office copy did not go out (the admin roster could not be read); a same-key retry sends it */, replayed?: true /* #2297 review: the answer came from the row an earlier call with this idempotencyKey wrote; this call recorded nothing. Absent when this call recorded the payment */ }`
- W2-1 (ADR-0002): replaces `AuntieRepository.createPayment`, the direct create
  on the ROOT `payments` collection. This is the DISPLAY LEDGER the payment
  screens read (`getPayments`, `getPaymentsForKinfolk`, the invoice detail's
  linked-payments join on `invoiceId`); the server's settlement arithmetic
  never reads it, so it cannot double-count against `markInvoicePaid`.
- **NOT `markInvoicePaid`, and does not call it.** That callable is the money
  authority: it writes the `invoices/{id}/payments` SUBCOLLECTION and
  re-derives the invoice's settlement, and it refuses drafts/quotes/credits/
  settled invoices. Android's record-payment flow calls the two as separate
  steps (money first, display row second, best-effort); this callable is the
  second step only. A payment row here can exist with NO invoice at all (the
  admin Payments tab's standalone flow).
- **THE REACT ADMIN CALLS IT TOO, as of A1.** Its invoice detail panel called
  only `markInvoicePaid`, so a payment taken through the web admin settled the
  invoice and never reached the ledger the Payments screens read, while
  Android's identical action wrote both. It now runs the same two steps in the
  same order: `markInvoicePaid` first and fatal on failure (nothing was written,
  no payment happened), this callable second and best-effort (the money has
  already moved, so throwing would offer a retry that collects twice; the
  failure is reported to the operator instead).
- **`amount` HERE IS THIS PAYMENT, NOT THE INVOICE'S RUNNING TOTAL.**
  `markInvoicePaid`'s `paidCents` is cumulative, so echoing it into this
  request books a $40 ledger row for a $20 second payment. The admin sends the
  operator's typed amount, or the difference against the cumulative figure
  `getInvoiceLedger` already returned, and writes NO row at all when neither is
  available rather than guessing a figure onto a payment record.
- Field set mirrors android's `Payment` model verbatim; the server adds
  `recordedBy` + `createdAt` (serverTimestamp). No `id` field inside the doc
  (android's `@DocumentId` never serialized one).
- Writes NO invoice doc, so no classifier state is persisted here: `status`/
  `editScope` live on invoices, and the invoice side of a payment is
  `markInvoicePaid`'s write.
- GATE: staff unscoped; a test admin's row is STAMPED
  `kinfolkId = testTribeId` no matter what the request says. This is the server-side
  version of the `scopedKinfolkId` copy android does client-side today.
- Audit `BILLING_PAYMENT_RECORDED` (distinct from `BILLING_INVOICE_PAID`,
  which covers the settling subcollection write).
- **THE FEE TRANCHE, 2026-08-04.** The operator is paid through Venmo/PayPal and
  is charged a processor fee she takes out of the tip. Nothing here stored a fee,
  so invoice #1029 reads Amount $137.50, Applied $127.50, Tip $7.29 and cannot be
  made to add up: $2.71 is a fee nobody recorded. Operator ruling: *"store both,
  and display the latter. itll help with taxes"*: the gross tip is income and
  the fee is a deductible expense.
  - `tip` KEEPS ITS NAME AND CHANGES ITS MEANING to the GROSS tip. Safe only
    because the server now stamps `tipBasis: 'gross'` beside it. **ABSENT
    `tipBasis` READS AS `'unknown'`, NEVER AS `'net'`**: this collection was
    written by a legacy migration, by `stripeWebhook.ts` and by this callable
    before today, so absence is not evidence. No gross is ever back-computed
    from a net tip whose fee was dropped; it cannot be.
  - The doc stores BOTH denominations (`fee` + `feeCents`, `tipCents`,
    `amountCents`) the same way `markInvoicePaid`'s subcollection row does.
  - The identity: `amount = applied + tipGross + unapplied`. The fee is NOT in
    it. It comes off `proceedsCents`, on the business's side of the ledger.
  - `apply` IS THE ONLY THING THAT MOVES AN INVOICE BALANCE, and it names ONE
    invoice (operator ruling, 2026-08-04: *"this is not something i want"*, on
    being offered a multi-invoice split). It writes the same
    `invoices/{id}/payments` row `markInvoicePaid` writes, plus
    `sourcePaymentId`, in the SAME BATCH as the payment row. `invoiceId` is
    still only a display link: the React admin sets it on a row it writes AFTER
    `markInvoicePaid` has settled the invoice, and applying there would collect
    twice.
  - `creditToAccountCents` (#988) puts exactly the amount the admin entered into
    `families/{kinfolkId}.accountBalanceCents`, the EXISTING credit ledger
    `redeemCredit` fills and the portal already renders, not a new one. It
    stays there until the admin applies an amount to an invoice
    (`applyAccountCredit`, #1872); nothing spends it automatically. Operator
    ruling 2026-09-27: an overpayment is all tip, and credit happens only when
    the admin enters an amount. `autoApply` is still accepted and stored, and
    moves no money: `true` with no amount (an install from before #988) credits
    nothing.
  - `sendConfirmationEmail` enqueues the EXISTING `invoice.payment.applied`
    notification. No new catalog key: a second key for the same event would give
    the household two switches for one message. Best-effort and reported
    honestly in `confirmationEmailSent`; the money has already landed, so a
    throw here would offer a retry that collects again.
  - Refuses `tip_exceeds_amount` (`invalid-argument`) and every `apply_*` code
    (`failed-precondition`) BEFORE writing anything.
  - #1975: refuses `fee_exceeds_amount` (`invalid-argument`) BEFORE writing
    anything when the fee is larger than the payment. With
    `apply.settleBalance` it is checked against the amount the transaction
    resolves.
  - Refuses `link_wrong_household` (`failed-precondition`) BEFORE writing
    anything when `invoiceId` names an invoice of a different household than
    `kinfolkId`. A payment with no household and an invoice that carries none
    are not refused.
- req `{ invoiceId: string /* 1..200 */ }` (`.strict()`)
- res `{ ok: true, invoiceId: string, skipped: ''|'invoice_missing'|'invoice_not_collectable'|'no_household'|'no_credit', appliedCents: number, amountDueCents: number, accountBalanceCents: number }`
- **DISABLED (#1872, operator ruling 2026-11-11).** Account credit is never
  spent automatically, and this callable took no amount and spent everything.
  Every call from a caller the gate admits is now refused with
  `failed-precondition`, `details.reason: 'auto_apply_disabled'`, and writes
  nothing. `triggers/onInvoiceAutoApply.ts` no longer draws either: it logs
  `payment.autoapply.disabled` on the transition it used to draw on. Both still
  deploy, so a release overwrites the old copies. Credit is applied through
  `applyAccountCredit` below. The request and response shapes are unchanged;
  the rest of this entry describes the design as it was.
- Spends a household's ACCOUNT CREDIT on one named invoice, now. The on-demand
  half of *"will automatically apply any Unapplied amount to future invoices"*;
  `triggers/onInvoiceAutoApply.ts` runs the same pass by itself when an invoice
  BECOMES collectable.
- **IT EXTENDS THE EXISTING CREDIT MECHANISM RATHER THAN ADDING ONE.**
  `families/{id}.accountBalanceCents` was already written by `redeemCredit`, read
  by `getMyInvoices` and rendered by the portal, and never spent by anything.
  This is the consumer that closes that loop. See `lib/accountCredit.ts`.
- `skipped` IS NOT AN ERROR CHANNEL. Every value is a normal outcome ("no credit
  on file", "already settled"). It throws only `not-found` for an unknown invoice
  and `permission-denied` for a sandbox admin reaching outside their tribe.
- IDEMPOTENT: the balance is decremented as it is spent, so a second run finds
  nothing. NEVER overdraws and never creates an overpayment: the draw is the
  smaller of what is owed and what is held.
- Refuses the same invoices `markInvoicePaid` does (draft, quote, cancelled,
  credit, already settled), by importing its guards rather than restating them.

### archiveInvoice
- req `{ invoiceId: string /* 1..200 */, force?: boolean }`
- res `{ ok: true, invoiceId: string, releasedSessionIds: string[] }`
- Stamps `archivedAt` (serverTimestamp) + `archivedBy`. Archiving is NOT deletion
  and NOT cancellation: every field survives, and the kinfolk portal is unaffected.
  It means the operator has stopped working the invoice, so it drops out of the
  admin's default list and out of the outstanding / billed totals.
- #2090 (operator ruling 2026-11-12, "archive is only tidying"):
  `failed-precondition` / `invoice_still_owing` (with `details.owedCents`) when a
  SENT invoice still has a balance, ALWAYS. `force` is still accepted so an older
  client is refused in words rather than by validation, and it changes nothing.
  `draft`, `quote` and `cancelled` are exempt (never claimed from anyone). Giving
  the balance up is `writeOffInvoice`; a written-off invoice owes nothing and
  archives like a settled one.
- `failed-precondition` / `invoice_already_archived` rather than restamping.
- #2168: ARCHIVING A DRAFT LETS GO OF ITS VISITS. One transaction: every visit
  the draft names (`sessionIds`, its lines' `sessionId`) whose `invoiceId` is this
  draft gets `invoiceId: ''` (`_attribution: 'manual_unlink'`) and is back on the
  un-invoiced list; the draft's `sessionIds` becomes `[]` and the set it had is
  kept in `releasedSessionIds`. Lines are untouched. `releasedSessionIds` in the
  response names the visits let go. Any other state (sent, paid, quote) keeps
  its visits and answers `[]`.
- #2156: a quote keeps its visits on purpose. MyTribe still lists an archived
  quote and the Kinfolk can still accept it, so its visits stay held for that
  answer; a decline is what lets them go.

### writeOffInvoice
- req `{ invoiceId: string /* 1..200 */, amountCents: int > 0 }`
- res `{ ok: true, invoiceId: string, writeOffId: string, writtenOffCents: int }`
- #2090. OWNER ONLY (not on the Auntie list). One transaction, every read first:
  the invoice and its `payments` subcollection. Writes the entry
  `invoices/{id}/writeOffs/{writeOffId}` (`amountCents`, `paidCents`,
  `totalCents`, `writtenOffAt`, `writtenOffBy`): its own ledger, NOT a payment
  (never in `payments`, so `paidCents` stays what was collected), NOT account
  credit, NOT a refund. Stamps the invoice `status: 'written_off'` (a classifier
  state of its own), `editScope: 'none'`, `amountDue: 0`, `amountDueCents: 0`,
  `writtenOffCents`, `writtenOffAt`, `writtenOffBy`, `writeOffId`.
- From that commit nothing asks the household for it: reminders and overdue
  notices (`chaseRefusalOf` passes only `open`), Outstanding and Home's Balance
  due (zero balance), the portal's Pay now and `payInvoice`, auto-apply and the
  credit draw, and `repairInvoicePayments` (skipped as `written_off`). Open
  checkout links are closed by `onInvoicePaidExpireCheckouts`; a card payment
  from one that completes anyway lands as an unapplied payment for the owner.
- Refused (`failed-precondition`, `details.code`): `invoice_archived`,
  `write_off_draft`, `write_off_quote`, `write_off_cancelled`,
  `write_off_credit`, `write_off_already`, `write_off_paid` (nothing owed), and
  `write_off_amount_changed` (with `details.owedCents`) when the balance is not
  the `amountCents` the confirm showed, so a payment landing first is never
  written off unseen. A payment arriving after is refused by `markInvoicePaid`,
  `recordPayment` and the credit draw with `invoice_written_off`, each re-reading
  the invoice inside its own transaction.
- Audit `BILLING_INVOICE_WRITTEN_OFF` (server only, `warn`). No household notice:
  archiving sent none and invoice edits are silent; the invoice reads Written off
  with nothing to pay.
- req `{ invoiceId: string /* 1..200 */ }`
- res `{ ok: true, invoiceId: string, reclaimedSessionIds: string[], notReclaimed: { sessionId: string, reason: 'on_other_invoice'|'cancelled'|'not_found', invoiceNumber: string }[], notice: string }`
- Writes `archivedAt: null`, `archivedBy: null`. `failed-precondition` /
  `invoice_not_archived` when it was not archived.
- #2168: RESTORING A DRAFT TAKES BACK ONLY THE FREE VISITS. One transaction,
  every visit read in it: a visit the draft names (`releasedSessionIds`,
  `sessionIds`, its lines) that is unclaimed or still names it is claimed again
  and becomes the draft's `sessionIds`; one another invoice has billed since
  (`on_other_invoice`, with that invoice's number, or `''` when it has none,
  never its id), one cancelled since, or one with no record is left where it
  is and listed in `notReclaimed`. `notice` says those in plain words, by
  their America/Chicago day, and names a number-less invoice "another
  invoice", for every client to show ('' when every visit came back). Never
  refused for this. Any other state touches no visit. A line left on the draft
  for such a visit keeps the draft from being sent (`reviewAndSendDraftInvoice`,
  `draft_visits_not_billable`) until Edit removes it.
- Until it is restored, an archived invoice is read-only: `updateInvoice`,
  `linkInvoiceSessions` and `reviewAndSendDraftInvoice` (and `postInvoiceEvent`,
  which delegates to it) refuse it with `invoice_archived`.

### reviewAndSendDraftInvoice
- req `{ invoiceId: string /* 1..200 */ }`
- res `{ ok: true, invoiceId: string, appOnly?: boolean /* #1511 */ }`
- Sends a draft: one transaction checks it and flips the status to `open`
  with the state stamp and the pay-method snapshot, and only after that
  commits does `invoice.new` go to the household's billing member, so a
  household is never told about an invoice that is still a hidden draft. The
  dispatch is not swallowed: when it fails, the invoice is put back to the
  draft it was (only if it is still open, sent by this caller, not archived
  and unpaid) and the error surfaces, so a failed send leaves a draft. When it
  cannot be put back, the error is `internal` / `invoice_sent_not_announced`
  ("The invoice was sent, but the household could not be told about it. Use
  Send reminder to tell them.").
- Refusals, all `failed-precondition` unless noted, every one before the
  household is told and with nothing written: `not-found` for an unknown
  invoice; `invoice_archived` (#2168); not a draft; missing total or
  household; and (#2168 review) `draft_visits_not_billable` when a line bills
  a visit another invoice now bills, a cancelled visit or one with no record.
  That message names each visit by its America/Chicago day and the other
  invoice by its number ("another invoice" when it has none), and
  `details.visits[]` carries `{ sessionId, reason: 'on_other_invoice'|'cancelled'|'not_found', invoiceNumber }`.
  A visit linked with no line is attribution and is not judged.
- #2917: a draft with no number is given the next one in that transaction. A
  failed notice leaves the number on the draft, so the next try sends that one.
- Checked in the same transaction that flips the status, so an archive, a
  claim or a second send landing first re-runs it and is refused before any
  notice. That transaction also claims a line's visit whose back-link is blank
  (a draft made before #1901) and adds it to `sessionIds`.

### retryInvoiceCheckoutClose (#1113)
- req `{ invoiceId: string /* 1..200 */ }`
- res `{ ok: true, invoiceId: string, closedCount: number, failedCount: number }`
- "Try again" for a paid invoice whose open Stripe Checkout Sessions could not
  be expired. Runs the same pass as `onInvoicePaidExpireCheckouts` on the ids
  not yet in `closedCheckoutSessionIds` and records the outcome in
  `invoices/{id}.checkoutSweep` (`expiredIds`, `failed[{sessionId, reason}]`,
  `ranAt`). The invoice screens read that field; an invoice that never had an
  open link has none. Owner-only (not on the Auntie list), audited as
  `BILLING_CHECKOUT_CLOSE_RETRIED`. Moves no money.
- `failed-precondition` / `invoice_not_paid` for an unpaid invoice.
- req `{ invoiceId: string /* 1..200 */ }`
- res `{ ok: true, invoiceId: string }`
- Writes `archivedAt: null` rather than DELETING the field, so a restored invoice
  carries the same shape a future backfill would give every legacy invoice, and
  because the admin's `isArchivedInvoice` already reads null as "not archived".
- `failed-precondition` / `invoice_not_archived` when it was never archived: that
  write would look like a no-op but would change which Firestore predicates the
  document matches.
- **Why the admin still filters archived rows CLIENT-side.** Every invoice that
  predates this callable has no `archivedAt` at all, and Firestore's `== null`
  matches only documents that HAVE the field. A `where('archivedAt','==',null)`
  predicate would therefore return ZERO invoices, silently. The deployed
  `invoices (archivedAt ASC, date DESC)` index cannot be used for the exclusion
  until a backfill stamps the field onto legacy docs. See
  `src/lib/invoiceArchive.ts`.

### listUninvoicedSessions
- req `{ from: string /* YYYY-MM-DD, inclusive */, to: string /* YYYY-MM-DD, inclusive */ }`
- res `{ sessions: Array<{ sessionId: string, kinfolkId: string, serviceType: string, durationMinutes: number, startTime: string /* ISO */, unitCents: number | null, pricedAs: string | null }>, unpriceable: Array<{ sessionId: string, serviceType: string }>, unplaceable: Array<{ sessionId: string, kinfolkId: string, serviceType: string, completedAt: string /* ISO, or empty */ }>, rateCardLoaded: boolean, scanned: number, truncated: boolean }`
- Read only. Completed visits in the window that no invoice has claimed, priced
  from `business_settings.serviceRates` where that is possible.
- `unitCents` is NULL, never 0, when the visit cannot be priced, and the session
  also appears in `unpriceable`. A silent zero would bill a household nothing for
  real work and look deliberate on the invoice. `rateCardLoaded` separates "this
  service is not on the card" from "there is no card", which are different
  operator problems.
- A stored `serviceType` the card does not hold as written is resolved by the
  display-name rule (`lib/serviceDisplayName.ts` `matchServiceKey`: the key on
  letters and digits, then the one KinCare of that length) and priced ONLY when
  exactly one KinCare matches (#1750). `pricedAs` is then that KinCare's name,
  and the composer row says "priced as <name>". Null when the stored key is on
  the card as written, and whenever `unitCents` is null. Two matches or none
  stay unpriced.
- **The unclaimed test is done IN MEMORY and this is not an optimisation to
  undo.** `createKinCareSession` and `approveBookingSeriesCore` never write
  `invoiceId` at all, and Firestore equality SKIPS documents that lack the field,
  so `where('invoiceId','==','')` would silently miss most sessions. Unlinking
  writes `''` rather than deleting. Absent, empty and whitespace are one state.
- **`status` is also filtered in memory**, even though `kin_care_sessions
  (status ASC, startTime DESC)` is deployed. The field is a raw string with no
  validator and its casing is unenforced, so a server equality would invisibly
  drop every visit stored as `completed`, which on this callable means not
  billing for work that was done.
- The window is a LEXICAL range on `startTime`, which is an ISO-8601 STRING on
  this collection, not a Timestamp. Firestore orders every timestamp after every
  string, so a `Timestamp` bound here returns nothing and does not error.
- **`unplaceable` is the escape hatch that lexical window leaves open.** An empty
  `startTime` sorts before every real date, so a billable visit stored with one
  is unreachable by ANY window the operator picks, here and in `optimizeRoute`
  and the calendar push alike. A second equality read (`startTime == ''`, served
  by the automatic single-field index) finds exactly those and reports them, with
  the same completed + unclaimed filters so only money-on-the-table is raised.
  Widening the dates cannot surface them, which is why the admin banner tells the
  operator to repair the visit rather than to search again. A session MISSING the
  field entirely remains unreachable, since Firestore cannot query for absence;
  no writer produces that shape (`createKinCareSession` requires `min(1)`,
  `approveBookingSeriesCore` refuses an unreadable `startTime` outright) and prod
  carries none, verified 2026-07-30 across all 100 sessions.
- Capped at 500 rows. `scanned` and `truncated` report the page honestly, so an
  empty result is distinguishable from a truncated one.

### getInvoiceTotals
- req `{ startDay: string | null /* YYYY-MM-DD; null = every date */, today: string /* YYYY-MM-DD */, kinfolkId?: string, archived?: 'exclude' | 'include' | 'only' /* default 'exclude' */ }` (`.strict()`)
- res `{ ok: true, invoiceCount: number, outstandingCents: number, outstandingCount: number, billedCents: number /* SIGNED */, unbilledCount: number, overdueCount: number, worstOverdue: { household: string, daysPastDue: number | null } | null, unreadableDueCount: number, undatedCount: number, archiveExcludedCount: number }`
- #2904, #2899. Read only. The figures cover EVERY invoice that matches, never
  a page of them: the admin web Invoices tiles and Home's Outstanding read this
  and add nothing up themselves.
- State is the stored stamp (ADR-0002). Outstanding is `open` with a balance
  (`lib/amountDueRule.ts`). Billed leaves out `draft`, `quote` and `cancelled`.
- `undatedCount` is the invoices a dated window cannot place, because their
  `date` names no day. An imported "July 14, 2026" names one and is placed.
- GATE: `refuseAuntie` first, then `resolveInvoiceWriteActor` (owner; a sandbox
  test admin only over their test household). Kinfolk are refused.
- req `{ invoiceId: string /* 1..200 */ }` (`.strict()`)
- res `{ invoiceId: string, payments: Array<{ paymentId: string, amountCents: number, method: string|null, reference: string|null, paidAt: string|null /* ISO */, recordedBy: string|null, sourcePaymentId: string|null /* the ROOT payments row an apply came in on */, methodLabel: string /* #2334 plain words: Card, Klarna, Affirm, a wallet, 'Online payment' for an old checkout row; '' when no method */ }>, paidCents: number /* rows + broughtOverPaidCents */, broughtOverPaidCents: number /* #2470, 0 unless brought over part paid */, totalCents: number, amountDueCents: number, ledgerPayments: Array<{ paymentId: string, amountCents: number /* gross tip INCLUDED */, amountResolved: boolean /* false = the units could not be read; the 0 is a floor, not a figure */, tipCents: number /* GROSS when tipBasis says so */, feeCents: number, tipBasis: 'gross'|'net'|'unknown', reconciles: boolean /* false = a migrated row whose fee was dropped */, appliedCents: number, unappliedCents: number /* SIGNED */, proceedsCents: number, autoApply: boolean, appliedInvoiceId: string, appliedInvoiceNumber: string /* the "Applied to #n" column */, method: string, methodLabel: string /* #2334, as above */, reference: string, date: string /* FREE TEXT; #2334 a checkout row's Timestamp reads as its business day YYYY-MM-DD */, notes: string /* STAFF ONLY */, recordedBy: string|null }>, unlinkedKinfolkPayments: Array<{ /* same row shape as ledgerPayments */ }>, unresolvedAmountCount: number /* rows with amountResolved: false, across BOTH root lists */, sessions: Array<{ sessionId: string, serviceType: string, status: string, startTime: string /* ISO */, completedAt: string|null, durationMinutes: number|null, linkedBack: boolean }>, missingSessionIds: string[], orphanSessionIds: string[], truncated: boolean }`
- Read only. Writes nothing, stamps no classifier state, repairs nothing. No `ok`
  field, same as `listUninvoicedSessions`: a pure read answers with data or
  throws, and has no partial success to report.
- **THIS EXISTS BECAUSE NO CLIENT CAN READ THE SUBCOLLECTION.**
  `firestore.rules` carries no rule for `invoices/{invoiceId}/payments`, the
  parent `/invoices/{invoiceId}` match does not extend to a subcollection, and
  the file has no catch-all, so a direct read is denied to EVERY client
  including a signed-in Auntie. That subcollection is where `markInvoicePaid`
  records what was collected, so before A1 there was no path by which any
  invoice screen could show what had been paid. The React admin's detail panel
  showed neither the payments nor the linked visits.
- **THREE LISTS, AND THEY ARE NOT INTERCHANGEABLE.** Money on this surface lives
  in two collections with two jobs:
  - `payments` is the `invoices/{id}/payments` SUBCOLLECTION, THE AUTHORITY.
    `paidCents` is their sum, computed with `invoiceMath.ts#paidCentsFromPayments`
    (stored `amountCents` first, the legacy float `amount` rounded once when a
    pre-2026-07-25 row carries only dollars), plus `broughtOverPaidCents`
    (#2470: what was paid before the invoice was brought over from the old
    system, which has no row), and `amountDueCents` is `settleInvoiceDoc` over
    it, clamped at 0.
  - `ledgerPayments` is ROOT `payments` rows whose `invoiceId` names this
    invoice: the DISPLAY ledger written by `recordPayment`, `stripeWebhook.ts`
    and the historical `match_payments_to_invoices.py`. Counted in NOTHING here.
    Summing the two would double-count a payment recorded through the standard
    two-step flow, which writes one row in each.
  - `unlinkedKinfolkPayments` is ROOT `payments` rows for the same HOUSEHOLD
    that name NO invoice at all — money that arrived and no bill claims. Same
    row shape as `ledgerPayments`, counted in NOTHING, and NOT this invoice's
    payments. Queried by `kinfolkId` with the blank test done IN MEMORY, because
    `where('invoiceId','==','')` skips docs missing the field and a legacy
    import row is exactly that shape. Empty when the invoice names no household,
    rather than degenerating into an unfiltered scan.
  - It exists so the STAFF ANDROID invoice screen can stop reading the root
    `payments` collection directly. It built the same list itself, in Kotlin,
    off a `Payment.amount` whose dollars-or-cents meaning lives in a sibling
    `amountSource` field the Kotlin model does not carry — so a $137.50 Stripe
    payment printed as $13,750.00 there for months after `resolveLedgerAmountCents`
    fixed the web ledger. A client that never calls the resolver cannot apply it.
    Android shows this list under a visible "NOT INVOICE-LINKED" warning and only
    when `ledgerPayments` is empty; the React panel does not render it.
  - Both ship because a Stripe card payment lands ONLY in the root ledger. A
    panel rendering the subcollection alone would report a settled invoice as
    having no payment at all; a panel rendering the ledger alone presents a
    display record as the money.
- **AN UNREADABLE ROW IS FLAGGED, NEVER GUESSED**, the same rule `listPayments`
  ships against the same reader. `resolveLedgerAmountCents` returns
  `{ amountCents: 0, resolved: false }` for an `unresolved` Stripe event or an
  `amount` that is not a usable number; the row now ships `amountResolved:
  false`, the response ships `unresolvedAmountCount` across BOTH root lists, and
  the handler still emits one `ledger.amount.unresolved` warn per invoice. The
  warn shipped alone at first, on the claim that there was nowhere non-breaking
  in this response to put a per-row flag — `listPayments` disproved that, and
  meanwhile both staff surfaces printed `$0.00` on rows nobody could read.
  Neither does now: the React table's Amount cell and Android's payment row say
  the figure could not be read, and the React panel's caveat banner names the
  rows.
- **THE SESSION LINK IS REPORTED IN BOTH DIRECTIONS, AND NEVER REPAIRED.**
  `sessions` resolves the invoice's own `sessionIds`; `linkedBack` is false when
  that session's `invoiceId` does not point here; `missingSessionIds` is an id
  the invoice claims with no session doc behind it; `orphanSessionIds` is a
  session naming this invoice that the invoice does not claim back.
  `linkInvoiceSessions` writes both directions in one transaction now, but
  Android's pre-ADR-0002 loop wrote them separately and logged-and-continued on
  a per-session failure, so a half-written link is a shape live data carries. A
  session with a broken backlink is still billable as uninvoiced work, so it can
  be billed twice. Which side is right decides which invoice a visit is charged
  on, so it is surfaced for the operator rather than silently resolved.
- `durationMinutes` is `.nullable()`, never defaulted to 0, for the same reason
  `listUninvoicedSessions.unitCents` is: a visit with no recorded length is not a
  zero-length visit, and on a billing panel that is the difference between "not
  recorded" and "billed for nothing".
- `method` / `reference` / `paidAt` / `recordedBy` on a subcollection row are
  `.nullable()` rather than optional, because `markInvoicePaid` writes an
  explicit `null` when the operator left the field blank.
- Capped at 200 sessions (the same cap `linkInvoiceSessions` puts on the set it
  writes, so a legally-linked visit is never hidden) and 100 ledger rows.
  `truncated` says when the session list is a page rather than the whole set.
- GATE: `resolveInvoiceWriteActor`, the ADR-0002 invoice-surface gate, despite
  the name naming the write funnel it was built for. Staff pass unscoped; a TEST
  ADMIN passes scoped and gets `permission-denied` on an invoice whose
  `kinfolkId` is not their `testTribeId`. `wrapAdminCallable` would lock the
  sandbox out of its own invoice detail.
- Errors: `not-found` for an unknown invoice; `invalid-argument` on a malformed
  request (the schema is `.strict()`, so an extra key is refused rather than
  dropped).
- Mirrors: `auntieos-admin/src/api/invoicesWrite.ts#getInvoiceLedger` and
  `src/components/InvoiceLedger.tsx`. Types come from the generated contracts
  module (ADR-0001), not from a hand transcription.

### listPayments
- req `{ limit?: number /* int 1..500, default 100 */, startAfterId?: string /* 1..200, the previous page's nextCursor */ }` (`.strict()`)
- res `{ payments: Array<{ paymentId: string, kinfolkId: string, kinfolkName: string, amountCents: number /* gross tip INCLUDED, units RESOLVED server-side */, amountResolved: boolean /* false = the units could not be read; the 0 is a floor, not a figure */, tipCents: number, feeCents: number, tipBasis: 'gross'|'net'|'unknown', reconciles: boolean, appliedCents: number, unappliedCents: number /* SIGNED */, proceedsCents: number, autoApply: boolean, invoiceId: string, invoiceNumber: string, appliedInvoiceId: string, appliedInvoiceNumber: string, method: string, methodLabel: string /* #2334 plain words, never 'stripe' */, reference: string, date: string /* FREE TEXT; #2334 a Stripe row's Timestamp reads as its business day YYYY-MM-DD */, notes: string /* STAFF ONLY */, recordedBy: string|null }>, truncated: boolean, nextCursor: string|null, unresolvedAmountCount: number }`
- Read only. No `ok` field, same as `getInvoiceLedger` and
  `listUninvoicedSessions`.
- **THE ROOT `payments` COLLECTION, ACROSS HOUSEHOLDS.** `getInvoiceLedger`
  answers "what was paid against THIS invoice" and is per-invoice by
  construction — its request is `{ invoiceId }` and its handler opens by reading
  that invoice — so an id-less mode would be exactly the unfiltered scan it
  declines for a household-less invoice. This is a different question and it is
  a different callable; the two share the unit rule
  (`lib/paymentMoney.ts#resolveLedgerAmountCents`), which is the part that must
  not be duplicated.
- **IT EXISTS SO THE STAFF ANDROID PAYMENT LIST CAN STOP READING THE COLLECTION
  DIRECTLY.** `AdminDataViewModel.loadPayments` called
  `InvoiceRepository.getPayments()`, a raw `scopedQuery("payments")`, into a
  `Payment` model with neither `amountCents` nor `amountSource` — so a
  `stripe-event` row's already-cents `amount` was unreadable there in principle
  and any screen rendering it would have been 100x out. No composable collected
  that flow, so nothing shipped wrong; the trap was that the first one to
  collect it would inherit the defect silently.
- **ORDERED AND CURSORED BY DOCUMENT ID, never by a date, and that is forced.**
  `date` is `FieldValue.serverTimestamp()` on `stripeWebhook.ts` rows and the
  operator's free text on `recordPayment.ts` rows, and Firestore orders by TYPE
  first, so `orderBy('date')` sorts by writer rather than by when the money
  arrived. `createdAt` exists only on `recordPayment.ts` rows and `orderBy`
  drops documents missing the field, so it would silently omit every Stripe and
  legacy row. Document id is on every document by construction — the same
  reasoning `repairInvoicePayments` states for its sweep.
- **`truncated` IS A FACT, NOT AN INFERENCE.** The handler reads `limit + 1`
  documents and returns `limit`; the extra one is never projected. `nextCursor`
  is non-null exactly when `truncated` is true. This is deliberately unlike
  `getInvoiceLedger.unlinkedKinfolkPayments`, which bounds its read and has no
  field that can say so.
- **AN UNREADABLE ROW IS FLAGGED, NEVER GUESSED.** `resolveLedgerAmountCents`
  returns `{ amountCents: 0, resolved: false }` for an `unresolved` Stripe event
  or an `amount` that is not a usable number; the row ships `amountResolved:
  false`, the page ships `unresolvedAmountCount`, and the handler emits one
  `payments.amount.unresolved` warn per call. A client rendering `$0.00` without
  reading the flag is stating something nobody checked.
- **NO `client`, `address` OR `email`**, though the collection stores all three.
  They are household PII, nothing renders them off this list, and
  `kinfolkId`/`kinfolkName` already identify whose money a row is. Adding a
  field later is additive; un-publishing one is not.
- GATE: `resolveInvoiceWriteActor`, the ADR-0002 invoice-surface gate, same as
  `getInvoiceLedger` and `recordPayment`. Staff pass unscoped; a TEST ADMIN
  passes and the query is constrained to `kinfolkId == testTribeId` server-side.
  `wrapAdminCallable` would refuse a token `firestore.rules` already grants a
  direct read of these documents, making the callable narrower than the client
  read it replaces. An equality filter plus `orderBy(documentId())` needs no
  composite index.
- Errors: `invalid-argument` on a malformed request (the schema is `.strict()`,
  so an extra key is refused rather than dropped, and a blank `startAfterId` is
  refused rather than silently restarting the page loop).
- Mirrors: `InvoiceRepository.listPayments` on Android. No React mirror: no web
  surface renders this list. Types come from the generated contracts module.

### applyAccountCredit
- req `{ invoiceId: string /* 1..200 */, amountCents: number /* int 1..1000000000 */, idempotencyKey: string /* acr_<millis>_<suffix>, REQUIRED */ }` (`.strict()`)
- res `{ ok: true, invoiceId: string, paymentId: string /* = idempotencyKey */, appliedCents: number, amountDueCents: number, accountBalanceCents: number, replayed: boolean }`
- #1872, operator ruling 2026-11-11: account credit is never spent
  automatically, not on send, not on quote acceptance, not by any trigger. This
  is the ONLY path that moves credit onto an invoice, by an amount the admin
  enters against one open invoice.
- Draws EXACTLY `amountCents` or refuses. It never trims a request to what fits.
- One transaction (`lib/accountCredit.ts#drawAccountCredit`) writes the payment
  row `invoices/{id}/payments/{idempotencyKey}` (method `account credit`), the
  invoice's settlement (paid when the balance reaches zero), the absolute
  remainder on `families/{kinfolkId}.accountBalanceCents`, the `draw` event at
  `families/{kinfolkId}/creditLedger/draw_{idempotencyKey}`, and the
  `BILLING_ACCOUNT_CREDIT_APPLIED` Activity Log entry at docId
  `account_credit_applied_<key>`, sealed onto the hash chain in that same
  transaction. A pay-off sends the household `invoice.payment.applied` after
  the commit, as any payment does; a part payment tells nobody.
- Idempotent on the key: a stored key is answered from its payment row with
  `replayed: true` BEFORE any refusal runs, and draws nothing. The same key
  from another admin is `already-exists`.
- Refusals carry plain words in `message` (written to be shown beside the amount
  field) and a code in `details.reason`, with `details.accountBalanceCents` and
  `details.amountDueCents` as found: `over_credit` (more than the household
  holds), `over_balance` (more than the invoice owes), `invoice_draft`,
  `invoice_quote`, `invoice_paid`, `invoice_archived`,
  `invoice_not_collectable` (cancelled, or a credit note), `no_household`. All
  `failed-precondition`. Zero, a negative amount and a fraction of a cent are
  `invalid-argument` with `details.reason: 'amount_invalid'`.
- GATE: `refuseAuntie` first, then `resolveInvoiceWriteActor` (owner unscoped;
  a sandbox test admin only inside their own test tribe). Kinfolk are refused.
- Errors: `permission-denied`, `unauthenticated`, `invalid-argument`,
  `not-found` (no invoice), `failed-precondition`, `already-exists`.
- Mirrors: `api/accountCredit.ts#applyAccountCredit` (React admin),
  `InvoiceRepository.applyAccountCredit` (Android admin),
  `FirestoreClient.applyAccountCredit` (desktop console).

### giveAccountCredit
- req `{ kinfolkId: string /* 1..200 */, amountCents: number /* int 1..500000 */, reason: string /* trimmed, 1..1000 */, idempotencyKey: string /* crd_<millis>_<suffix>, REQUIRED */ }` (`.strict()`)
- res `{ ok: true, creditId: string /* = idempotencyKey */, amountCents: number, newAccountBalanceCents: number /* SIGNED */, replayed: boolean }`
- Operator ruling 2026-09-27 (docket Q6). The owner gives a household account
  credit with a reason. The only path that adds credit with no payment behind it.
- One transaction writes the `given` event at
  `families/{kinfolkId}/creditLedger/{idempotencyKey}` (amount, reason,
  `givenBy`, `atMs`, balance before and after) and sets
  `families/{kinfolkId}.accountBalanceCents` to the balance read in that
  transaction plus the amount. After the commit, one
  `BILLING_ACCOUNT_CREDIT_GIVEN` audit entry at docId
  `account_credit_given_<key>`.
- Idempotent on the key: a stored key is answered from its event with
  `replayed: true` and adds nothing. The same key from another admin is
  `already-exists`.
- Cap $5,000.00: above any goodwill amount for one household, and it refuses an
  extra zero typed on a large figure. There are no refunds, so a credit handed
  out by mistake cannot be sent back.
- GATE: `refuseAuntie` first, then `resolveInvoiceWriteActor` (owner unscoped;
  a sandbox test admin only inside their own test tribe). Kinfolk are refused.
- Errors: `permission-denied`, `invalid-argument`, `not-found` (no household),
  `already-exists` (another admin's key).

### getAccountCreditHistory
- req `{ kinfolkId?: string /* 1..200 */ }` (`.strict()`)
- res `{ ok: true, kinfolkId: string, accountBalanceCents: number /* SIGNED */, credits: Array<{ creditId: string, amountCents: number, reason: string, givenAtMs: number, remainingCents: number, fullyAppliedAtMs: number|null, applications: Array<{ appliedAtMs: number, amountCents: number, invoiceId: string, invoiceNumber: string|null }> }>, uses: Array<{ useId: string, usedAtMs: number, amountCents: number, invoiceId: string, invoiceNumber: string|null }> }`
- Read only. `credits` and `uses` are newest first.
- The history is derived from the event log (`lib/creditLedger.ts`):
  `drawAccountCredit` writes a `draw` event beside every draw. A draw spends
  balance no given credit accounts for first (anything on account before Q6,
  overpayment credit, redeemed credit invoices, Stripe duplicate checkouts),
  then given credits oldest first. `fullyAppliedAtMs` is when the last cent of a
  credit was spent.
- GATE: an Auntie is refused by role. The owner reads any household and must
  name it. A sandbox test admin reads only their test tribe. Kinfolk must hold
  the household in `clients/{uid}.kinfolkIds` AND have billing access there
  (`hasBillingAccess`, which is `hasKinfolkPerm(..., 'billing_full')`: the
  PRIMARY, or a secondary holding `billing_full`). Everyone else gets
  `permission-denied`; the clients hide the section on that code.
- Errors: `permission-denied`, `invalid-argument`, `not-found`.

### Billing access on the portal's money reads and actions (#1005, #1036)

Operator ruling 2026-09-27: billing access is the business owner or admin, the
household PRIMARY, and a SECONDARY only when the PRIMARY granted `billing_full`.
One helper answers it, `hasBillingAccess` / `requireBillingAccess` in
`lib/memberGate.ts`, and it is only ever asked AFTER the household is resolved
(it says yes to a caller with no member doc, the legacy-primary anti-lockout).

- `getMyInvoices`, `getMyInvoicePdf`: household resolved, then
  `requireBillingAccess`. A member without it gets `permission-denied` with the
  message `BILLING_ACCESS_REFUSAL`; the portals go back to Home on that code and
  show nothing.
- `getMyHome`: never refuses on billing. It answers `billingAccess: boolean`
  and sends `payMethods: []` when false. Clients read a missing field as true.
  `balanceDueCents` (#1462) is the sum of the household's `open` invoices with
  a balance above zero, in cents, and is 0 when `billingAccess` is false.
  Clients read a missing field as 0. `unreadNotifications` (#1316) is how many
  of the caller's newest 100 notifications for this tribe have no `readAt`,
  the bell badge on both portals; 0 when that read fails, and clients read a
  missing field as 0.
- `getAccountCreditHistory`: unchanged gate, now through the same helper.
- `payInvoice`, `redeemCredit`, `acceptQuote`/`denyQuote` and the four card
  callables take the same billing access (operator ruling 2026-09-28,
  D-2026-09-28-BILLING-ACCESS-PAYS: "billing access includes paying, using
  credit, answering quotes and saved cards"), through `requireBillingActor`.
  It passes exactly who `hasBillingAccess` passes and refuses the rest with
  `permission-denied`, message `BILLING_ACTION_REFUSAL` (same opening words as
  `BILLING_ACCESS_REFUSAL`), and the same `portal.billing.refused` log line.
  Before #1036 these were PRIMARY-only (`requireKinfolkPrimary`).
- Who acted is recorded as who acted: `quoteDecidedByUid` and the quote audit
  entry's `actorRole`, `creditRedeemedByUid`, and `paidByUid` on the
  `BILLING_INVOICE_PAID` audit payload (read off the checkout metadata `uid`
  that `payInvoice` stamps).
- Money notifications (`invoice.new`, `invoice.receipt`, `invoice.reminder`,
  `invoice.overdue`, `invoice.payment.applied`, `invoice.charge.failed`,
  `quote.accepted`) address `resolveBillingRecipientUid`, not
  `resolveKinfolkUid`: the synced account when it has billing access, the
  ACTIVE PRIMARY otherwise.

### listUnappliedPayments
- req `{ kinfolkId: string /* 1..200 */ }` (`.strict()`)
- res `{ ok: true, kinfolkId: string, payments: Array<{ paymentId: string, kinfolkId: string, invoiceId: string, invoiceNumber: string, amountCents: number, amountResolved: boolean, feeCents: number, reason: string, receivedAtMs: number, referenceNumber: string }>, openInvoices: Array<{ invoiceId: string, invoiceNumber: string, amountDueCents: number }> }`
- #1003. Read only. `payments` are the household's root `payments` rows with
  `needsAdminDecision: true` (the Stripe webhook's unapplied charges, docket
  Q5), newest first. `reason` is the notice's plain sentence.
- `openInvoices` are the invoices a decision may apply to: sent, not cancelled
  or a credit note, not archived, not paid by label or by money
  (`lib/invoicePaidGate.ts`), and something still owed. Oldest first.
  `resolveUnappliedPayment` re-checks everything, so this list is never the gate.
- Two equality filters, no `orderBy`: no composite index.
- GATE: `refuseAuntie` first, then `resolveInvoiceWriteActor` (owner; a sandbox
  test admin only inside their test tribe). Kinfolk are refused. No portal
  reader: the household is told nothing until the admin decides.
- Errors: `permission-denied`, `invalid-argument`.

### resolveUnappliedPayment
- req `{ paymentId: string, creditCents: number /* int >= 0 */, creditReason: string /* trimmed, <= 1000, non-blank when creditCents > 0 */, applyInvoiceId: string /* '' for none */, applyCents: number /* int >= 0 */, idempotencyKey: string /* upd_<millis>_<suffix>, REQUIRED */ }` (`.strict()`)
- res `{ ok: true, paymentId, kinfolkId, paymentCents, creditedCents, creditId /* '' when none */, appliedCents, appliedInvoiceId, appliedInvoiceNumber, appliedInvoiceState /* '' when none */, appliedInvoiceAmountDueCents, keptCents, newAccountBalanceCents /* SIGNED */, replayed: boolean }`
- #1003. The owner decides what an unapplied card payment becomes, in one
  transaction: `creditCents` into account credit through
  `lib/creditLedger.ts#stageGivenCredit` (the `giveAccountCredit` path; event
  id `unapplied_<paymentId>`, with the reason and `sourcePaymentId`, so the
  credit history shows it), and `applyCents` onto ONE other open invoice of the
  same household through `planApply`/`stageApply` (the `recordPayment` rows,
  with `sourcePaymentId`). The rest is `keptCents` and stays recorded on the
  payment. An all-zero decision is legal and clears the flag. No refunds.
- The payment row gets `needsAdminDecision: false`, `appliedTo: 'adminDecision'`,
  `appliedInvoiceId`/`appliedInvoiceNumber`/`appliedCents`,
  `creditedToAccountCents`, `adminDecision` (every part, reason, key, who,
  when) and `decidedBy`. The original invoice and its `unappliedPaymentIds` are
  not touched. One `BILLING_UNAPPLIED_PAYMENT_DECIDED` audit entry at docId
  `unapplied_payment_decided_<paymentId>`.
- Notices: none from here. An apply that pays the invoice off stamps no notice
  owner, so `onInvoicesWrite` sends the household the ordinary
  `invoice.payment.applied`.
- Refusals (`failed-precondition`, `details.code`): `decision_exceeds_payment`,
  `payment_amount_unknown` (no amount from Stripe: only the all-zero decision),
  `invoice_already_paid` (label or money, checked before `planApply`),
  `apply_exceeds_due`, every `planApply` code (`apply_wrong_household`,
  `apply_invoice_not_sent`, `apply_invoice_not_found`, and the rest),
  `already_decided` (another key), `no_decision_needed`.
- Idempotent on the key: the same key replays the stored decision with
  `replayed: true` and writes nothing; another admin's key is `already-exists`.
- GATE: `refuseAuntie` first, then `resolveInvoiceWriteActor`; a sandbox test
  admin only inside their test tribe. Kinfolk are refused.
- Errors: `permission-denied`, `invalid-argument`, `not-found`,
  `failed-precondition`, `already-exists`.

## Household members and invites (admin-gated; B1)

The write half of this surface predates the read half by months:
`mintInvite`, `inviteKinfolkToPortal` and `revokeInvite` all wrote
`inviteRequests`, `setMemberPermissions` and `removeMember` wrote
`families/{familyId}/members/{uid}`, and the nightly `expireStaleInvites`
swept the collection, but no callable could read `inviteRequests` back.
`listInvites` closes that, and the AuntieOS admin's Members-and-invites screen
(`auntieos-admin/src/screens/HouseholdMembers.tsx`, Android
`ui/members/HouseholdMembersScreen.kt`) is the first surface for any of it.

The AuntieOS `kinfolk/{kinfolkId}` doc id IS the MyTribe `families/{familyId}`
id, so `familyId` and `kinfolkId` are the same value on every call below.

### listInvites (B1, net-new 2026-08-01)
- req `{ familyId: string /* 1..200, the kinfolk/family doc id */, limit?: number /* int 1..200, default 100 */ }`
- res `{ invites: Array<{ inviteId: string, tribeId: string, invitedEmail: string,
  secondaryLabel: string | null, proposedRole: 'PRIMARY' | 'SECONDARY',
  proposedPermissions: { billing_full, messaging_direct, messaging_group, kin_edit,
  kintales_only, home_access: boolean },
  status: 'PENDING' | 'EMAIL_SENT' | 'ACCEPTED' | 'REVOKED' | 'EXPIRED',
  effectiveStatus: same union, redeemable: boolean,
  createdAt: string | null /* ISO-8601 */, sentToInviteeAt: string | null,
  expiresAt: string | null, revokedAt: string | null, acceptedUid: string | null }>,
  scanned: number }`
- GATE: `wrapAdminCallable` (admin claim, or the `AUNTIE_OPERATOR_UIDS`
  transition allowlist per RULING O-6). No kinfolk path: a household reads its
  own roster through `listMembers`, never the invite documents.
- Errors: `not-found` when `familyId` names no `kinfolk` doc (mirrors
  `resolveKinfolkAccess` hardening 1, so a typo says so instead of returning a
  plausible empty list); `invalid-argument` with `details.validationErrors` for a
  bad `familyId` / `limit`.
- **`effectiveStatus` is the field the UI renders, not `status`.**
  `expireStaleInvites` runs at 02:00 America/New_York, so a PENDING/EMAIL_SENT
  invite past its `expiresAt` still READS as live in Firestore for up to a day.
  `effectiveStatus` reconciles that at read time, and `redeemable` is the single
  boolean a client gates the Revoke button on. Terminal statuses
  (ACCEPTED/REVOKED/EXPIRED) are never re-derived, matching `acceptInvite`'s own
  precedence.
- Equality-only query (`tribeId ==`) capped by `limit`, then sorted newest-first
  in memory. There is no `tribeId`+`createdAt` composite index and this ships
  without adding one; `scanned` reports the pre-sort row count so an empty list is
  distinguishable from a capped page.
- **`inviteId` is a bearer token.** The claim link is
  `${CLAIM_LINK_BASE_URL}?invite=${inviteId}`, so the document id doubles as the
  secret. It is returned because `revokeInvite` takes it and because
  `firestore.rules` already grants `isAuntie()` a read of the whole document, but
  it is deliberately absent from `logEvent` (count only), and **no client may
  render or offer to copy the claim URL**. Possession of the id alone still does
  not redeem: `acceptInvite` additionally requires the caller's VERIFIED token
  email to equal `invitedEmail`.
- Read only, and no Activity Log line (#1839, operator ruling 2026-11-12: the
  owner's own looks are not logged, and only the owner reaches this callable).
- **`requiresAuntieAck` is gone from this response** (2026-08-01). It was set true
  only when an invite carried `billing_full`, and NOTHING ever performed the
  acknowledgement or read the flag as a gate: `acceptInvite` applied
  `proposedPermissions` verbatim either way. Per the operator ruling a household
  PRIMARY may grant a SECONDARY any permission except admin, billing included, so
  no acknowledgement is owed. Removed rather than enforced, because a field that
  means nothing invites a later reader to "fix" it by building the gate the
  operator does not want. Documents written before the change still carry the
  field; the projection drops it.

### listAllInvites (Wave 1 item 3, net-new 2026-08-09)
- req `{ limit?: number /* int 1..500, default 200 */ }` — no household argument,
  deliberately: this IS the every-household read.
- res `{ invites: Array<listInvites row & { householdName: string }>, scanned: number,
  households: number }`
- GATE: `wrapAdminCallable`, same as `listInvites`. There is no kinfolk path and
  there could not be one: a household reading every other household's invites is
  the tenancy breach the gate exists to prevent.
- Errors: `invalid-argument` with `details.validationErrors` for a bad `limit`.
  There is no `not-found`, because there is no id to get wrong.
- **The row projection is `listInvites`'s, imported not restated.**
  `mapInviteDoc` and `sortInvitesNewestFirst` are shared, so `effectiveStatus`
  and `redeemable` have one implementation and cannot drift between the two
  callables. `householdName` is the ONLY added field.
- **`householdName` is computed server-side, and is never blank.** `tribeId`
  alone is unreadable in a list spanning every household. The React admin has
  `householdLabel` in `src/api/directory.ts`, but Android has no port of it (the
  only Kotlin copy is in the superseded `web/composeApp` tree), so client-side
  derivation would mean a third and fourth copy of the sibilant-plural rule
  ("Brooks" -> "the Brookses"). Same argument `effectiveStatus` makes: the
  server does it once. Fallbacks are LOUD and name the id —
  `(household not found: <id>)` when the `kinfolk` doc is gone,
  `(unnamed household: <id>)` when it exists with no name,
  `(invite carries no household id)` when the invite itself has no `tribeId`.
  An orphaned invite is exactly the row the operator needs, so it is kept and
  labelled rather than filtered out for want of a name.
- One `getAll` per DISTINCT household, not one read per invite.
- Unfiltered query capped by `limit`, then sorted newest-first in memory. No
  composite index, same as `listInvites`. `scanned` is the pre-sort row count, so
  a capped page is distinguishable from a total.
- **`inviteId` is a bearer token**, exactly as under `listInvites`. It reaches
  neither `logEvent` nor the audit payload here (counts only), and no client may
  render or offer to copy the claim URL.
- Read only, and no Activity Log line (#1839, operator ruling 2026-11-12: the
  owner's own looks are not logged, and only the owner reaches this callable).
- Mirrors: `auntieos-admin/src/api/members.ts#listAllInvites` +
  `src/screens/Invites.tsx`; Android `MembersRepository.listAllInvites` +
  `ui/members/InvitesScreen.kt`. The three move together.
- **This screen mints nothing.** Per the invite ruling the admin's only invite is
  inviting a PRIMARY to the portal, which is household-scoped; the PRIMARY
  invites the secondary from MyTribe. An admin-wide surface has no household to
  mint into, and must never grow a button that pretends otherwise.

### getInvite (net-new 2026-11-01, issue #1339)
- req `{ inviteId: string /* trimmed, 1..200, no '/' */ }`
- res `{ invite: listAllInvites row & { invitedByRole: 'AUNTIE' | 'PRIMARY',
  invitedBy: { uid, displayName: string | null, email: string | null } | null,
  acceptedBy: same shape | null, acceptedAt: string | null, source: string | null } }`
- GATE: `wrapAdminCallable`.
- Errors: `invalid-argument` (blank id, or one carrying `/`), `not-found` (no
  `inviteRequests/{inviteId}` doc).
- **Why it exists.** The `invite.auntie-notify` email links to
  `${AUNTIE_OS_REVIEW_BASE_URL}/invites/<inviteId>`, the admin web route
  `invites/$inviteId`. A page of `listAllInvites` (200 rows) cannot promise to
  contain an older invite, so the detail screen reads the one doc by id.
- The row is `mapInviteDoc` + `householdNameFor`, imported from the two list
  callables. `invitedByRole` is `AUNTIE` when `primaryUid === ''` (the business
  minted it: `mintInvite`, `inviteKinfolkToPortal`, `provisionTribe`,
  `executePrimaryRecovery`), else `PRIMARY` (`mintInviteFromPrimary`,
  `addSecondaryContact`). `invitedBy` / `acceptedBy` come from Firebase Auth; an
  account Auth cannot read keeps its uid with null name and email.
- `acceptedAt` is stamped by `acceptInvite` from #1339 on. Invites accepted
  before that have only `acceptedUid` and read `acceptedAt: null`.
- Read only, and no Activity Log line (#1839, operator ruling 2026-11-12: the
  owner's own looks are not logged, and only the owner reaches this callable).
- The invite id (the claim token) never reaches `logEvent`.
- Mirrors: `auntieos-admin/src/api/members.ts#getInvite` +
  `src/screens/InviteDetail.tsx`; Android `MembersRepository.getInvite` +
  `ui/members/InviteDetailScreen.kt`. The desktop console has no invites list.
- Like the list, it offers no write. Revoke stays on the household's Members and
  invites screen, which the detail links to.

### listRecoveryCandidates (net-new 2026-08-18, issue #378)
- req `{ familyId: string, oldUid?: string }`
- res `{ candidates: Array<{ uid, email, secondaryLabel: string | null, role, status }> }`
- GATE: `wrapAdminCallable`. Recovery is an operator action end to end; there is
  no kinfolk path.
- **The list `executePrimaryRecovery` will accept, and the same code answers
  both.** `src/lib/recoveryCandidates.ts` is imported by the gate and by this
  read, so a dialog built on this cannot offer a choice the execute call then
  refuses.
- Eligible means: a member doc on `families/{familyId}/members` that is not
  SUSPENDED, whose Firebase Auth account exists and has `emailVerified === true`,
  and whose uid is not `oldUid`. `email` is the AUTH account's address,
  lowercased — never the member doc's `email` field, which is whatever was typed
  at invite time and proves nothing.
- A member with no Auth account is skipped rather than fatal: one stale roster
  row must not make a household unrecoverable.
- An empty array is a real answer, not an error. It means nobody on the
  household can safely be handed it yet.
- Read only, and no Activity Log line (#1839, operator ruling 2026-11-12: the
  owner's own looks are not logged, and only the owner reaches this callable).
- Mirrors: `auntieos-admin/src/api/members.ts#listRecoveryCandidates` +
  the recovery dialog in `src/screens/HouseholdMembers.tsx`. No Android mirror
  yet; Android has no recovery surface to mirror it into.

### executePrimaryRecovery (pre-existing; destination gated 2026-08-18, issue #378)
- req `{ familyId: string, newEmail: string, oldUid?: string, recoveryRequestId?: string }`
- res `{ inviteId: string }`
- GATE: `wrapAdminCallable`.
- **`newEmail` is a closed set, not a typed address.** It must match a
  `listRecoveryCandidates` entry for the same `familyId`/`oldUid`. Anything else
  is `failed-precondition`, with a message naming the eligible addresses (or,
  when there are none, the step that creates one). This is the only send in the
  system that GRANTS an account rather than describing one — the mail carries a
  claim URL into a pre-stamped `EMAIL_SENT` invite holding `FULL_PERMISSIONS` —
  so a typo or a stolen session used to be enough to hand over a household,
  billing included. There is deliberately no flag or override that restores the
  old behaviour.
- **A refused call writes nothing.** The old PRIMARY's suspension now happens
  after the gate, not before it, so a rejection suspends nobody, mints no invite
  and sends no mail.
- Audit: `AUTH_RECOVERY_TRIGGERED` at `severity: 'critical'` either way.
  `status: 'SUCCESS'` when the link went out, `status: 'FAILURE'` with
  `payload.reason: 'not_a_verified_household_member'` when it was blocked, so a
  refused attempt is as visible in review as a completed one.
- The mail and the invite doc both carry the resolved Auth address, so they
  cannot disagree about which inbox holds the household.
- Mirrors: `auntieos-admin/src/api/membersWrite.ts#executePrimaryRecovery` +
  `src/screens/HouseholdMembers.tsx`.

### acceptInvite (pre-existing, verification added 2026-08-01)
- req `{ inviteId: string }`
- res `{ familyId: string }`
- GATE: `wrapCallable`. The caller's token email must equal `invitedEmail`, AND
  **the token must carry `email_verified === true`**.
- Errors: `not-found` for an unknown invite; `failed-precondition` for a
  revoked / expired / consumed invite AND for an unverified email;
  `permission-denied` for an email mismatch. The revoked check runs BEFORE the
  email check, so the two codes together cannot tell a stranger whether they
  guessed the invited address.
- **Email verification (RULING: "secondary needs email verification as well").**
  `firestore.rules` already required a verified email to so much as READ an
  `inviteRequests` doc (WARNING-17), while this callable handed out household
  membership on the strength of the same unproven address. The two now agree.
  - A brand-new invitee is unaffected: `claimInviteSignup` mints the account with
    `emailVerified: true`, so their very first token already passes.
  - An invitee who ALREADY holds an unverified Firebase account is refused, and on
    the way out the callable mints a verification link
    (`generateEmailVerificationLink`) and mails it to the INVITED address through
    the `invite.verify-email` template. The message names the address and says
    what to do; it is not a bare denial. Rate-limited 5/hour per uid and per
    address, and a send failure is swallowed so the refusal stays
    `failed-precondition` instead of becoming an opaque `internal`.
  - A refused accept writes NOTHING: no member doc, no `clients` arrayUnion, no
    invite flip. The invite stays redeemable for its full TTL.
  - **Clients MUST force an ID-token refresh before retrying.** Clicking the
    verification link flips the Firebase user record, but a token minted earlier
    still carries `email_verified: false` for up to an hour, so a plain retry is
    refused again and reads as a broken verification link.
  - #1586: the repo now carries an `invite.verify-email` copy in the seed corpus,
    which Template Import loads into `emailTemplates` like any other. Until it is
    loaded, the send throws `email template missing`, as every `sendFromTemplate`
    key does; there is no repo-copy fallback, so a deleted template stops the send.
  - Needs `SMTP2GO_API_KEY` + `EMAIL_FROM` (already created, already bound to the
    other invite functions) and the `invite.verify-email` document in the
    Firestore `emailTemplates` collection. The operator edits email templates in
    the admin UI; there is no seed script for them (operator ruling 2026-09-13, #847).

### requestPasswordReset (pre-existing; caps made silent and a locked account exempted 2026-09-14, #891; sends our own email 2026-09-24, #905)
- req `{ email: string /* email */ }`.
- CLIENTS: portal web, portal Android and portal desktop (#956), admin web and
  admin Android (#954), once those merge. Admin desktop stays on Firebase's own
  reset: its REST client cannot call anything signed out (#955). Portal Android
  and portal desktop builds installed before #911 still call it.
- res `{ ok: true }` for a known, unknown, locked or capped email alike.
- GATE: none, `wrapCallable` only. Per-IP limit (30 per 5 minutes, keyed like
  `recordFailedLogin`) refuses with `resource-exhausted`; a malformed request is
  `invalid-argument`.
- The callable only writes `passwordResetRequests/{id}` (no client access, TTL
  on `expiresAt`) and answers. It never looks the address up, so its work and
  timing are the same for every email. `onPasswordResetRequestCreate` deletes
  that doc, then does the lookup, the cap, the link and the send.
- The email goes straight to smtp2go with the `auth.password.reset` template
  (binding, then the stored template, then the repo seed). It never passes the
  notification dispatcher: the household gate cannot hold it, a business
  override cannot switch it off, and the link is stored nowhere. The catalog row
  is `external` so the admin gate says its switches control nothing.
- Link continue URL: `https://auntie.tribetails.com/signin` for the owner or an
  Auntie, `https://kinfolk.tribetails.com/signin` for everyone else.
- Cap: 3 per 24 hours per email PER NETWORK (IPv4 address or IPv6 /64), so a
  stranger spends only their own budget, never the owner's. An account inside an
  unexpired lock is exempt and has its own cap of 10 per lock, and resets during
  a lock do not use the daily 3. Over either cap nothing is sent and the caller
  already has its `{ ok: true }`.
### recordFailedLogin (pre-existing; response made constant and clients wired 2026-09-14, #886)
- req `{ email: string /* email */, ip?: string /* max 256 */, userAgent?: string /* max 256 */ }`.
  Clients send `email` only. Frozen in `test/callableContract.test.ts`.
- res `{ ok: true }`, ALWAYS, exported as `RecordFailedLoginResult` (strict). No
  generated artifact: the auth surface is in no contract registry, the same as
  `signOutAllDevices`.
- GATE: none, `wrapCallable` only. The caller has just failed to sign in, so there
  is no token to check. Per-IP (30 per 5 minutes) and per-email (15 per 24 hours)
  rate limits refuse with `resource-exhausted`; a malformed request is
  `invalid-argument` (never `internal`, so it is not captured to Sentry). The IP
  limit runs BEFORE the request is parsed, so malformed requests spend the same
  per-IP budget. None of these depends on whether the email is an account. The
  audit row for an address that is not an account stores `emailHash`, never the
  address.
- #891: the per-IP limit keys on `clientIpOf`, the rightmost `X-Forwarded-For`
  entry (the one Google's front end appended), not the caller's first entry and
  not `rawRequest.ip` (which `trust proxy` makes that same first entry). The audit
  row's `ip` is the same address.
- #908: if that entry is private, loopback, link-local, unique-local,
  IPv4-compatible IPv6, unspecified, a Google front end range (IPv4 or IPv6) or
  not an IP, `clientIpOf` logs `clientIp.untrustedRightmost` at error (range
  class only) and returns the sentinel `untrusted`, never an entry further left,
  so every such call shares one bucket and the audit row records `untrusted`;
  zero entries log `clientIp.noForwardedFor`. IPv6 is keyed on its /64 and
  audited in RFC 5952 form, and an IPv4-mapped IPv6 address on its IPv4 address. The hop count is a parameter
  (default 1), valid only for functions called directly, not behind a Hosting
  rewrite. The ledgers carry `expiresAt` for a Firestore TTL.
- #891: when a REAL account's per-email refusal finds its 15 spent, the operator
  gets `security.failedLogin.budgetExhausted.operator`, once per exhaustion. The
  refusal body is unchanged. When 3 distinct accounts lock within 30 minutes, the
  operator also gets one `security.account.locked.spike.operator`.
- The lock only counts failures reported by our own clients. A script that calls
  Firebase Auth directly never reports, and relies on Firebase Auth's own
  throttling instead.
- **The response says nothing about the account.** Until #886 it returned
  `remainingBeforeLock` (10 for an unknown email, counting down for a real one)
  and `lockedUntilMs`, which told an unauthenticated caller that an address was an
  account and when its lock would end. Now a real account, an unknown email, a
  call that warns, a call that locks and a call whose alert failed to send all
  answer `{ ok: true }`. A failure after the rate limits is logged
  (`recordFailedLogin.failed`) and sent to Sentry, never thrown: an alert that did
  not go out is retried off the saved `lockAlertsPendingForMs` marker by the next
  failed login.
- Timing: an unknown email runs the same work as a real account (audit write plus
  one read-prune-write transaction on `unknownLoginAttempts/{emailHash}`). The
  residual difference is notification work on a real account's threshold calls
  (5th and 10th failures); see the comment on `recordUnknownEmailFailure`.
- CLIENTS report only credential failures (wrong password, user not found,
  invalid credential; `INVALID_PASSWORD`, `EMAIL_NOT_FOUND` and
  `INVALID_LOGIN_CREDENTIALS` over REST), never network errors, too-many-requests,
  a disabled user or a `beforeSignIn` refusal. The report is fire and forget: it
  never delays or replaces the error the user sees.
- LOCKED STATE is not read from this callable. `beforeSignIn` refuses a locked
  account with `permission-denied` "This account is locked. Use the reset password
  link or contact support.", which reaches clients inside Identity Toolkit's
  `BLOCKING_FUNCTION_ERROR_RESPONSE`. Every sign-in screen maps it to a locked
  message that names its "Forgot password?" control.
- Mirrors: `mytribe/web/src/api/authApi.ts`, `auntieos-admin/src/lib/failedLogin.ts`,
  `AuntieRepository.reportFailedLogin` (admin Android), `AuthBackend.reportFailedLogin`
  (portal Android and portal desktop), `AuthClient` in `auntieos-admin/web/composeApp`
  (desktop console).

### mintInvite (PRIMARY-only since 2026-08-04)
- req `{ familyId: string, invitedEmail: string /* email */, proposedRole?: 'PRIMARY' }`
- res `{ inviteId: string }`
- GATE: `wrapAdminCallable`.
- **This mints a PRIMARY claim and nothing else.** RULING: the primary kinfolk
  invites the secondary; the admin does not, and the admin's only invite is
  inviting the primary to the portal. The secondary path is
  `addSecondaryContact`, called by the primary from the portal.
- `proposedRole` is a `z.literal('PRIMARY')`, defaulted. Sending `'SECONDARY'`
  is `invalid-argument`, deliberately: it used to be the DEFAULT, and silently
  upgrading such a call to a PRIMARY claim would hand out the larger grant of
  the two without the caller asking.
- `proposedPermissions` and `secondaryLabel` were removed from the schema
  2026-08-04. Both are still accepted-and-ignored (non-strict `z.object`) so an
  older client keeps working. The doc is written with `FULL_PERMISSIONS`, the
  same set `inviteKinfolkToPortal` writes for the same grant: a PRIMARY's
  entitlements come from the role (`requirePerm` returns before it reads the
  flags), and `acceptInvite` copies `proposedPermissions` verbatim onto the
  member doc, so a restricted set only ever produced a primary who READ as
  restricted on the roster.
- Writes one `inviteRequests` doc with an `INVITE_TTL_DAYS` (14) expiry, sends
  `invite.primary`, flips the doc to `EMAIL_SENT`, and audits
  `MEMBERSHIP_INVITE_SENT`.
- Sibling: `inviteKinfolkToPortal` sends the same grant to the address on the
  `kinfolk` record and skips a household that already has an ACTIVE primary.
  `mintInvite` takes a typed address, for a household whose record carries the
  wrong one or none, and does NOT check for an existing primary.

### revokeInvite (pre-existing, documented here 2026-08-01)
- req `{ inviteId: string }`
- res `{ ok: true }`
- GATE: `wrapAdminCallable`. Not scoped to a family: any admin may revoke any
  invite by id.
- Errors: `not-found` for an unknown `inviteId`.
- Sets `status: 'REVOKED'` + `revokedAt` unconditionally, including on an already
  ACCEPTED invite, which does NOT un-join the member (use `removeMember` for
  that). Audits `MEMBERSHIP_INVITE_REVOKED`.

### inviteKinfolkToPortal (pre-existing, documented here 2026-08-01)
- req `{ kinfolkId: string /* 1..200 */ }`
- res `{ kinfolkId: string, status: 'sent' | 'already_active' | 'no_email', inviteId?: string }`
- GATE: `wrapAdminCallable`.
- Errors: `not-found` when `kinfolkId` names no `kinfolk` doc; `invalid-argument`
  with `details.validationErrors` otherwise.
- **The two non-`sent` outcomes are SUCCESS responses, not failures**, so a client
  must branch on `status` and say which happened. `no_email` means the kinfolk
  record carries no email; `already_active` means the household already has a
  claimed ACTIVE PRIMARY and was deliberately not re-spammed. Rendering either as
  "invite sent" is a fabricated success.
- Idempotent and safe for an invite-all sweep. Ensures the `families/{kinfolkId}`
  envelope exists, then mints a PRIMARY invite with `FULL_PERMISSIONS`.

### setMemberPermissions (pre-existing, documented here 2026-08-01)
- req `{ familyId: string, targetUid: string, permissions: { billing_full?, messaging_direct?, messaging_group?, kin_edit?, home_access?: boolean } }`
- res `{ ok: true }`
- GATE: `wrapAdminCallable`. This is the ADMIN path; the primary-of-the-household
  path is `updateSecondaryPermissions`, which accepts the same five flags.
  `wrapAdminCallable` gates the WHOLE callable, every flag alike; it has never
  been a `billing_full`-specific control and is not one now. It says who may use
  the operator console, not what a household PRIMARY may grant.
- Errors: `not-found` when `families/{familyId}/members/{targetUid}` does not
  exist; `failed-precondition` (`target not SECONDARY`) when the target is the
  household's PRIMARY.
- **The target must be a SECONDARY** (guard added 2026-08-04, matching
  `updateSecondaryPermissions`). RULING: "admin can edit permissions but not
  like primary's access to full billing, home access, kin edit, etc." A
  PRIMARY's entitlements are inherent to the role: `requirePerm` and
  `hasKinfolkPerm` both answer for a PRIMARY before they read `permissions`. A
  write against a PRIMARY therefore moved a field no enforcement path consults,
  while the audit log recorded a billing revocation that never took effect.
  Clients must render a primary's entitlements as granted by role, not as
  toggles.
- **`kintales_only` is not in the argument schema at all**, so no caller on any
  path can turn it off. Clients render it locked on.
- Every key present is a field-level merge (`permissions.<k>`), so a partial
  object is the normal call. Each flag is audited separately; `billing_full` uses
  `PERM_BILLING_GRANTED` / `PERM_BILLING_REVOKED` at severity `warn`, everything
  else `PERM_GRANTED` / `PERM_REVOKED` at `info`.
- Cannot escalate the caller: it writes only household member permission flags
  under `families/*`, and admin authority is the `admin` custom claim, which this
  callable never reads or writes. There is no path from here to staff access.

### updateSecondaryPermissions (pre-existing, `billing_full` added 2026-08-01)
- req `{ familyId: string, targetUid: string, permissions: { billing_full?, messaging_direct?, messaging_group?, kin_edit?, home_access?: boolean } }`
- res `{ ok: true }`
- GATE: `wrapCallable`, then `isStaff` OR (`loadMember` + `requirePrimary`). The
  target must be an ACTIVE member whose role is SECONDARY, so a PRIMARY has no
  self-target here at all.
- Errors: `permission-denied` for a non-primary non-staff caller, or a missing /
  inactive member doc; `failed-precondition` when the target is not a SECONDARY.
- **`billing_full` is accepted** (RULING: "Primary kinfolk is allowed to set the
  permissions of the secondary, including billing if they want ... besides admin,
  primary kinfolk can set permissions for the secondary"). It was previously
  absent from the schema, and because the schema is a non-strict `z.object` a
  caller who sent it got `{ ok: true }` with no write and no audit entry: neither
  honoured nor refused. `home_access` was already accepted here; `firestore.rules`
  was the half of that disagreement that was wrong, and has been relaxed to match.
- **`kintales_only` is still not in the schema**, matching `setMemberPermissions`,
  every mint path, and the rules. No caller on any path turns it off.
- Field-level merges (`permissions.<k>`), so a partial object is the normal call.
  Each flag is audited separately, and `billing_full` uses `PERM_BILLING_GRANTED`
  / `PERM_BILLING_REVOKED` at severity `warn` exactly as `setMemberPermissions`
  does, so "who gave this secondary billing" is one query across both callables
  rather than two.
- Cannot escalate anyone: it writes only `permissions.*` under
  `families/{familyId}/members/{targetUid}`. `role` and `status` are not in the
  schema, there is no `admin` member permission, and admin authority is the
  `admin` custom claim, which this callable never reads or writes.

### removeMember (pre-existing, documented here 2026-08-01)
- req `{ familyId: string, targetUid: string }`
- res `{ ok: true }`
- GATE: `wrapAdminCallable`.
- Errors: `not-found` when the member doc does not exist.
- SOFT delete: sets the member `status: 'SUSPENDED'`, removes `familyId` from
  `clients/{targetUid}.kinfolkIds`, and revokes the user's refresh tokens. The
  member doc is retained. Audits `MEMBERSHIP_MEMBER_REMOVED` at severity `warn`.
- #1018 item 1: if a `families/{familyId}/secondaryKinfolk` record's
  `memberUid` matches `targetUid`, it goes back to `access: 'NONE'` with
  `memberUid` and `inviteId` cleared. The person stays on the household; only
  their portal access is undone. A primary or a person who was never linked to
  this uid has no matching record, which is not an error.

### listMembers (pre-existing, admin + household primary; documented here 2026-08-01)
- req `{ kinfolkId?: string }`
- res `{ members: Array<{ uid: string, secondaryLabel: string | null, role: 'PRIMARY' | 'SECONDARY', status: 'INVITED' | 'ACTIVE' | 'SUSPENDED', permissions: { billing_full, messaging_direct, messaging_group, kin_edit, kintales_only, home_access: boolean }, invitedEmail: string | null }> }`
- GATE: `wrapCallable` + `resolveKinfolkAccess` + `requireKinfolkPrimary`. An
  operator may target any household (audited cross-tenant); a household PRIMARY
  may read only their own; a SECONDARY is denied. An operator MUST pass
  `kinfolkId` (they have no default household).
- `displayName` is deliberately NOT surfaced (it can hold PII) and no address is
  fabricated from another field, so `invitedEmail` is null when the member doc
  carries no `email`.
- Read only.

### listSecondaryKinfolk / saveSecondaryKinfolk / removeSecondaryKinfolk (net-new 2026-09-27, Q3)
Operator ruling 2026-09-27 (Q3): "A Secondary kinfolk can be added to the household but doesn't have portal access unless PK invites them and set access." The admin invites only the primary; the primary invites the secondary and sets their permissions.
- STORAGE: `families/{kinfolkId}/secondaryKinfolk/{personId}` `{ name, phone: E.164 | null, email: lowercased | null, access: 'NONE' | 'INVITED' | 'ACTIVE', memberUid: string | null, inviteId: string | null, createdAt, createdBy, updatedAt, updatedBy }`. The person record from section 2 of the 2026-09-13 household roles spec. Member docs stay keyed by uid and no member gate changes. Closed to every client in `firestore.rules`.
- GATE (all three): `resolveKinfolkAccess` + `requireKinfolkPrimary`, so the PRIMARY or staff. An Auntie may list and save, not remove.
- `listSecondaryKinfolk` req `{ kinfolkId?: string }` (strict) res `{ people: Array<{ personId, name, phone: string | null, email: string | null, access, memberUid: string | null, createdAt: string | null }> }`, sorted by name. Clients show `access !== 'ACTIVE'` rows; an ACTIVE one is already in `listMembers`.
- `saveSecondaryKinfolk` req `{ kinfolkId?: string, personId?: string, name: string /* 1..80 */, phone?: string | null /* valid if given, stored E.164 */, email?: string | null /* valid if given */ }` (strict, frozen in `callableContract.test.ts`) res `{ person, created: boolean }`.
  - No `personId` creates with `access: 'NONE'`. No invite, no email, no member doc.
  - With `personId` it writes only `name`, `phone`, `email`, `updatedAt`, `updatedBy` (a cleared field lands as null). `access`, `memberUid` and provenance are never written here. Unknown id: `not-found` "That secondary kinfolk is no longer on this household."
  - Refuses the primary's own name, phone or email (`failed-precondition` "That is the primary kinfolk. A secondary kinfolk is someone else in the household.") and the household's Emergency Contact by name or phone ("That is the household's Emergency Contact. An Emergency Contact is someone outside the household."). `saveEmergencyContacts` in turn refuses a contact who matches a secondary kinfolk.
  - Refusals are the message alone: "A secondary kinfolk needs a name.", "Enter a 10-digit phone number, or leave it blank.", "Enter an email like name@example.com, or leave it blank." (#1593: the admin clients' sentences, and the clients' own phone and email shapes from `lib/contactShape.ts`, so the two always agree. A number libphonenumber does not recognise is stored as the +1 number its digits spell.)
- `removeSecondaryKinfolk` req `{ kinfolkId?: string, personId: string }` (strict) res `{ ok: true }`. Deletes a NONE or INVITED record. ACTIVE is refused with `failed-precondition` "This secondary kinfolk has portal access. Remove them from the portal first." (an INVITED record is deletable so a revoked or expired invite never strands it).
- PORTAL ACCESS: `addSecondaryContact` takes an optional `personId`. The invite carries it and the record moves to `INVITED` with `inviteId`; a deduped live invite is stamped with it too. Refused: `not-found` for a missing record, `failed-precondition` "This secondary kinfolk already has portal access." `acceptInvite` then sets the record to `ACTIVE` with `memberUid` in the same transaction (skipped if the record was deleted).
- `addSecondaryContact` now refuses every staff caller (owner claim or `AUNTIE_OPERATOR_UIDS`) with `permission-denied` "Only the primary kinfolk can invite a secondary kinfolk to the portal." No admin client called it.
- #1018 item 3: `addSecondaryContact` used to send no email of its own (`onInviteRequestCreate` is a no-op), which made the portal's "Invite sent." false. `mintInviteFromPrimary` had always sent three real emails through `sendFromTemplate` (`invite.secondary`, `invite.auntie-notify`, `invite.primary-receipt`) that `addSecondaryContact` never gained. It now sends the identical set, with identical template data, through the shared `lib/inviteEmails.ts` helper (`resolveInviteEmailConfig` / `sendPrimaryInviteEmails`) both callables use. A send failure throws out of the handler exactly as it always has out of `mintInviteFromPrimary`: never swallowed, and the invite doc is left `PENDING` (not `EMAIL_SENT`) so its real state stays visible. A resend of a still-live deduped invite (S7-BLOCKER-2) re-sends the email too. Requires `CLAIM_LINK_BASE_URL` (fail-loud `failed-precondition` "CLAIM_LINK_BASE_URL is not configured", before any write, same guard `mintInviteFromPrimary` uses).
- #1277: `AUNTIE_OS_REVIEW_BASE_URL` no longer refuses the invite, in either callable. It only builds the link in `invite.auntie-notify`, the business's own copy. When `AUNTIE_NOTIFY_EMAIL` is set and it is not, the invite is minted and the invitee and receipt emails go out as normal; the notice is skipped, `auntieNotifiedAt` is not stamped (it is now stamped only when the notice was sent), and the gap is recorded: an error log line `invite.auntieNotify.skipped` and a FAILURE `activity_log` row `MEMBERSHIP_INVITE_AUNTIE_NOTICE_SKIPPED` (payload `{ function, inviteId, missingVar }`) that the daily error digest lists. Portal web and the portal Android app map any `failed-precondition` "<VAR> is not configured" refusal to "Invites can't be sent right now. It's been reported to Auntie." and never show the variable name.
- `removeMember` on an ACTIVE secondary returns their person record to `NONE` (memberUid and inviteId cleared); see `removeMember` above (#1018).
- NEVER a recipient: nothing that sends reads this collection. NEVER logged: name, phone or email.
### Clearing a field on the portal's edit callables (#1336)
The edit callables merge into the stored doc, so a key the request leaves out is KEPT. Leaving a field out never clears it. Each field has one clear value, the one its zod accepts:
- `updateKin` `kin`: `species`, `breed`, `ageYears`, `photoUrl`, `feedingInstructions`, `walkingInstructions`, `medications`, `allergies`, `emergencyNotes`, `sitterNotes` are `.nullable()`; JSON `null` clears and is stored as `null`. `sex`, `weight`, `colorMarkings`, `vetInfo` refuse `null` (the admin Android model decodes them as non-null, #1310); `""` clears. `name` cannot be cleared.
- `saveMyAccount`: `phone`, `photoUrl`, `backupEmail`, `backupPhone` take `null` to clear. `displayName` (1..120) cannot be cleared.
- `saveHomeAccess`: `gateCode`, `keyLocation`, `wifiPassword` take `null` to clear (#901). `customFields` rows clear with `value: ''` or `removeCustomFieldKeys` (below).
- `saveSecondaryKinfolk`, `saveEmergencyContacts`: every field is sent on each save; `''` or `null` stores `null`.
Client rule (portal web and portal KMP alike): diff the form against what was loaded. An untouched field is omitted, a changed one carries its value, an emptied one carries that field's clear value. Never rebuild the request from form state: a form that has no control for a field must not send it. Portal KMP marks the `null` clears in `KinPayload.clearFields` and the `clearFields` argument of `PortalApi.saveMyAccount`.
### saveTribeProfile / saveHomeAccess: `customFields` merge by key (#873)
- `saveTribeProfile`
  - req `{ kinfolkId?: string, displayName?: string /* 1..120 */, customFields?: CustomField[] /* transport guard 317,750 */, removeCustomFieldKeys?: string[] /* 1..80 each, transport guard 317,750 */ }`
  - res `{ ok: true, emergencyContactIgnored?: true }`
  - writes `families/{kinfolkId}.displayName` / `.customFields`, and `kinfolk/{kinfolkId}.emergencyContacts` for an old client's contact edit (#829), in one transaction
- `saveHomeAccess`
  - req `{ kinfolkId?: string, gateCode?: string | null, keyLocation?: string | null, wifiPassword?: string | null, customFields?: CustomField[] /* transport guard 317,750 */, removeCustomFieldKeys?: string[] /* 1..80 each, transport guard 317,750 */ }`
  - res `{ ok: true }`
  - writes `families/{kinfolkId}/homeAccess/current` in a transaction, or nothing when the save changes nothing
- `CustomField` `{ key: string /* 1..80 */, label: string /* 0..200; blank only on a stored key */, value: string /* <= 1000 */ }`
- LIMITS (#873 review). The old `max 40` rows and `label 1..80` locked households out: current clients send every stored row back, `getMyTribeProfile` serves a missing label as `''`, and `saveFormSchema` allows 200-character labels and 50 sections of 200 fields. Now (`src/lib/customFieldsMerge.ts`):
  - sizes are UTF-8 bytes of the merged list's JSON, never string length (an emoji is 4 bytes). JSON over-counts Firestore's own size rule;
  - GROWTH CEILING (second review round): a save that GROWS the list past 64 KiB (`CUSTOM_FIELDS_GROWTH_MAX_BYTES`) is refused with `invalid-argument`. A save that does not grow it (an echo, an edit that adds no bytes, a clear, a removal) always goes through, so a household already over 64 KiB is never locked out over rows it cannot see or delete. The rule is one comparison: refuse when the merged list is over the ceiling AND larger than the stored one;
  - DOCUMENT BACKSTOP: the same comparison against 900 KiB (`CUSTOM_FIELDS_HARD_MAX_BYTES`), leaving room in the 1 MiB document for the fields beside the list. While the growth ceiling is below it this check cannot fire on its own; it keeps a future raise of the growth ceiling from reaching the document limit;
  - REQUEST GUARD (final review): `customFields` and `removeCustomFieldKeys` accept up to 317,750 entries (`CUSTOM_FIELDS_REQUEST_MAX_ROWS`, the callable body limit, assumed 10 MiB, over the 33-byte smallest row). It only refuses a junk request. Clients send every stored row back, so it must admit any list a document can hold, including a migrated one with more rows than the cap below;
  - ROW CAP, 1,985 (`CUSTOM_FIELDS_MAX_ROWS`, the growth ceiling over the smallest row), bounds what ONE SAVE changes, checked inside the transaction against the stored list: (1) sent rows that differ from the stored row with the same key (value, or a non-blank label), plus new keys that would land, may not exceed it, refused as "Too many fields changed in one save"; an unchanged echo and a removal cost nothing; (2) the merged list may not exceed it AND be longer than the stored one, refused as "too many fields to add more", so shrinking a few huge rows cannot make room for thousands of small keys. A household migrated with 2,500 rows still echoes its list and edits a few;
  - label `max 200` matches the form schema's field label;
  - a blank label on a key that is already stored keeps the stored label;
  - a blank label on a NEW key that would land (value not `''`, not removed) is refused with `invalid-argument`, and nothing is written. No client sends one: web and Android fall back to the key, and old clients send the schema label (`min 1`) or a fixed card label.
- RATE LIMIT (second review round). 60 saves an hour per household (`rate_limits/{scope}:{kinfolkId}`), refused with `resource-exhausted` and "Too many attempts. Try again later." Each callable has its OWN bucket, `profileSave` and `homeAccessSave`: one page Save calls both, so a shared bucket would allow 30 clicks an hour, and a click landing on its edge would save the profile and refuse the home details. Since the final review the counter is read and written INSIDE the save transaction (`readRateLimitInTx`), so it counts only a save that commits a change: a refused save throws before any write, and a save that changes nothing writes nothing, counter included, and is never refused for the limit.
- NO-OP SAVES (final review). Real clients always send `displayName` and `customFields`, so the skip compares the result with what is stored. When the merged list, `displayName` (or, on `saveHomeAccess`, `gateCode` / `keyLocation` / `wifiPassword`, a sent `null` matching a missing field) and the Emergency Contact are all unchanged, nothing is written: no `updatedAt` or `updatedByUid` bump, no rate count, no `PROFILE_UPDATED` or `HOME_ACCESS_UPDATED` audit entry. Web (`profileSaveErrorMessage`) and Android (`profileSaveFailureMessage`) show "Save failed: this household has saved too many times in the last hour. Wait a little, then save again."
- REFUSED CONTACT EDIT (#1049): when the old-client contact edit is refused by the shared Emergency Contact check, the call writes the `EMERGENCY_CONTACT_SAVE_REFUSED` entry described under `saveEmergencyContacts`, after the transaction, through the same helper. A refusal of anything else on the call (a custom field, the rate limit) is not audited as that event.
- HOME ACCESS CHECK for an old client's contact edit (`hasKinfolkPerm`) runs once, before the transaction, and only when contact rows were sent. It is a plain read either way; inside the transaction it ran again on every retry (and `isStaff` logged its allowlist fallback each time). A permission change racing a save is not a risk that needs a transactional read: `saveEmergencyContacts` applies the same gate without one.
- MERGE, NEVER REPLACE. Until #873 both callables replaced `customFields` whole. The portal clients, in schema mode, rebuilt the list from the form schema's keys, so every stored row outside the schema (office-set rows shown as "Set by your Auntie", rows from an older schema, hand-added rows) was deleted on the household's next save. Now (`src/lib/customFieldsMerge.ts`):
  - a sent row replaces the stored row with the same key, in the stored row's position; later stored copies of that key fold into it;
  - a sent key with no stored row is appended, in sent order; a key sent twice, the last copy wins;
  - a stored row the client did not send is kept as stored, value and position;
  - a sent `value: ''` is a real clear: the row stays with an empty value. A sent `''` for a key with no stored row writes nothing, so an old client's untouched, never-set schema field no longer lands as an empty row;
  - a stored row is deleted ONLY when its key is in `removeCustomFieldKeys`. Omitting a row never deletes it;
  - a stored entry with no string `key` is carried through verbatim.
  - A key both sent and named for removal is refused with `invalid-argument` and nothing is written.
- OLD CLIENTS are safe by construction: they never send `removeCustomFieldKeys`, so the worst an old schema-mode client can do is overwrite the rows it sends. What they lose: an old client that blanks a vet or after-hours card field omits that row, and the omission no longer deletes it. The row stays until a current client saves. That is the safe direction for a data-loss fix. In particular:
  - old portal web's `vetClinicId`, in schema mode, cannot be cleared by blanking the clinic. The blank clinic is omitted, so the stored id stays until a current client saves;
  - old clients no longer delete a row an admin removed from the schema. They only ever sent the current schema's keys, and a row they do not send is now kept;
  - blanking a schema field on an old client still clears it. The old client sends that key with `value: ''`, and a sent `''` over a stored row is a real clear.
- CONCURRENT SAVES. Both callables read, merge and write `customFields` in one Firestore transaction (#873 review), and `saveTribeProfile`'s old-client Emergency Contact reads and write are in the same one. Two devices saving at once no longer lose each other's rows: the second commit is retried against the first one's list, so a row one device added and the other never saw survives. Proven on the real SDK in `test/rules/saveTribeProfileRoundTrip.test.ts` and `saveHomeAccessRoundTrip.test.ts` (`npm run test:rules`), and in unit tests with `test/_helpers/optimisticTransaction.ts`, whose `committed()` shows the contact write goes through the transaction. What a transaction does NOT fix is a stale screen. The merge is last write wins PER KEY: a tab or install that loaded the profile before another device saved still sends the rows it loaded, so it overwrites that device's edit to the same key, and it brings back a row that device removed (the stale client sends the row, and a sent key with no stored row is appended). Only a key named in `removeCustomFieldKeys` is deleted, and nothing compares versions.
- `''` IS A CLEAR, NOT A NO-OP, because both old clients seed their schema form from every stored row: an untouched field echoes its stored value, and only a field the household emptied arrives as `''`. Treating `''` as "leave it" would silently undo those clears under "Saved.".
- CLIENTS send the stored rows in order with only their own edits applied, name every blank card field that has a stored row in `removeCustomFieldKeys`, and never send an untouched schema field with no stored row as `''`. The full list (not a diff) is sent so the same payload is also right against a server that still replaces the list whole. Web `editCustomFields` / `schemaFieldRow` in `mytribe/web/src/api/tribeApi.ts`; Android `editCustomFields` / `schemaFieldRow` in `TribeScreen.kt` and the `removeCustomFieldKeys` parameter on `PortalApi.saveTribeProfile / saveHomeAccess`.
- EMERGENCY CONTACT ROWS (#829). `saveTribeProfile` strips sent `emergencyContact*` rows (an old client's contact edit goes through the #829 path), keeps the stored copy in place for the migration, and ignores those keys in `removeCustomFieldKeys`. `saveHomeAccess` strips them from what is sent AND from the merged result, as it did when the list was replaced whole: nothing reads a copy there.
- AUDIT (#901). A save that WRITES records one `activity_log` entry after the transaction commits: `saveTribeProfile` a `PROFILE_UPDATED`, `saveHomeAccess` a `HOME_ACCESS_UPDATED` (its own event, because the two write different documents and `reportTruncatedCustomFields.ts` reads `PROFILE_UPDATED` as evidence that `families/{id}` itself was saved). Both carry FIELD NAMES ONLY, never a value, in `payload.fields`, with `customFields` standing for the whole list. `saveHomeAccess` names only the fields that actually CHANGED against what was stored, because both clients send all three scalars on every save and an entry reading "gateCode, keyLocation, wifiPassword" every time answers nothing. A gate code, key location, Wi-Fi password or custom row value must never reach `activity_log`, which has a wider reader set than the document it came from and is append-only once chained. A refused or no-op save writes no entry, and a failed audit write is logged (`audit.write.failed`) without failing a save that already committed.
- GATE: `saveTribeProfile` `resolveKinfolkAccess` (any household member or staff; contact edits need `home_access`). `saveHomeAccess` `resolveKinfolkAccess` + `requireKinfolkPerm(..., 'home_access')`. Secrets `SENTRY_DSN`, `AUNTIE_OPERATOR_UIDS`.
- Not in `test/callableContract.test.ts`'s frozen set and not in `scripts/contracts/registry.ts`, so there is no generated mirror; `contracts:check` is unchanged.
- Already-lost rows: `scripts/reportTruncatedCustomFields.ts` (read-only). No before-state is recorded (PROFILE_UPDATED audit carries field names only, and `saveHomeAccess` wrote no audit at all until #901, which also carries field names only), so it lists lists that look like the old schema rebuild, with the portal-save evidence for each.
- AFTER RELEASE, run the same report once. Its LOCKOUT RISK section finds any household, migrated or not, with a list over 40 rows (refused before the first review round) or over 64 KiB (it may not grow further), plus unlabeled rows and values over 1000 characters. Keys and counts only. None of these can lock a household out of saving now, but they are the households worth a look.

### getMyTribeProfile / saveHomeAccess: the Home access grant on the portal Tribe Profile (#868)
- `getMyTribeProfile`
  - req `{ kinfolkId?: string }`
  - res `{ profile: { kinfolkId, displayName, customFields: CustomField[] }, vetClinic: { id, name, phone, address, isEmergency } | null, homeAccess: { gateCode: string | null, keyLocation: string | null, wifiPassword: string | null, customFields: CustomField[], updatedAtMs: number | null }, canEditHomeDetails: boolean }`
  - `vetClinic` (#1325) is the household's chosen clinic resolved from the `vetClinicId` profile row, read from `vet_clinics/{id}` directly (not through the picker catalog), so an archived clinic or the household's own unapproved submission still resolves. Null when no clinic is chosen, the row is gone or has no name. Clients show name, address and phone from it and never show the id. Not gated on Home access: the clinic is on the Family/Vet card for every member who can read the profile.
  - `canEditHomeDetails` is `hasKinfolkPerm(..., 'home_access')`: true for staff, the PRIMARY, a legacy primary with no member doc, and an ACTIVE SECONDARY granted Home access; false otherwise. It is the ONLY place a portal client learns the grant. No custom claim carries it, and `getMyAccess` returns no role.
  - REDACTION. When `canEditHomeDetails` is false, `homeAccess` is `{ gateCode: null, keyLocation: null, wifiPassword: null, customFields: [], updatedAtMs: null }`. No gate code, key location, Wi-Fi password, home-details row or after-hours clinic reaches that caller (`test/getMyTribeProfile.test.ts` checks the serialized response).
  - A backend older than #843 omits `canEditHomeDetails`; both clients read the absence as allowed and the server still enforces the grant.
- `saveHomeAccess` without the grant: `permission-denied` with "You need Home access to change the home details. Ask your primary kinfolk to give you Home access." (`HOME_ACCESS_REQUIRED_MESSAGE`), checked before the transaction, so nothing is written and nothing is counted against `homeAccessSave`. A caller outside the household still gets the bare `resolveKinfolkAccess` refusal. Proven on the emulator in `test/rules/saveHomeAccessRoundTrip.test.ts`.
- CLIENTS (portal web `TribeProfile.tsx`, portal Android and desktop `TribeScreen.kt`, the same commonMain screen):
  - "The home details" are the Home Information card (static fields or the `homeAccess` form schema) and the after-hours clinic in the Vet Clinic card, since both live in `families/{id}/homeAccess/current`.
  - Without the grant both show one sentence in place of the fields, "Only someone with Home access can see or change the home details. Your primary kinfolk can give you Home access." (`HOME_DETAILS_LOCKED`), and Save Changes never calls `saveHomeAccess`.
  - With the grant, Save Changes calls `saveHomeAccess` only when the payload differs from what was loaded (`homeAccessEditChanged`), so a Family-only or Vet-only edit makes one call.
  - The two callables are attempted separately and reported separately (`pageSaveOutcome`). Both saved: "Tribe Profile saved." (#1324). Save Changes is the page's only Save: the Emergency Contacts card and the Secondary Kinfolk form have no Save button, and the same press sends their edits through `saveEmergencyContacts` / `saveSecondaryKinfolk` when they hold any. A card that is refused makes the result a failure: "The rest of your Tribe Profile saved. Emergency Contacts did not save: <reason>. Your edits there are still on this page.". Only the profile refused, home unchanged: "Save failed: ...". One half saved and the other refused: the line names which half saved and which did not, gives the reason and what to do, never starts "Save failed", and is coloured as a failure. The edits that did not save stay on the page: web skips its reload after a partial result, and Android never reloads after a save.

### saveEmergencyContacts / listEmergencyContacts (#829)
- `saveEmergencyContacts`
  - req `{ kinfolkId?: string, contacts: Array<{ name: string /* 1..80 */, phone: string /* valid, stored E.164 */, relationship?: string | null /* <= 40, '' and null persist as null */ }> }` (strict, max 1)
  - res `{ contacts: EmergencyContactDTO[] }`
  - One Emergency Contact per household (operator ruling 2026-09-27, Q2). More than one is refused with `invalid-argument` "A household can have only one Emergency Contact." A household that already has two on file (the 2026-09-13 ruling allowed two) keeps both until someone removes one; every admin client shows both with a notice asking for that. `saveTribeProfile`'s old-client path edits slot 1 and carries a stored slot 2 through, so it keeps a second contact but never adds one. `npm --prefix mytribe/functions run report:multiple-emergency-contacts` counts those households.
  - Replaces `kinfolk/{id}.emergencyContacts` whole. A contact matched by phone, then name, keeps `recordedAt`.
  - Refuses `[]` with `failed-precondition` "A household needs at least one Emergency Contact".
  - Refuses a contact whose phone matches the primary's `phoneNumber`/`secondaryPhone` or any member's `phone`, or whose name matches a member name (case and spacing ignored), with `failed-precondition` "An Emergency Contact has to be someone outside the household."
  - **REFUSAL AUDIT (#1049).** Every refused save (`invalid-argument`, `failed-precondition`, or `not-found` when the household is deleted after the access check) from a caller who passed the gate writes one `activity_log` entry, whichever client sent it, portals included: `actionType: EMERGENCY_CONTACT_SAVE_REFUSED`, `status: FAILURE`, `severity: warn`, `actorId` the caller, `actorRole` AUNTIE for staff or the member's role (PRIMARY, SECONDARY; no member doc reads as PRIMARY), `targetId` and `familyId` the household, `targetCollection: kinfolk`, description `Emergency Contact not saved: <message>`, payload `{ kinfolkId, code, reason }`. `reason` is the refusal message with any run of 7 or more digits masked to `…` plus its last four, capped at 300 characters. A payload that fails to parse is audited too, once the caller passes the gate; a caller who fails the gate gets the parse error as before and nothing is audited. A `permission-denied` or a server fault is not audited here. Not deduplicated: each refused call is one press of Save, and repeats are what the operator needs to see. Best effort: a failed audit write is logged (`audit.write.failed`) and the caller still gets the refusal. `wrapCallable` still writes its generic `ERROR_FUNCTION_FAILURE` entry (function and code only) for the same call. `saveTribeProfile`'s old-client contact path writes the same entry through the same helper (`auditEmergencyContactRefusal`) when its contact edit is refused; its other refusals (a custom field, the rate limit) are not audited as this event.
- `listEmergencyContacts`
  - req `{ kinfolkId?: string }`, res `{ contacts: EmergencyContactDTO[], canEdit: boolean, legacy: boolean }`
  - `legacy: true` means the doc has no array yet and the flat `emergencyContact*` triple was projected as one contact.
- `EmergencyContactDTO` `{ name, phone, relationship: string | null, recordedAt: string | null, updatedAt: string | null }` (ISO-8601)
- GATE: `resolveKinfolkAccess` + `requireKinfolkPerm(..., 'home_access')` for save; any ACTIVE member (or staff, or a legacy primary with no member doc) for list, with `canEdit` from `hasKinfolkPerm(..., 'home_access')`. Secrets `SENTRY_DSN`, `AUNTIE_OPERATOR_UIDS`.
- NEVER a recipient: no audience builder reads these fields (`test/emergencyContactsNeverMessaged.test.ts`). NEVER logged: name or phone.
- Clients: `auntieos-admin/src/api/emergencyContacts.ts`, Android `AuntieRepository.listEmergencyContacts / saveEmergencyContacts`, desktop `FirestoreClient.listEmergencyContacts / saveEmergencyContacts`, `mytribe/web/src/api/tribeApi.ts`, `PortalApi.listEmergencyContacts / saveEmergencyContacts`.

### createKinfolk (#890, admin-gated)
- req `{ kinfolk: Record<string, unknown>, ignoreDuplicateOf?: string, emergencyContactPhones?: string[] }` (strict envelope). The household fields as each client already wrote them: web's six (`firstName`, `lastName`, `phoneNumber`, `email`, `status`, `serviceAddress`, plus `profilePictureUrl`/`joinDate` blanks), the Android and desktop models whole.
- `ignoreDuplicateOf` (#907 review): the household the operator chose to Discard on the Add prompt. Discard means "the next Add is a new household", so the duplicate check skips exactly that id. Only the caller's own households are candidates at all, so an id created by another operator skips nothing. Clients keep it per operator next to the pending household, send it on the next create, and clear it once a create is answered; a failed create keeps it for the retry.
- `emergencyContactPhones` (#2237): the Emergency Contact phones the Add form saves next through `saveEmergencyContacts`, at most 4, each at most 64 characters. Checked, never written. A filled-in phone that the contact save's own rule refuses (libphonenumber `isValidPhone`) refuses the create with `invalid-argument` "The Emergency Contact's phone number is not a valid number. Nothing was created.", details `{ field: 'emergencyContactPhone' }`, before anything is written. Blank phones are skipped (the form's own check). All three admin clients send it; a client that leaves it off creates as before.
- res `{ kinfolkId: string, duplicateOf: string | null }`
- `kinfolk.firstName` must be a non-blank string, else `invalid-argument` "A household needs a first name."
- At least one of `kinfolk.phoneNumber`, `kinfolk.secondaryPhone` or `kinfolk.email` must be a non-blank string, else `invalid-argument` "The primary kinfolk needs a phone number or an email." (#829, operator ruling 2026-09-27: "PK: contact info required"). Create only: an edit of a household with neither is not refused. Admin web and admin Android pre-check with the same message; the desktop console already requires a valid phone and a valid email on Add and Edit.
- Dropped before the write, whatever the client sent: `emergencyContacts`, `emergencyContactName`, `emergencyContactPhone`, `emergencyContactRelation` (only `saveEmergencyContacts` writes those), `id`, `_id`, `createdAt`, `createdAtSource`, `createdByUid`, `myTribeLinkedAt`, `isTestData`. Every other field is written as sent; `updatedAt` is not touched.
- Stamps `createdAt` (server time), `createdAtSource: 'live'`, `createdByUid` (the caller).
- **DUPLICATE RULE.** Before creating, in one transaction, it reads `kinfolk` where `createdAt >= now - 10 minutes`. A document counts as the same household when `createdByUid` is the caller AND it has the same primary phone (E.164 digits, or the digits when it does not parse; fewer than 7 digits never match) OR the same primary email (trimmed, lower-cased; must contain `@`). A blank never matches a blank. On a match nothing is written and the answer is `{ kinfolkId: <existing id>, duplicateOf: <existing id> }` (the newest match when several). Otherwise the household is created and `duplicateOf` is `null`. Rule: `src/lib/kinfolkDuplicate.ts`.
- Clients treat `duplicateOf` as "this household was already added" (#907 review), never as a success: no "Kinfolk added.", no Emergency Contact saved onto it, and nothing kept pending. What the operator typed is kept per operator for that household, and its edit screen opens with each typed value that is not blank and differs from the stored one filled in as an unsaved change, headed "<Household> was already added a few minutes ago." The operator saves through the normal field-merge update or backs out. Admin web and desktop fill in every field Add collects; Android fills in all but status and preferred contact, which Add starts at a default, and names those two in the notice when they differ. Desktop has no status control on edit, so a differing status is named in its notice too.
- CONCURRENCY. The `createdAt` range query runs inside the transaction, so two calls racing for the same operator and phone or email contend: exactly one household is created and the other call answers `duplicateOf` (`test/rules/createKinfolkRace.test.ts`, on the emulator; with the query moved outside the transaction that test fails). The query reads every household created in the last 10 minutes, so ALL creates in that window contend with each other, matching or not, and one may retry; at this business's volume that is a few households a day.
- Offline: a callable is refused while the device is offline (admin web `OfflineCallError`), where the old direct `add` queued. The Add dialog shows that refusal as it is.
- TEST ADMINS are refused (`permission-denied`), as before this callable existed. A sandbox test admin (`testTribeId` claim, no `admin`) may still create only `kinfolk/{testTribeId}` directly under the rules, unchanged by #909, and every admin client's Add used an auto-id create, which the rules deny a test admin (`test/rules/kinfolkProfile.test.ts`).
- **AUDIT (#909).** A created household writes exactly one `activity_log` entry, server side: `actionType: CREATE_KINFOLK`, `actorId` the caller, `targetId` the new household, `targetCollection: 'kinfolk'`, description `Added Kinfolk <first> <last>`, `actorRole: AUNTIE`, `status: SUCCESS`. A `duplicateOf` answer and a refused call write none. The entry is written after the create's transaction (the audit chain runs its own), and a failed audit write fails the call like every other audited admin callable; a retry then answers `duplicateOf` and writes nothing. No client writes a CREATE_KINFOLK entry: Android and desktop did until #909 and no longer do, and admin web never did. Edits are still audited by the clients (`UPDATE_KINFOLK`).
- **ONLY PATH (#909).** `firestore.rules` refuses every staff client's direct create of `kinfolk/{id}`, owner and Auntie alike, auto id or chosen id, so this callable's duplicate check and audit cannot be skipped. Updates and deletes are unchanged. Precondition: release `release/2026.09.28-b17334e` contains #907's merge commit `2117549`, so admin web, admin Android and the desktop console built from it all create through this callable.
- Logs `kinfolk.created` or `kinfolk.create.duplicate` (`warn`) with the id and the kind of match. NEVER logged: name, phone or email.
- GATE: `wrapAdminCallable` (`isStaff`). Secrets `SENTRY_DSN`, `AUNTIE_OPERATOR_UIDS`.
- Households made before #890 have no `createdAt`; `npm --prefix mytribe/functions run report:duplicate-kinfolk -- --allow-prod --project <id>` (read-only) finds the duplicates among them by document create time.
- Clients: `auntieos-admin/src/api/directoryWrite.ts#createKinfolk`, Android `AuntieRepository.createKinfolkComplete`, desktop `FirestoreClient.createKinfolk`.

### expireStaleInvites (scheduled, NOT a callable)
- `onSchedule('every day 02:00', 'America/New_York')`. There is no client trigger,
  and no admin "expire now" button exists or should be built: nothing in the
  functions tree exposes it over HTTPS. Clients reconcile expiry for display via
  `listInvites.effectiveStatus` instead of asking the server to sweep.
- Flips PENDING/EMAIL_SENT invites past `expiresAt` to `EXPIRED` (500 per run),
  audits `MEMBERSHIP_INVITE_EXPIRED`, and enqueues `invite.expired`.

## Company holidays / closures (C1)

`business_settings.companyHolidays` (`lib/closureRecurrence.ts`) is durable,
recurrence-aware closure data an operator enters in Settings > Time off. Until
C1 it was read by nothing: no write path checked it, so marking a US national
holiday closed still left the day bookable. `lib/companyHolidayConflict.ts` is
the guard that closes that; every callable below now calls it, unconditionally
(no override parameter, unlike the sibling `guardBookingBusyConflict` — see
that module's header for why a company holiday never gets a bypass):

- `requestBooking` (both the multi-visit and legacy single-visit shapes)
- `createMultiDateBookingRequest` (an `overrideBusyConflict: true` payload does
  NOT bypass this; that field is busy-import-only)
- `createKinCareSession`
- `approveBookingSeriesCore` (re-checked per visit, isolated, at APPROVE time —
  a closure added after the request was submitted still stops the session)
- `rescheduleBooking` (the new window is a fresh slot request)

**Rejection shape** (all of the above): `failed-precondition`, message names
every conflicting visit's date and holiday, `details: { code:
'company_holiday_conflict', conflicts: [{ visitIndex, dateIso, holidayName }] }`.

**Existing bookings on a day later marked closed are NOT touched.** Adding a
closure never cancels or reschedules a `kin_care_sessions` doc that already
exists on that date — see the C1 PR body for the reasoning. The admin's Time
Off editor surfaces upcoming sessions that already fall on a configured
closure so the operator can act on them manually.

### getBusinessClosures
- req `{ fromDate: string (YYYY-MM-DD), toDate: string (YYYY-MM-DD) }`, range
  capped at 120 days, `toDate >= fromDate`.
- res `{ closures: Array<{ date: string, name: string }>, weeklyHours:
  Array<{ weekday: number /* 0 = Sunday */, open: boolean, startTime: string | null,
  endTime: string | null }>, timeZone: string }`, closures sorted by date.
  `weeklyHours` is seven entries (Sunday first) or `[]` when the business has no
  readable weekly hours; `[]` means "no restriction known" (#1284).
- The kinfolk portal's ONE way to learn which dates are closed:
  `business_settings` is admin-only in `firestore.rules`
  (`allow read: if isAuntie() || isTestAdmin();`), so `mytribe/web` cannot read
  `companyHolidays` directly the way the admin apps do. This resolves
  recurring entries into concrete dates server-side through the same
  `closureRecurrence.ts` math `companyHolidayConflict.ts` uses, so what the
  booking wizard marks and what `requestBooking` will actually refuse can
  never decode into two different calendars.

## Shared catalogs

### getVetClinics
- req `{}`
- res `{ clinics: Array<{ id: string, name: string, phone: string, address: string, website: string, googleMapsUrl: string, isEmergency: boolean }> }`
- Returns APPROVED clinics only: a doc is withheld iff `verified === false`. A
  missing `verified` field reads as approved (legacy curated data). The AuntieOS
  admin reads `vet_clinics` directly instead, so it still sees pending entries.

### submitVetClinic
- req `{ name: string, phone?: string, address?: string, website?: string, isEmergency?: boolean, acknowledgedMatchIds?: string[] }`
- res `{ status: 'created' | 'needs_choice', clinicId: string, created: boolean, pending: boolean, candidates: Array<{ id, name, address, phone, isEmergency, verified, reason: 'name'|'phone'|'similar' }> }`
- **A NEAR MATCH IS A CHOICE, NOT A SUBSTITUTION** (operator ruling 2026-08-01).
  This used to normalize the name, find the first match, and return THAT
  clinic's id with `created: false`: the caller asked to create and silently got
  someone else's record. Two practices genuinely can share a name in different
  cities, so it could point a household at a different phone number on the
  record read in an emergency.
- On a match the callable returns `status: 'needs_choice'`, `clinicId: ''`, the
  `candidates`, and **writes nothing**. The client renders them. Selecting an
  existing clinic is entirely client-side (it already holds the id and calls
  nothing). Creating anyway means re-calling with those ids in
  `acknowledgedMatchIds`.
- **`acknowledgedMatchIds` is deliberately NOT a `confirmCreate: true` boolean.**
  A boolean can be set by any client that never rendered anything, which would
  defeat the ruling. The only way to learn these ids is to have been handed them
  by the previous call, so echoing them back is server-checkable evidence the
  user saw the match. The check is recomputed against the CURRENT candidate set,
  so a match that appeared in between re-triggers the question rather than
  letting a caller create over a clinic it was never shown. Do not simplify this
  to a boolean.
- Match rule (`lib/vetClinicMatch.ts`): identical normalized name, OR the same
  dialable phone digits, OR one normalized name containing the other. Wider than
  the old normalized-name-only rule on purpose: now that a match only offers a
  choice, a false positive costs one tap while a false negative costs a
  permanent duplicate in a catalog shared with the portal. Archived clinics are
  excluded; pending ones are included and flagged `verified: false`.
- `isEmergency` added 2026-07-25 for the AuntieOS picker's emergency-vet field.
  Optional, defaults false, so every payload the kinfolk portal has ever sent
  stays valid. Frozen as the superset in `test/callableContract.test.ts`.
- Staff callers (`isStaff`, RULING O-6) land `verified: true` / `pending: false`:
  an operator typing a clinic into a household record IS the curation step.
  Kinfolk submissions still land `verified: false` for operator approval.

### updateVetClinic (admin-gated)
- req `{ clinicId: string, name: string, phone?: string, address?: string, website?: string, hours?: string /* opening hours, on the CLINIC not the household */, notes?: string, isEmergency?: boolean, verified?: boolean /* omit to leave alone */ }`
- res `{ ok: true, clinicId: string, householdCount: number }`
- Added 2026-08-01 (punchlist B4). Before it there was no server-side update at
  all: both Kotlin trees wrote `vet_clinics` directly under `firestore.rules`
  `write: if isAuntie()`, and the React admin could not edit a clinic at all. A
  clinic entered with a wrong phone number could not be corrected from the live
  admin, and that number is what somebody reads in an emergency.
- **WHOLE-RECORD SAVE, not a patch.** An omitted optional field is CLEARED. The
  clients edit a form seeded from the current row, and a patch shape could never
  clear a wrong address.
- **THERE IS NO FAN-OUT, and that is the point.** `household_data` holds the
  canonical household vet (operator ruling 2026-08-01) as a CLINIC ID, and
  resolves name/phone/address/hours through this row at read time. There is
  exactly one copy of a clinic's details in the product, so a correction is not
  propagated to households: it simply IS what every linked household reads from
  the next render on. Nothing is written to any household doc.
  - `householdCount` reports REACH so the operator can see how far a change
    lands. It never drives a write.
  - A household linked through BOTH slots counts once.
  - A blank `clinicId` matches nothing. Load-bearing: an unlinked household
    carries an empty id, so a missing guard would make one clinic edit appear to
    touch every unlinked household in the tribe.
- Errors (`details.code`): `vet_clinic_not_found` (`not-found`),
  `vet_clinic_duplicate_name` (`failed-precondition`) when a rename would collide
  with another row under the SAME normalized-name rule `submitVetClinic` dedupes
  by. Refused rather than merged: merging two clinics is a decision about which
  households move, and this callable has no mandate to make it.
- Audited `VET_CLINIC_UPDATED` (`SUCCESS`; `warn` when households were rewritten,
  else `info`). Refusals audit `VET_CLINIC_WRITE_REFUSED` at `warn` /
  `status: 'FAILURE'`. A success-only trail cannot answer "who tried to rename a
  clinic onto another one".
- Mirrors: `auntieos-admin/src/api/vetClinicsWrite.ts`, Android
  `AuntieRepository.updateVetClinic`. Frozen in `test/callableContract.test.ts`.

### archiveVetClinic (admin-gated)
- req `{ clinicId: string, archived: boolean /* false unarchives */ }`
- res `{ ok: true, clinicId: string, archived: boolean, householdCount: number }`
- Added 2026-08-01 (punchlist B4). One callable for set and clear.
- **ARCHIVE, NOT DELETE, and there is deliberately no hard-delete callable.**
  `household_data` points at a clinic by id with no referential integrity and
  nothing sweeping for orphans, so a hard delete would (1) leave those
  households resolving to nothing, so their vet could never be corrected or even
  displayed again, and (2) destroy the record of what households were told to
  dial.
  The two Kotlin trees hard-delete today (`AuntieRepository.kt:2215`,
  `FirestoreInterop.wasmJs.kt:1064`); the Android one is repointed here.
- Archiving does NOT touch the households. Their denormalized name/phone/address
  are left exactly as they were: the doorstep read must not go blank because the
  operator tidied the catalog. An archived clinic disappears from `getVetClinics`
  and from both pickers; a household already on it keeps reading its number.
- Rejecting a pending kinfolk submission is this call with `archived: true`. The
  row stays, still carrying `submittedBy`, and is invisible everywhere a rejected
  submission should be.
- Errors (`details.code`): `vet_clinic_not_found` (`not-found`),
  `vet_clinic_already_archived` / `vet_clinic_not_archived`
  (`failed-precondition`) on a redundant flip. Refused rather than treated as a
  no-op success: two operators tidying the same catalog should be told the row
  already moved.
- Audited `VET_CLINIC_ARCHIVED` (`SUCCESS`; `warn` when the archived clinic is
  still referenced by a household, else `info`), refusals as above.
- Mirrors: `auntieos-admin/src/api/vetClinicsWrite.ts`, Android
  `AuntieRepository.archiveVetClinic`. Frozen in `test/callableContract.test.ts`.

### removeBusinessTag (admin-gated)
- req `{ scope: 'household' | 'pet', name: string (trimmed, 1..40) }`
- res `{ ok: true, scope, name: string, recordsTouched: number, vocabRemoved: boolean }`
- Added 2026-09-10 (#713). **DELETE IS A CASCADE, not a vocabulary edit.**
  Operator ruling: "IF THE TAG IS DELETED THEN IT GOES AWAY COMPLETELY." Removing
  a tag used to filter the `business_settings` list and nothing else, so every
  household and pet already carrying the name kept it as a neutral chip.
- Writes, and nothing else:
  `scope 'household'` -> `kinfolk/{id}.tags` then `business_settings/business_settings.householdTags`;
  `scope 'pet'` -> `kin/{id}.tags` then `business_settings/business_settings.petTags`.
  The same name may sit in BOTH vocabularies ("Meds Needed" on a household and on
  a pet), so a household delete never reaches into `kin`. There is no third copy:
  the nested `families/{kinfolkId}/kin/{kinId}` doc carries no `tags` field and
  `onFamilyKinWrite`'s flat-mirror payload does not include one.
- **Assignments first, vocabulary last.** A failure partway leaves the row in the
  list, so the operator presses Remove again and the retry finishes. The reverse
  order would orphan assignments with nothing left to remove them by.
- Matching is case-insensitive over normalized names, so the scan is in memory:
  `where('tags','array-contains',name)` and `FieldValue.arrayRemove` both match
  exactly and would leave "vip" behind, which reads as the delete not working.
  Writes are whole-list replaces chunked at 400 per batch.
- #2205: the vocabulary row is dropped inside a transaction (read and write
  together), so a tag added by `changeBusinessTags` between the two is kept.
- Idempotent. A name already off the list is not an error (that is exactly what a
  half-finished earlier run leaves behind): the strip runs anyway and
  `vocabRemoved` reports `false`.
- Audited `BUSINESS_TAG_REMOVED` (`SUCCESS`; `warn` when records were touched,
  else `info`). The payload carries the record ids, because which households held
  the tag is unrecoverable once the batch commits.
- Mirrors: `auntieos-admin/src/api/settingsWrite.ts`, Android
  `AuntieRepository.removeBusinessTag`. Frozen in `test/callableContract.test.ts`.

### renameBusinessTag (owner-only: admin-gated, NOT in `AUNTIE_ALLOWED_CALLABLES`)
- req `{ scope: 'household' | 'pet', from: string (trimmed, 1..40), to: string (trimmed, 1..40) }`
- res `{ ok: true, scope, from, to, recordsTouched: number, updatedAt, updatedBy }`
- Added 2026-12-01 (#1990). Renames one tag on its list (colour and emoji kept)
  AND on every `kinfolk/{id}.tags` (household) or `kin/{id}.tags` (Kin) carrying
  it. Matching is case-insensitive over normalized names, as for removeBusinessTag.
- Refused before any write (`failed-precondition`, `details.code`): `tag_missing`
  (old name not on the list), `tag_exists` (another tag already has the new
  name), `tag_unchanged` (same name). A change of casing alone is allowed.
- **Records first, list last**, like removeBusinessTag: a failure partway fails
  loud and a second press finishes it. A list that already holds the new name
  and not the old one reads as done.
- Audited `BUSINESS_TAG_RENAMED` with the record ids.
- Mirrors: `auntieos-admin/src/api/settingsWrite.ts`, Android
  `AuntieRepository.renameBusinessTag`, desktop `FirestoreClient.renameBusinessTag`.
- req `{ changes: [{ action: 'add' | 'style', scope: 'household' | 'pet',
  name: string (trimmed, 1..40), color: { token, css }, icon: string (<=16) }]
  (1..400) }`
- res `{ ok: true, householdTags: unknown[], petTags: unknown[], updatedAt, updatedBy }`:
  both lists as stored after the write, which the screen repaints from.
- Added 2026-11-13 (#2204, #2205). **Tags change one named tag at a time.**
  Every client used to send the whole list through `saveBusinessSettings`, so a
  screen left open lost a tag added elsewhere and brought a deleted one back,
  and an Android add before the list loaded sent a list of one over the lot.
- `add` appends a new name; a name already on the list (case-insensitive over
  normalized names) is refused. `style` sets the colour and emoji of a name
  already on the list, keeping the stored row's name and any other field; a name
  no longer there is refused and never re-created. No rename: the name is the
  key assignments use. Delete stays `removeBusinessTag`.
- Applied in order inside ONE transaction against the stored lists: all or
  none. The 200-tag cap is checked inside it. Only a touched list is written.
- Refusal: `failed-precondition`, `message` = a plain sentence,
  `details = { code: 'tag_exists' | 'tag_missing' | 'too_many_tags', scope, name }`.
  A malformed request is `invalid-argument`.
- Audited `BUSINESS_TAGS_CHANGED` (server-only kind), payload
  `{ changes: [{ action, scope, name }] }`.
- Mirrors: `auntieos-admin/src/api/settingsWrite.ts`, Android
  `AuntieRepository.changeBusinessTags`, desktop `FirestoreClient.changeBusinessTags`.
  Frozen in `test/callableContract.test.ts`.
### saveBusinessSettings (owner-only: admin-gated, NOT in `AUNTIE_ALLOWED_CALLABLES`)
- req `{ changes: Record<field, unknown> }` (at least one field)
- res `{ updatedAt: string (ISO), updatedBy: string (the caller's uid) }`. Since
  #1962 every writer of this document stamps through `lib/savedByStamp.ts`
  (`removeBusinessTag` and `confirmBrandAssetUpload` too). Stamps written
  before that hold the sign-in email. The screens resolve either to the staff
  member's name and never print the stamp.
- Added 2026-11-09 (#1593). **The only write path to
  `business_settings/business_settings`.** The rules deny that document's write
  to every client; before this the three admin clients wrote it directly and
  the rules' `validBusinessSettings()` was the only check.
- Every field in `changes` is checked by `lib/businessSettingsChecks.ts`
  (`BUSINESS_SETTINGS_CHECKS`). A field not named there, or a server-owned one
  (`_id`, `updatedAt`, `updatedBy`, `calendarSyncLast*`), is refused. Checks
  are format, not policy: a price is blank or dollars with two decimals at most,
  a weekday is blank (Closed) or `HH:MM-HH:MM` closing after it opens, a new
  closure or special-hours date is real and not in the past (stored entries
  pass as they are), a portal theme is one the portal has, a send hour is 0-23
  or null, and so on. The merged business name may not be blank (#1409).
- Refusal: `invalid-argument`, `message` = the first refusal's sentence,
  `details = { code: 'settings_refused', field, refusals: [{ field, message }] }`.
  Nothing is written.
- #2205: `householdTags` / `petTags` are never written here. A list that differs
  from the stored one is refused ("Tags now save one at a time. Reload the page
  or update the app, then try again."), which is what holds for installed old
  builds; a list equal to the stored one is left out of the write. Current
  clients use `changeBusinessTags` and `removeBusinessTag`.
- Write: `set(..., { mergeFields })`. Nested maps merge key by key; the rate card
  (`serviceRates`, `serviceDurations`, `serviceStartTimeBooking`) replaces whole
  so a removed type goes; arrays replace; `null` is stored as `null`.
- #1987: a `mytribePortal.home.sections` equal to the default (exactly
  `liveVisit`, `upNext`, `tales`, `quickStart` in that order, each on, each
  limit 0) is stored as `[]`, which is how the default is stored
  (`lib/homeLayout.ts`). Any other list is stored as sent. `getMyHome` answers
  `portal.home: []` for a document that still holds the four default rows.
- Audited `BUSINESS_SETTINGS_UPDATED` with `{ fields: string[] }` (names only).
- Mirrors: `auntieos-admin/src/api/settingsWrite.ts`, Android
  `AuntieRepository.updateBusinessSettingsFields`, desktop
  `platformSaveBusinessSettings`. Frozen in `test/callableContract.test.ts`.

## Blocked time windows (admin-gated)
- req `{ date: 'YYYY-MM-DD', startTime: 'HH:mm', endTime: 'HH:mm', notes?: string
  (<=500), startTimeMs?: number, endTimeMs?: number, overrideVisitConflict?: boolean }`
- res `{ ok: true, docId: string }`
- Writes one private, unavailable `booking_time_slots` row (`slotType: 'BLOCKED'`,
  `source: 'INTERNAL_MANUAL'`, `syncState: 'LOCAL_ONLY'`, ISO-string stamps), which
  the Schedule busy overlays and the kinfolk availability checks already read.
- Refuses `startTime >= endTime` and any non-`HH:mm` clock.
- `startTimeMs`/`endTimeMs` are the SAME window as real instants, and they exist
  because the stored document has no timezone field: without them the server
  cannot compare a zoneless wall clock against `kin_care_sessions` and simply
  does not overlap-check the block. Optional so the desktop admin's older
  three-field call keeps working unchanged; every client that can name the
  operator's zone sends them. When sent, the window is checked by
  `guardVisitOverlapConflict` and refused with
  `details { code: 'visit_overlap_conflict' }`, which `overrideVisitConflict: true`
  may knowingly go past (audited as `VISIT_OVERLAP_CONFLICT_OVERRIDDEN`).
- CALLERS: React admin `components/BlockTimeDialog.tsx`, desktop admin
  `screens/schedule/BlockTimeDialog.kt`, android
  `BookingRepository.createBlockedTimeSlot`.
- req `{ slotId: string }`
- res `{ ok: true, slotId: string }`
- The other half of block time, and the half that had no callable at all.
  `firestore.rules` denies every client write to `booking_time_slots`
  (`allow write: if false`), so the only unblock affordance that existed
  (android's, a client `.delete()`) had never once worked in production.
- `not-found` when the slot is gone.
- REFUSES A CALENDAR MIRROR: a row whose `source` is anything other than
  `INTERNAL_MANUAL` (in practice `GOOGLE_BUSY_IMPORT`) is refused
  `failed-precondition` with `details { code: 'imported_busy_slot', source }`,
  because deleting it would not free the time - the next
  `syncGoogleCalendarBusyEvents` run writes the same event straight back. The
  message names the real remedy (clear it in Google Calendar, or turn sync off).
  NOT overridable; there is no flag. A row carrying NO `source` IS deletable:
  the collection predates the field and an unlabelled row is a manual block.
- Audited as `DELETE_BLOCKED_TIME_SLOT`, with the window it removed on the
  payload - once the document is gone the audit entry is the only record that
  the block ever existed.
- CALLERS: React admin `screens/Schedule.tsx` (Unblock on the day agenda),
  android `BookingRepository.deleteBlockedTimeSlot`, desktop admin
  `screens/schedule/ScheduleScreen.kt` (Unblock on the day panel).

### updateBlockedTimeSlot
- req `{ slotId: string, date: 'YYYY-MM-DD', startTime: 'HH:mm', endTime: 'HH:mm',
  notes?: string (<=500), startTimeMs?: number, endTimeMs?: number,
  overrideVisitConflict?: boolean }`
- res `{ ok: true, slotId: string }`
- #2025: changes one block's window and reason in place. The window fields go
  through the same `BlockTimeArgs` schema as `createBlockedTimeSlot`, and the
  epoch-ms twin, when sent, is checked by `guardVisitOverlapConflict`
  (`attempt: 'block_time_edit'`) with the same override.
- `not-found` when the slot is gone. A row whose `source` is not
  `INTERNAL_MANUAL` (or empty) is refused `failed-precondition` with
  `details { code: 'imported_busy_slot', source }`, as the delete is.
- Writes only `date`, `startTime`, `endTime`, `notes` and `updatedAt` (ISO).
  Audited as `UPDATE_BLOCKED_TIME_SLOT` with the window as it was under `before`.
- CALLERS: React admin `screens/Schedule.tsx` (Edit on the day agenda, through
  `components/BlockTimeDialog.tsx`), android `BookingRepository.updateBlockedTimeSlot`,
  desktop admin `screens/schedule/BlockTimeDialog.kt`.
## Calendar sync (admin-gated)

### syncGoogleCalendarBusyEvents
- req `{ lookAheadDays?: number }` (default 30, clamped 1..90)
- res `{ imported: number, scanned: number, ranAt: string /* ISO-8601 */ }`
- Reads the SHARED calendar named by `business_settings.calendarSyncId` through
  the pinned service account
  `auntieos-admin-calendar-sync@auntieos-ttpc.iam.gserviceaccount.com` (ADC, no
  OAuth, no token storage, no key in any client bundle) and upserts each busy
  interval into `booking_time_slots` as a private BLOCKED slot
  (`hideDetailsFromKinfolk: true`, deduped by `externalEventId`, so re-running
  is idempotent). There is NO calendar id in the request: the callable resolves
  it server-side, so a client cannot sync a calendar the operator did not save.
- `ranAt` added 2026-07-25 alongside the receipt below. Additive: android's
  `syncGoogleBusyEventsViaServer` reads only `imported` and is unaffected.

**The last-run receipt.** Every run merges four flat fields onto the SAME
`business_settings` doc the calendar id was read from, and both clients read them
back on load:
- `calendarSyncLastRunAt: string` (ISO-8601), `calendarSyncLastStatus: 'ok' | 'error'`,
  `calendarSyncLastImported: number`, `calendarSyncLastError: string` (`''` when ok)
- A FAILED run is stamped too, with its cause. Without that, a sync that broke
  and a sync that never ran look identical after a reload, and the operator
  presses Run Sync again to find out which it was.
- The stamp write is best-effort: if it fails, the run's own error is what
  surfaces (it is the more useful one) and the stamp loss is logged.
- Field names frozen in `test/callableContract.test.ts`; both clients read them
  off a document they already load, so a rename here is silent breakage.

**Error surface**, all fail-loud and all naming the fix:
- `failed-precondition` / `calendar_id_not_configured`: no `calendarSyncId` saved
  anywhere in `business_settings`.
- `failed-precondition` with `details { code: 'calendar_id_invalid' }`: the saved
  id is not address-shaped, or is `primary`. Checked BEFORE the Google call,
  because Google answers a typo with `notFound` and answers the service
  account's own `primary` calendar with an empty busy list, and both would reach
  the operator as "Imported 0 busy blocks", which reads as a clear calendar
  rather than a wrong id. The rule lives in `src/lib/calendarSyncId.ts` and is
  MIRRORED client-side so the operator is told before the round trip:
  `auntieos-admin/src/lib/calendarSyncId.ts` and android's
  `ui/admin/scheduling/CalendarSyncId.kt`. Those two are a courtesy; this
  callable is the enforcement.
- `permission-denied`: the calendar is not shared with the service account, or
  Google returned a per-calendar `errors` entry. The message names the exact
  service account, the calendar id, and the "See only free/busy (hide details)"
  share level, and calls out that `notFound` covers both a typo and a share to
  the wrong address.
- `unavailable` / `gcal_<status>`: any other Google failure.

## Google Calendar over OAuth, the editable half (admin-gated, Task 7.2)

A DIFFERENT FEATURE from the free/busy sync above, sharing nothing but the word
calendar. That one READS availability off a shared calendar as a service account
and needs no secret. This one WRITES our visits onto a calendar belonging to a
Google account the operator signs into, and is the only part of the app gated on
an external secret.

**Operator setup, in order.** In Google Cloud Console for project
`auntieos-ttpc`, under APIs and Services, Credentials, create an OAuth client ID
of type Web application whose authorized redirect URI is EXACTLY
`https://us-central1-auntieos-ttpc.cloudfunctions.net/googleOAuthCallback`. Then
from `mytribe/`:

```
firebase functions:secrets:set GOOGLE_OAUTH_CLIENT_ID --project auntieos-ttpc
firebase functions:secrets:set GOOGLE_OAUTH_CLIENT_SECRET --project auntieos-ttpc
firebase deploy --only functions:mytribe
```

Both names are declared in the `secrets: [...]` of every function that needs them
and both are READ in `src/lib/googleOAuth.ts`; `test/googleCalendarOAuth.test.ts`
asserts the declaration on each function, because a secret nothing reads does
nothing and a secret nothing declares is never mounted.
`node scripts/declared-secrets.js --by-function GOOGLE_OAUTH` prints the five
pairs out of the built artifact, which is the structure the Firebase CLI itself
validates.

**The third command is not a one-off.** These are gcfv2 functions, so each pins
the secret VERSION resolved at deploy time. `functions:secrets:set` mints a new
version and binds it to nothing: the running function keeps the old value, or no
value at all, until a deploy resolves the name again. A secret set without a
redeploy is indistinguishable from a secret never set, from every client, which
is why `google_oauth_not_configured` names the deploy alongside the command and
why the admin's Calendar section calls those two steps out together. `npm run
deploy` covers it: release step 5 refuses to skip the functions deploy when a
declared secret is newer than the last release.

**Where the refresh token lives.** `integrations_config/googleCalendar`, a
document `firestore.rules` denies to EVERY client, read and write, including a
signed-in Auntie. Only these functions read it, through the Admin SDK. No
callable returns it: every response goes through `publicConnection`, whose key
set is frozen in `test/callableContract.test.ts`. Disconnect revokes at Google
BEFORE clearing our copy.

### startGoogleCalendarConnect
- req `{}`
- res `{ authUrl: string, expiresAt: string, redirectUri: string }`
- Mints a one-time `state` nonce in `google_oauth_states/{nonce}` against the
  caller's uid, valid 15 minutes, and returns the consent URL for the client to
  open (popup on web, Custom Tab on android). The plan sketched this as an HTTP
  endpoint; it is a CALLABLE because a browser navigation carries no ID token, so
  an HTTP start could not tell an Auntie from a stranger.
- `failed-precondition` with `details { code: 'google_oauth_not_configured' }`
  when either secret is unset. The message names which one and the exact command.

### googleOAuthCallback (HTTPS, not callable)
- Google's redirect target. Not authenticated, because Google performs it; the
  one-time state stands in. An unknown, expired or already-spent state is refused
  before any code is exchanged, which is what stops a stranger attaching THEIR
  Google account to this business.
- Stamps `connectLastAttemptAt` / `connectLastStatus` / `connectLastError` on the
  connection doc on SUCCESS and on FAILURE, including a declined consent. The
  window it runs in gets closed, so the receipt is the only report that survives.
- Never echoes the code, the state or any token into the page it renders.

### getGoogleCalendarConnection
- req `{}`
- res `{ connection: PublicGoogleCalendarConnection, freeBusyCalendarId: string, redirectUri: string }`
- The poll target after the consent window opens, since neither client can read
  the outcome out of that window.
- `PublicGoogleCalendarConnection` = `{ connected, googleAccountEmail, connectedAt,
  scopes, writeCalendarId, enabledCalendarIds, disconnectedAt, disconnectedError,
  connectLastAttemptAt, connectLastStatus, connectLastError, calendarPushLastRunAt,
  calendarPushLastStatus, calendarPushLastPushed, calendarPushLastError }`. Key
  set frozen EXACTLY, not as a superset: an added field is how a token leaks.

### listGoogleCalendars
- req `{}`
- res `{ calendars: Array<{ id, summary, accessRole, primary }>, connection, freeBusyCalendarId }`
- Read-only calendars are returned and marked rather than filtered out, so a
  calendar missing from the picker means "the connection is broken", never "it
  was there but you cannot write to it".

### setGoogleCalendarTargets
- req `{ writeCalendarId: string, enabledCalendarIds: string[] }` (`.strict()`)
- res `{ connection: PublicGoogleCalendarConnection }`
- The write target is always forced into `enabledCalendarIds`.
- `failed-precondition` with `details { code: 'write_calendar_invalid' }` when the
  pick is empty, not calendar-id shaped, or IS the free/busy calendar. That last
  case is the ECHO LOOP: visits written into the calendar the free/busy sync
  imports from come straight back as BLOCKED slots over their own hour.
  `freebusy.query` returns start and end and nothing else, so no marker on the
  event could survive the round trip to be filtered on the way back; refusing the
  overlap is the only guard that works. `primary` is resolved against the
  connected account address first, so one calendar spelled two ways is caught.
- The rule lives in `src/lib/googleCalendarTargets.ts` and is MIRRORED in
  `auntieos-admin/src/lib/googleCalendarTargets.ts` and android's
  `ui/admin/scheduling/GoogleCalendarTargets.kt`. Those two are a courtesy; this
  callable is the enforcement. Note it deliberately DIFFERS from the free/busy
  rule: `primary` is legal here (the operator's own calendar) and refused there
  (the service account's permanently empty one).

### pushVisitsToGoogleCalendar
- req `{ lookAheadDays?: number }` (default 30, clamped 1..90, `.strict()`)
- res `{ pushed: number, removed: number, scanned: number, skipped: Array<{ sessionId, reason }>, ranAt: string }`
- NO CALENDAR ID IN THE REQUEST, same posture as the free/busy sync: the target
  comes from the saved connection, so a client cannot aim a household's visits at
  someone else's calendar.
- Operator-initiated only. No trigger and no schedule, following Task 7.1: a
  trigger would start writing to a real person's calendar on the next edit of any
  visit, once per field change.
- Idempotent through `kin_care_sessions.googleEventId`; writes back
  `googleEventId`, `googleCalendarId`, `googleCalendarSyncedAt` and
  `googleCalendarSource: 'AUNTIEOS_PUSH'`. A cancelled visit is REMOVED from the
  calendar rather than skipped. A visit with neither an end time nor a duration
  is skipped and named, never given an invented length. A 404/410 on update
  clears the stale id so the next run recreates the event.
- Stamps `calendarPushLastRunAt` / `calendarPushLastStatus` / `calendarPushLastPushed`
  / `calendarPushLastError` on SUCCESS and on FAILURE, same reasoning as 7.1's
  receipt. Best-effort: if the stamp write fails, the run's own error is what
  surfaces.
- `failed-precondition` / `google_calendar_not_connected` when nothing is
  connected; `failed-precondition` / `google_oauth_revoked` when Google answers
  `invalid_grant`, which retrying never fixes and only reconnecting does.

### mapboxSearch
- req `{ query: string, sessionToken: string, limit?: number, country?: string }`
- res `{ suggestions: Array<{ name: string, full_address: string, mapbox_id: string, place_formatted: string }>, signedBy: 'mapboxSearch' }`
- A query under 2 characters returns an empty list rather than an error.

### mapboxRetrieve
- req `{ mapboxId: string, sessionToken: string }`
- res `{ feature: unknown | null, signedBy: 'mapboxRetrieve' }` (raw Mapbox GeoJSON feature)
- Mapbox session billing: the caller generates ONE 32-hex `sessionToken`, reuses
  it across every keystroke's `mapboxSearch`, passes the SAME token to
  `mapboxRetrieve`, and only then rotates it. A fresh token per keystroke bills
  each keystroke as its own session.

## Booking requests & lifecycle (kinfolk + admin)

**Machine-checked as of 2026-08-01** (ADR-0003 follow-up). All six callables
below export `Args` (except `getMyBookings`, which has none, same situation
as `getMyInvoices`) and `Result`, outbound-validated, generated into the
Contracts module (`bookingContracts.generated.ts` /
`BookingContracts.generated.kt`). This section did not exist before this
follow-up; these six were never documented here, only reachable by reading
the handler.

### getHouseholdKinRoster
`src/portal/getHouseholdKinRoster.ts`. Added 2026-11-14 (#1822, #1862,
operator ruling 2026-11-12). Hand-typed on every client; not in the contracts
registry.
- req `{ kinfolkId?: string }`
- res `{ kin: { id: string, name: string | null, householdId?: string }[], chooseKin: boolean }`.
  `id` is the id a visit stores for the Kin: its admin record's (`kin/{id}`)
  when it has one, since every admin screen looks a visit's Kin up there,
  else its household card's. `householdId` is the household card
  (`getMyKin`'s id), sent only when it differs from `id`.
- READ-ONLY. `kin` is the household's ACTIVE Kin, the ones a new visit covers,
  from `lib/kinRoster.ts#readHouseholdKinRoster`: each Kin once, whether the
  household or the office made it. A memorial or archived Kin is not listed.
  This is the same list `requestBooking`, `createMultiDateBookingRequest` and
  `createKinCareSession` store, so a screen that draws its Kin from here names
  the Kin the visit will carry, under the ids it will carry. Names and ids only.
- `chooseKin` is the `auntieos.visits.chooseKin` feature flag as resolved for
  the caller (`lib/featureFlags.ts`: the global doc, then the caller's own
  override). `false`, the default: EVERY VISIT COVERS EVERY KIN. The three
  writers above store the whole roster whatever `kinIds` they are sent, so an
  older app that still sends a subset is answered with a visit for the whole
  home, and `updateKinCareSession` leaves a visit's Kin as they are. `true`:
  the writers keep the `kinIds` they are sent that are on this roster (either
  of a Kin's two ids is read as that Kin; none on the roster means all of
  them), and a client shows a Kin picker with every Kin chosen to begin with.
  Kin already on the visit that is no longer on this roster (passed or
  archived) while it is still named, so the admin web app, admin Android and
  the desktop console list such a Kin, ticked, beside the roster.
- The roster is frozen on the booking when it is written. A Kin added later is
  on the next visit made, and an approval keeps the Kin the request was stored
  with. The owner can put a Kin on visits already booked with
  `addKinToUpcomingVisits` (#1822).
- GATE: `resolveKinfolkAccess`. A household reads its own; the owner reads the
  household it names; an Auntie is admitted by `lib/auntieAccess.ts` for the
  visit's Kin editor.
- An admin Android draft approved through `createKinCareSession` with
  `enhancedBookingId` (#2347): the Kin come from the stored `enhanced_bookings`
  draft, never from the caller. A draft stamped `kinChosenWithFlagOn: true`
  (saved by an app that offered the picker only with choosing switched on)
  keeps its Kin still in care, whatever the flag says now. A draft without the
  stamp (saved by an Android build from before 2026-11-14, whose picker was not
  gated) is booked for every Kin in care, as the 2026-11-12 ruling has it.
- Callers: admin web, admin Android, the desktop console, the kinfolk portal
  web app and the kinfolk portal Android app.

### addKinToUpcomingVisits
`src/admin/addKinToUpcomingVisits.ts`. Added 2026-11-20 (#1822, operator
ruling 2026-11-20). Hand-typed on admin web, admin Android and the desktop
console; not in the contracts registry.
- req `{ kinfolkId: string, kinId: string, apply?: boolean }`. `kinId` may be
  either of the Kin's ids (admin record or household card).
- res `{ ok: true, kinId: string, kinName: string | null, upcoming: number, added: number }`.
  `kinId` is the id visits store for the Kin. `upcoming` is how many of the
  household's upcoming visits do not carry the Kin yet; `added` is how many
  this call changed (0 unless `apply: true`).
- Upcoming means not started: an office visit still DRAFT, PENDING or
  SCHEDULED with no On my way or Arrived stamp and a start still ahead, and a
  household copy still requested, confirmed or approved with a start (or, for
  a night awaiting its time, a night) still ahead. Only rows under
  `families/{kinfolkId}/bookings` and `kin_care_sessions` with that
  `kinfolkId`. Past, started, cancelled and completed visits are never written.
- `apply: true` adds the Kin's id and name to `kinIds` / `kinNames` on the
  office row, the household copy and the booking envelope, only where missing.
  A doc stored with no Kin (every Kin, R1) gets the whole active roster. Each
  visit is written in its own transaction that checks again that it has not
  started; one started meanwhile is left alone and not counted in `added`.
  Idempotent: a visit already carrying the Kin by either id is neither counted
  nor written. One Activity Log line (`ADD_KIN_TO_UPCOMING_VISITS`, "Added
  <Kin> to N upcoming visits") when at least one visit changed.
- Every apply also puts right the envelope of an upcoming visit that already
  carries the Kin while its envelope does not (an envelope write that failed
  on an earlier call); such a visit is not counted in `upcoming`, and counts in
  `added` only on an apply where no visit lacked the Kin (the retry).
- Notices: ONE per recipient for the whole change (#532/#536 shape), never one
  per visit. Each household copy written carries a fresh `kinAddedStamp`, and
  `onBookingsWrite` sends neither `kincare.changed` nor `assignment.changed`
  ('updated') for that write. The callable then sends one `kincare.changed`
  naming every confirmed visit it changed (the office copy, and the
  household's behind the household send gate) and one `assignment.changed` per
  assigned Auntie naming her days, with `kinAdded`, `addedKinName` and the
  structured `visits` / `visitCount` / `nextVisit` dates; target `kinfolk`. A
  request awaiting approval tells nobody. A call that fails part way tells
  about the visits it changed, then throws; the retry tells about the rest.
- GATE: owner only (`wrapAdminCallable`, not on the Auntie allowlist, and an
  explicit Auntie refusal). A Kin that is not an active Kin of the household
  counts 0 on a preview (its page draws nothing) and is `not-found`
  (`kin_not_in_household`) on `apply: true`.
### getMyBookings
- req `{ kinfolkId?: string }` (no zod schema; read raw off `req.data`, same
  precedent as `getMyInvoicesRequest`)
- res `{ liveVisit: BookingDto | null, upcoming: BookingDto[], recent: BookingDto[], envelopes: EnvelopeDto[] }`
- READ-ONLY. `BookingDto` is one `kinCares` (per-visit) doc; `EnvelopeDto` is
  one parent `bookings/{batchId}` envelope plus its `kinCares` children.
  `upcoming` also folds in AuntieOS-scheduled `kin_care_sessions` docs that
  have no booking envelope at all (a session created directly in the admin
  app), so a kinfolk sees those too; a session already linked to a booking via
  `sessionId` or the session's `kinCareVisitId` is not double-shown.
- #1830 / #1832 / #1823: a visit takes its progress from the session it is
  linked to (`lib/portalVisitProgress.ts`), because On my way, Arrived and
  Departed are written to `kin_care_sessions.status` only. ON_MY_WAY reads
  `status: 'enRoute'`, ARRIVED `status: 'active'` + `visitProgress: 'active'`,
  DEPARTED and COMPLETED `status: 'completed'` + `visitProgress: 'ended'`
  (#2123: a visit is Completed for the household at departure, whether or not
  its KinTale has been sent). A visit already `completed` or `cancelled` is
  left alone. The envelope copy of each visit carries the same answer. Clients
  read an `active` + `ended` pair from an older answer as Completed.
- Lists: a visit that is under way (on the way or arrived) is on
  `upcoming` whatever the clock says, ahead of the rest; a `confirmed` visit
  stays on `upcoming` for 24 hours past its start; `recent` is the latest ten
  completed or cancelled. `liveVisit` is the visit the Auntie is at, else the
  one she is on the way to, never a departed (completed) one, and it is also on
  `upcoming`. A visit on neither list is still in `envelopes`, which is what
  the clients' by-id lookup falls back to.
- kinfolk portal only; not called by the React admin or android (android
  reads the underlying Firestore docs directly for its own booking views).

### getServiceCatalog (#1037)
- req `{ kinfolkId?: string }` (no zod schema; read raw off `req.data`). Needed
  only by an account holding 2+ tribes; both portals send their active tribe.
- res `{ services: ServiceDto[], pricesVisible: boolean }`
- D-2026-09-28-VISIT-PRICES-ARE-BILLING: visit prices are billing information.
  The owner always sees them. Anyone else has the household resolved
  (`resolveNonStaffKinfolkId`), then `hasBillingAccess`. Without it,
  `pricesVisible` is false and `priceCents`, `priceMinCents` and
  `priceMaxCents` are removed from every service (absent, not null). A
  household that cannot be resolved gets the same stripped catalog, never an
  error. Clients read a missing `pricesVisible` as true and draw no price
  label and no estimate row when it is false.
- An Auntie is refused (`refuseAuntie`). `getMyBookings` never projects a
  price, so this is the only portal read that carries one.
### requestBooking
- req: see `src/portal/requestBooking.ts`'s `export const Args` for the full
  shape and why it is one schema covering two accepted payloads. The kinfolk
  portal only ever sends the multi-visit shape today (`kinfolkId?`, `kinIds?`,
  `notes?`, `pattern?`, `weeklyDays?`, `visits: [{ startTimeMs, endTimeMs,
  serviceId, serviceName, priceCents }]`, `billing?`, `communication?`); the
  legacy single-visit shape (`serviceType`, `startTimeMs`, ...) has no live
  caller but the server still accepts it.
- A VISIT CARRIES NO ADDRESS (operator ruling, 2026-08-04). `visits[]` held a
  free-text `location` until then, and `createMultiDateBookingRequest` mirrored
  it; addresses come from the household doc and are read live from it. Neither
  parsing schema is `.strict()`, so a cached client still sending the key has
  it stripped rather than being refused.
- res `{ batchId: string, bookingIds: string[], bookingId: string, envelope: EnvelopeDto | null }`.
  Both write paths return this identical shape; `bookingId` is always
  `batchId` (kept as a legacy alias, no caller has ever seen it absent).
- `envelope` (#1281) is the envelope and its visits read back after the write
  (after auto-confirm, so a confirmed booking comes back confirmed), in the
  exact shape `getMyBookings` lists it (`lib/portalBookingDto.ts`). A replayed
  idempotency key returns what the first attempt stored. Clients write it into
  their bookings cache so the new booking shows the moment the call resolves.
  Null when the read-back failed; the booking still committed and the client
  refetches instead.
- Writes ONE parent `families/{kinfolkId}/bookings/{batchId}` envelope plus
  one `kinCares/{visitId}` per visit, in a transaction. `priceCents` and
  `serviceName` in the response's underlying doc are resolved SERVER-SIDE
  from the `base_services` catalog when `serviceId` is known; a client price
  is never trusted (NOTE-56). May auto-confirm (see
  `business_settings.autoConfirmRepeatKinfolk`) for a repeat kinfolk;
  auto-confirm failure never fails the request, it just leaves the booking in
  the manual queue.
- kinfolk portal only.

### requestBookingCancellation
- req `{ kinfolkId?: string, batchId: string, visitId: string, reason?: string }`
- res `{ ok: true, visitId: string, alreadyPending: boolean, visit: BookingDto | null }`.
  `visit` (#1281) is the visit read back after the write, in the `getMyBookings`
  shape, for the client to write into its cache; null if the read-back failed.
- Vendor-parity (2026-07-02): NOT a status change. Stamps
  `cancelRequestedAt`/`cancelRequestReason`/`cancelRequestedByUid` plus (since
  #438) `cancelRequestStatus: 'pending'` on the visit; only the business
  cancels for real, via `batchUpdateBookings`, `manageBookingSeries`, or
  `admin/resolveBookingCancellationRequest`. A second request while one is
  still pending is a no-op (`alreadyPending: true`), not an error.
- A fresh ask after a DECLINE is allowed, and clears the previous answer
  (`cancelResponseNote` / `cancelResolvedAt` / `cancelResolvedByUid`), the same
  way `requestBookingReschedule` clears its own.
- A request written before #438 carries the stamp and no status. Everything
  that reads this field treats a bare stamp as pending, because those are the
  asks that sat unread from 2026-07-02 until #438 built the queue.
- Only `requested`/`confirmed` visits are cancelable; anything else is
  `failed-precondition`.
- #1299: refused with `failed-precondition` while a reschedule ask is pending
  on the visit. A visit carries at most one open ask; `requestBookingReschedule`
  refuses the other way round. Clients hide the second action.
- kinfolk portal only.

- req `{ kinfolkId?: string, batchId: string, visitId: string, proposedStartTimeMs: number, proposedEndTimeMs?: number, reason?: string }`
  (`proposedStartTimeMs` is an integer epoch-ms in the future and at most a year out)
- res `{ ok: true, visitId: string, proposedStartTimeMs: number, proposedEndTimeMs: number | null, visit: BookingDto | null }`.
  `visit` (#1281): same read-back as `requestBookingCancellation`.
- #399 item 2, and the same kind of thing as the cancellation ask above: a
  PROPOSAL, not a move. Stamps `rescheduleRequestedAt` /
  `rescheduleRequestedByUid` / `rescheduleRequestReason` /
  `rescheduleRequestedStartTime` / `rescheduleRequestedEndTime` /
  `rescheduleRequestStatus: 'pending'` on the kinCares doc and writes neither
  `startTime` nor `status`. Only `admin/resolveBookingRescheduleRequest` moves
  a visit.
- `proposedEndTimeMs` is OPTIONAL and NOT nullable. Omitted means "keep the
  visit's current duration", derived server-side; the contract generator
  refuses `.nullable().optional()` on a request because Kotlin's one nullable
  type cannot tell an absent key from a present null.
- A second proposal while one is pending is `already-exists`, not a silent
  overwrite: the office may already be acting on the time it was shown. A fresh
  proposal after a decline IS allowed, and clears the previous answer.
- #1299: refused with `failed-precondition` while a cancellation ask is
  pending (a pre-#438 bare `cancelRequestedAt` counts as pending), the mirror of
  the rule on `requestBookingCancellation`.
- Only `requested`/`confirmed` visits qualify; anything else is
  `failed-precondition`.
- `onBookingsWrite` fires `kincare.reschedule.requested` to the business on the
  flag's first appearance, and again when a declined request goes back to
  pending.
- kinfolk portal only.
- req `{ kinfolkId: string, batchId: string, visitId: string, decision: 'accept' | 'decline', note?: string }`
- res `{ ok: true, visitId: string, decision: 'accept' | 'decline', startTimeMs: number | null, sessionUpdated: boolean }`
- GATE: `wrapAdminCallable` (admin claim, or the AUNTIE_OPERATOR_UIDS fallback).
- ACCEPTING MOVES BOTH RECORDS. The kinCares doc under
  `families/{kinfolkId}/bookings/{batchId}` is what the portal reads; the flat
  `kin_care_sessions` row is what the admin schedule reads, and
  `rescheduleBooking` only ever wrote the second, so a visit moved through that
  callable alone still reads at its old time in the portal. The mirror id is
  the visit's own `sessionId` when it carries one, else `vis_{visitId}`, and it
  is written ONLY when the doc exists (a still-pending request has none), which
  is `batchUpdateBookings`'s rule. `sessionUpdated` reports which happened.
- Timestamps on the kinCares doc, ISO strings on the flat row. That is not an
  inconsistency to tidy: the two collections genuinely store different shapes.
- `guardCompanyHolidayConflict` runs on the NEW window before any write, the
  same guard `rescheduleBooking` applies to its own.
- A decline REQUIRES a note; `invalid-argument` without one. Declining writes
  the answer and moves nothing.
- `failed-precondition` when no request is pending on the visit.
- req `{ limit?: number }` (integer 1..100, default 50)
- res `{ requests: RescheduleRequestDto[] }`
- GATE: `wrapAdminCallable`.
- A collection-group query over `kinCares` on
  `rescheduleRequestStatus == 'pending'`, ordered by `rescheduleRequestedAt`
  ascending so the household that has waited longest is answered first. NEEDS
  THE COMPOSITE INDEX declared in `mytribe/firestore.indexes.json`; the release
  deploys `firestore:indexes` before functions.
- Exists as a callable because the React admin's `useCollection` wraps a single
  `collection(db, path)` and has no collection-group variant (see the note in
  `auntieos-admin/src/api/bookings.ts` reserving an "incoming requests"
  surface). `auntieos-admin/src/components/VisitRequestsSection.tsx` is that
  surface, and it renders the cancellation queue below in the same list.

### resolveBookingCancellationRequest
- req `{ kinfolkId: string, batchId: string, visitId: string, decision: 'accept' | 'decline', note?: string }`
- res `{ ok: true, visitId: string, decision: 'accept' | 'decline', status: string | null, sessionUpdated: boolean, rescheduleRequestClosed: boolean }`
- GATE: `wrapAdminCallable` (admin claim, or the AUNTIE_OPERATOR_UIDS fallback).
- #438. Until this landed, `cancelRequestedAt` had been written to visits since
  2026-07-02 with NO admin surface reading it: no queue, no badge, no list. The
  portal told the household their request was sent and the office never saw it.
- ACCEPTING CANCELS BOTH RECORDS. The kinCares doc goes to `status: 'cancelled'`
  and the flat `kin_care_sessions` row to `status: 'CANCELLED'`. Lowercase on
  the subcollection, uppercase on the flat row, because the two collections
  genuinely use different status vocabularies (see `batchUpdateBookings`). The
  mirror id is the visit's own `sessionId` when it carries one, else
  `vis_{visitId}`, and it is written ONLY when the doc exists (a still-pending
  request has none). `sessionUpdated` reports which happened. Writing one side
  of the pair is the trap PR #436 documents: the household and the office then
  disagree about a visit one of them thinks is cancelled.
- Accepting also closes any reschedule request still pending on the same visit
  (`rescheduleRequestClosed`), because `listRescheduleRequests` filters on its
  own status and would otherwise keep asking an operator to move a visit that
  no longer happens.
- A decline REQUIRES a note; `invalid-argument` without one. Declining writes
  the answer and changes no status, on either record.
- `failed-precondition` when no ask is waiting. A bare `cancelRequestedAt` with
  no status IS waiting; those pre-#438 requests are resolvable here.
- `onBookingsWrite` tells the household the outcome through the catalog:
  `kincare.booking.cancel` on an accept (the status change reaches it already)
  and `kincare.cancel.declined` on a decline, which is the only way a decline
  (a decision that changes nothing) ever reaches them.

### listCancelRequests
- req `{ limit?: number }` (integer 1..100, default 50)
- res `{ requests: CancelRequestDto[] }`
- GATE: `wrapAdminCallable`.
- A collection-group query over `kinCares` ordered by `cancelRequestedAt`
  ascending, oldest first. NEEDS THE COLLECTION-GROUP FIELD OVERRIDE declared in
  `mytribe/firestore.indexes.json`; automatic single-field indexes are
  collection-scoped only.
- The resolved rows are filtered OUT IN MEMORY rather than by a `where` clause,
  and the query reads up to 200 docs to do it. This is deliberate: a request
  written before #438 has no `cancelRequestStatus` field at all, Firestore has
  no "field is missing" predicate, and an equality filter would therefore hide
  exactly the July backlog the queue exists to drain. The scan cap logs a
  warning when it is reached.
- Same surface as `listRescheduleRequests`: both queues render as one list in
  `auntieos-admin/src/components/VisitRequestsSection.tsx`, and the Android
  admin renders the same pair on its schedule screen.
### createMultiDateBookingRequest
- req: see `src/admin/createMultiDateBookingRequest.ts`'s `export const Args`.
  Mirrors `requestBooking`'s multi-visit shape field for field (`kinfolkId`
  required here, unlike the portal's), plus `overrideBusyConflict?: boolean`.
- res `{ batchId: string, visitIds: string[], visitCount: number }`
- The ADMIN equivalent of `requestBooking`'s multi-visit path: same
  `writeEnvelope`/`resolveService`, authenticated as staff, targeting an
  arbitrary `kinfolkId`. `overrideBusyConflict: true` writes past a real
  `GOOGLE_BUSY_IMPORT` conflict and audits
  `BOOKING_BUSY_CONFLICT_OVERRIDDEN`; kinfolk have no equivalent override.
- React admin and android both call this.

### rescheduleBooking
- req `{ sessionId: string, startTime: string, endTime: string }`
- res `{ ok: true, sessionId: string, notice?: HouseholdNoticeDto }`
- `notice` (#2027): what the household was told about the move. A confirmed
  visit's `kincare.changed` is sent by this call, after the household's copy
  moves and before the session write, and the visit write carries a fresh
  `officeNoticeStamp` so `onBookingsWrite` skips it. `HouseholdNoticeDto` is
  `{ told: boolean, reason: string|null, name: string|null, channels: ('email'|'sms'|'push')[] }`.
- Server-bound reschedule of a `kin_care_sessions` doc (Schedule
  drag-to-reschedule and Bookings bulk/per-card Reschedule share this).
  404s if the session doesn't exist. Audit records the actual before/after
  window.
- React admin and android both call this.

### manageBookingSeries
- req `{ action: 'APPROVE' | 'CANCEL', kinfolkId: string, batchId: string, note?: string /* trimmed, max 500 */ }`
- res `{ ok: true, action, batchId: string, affectedVisits: number, sessionsCreated: number, failedVisits: number }`
- `note` is the office's words to the household with its answer. CANCEL that
  declines a request stamps it as `requestDeclineNote` (+ `requestDeclinedAt`,
  `requestDeclinedBy`) and carries it on `kincare.request.declined`. APPROVE
  (#2030) stamps `requestAcceptNote` (+ `requestAcceptedAt`,
  `requestAcceptedBy`) on each visit it newly confirms, never on a visit
  already confirmed or already carrying one, and carries it on the one
  `kincare.booking.confirm`. The household reads both through
  `getBookingNotes.fromBusiness` and on the notice as `detail.householdNote`.
  A client that sends no `note` gets exactly the old behaviour.
- Series-level approve/cancel on ONE parent booking envelope: flips every
  child `kinCares` visit's status and rolls the envelope status + counts in a
  single pass. APPROVE delegates to `approveBookingSeriesCore` (also used by
  `requestBooking`'s auto-confirm path); CANCEL flips every child to
  `cancelled` and mirrors onto any paired `kin_care_sessions` doc.
  `failedVisits > 0` reports `status: 'FAILURE'` on the audit entry even
  though the response still carries the partial counts; the envelope itself
  is only marked fully `cancelled` when every visit succeeded.
- android only, as of this follow-up (the React admin explicitly does not
  call this callable; it acts on the same nested envelope model through
  other means).

## Bulk booking transitions (admin-gated)

### batchUpdateBookings
**Machine-checked as of 2026-08-01** (ADR-0003 follow-up): `Args`/`Result`
exported from `admin/batchUpdateBookings.ts`, outbound-validated, generated
into the Contracts module. This doc stays the semantics reference; the schema
is the shape authority.
- req `{ ids: string[] /* each 1..200, max 100 */, action: 'APPROVE'|'REJECT'|'CANCEL' }`
- res `{ ok: true, action, updated: number, failed: Array<{ id: string, error: string }>, notices?: Array<{ id: string, notice: HouseholdNoticeDto }> }`
- `notices` (#1838), CANCEL only: what each kinCares visit's household was told.
  The cancel sends `kincare.booking.cancel` itself and stamps the visit
  (`officeNoticeStamp`) so `onBookingsWrite` skips that write.
- **TWO CALLERS, TWO ID SPACES, resolved in the SAME request.** "A booking" is a
  different document on each platform, and `ids` may be a mix of both:
  - kinCares envelope visit ids, `families/{kinfolkId}/bookings/{batchId}/
    kinCares/{visitId}` (read by the kinfolk portal's `getMyBookings` via
    `collectionGroup('kinCares')`). Sent by the React admin's Bookings screen
    (`bookingBulk.ts`'s `envelopeVisitId`, never its `kin_care_sessions` row
    id) and by android's Notifications quick approve/deny (the notification's
    `targetId`, stamped as `visitId` by `onBookingsWrite.ts`). APPROVE writes
    `confirmed`, REJECT/CANCEL write `cancelled` (no distinct rejected state).
    On a hit, ALSO mirrors onto the paired `kin_care_sessions/vis_{visitId}`
    doc when one exists (`SCHEDULED`/`CANCELLED`), exactly as
    `manageBookingSeries`'s own CANCEL path already does. The React admin
    still writes `kin_care_sessions` directly from the client too; that write
    is now redundant, not required, and is left alone as the reference path.
  - `enhanced_bookings/{id}` top-level docs, android's OWN flat booking table
    (`ServiceModels.kt`'s `EnhancedBooking`; android and web do not share this
    collection, each platform carries its own row). Sent by android's
    Bookings/Schedule screen bulk bar (`ScheduleViewScreen.kt`'s
    `selectableIds`, built from `EnhancedBooking.id`). These docs carry no
    envelope linkage field, so a hit here is the WHOLE record and only its own
    `status` is written: APPROVE -> `ACCEPTED`, REJECT/CANCEL -> `REJECTED`.
    `updatedAt` is written as an ISO-8601 STRING here, never
    `FieldValue.serverTimestamp()` -- `EnhancedBooking.updatedAt` decodes as a
    Kotlin `String`, and a Timestamp there is a decode crash, not a type
    coercion.
  - Resolution order: `enhanced_bookings` (a direct `getAll`) first, then
    whatever remains against the `kinCares` collection group. An id found in
    neither reports `{ id, error: 'not-found' }`.
- Before 2026-08-01 the handler only ever tried the `kinCares` space. Every id
  android's Bookings screen bulk bar has ever sent was `enhanced_bookings`
  shaped, so every one came back `not-found` and the bulk action was a no-op
  wearing a success banner (android's own quick-approve/deny on Notifications
  already sent the right-shaped id and worked; the bulk screen's ids were the
  broken path). See `test/batchUpdateBookings.test.ts`.
- Idempotent per id: a doc already in the target status counts as `updated`
  without a redundant write. Per-id failures (unknown id, a write that throws)
  collect into `failed` rather than aborting the whole batch.
- Audit `BOOKING_BATCH_ACTION`, `targetCollection` reported as `kinCares`,
  `enhanced_bookings` or `mixed` depending on which id space(s) the batch
  actually resolved.
- Generated types: `BatchUpdateBookingsArgs`/`BatchUpdateBookingsResult` in
  each client's `bookingContracts.generated.ts` / `BookingContracts.generated.kt`.
  The React admin (`auntieos-admin/src/api/bookingsWrite.ts` +
  `src/lib/bookingBulk.ts`) and android
  (`data/repository/AuntieRepository.kt`) are repointed at these; no more
  hand-mirrored request/response types for this callable.

## Booking status transitions (admin-gated, A3)

`transitionBookingStatus` owns the four OPERATOR transitions on a flat
`kin_care_sessions` row, and is the only path to a terminal status: since A3,
`firestore.rules` refuses `status: COMPLETED | CANCELLED | CANCELED | REJECTED`
and any `completedAt` write from every client, on both create and update.

Before A3 these four were a bare client `updateDoc`
(`auntieos-admin/src/api/bookingsWrite.ts:84`, plus three equivalents on
Android) authorized by `isAuntie()` alone. Any status could be set from any
status and `activity_log` recorded none of it, on the surface that decides
whether a visit happened and therefore whether it is billable.

Mirrored by the React admin (`src/api/bookingsWrite.ts`) and android
(`KinCareRepository.transitionBookingStatus` + `BookingTransitionAction`). The
request shape, the action set, the target statuses and the refusal detail codes
are all frozen by `test/callableContract.test.ts`.

### transitionBookingStatus
- req `{ sessionId: string /* 1..120 */, action: 'APPROVE'|'REJECT'|'CANCEL'|'COMPLETE', completedAt?: string /* 1..40, COMPLETE only */, reason?: string /* 1..500, CANCEL and REJECT only */, overrideBusyConflict?: boolean, overrideVisitConflict?: boolean /* APPROVE only */ }`
- res `{ ok: true, sessionId: string, action: string, from: string, status: string, changed: boolean }`
- `changed: false` means the row was already in the target status: success, no write
- `completedAt` is the CALLER's "now", matching what every reader of this
  collection already parses. Omitted, the server stamps its own ISO string
- APPROVE (#1145) checks the session's own window (its end, else start plus the
  KinCare length) like `rescheduleBooking` does: a closed day always refuses,
  a Google busy block (`booking_busy_conflict`) and another visit
  (`visit_overlap_conflict`) refuse unless the matching override flag is sent.
  A session with no readable start is approved unchecked. Other actions are
  unguarded
- `reason` is appended to the session's own `notes` as
  `[Booking cancelled] <reason>`. The audit payload records only
  `reasonSupplied: true`, never the text

**The state machine** (`src/lib/bookingTransitions.ts`):

| action | allowed from | lands on |
| --- | --- | --- |
| APPROVE | DRAFT, PENDING | SCHEDULED |
| REJECT | DRAFT, PENDING | CANCELLED |
| CANCEL | SCHEDULED, ON_MY_WAY, ARRIVED, DEPARTED | CANCELLED |
| COMPLETE | SCHEDULED, ON_MY_WAY, ARRIVED, DEPARTED | COMPLETED |

COMPLETED and CANCELLED are terminal: nothing transitions out of either. On
read, `CANCELED` and `REJECTED` fold onto `CANCELLED`; every write emits the
canonical spelling.

**REJECT vs CANCEL.** Both land on `CANCELLED`, because this collection has no
distinct "rejected" value and inventing one would break every existing reader
(the same asymmetry `batchUpdateBookings` documents on the sibling envelope
model). They are still two actions, distinguished by their source set: REJECT
declines a request that was NEVER approved, so nothing was promised to the
household and nothing is billable; CANCEL calls off a visit that WAS approved,
possibly one already in flight, which the household was told about and which may
be partly billable. The audit entry records the action chosen alongside the
status it came from, so the distinction survives the write.

**Rejections**, all `failed-precondition` except the first; clients branch on
`details.code`:
- unknown session: `not-found`
- illegal transition:
  `details { code: 'booking_transition_illegal', from, allowedFrom }`, message
  `"Cannot <ACTION> a booking in status <FROM>. Allowed from: ..."`
- unreadable stored status (blank, absent, or unrecognized):
  `details { code: 'booking_status_unknown' }`

**Every path is audited, refusals included.** Success and no-op emit
`BOOKING_STATUS_TRANSITION` at `severity: 'info'`; refusals emit
`BOOKING_TRANSITION_REFUSED` at `'warn'` with `status: 'FAILURE'`. A
success-only trail cannot answer "who tried to complete a cancelled visit",
which is the question the trail exists for.

**What did NOT move.** The in-visit lifecycle (`ON_MY_WAY` / `ARRIVED` /
`DEPARTED`, and Undo Arrival back to `SCHEDULED`) is still a direct client patch
from the field app, and `firestore.rules` still permits it (an Auntie's start
and her Undo arrival excepted while "Verify arrival and departure" is on:
#2279, #2038). That app is
regularly offline mid-visit, and Firestore's offline write queue is what makes
those writes land at all.

**Undo departed (#2250, operator ruling 2026-11-14).** `setVisitLifecycle`
takes a fifth action, `UNDO_DEPARTED`: `{ sessionId, action: 'UNDO_DEPARTED' }`,
for the owner and for an Auntie. It puts a `DEPARTED` or `COMPLETED` visit back
to `ARRIVED` and is the only way to: `firestore.rules` refuses that move to
every client.

- **The window** is `UNDO_DEPARTED_WINDOW_MS` (5 minutes) in
  `lib/visitLifecycle.ts`, a code constant and not a business setting. The
  departure trigger stamps `undoDepartedUntil` (ISO, UTC, this server's clock)
  on the visit when the departure lands. Clients show "Undo departed" while
  that moment is ahead and carry no number of their own.
- **What it writes**, in one transaction: `status: 'ARRIVED'`, `departedAt: ''`,
  and `completedAt`, `kinTaleDue`, `completedOutsideRange`, `undoDepartedUntil`
  and `householdStatusBeforeCompletion` removed. The household's copy
  (`kinCares/{visitId}`) goes from `completed` back to the status the trigger
  kept in `householdStatusBeforeCompletion` (`confirmed` when none was kept),
  with a fresh `officeNoticeStamp` so `onBookingsWrite` sends no confirmation.
- **What it leaves**: the arrival (`arrivedAt`, the measured distance,
  `arrivalCheckedByOwner`) and `invoiceId`. No position is accepted.
- **The household is not told.** No notice is sent and none is recalled.
  Result: `notified: false`, `notifySkipped: 'no_event_for_action'`.
- **The next Departed is quiet too, the same business day (#2357).** When an
  earlier departure of the visit reached the household (a `notifications` row
  was written for it), a Departed on the same business day sends no second
  "has left": `setVisitLifecycle` and `dispatchVisitNotification` both answer
  `notified: false` / `suppressed: true` with the reason `already_notified`,
  and the Activity Log line is written as usual. The entry, which "Undo
  departed" alone leaves listed, is handed to the new departure
  (`standsForDepartureAtMs`) and otherwise left as it is. On a later business
  day the Departed is announced as a normal notice, and once its row exists
  the first day's row is withdrawn (`withdrawnReason: 'departure_undone'`), so
  the household reads one "has left" and not two. If the later-day Departed
  writes no row (the send gate off, the notice turned off, no member login, a
  failed send), the first day's row stays listed. A first "has left" that
  never reached the household is not counted as told, so the real one is
  sent. The visit field `departedNoticeToldForArrival` is no longer written
  or read; the rules still refuse it to a client.
- **A hand Complete closes the window.** `transitionBookingStatus` COMPLETE
  removes `undoDepartedUntil` and `householdStatusBeforeCompletion`, so the
  undo never takes back a Complete the owner made from the card.
- **Refusals** (`failed-precondition`, message is plain words for the screen):
  `details.code: 'undo_departed_window_passed'` after the window or with no
  window on the visit; `'undo_departed_no_arrival'` when `arrivedAt` is blank;
  `'visit_lifecycle_illegal'` when the visit never departed. Each is audited
  as `VISIT_LIFECYCLE_REFUSED`.
- **A second tap** finds the visit `ARRIVED` and answers `changed: false`,
  having written nothing.
- **Activity Log**: one `VISIT_UNDO_DEPARTED` line ("Undid the departure:
  completed to arrived"), fixed id per departure.

**Undo arrival and the household's notice (#2038).** Undoing an arrival is
quiet, as "Undo departed" is. It reaches the server two ways: the
`setVisitLifecycle` action `UNDO_ARRIVAL`, or a client's own write of the
session, which `onKinCareSessionLifecycle` reads. Both run
`lib/visitStepNotice.ts#announceVisitStep`, so the rules below hold for either.

- **Nothing is sent.** No correction, on any channel. Result:
  `notified: false`, `notifySkipped: 'no_event_for_action'`.
- **The arrival's entry is withdrawn.** The `notifications/{id}` row written
  for the undone arrival ("Your Auntie has arrived") gets `archivedAt`,
  `withdrawnAt` and `withdrawnReason: 'arrival_undone'`
  (`lib/arrivalNoticeWithdrawal.ts`). `listMyNotifications`, `getMyHome` and
  the bell on both MyTribe clients leave it out, read or unread. The row is
  not deleted, and `unarchiveNotification` / `bulkUnarchiveNotifications`
  leave a withdrawn row alone.
- **What already went out stays out.** The row's `notificationDispatch` work
  order and its channel records are not touched. An email, text or push
  cannot be recalled.
- **Which row.** The one sent under the undone arrival's stamped time
  (`arrivedAt`), found through `visit_step_notices/{session}__arrived__{ms}`
  and the dedupe ledger. Never every arrival row of the visit: an undo and the
  arrival after it can arrive out of order.
- **Arriving again (lead ruling on review, as #2250's one "has left").** When
  an earlier arrival of the visit reached the household (a `notifications` row
  was written for it), the real arrival sends nothing a second time: no new
  row, no work order, no email, text or push. The earlier row is handed to the
  new arrival and put back on their list: `withdrawnAt` and `withdrawnReason`
  cleared, `archivedAt: null`, `readAt: null` (unread, counted once),
  `createdAt` the moment the real arrival reached the server, and
  `standsForArrivalAtMs` the new `arrivedAt`. Result: `notified: false`,
  `notifySkipped: 'already_notified'`, and the new arrival's
  `visit_step_notices` record carries the row's id, so undoing it withdraws
  the same row again. A row the reader had filed away before the undo stays
  filed. `dispatchVisitNotification` (`event: 'arrived'`) answers
  `already_notified` the same way, so an installed client's own dispatch is
  not the second notice.
- **Only the same business day (#2357, lead ruling).** The quiet rule covers a
  quick mistake, not a later visit. A real arrival or departure that reaches
  the server on a later business day than the undone one was recorded is
  announced as a normal notice: a new row, a work order, and an email, text
  or push by the household's own channels, with the household send gate
  applied as for any notice. The day is read on the business's clock
  (`business_settings.timeZone`, else `America/Chicago`) from the server's
  clock at both ends (`visit_step_notices.recordedAtMs` and now), never from
  a device's stamp. `lib/arrivalNoticeWithdrawal.ts#quietRepeatOf` is the one
  decision; `announceVisitStep` and `dispatchVisitNotification` both ask it.
  "The earlier step" is the latest one on the server's clock.
- **A later-day notice replaces the earlier day's row (#2357, lead ruling).**
  When a step is announced on a later business day and an earlier row of the
  same notice is still listed for the visit (after "Undo departed" alone, or
  an Undo arrival whose withdrawal never landed), `announceVisitStep`
  withdraws the earlier row once the new one exists
  (`lib/arrivalNoticeWithdrawal.ts#withdrawReplacedNotice`). Nothing is sent
  about it. The session trigger does this for every path, an installed
  client's own dispatch included. Activity Log: a second `VISIT_ARRIVED` or
  `VISIT_DEPARTED` line ("Took the earlier departure notice off the
  household's notifications list. The new one replaces it"), fixed id per
  step.
- **"Has left" goes with its arrival (#2348).** Undo arrival, from Departed or
  after an "Undo departed", also withdraws the "Your Auntie has left" row of
  each departure that ended the undone arrival (`withdrawnReason:
  'departure_undone'`), found through the departure's `visit_step_notices`
  record (which names its arrival in `arrivalAtMs`) and the dedupe ledger.
  The next real Departed puts it back unread and sends nothing (same day), or
  is announced (a later day). Result either way as for an arrival.
- **What the undo took off is recorded (#2357).**
  `visit_step_notices/{session}__undo_arrival__{arrivedAt ms}` carries
  `withdrawn`, the notices now off the household's list (`'arrived'`,
  `'departed'`, both, or none), with `notified: false` and
  `reason: 'no_event_for_action'`. The admin clients read it for the
  sentence after the undo and only say an entry came off when it names one.
  `withdrawn` only grows. The record is written once the arrival's own notice
  is settled, so it never says "none" for a notice still on its way.
- **Never told the first time.** If no row was ever written for the earlier
  arrival (no member login, the household switch off, the notice turned off, a
  failed send, or the wrong tap was undone before its notice existed), the
  real arrival is announced as normal.
- **A late undo.** An undo only withdraws a row that still stands for the
  arrival being undone. Handled after the re-arrival, it leaves the entry
  listed.
- **Out of order.** If the undo is handled before the arrival's own notice
  exists, the trigger sends nothing for that arrival, and a notice that does
  get written for an arrival no longer on the visit is withdrawn at once.
- **"On my way".** The undo sends nothing new. A visit that had declared On my
  way goes back to `ON_MY_WAY`, its notice stays listed, and On my way from
  there is a no-op that writes and sends nothing.
- **Re-measured.** The undo clears `arrivalDistanceMeters`,
  `arrivalAccuracyMeters` and `arrivalLocationCheckedAt`. With "Verify arrival
  and departure" on, an Auntie's next Arrived is measured again and refused
  outside the range.
- **Rules.** With "Verify arrival and departure" on, an Auntie's client cannot
  write an Arrived or Departed visit back to Scheduled or On my way; her undo
  is the callable. The owner, and an Auntie with the switch off, keep the
  direct write.
- **Activity Log**: the `VISIT_UNDO_ARRIVAL` line ("Undid the arrival: arrived
  to scheduled"), and when a row was withdrawn a second `VISIT_UNDO_ARRIVAL`
  line ("Took the arrival notice off the household's notifications list. No
  message was sent about the undo"), fixed id per arrival. When a real arrival
  puts the entry back, a second `VISIT_ARRIVED` line ("Put the arrival notice
  back on the household's notifications list. They were told once already, so
  no second message was sent"), fixed id per arrival.

## Booking notes (admin + kinfolk)

Two threads on one visit, at
`families/{kinfolkId}/bookings/{batchId}/kinCares/{visitId}`. They are separate
SUBCOLLECTIONS, not one collection with a flag, because `firestore.rules` draws
the kinfolk boundary at the path (`notes` is member-readable, `internalNotes` is
`isAuntie()` only) and denies every client write to both. That path-level
boundary is why these are callables at all.
**Machine-checked as of 2026-08-01** (ADR-0003 follow-up): both export
`Args`/`Result`, outbound-validated, generated into the Contracts module. The
React admin (`src/api/bookingsWrite.ts`) and android
(`BookingNotesRepository`) are repointed at the generated
`AddBookingNoteArgs`/`Result` and `AddInternalBookingNoteArgs`/`Result` types
instead of hand mirrors.

### addBookingNote
- req `{ kinfolkId: string, batchId?: string, visitId?: string, bookingId?: string, body: string }`
  (send `batchId`+`visitId`; `bookingId` is the legacy flat id, resolved
  best-effort by `resolveKinCareRef`)
- res `{ noteId: string }`
- writes `.../kinCares/{visitId}/notes`, `authorRole` stamped from the CALLER
  (`'admin'` or `'kinfolk'`), never sent by the client

### getBookingNotes
- req `{ kinfolkId?: string, batchId: string, visitId: string }`
- res `{ bookingNote: string | null, notes: Array<{ id: string, body: string, createdAtMs: number | null }>, fromBusiness: Array<{ id: string, kind: 'requestAccepted' | 'requestDeclined' | 'visitNote', body: string, createdAtMs: number | null, authorName: string | null }> }`
- `bookingNote` is the booking wizard's Extra Love & Context text off the parent
  booking; `notes` are the household's own rows from `.../kinCares/{visitId}/notes`
  (`authorRole === 'kinfolk'` only), oldest first, at most 200
- #2030: `fromBusiness` is what the office wrote TO the household, oldest
  first: the visit's `requestAcceptNote` (APPROVE), its `requestDeclineNote`
  (the CANCEL that declines a request), and the staff rows of the same
  kinfolk-facing `notes` thread (`addBookingNote` from an admin client). Kept
  out of `notes` so no client shows them as the household's own words.
  `authorName` is the writer's `staff/{uid}.displayName`, null when there is
  none or it is an email; the writer's uid never leaves the server
- NEVER returns `internalNotes`, `adminNotes`, the session's `notes` text,
  dossier or 411 text; none of them is read, and the filter runs on the server
  (#1283, #2030)
- an Auntie is refused (household callable, `householdStaffFlag`)

### addInternalBookingNote
- req `{ kinfolkId?: string, batchId?: string, visitId?: string, bookingId?: string, sessionId?: string, body: string, visibility?: 'shared' | 'adminOnly' }`
  (the visit by its booking record, as `addBookingNote`, or by `sessionId`)
- res `{ noteId: string, visibility: 'shared' | 'adminOnly', storedOn: 'thread' | 'visitRecord' }`
- #1580, operator ruling 2026-11-05: two kinds of internal note, marked by the
  writer. `shared` (the default) writes `.../kinCares/{visitId}/internalNotes`
  (rules: staff); `adminOnly` writes `.../kinCares/{visitId}/adminNotes`
  (rules: owner only). `authorRole` is `'admin'` or `'auntie'` from the caller.
- an Auntie sending `adminOnly` is refused `permission-denied`
- a visit with no booking record (older ad-hoc sessions) keeps a `shared` note
  on its session `notes` text (`storedOn: 'visitRecord'`) and refuses
  `adminOnly` with `failed-precondition`, `details { code: 'visit_has_no_booking_record' }`
- NO cutoff (#1580): staff notes are written during and after a visit

### listVisitInternalNotes
- req `{ sessionId?: string, kinfolkId?: string, batchId?: string, visitId?: string }`
- res `{ notes: Array<{ id, body, authorRole: 'admin'|'auntie'|'unknown', authorName: string | null, createdAtMs: number | null, visibility: 'shared'|'adminOnly', source: 'thread'|'visitRecord' }>, canMarkAdminOnly: boolean, hasBookingRecord: boolean }`
- the visit's ONE internal list: the session's own `notes` text first (one
  `visitRecord` entry), then both kinds in time order
- filtered on the caller's claim: an Auntie's response never reads
  `adminNotes`, and `canMarkAdminOnly` is false for her
- every admin surface (web, Android, desktop) reads internal notes through
  this, so Bookings and Auntie Time show the same list

**The 3 hour cutoff, on the household thread.**
`addBookingNote` enforces it, through `src/lib/bookingNoteCutoff.ts`. From
2026-07-25 to #1580 `addInternalBookingNote` enforced it too; #1580 lifted it
there, because that thread now takes Auntie Time's notes, which are written
during and after a visit.
- rejection `failed-precondition`, message
  `"Notes cannot be edited within 3 hours of booking start window."`,
  details `{ code: 'booking_note_cutoff' }`
- clients branch on `details.code`, not on the message text
- a visit with no readable `startTime` is NOT locked: there is no window to be
  inside of
- `test/bookingNoteCutoff.test.ts` freezes the boundary to the millisecond and
  asserts the internal thread takes a note the household thread refuses
Clients mirror the rule for a courtesy lock so the operator is not surprised by
a rejection (`auntieos-admin/src/lib/bookingDetailFormat.ts`,
`ui/admin/scheduling/BookingNoteCutoff.kt`). Those are conveniences. The
callable is the enforcement.

## Integrations (admin-gated)

### getIntegrationsHealth
- req `{}` (no arguments, and the contract test freezes that: a field here would
  mean a client could ask for a narrowed report, which is a decision, not a tweak)
- res `{ checkedAt: string /* ISO */, declaredKnown: boolean, declaredError: string,
  integrations: Array<{ key: string, name: string, purpose: string,
  status: 'working'|'configured'|'missing'|'unknown', summary: string,
  secrets: Array<{ name: string, required: boolean, purpose: string, declared: boolean,
  resolves: boolean, length: number }>,
  liveness: { outcome: 'none'|'pass'|'fail'|'error', detail: string },
  remediation: string, externalStep: string, ownedBySection: string }> }`
- Read only. The seven services this system depends on: Stripe, Twilio, SMTP2GO,
  Cloudinary, Mapbox, Google Calendar, Sentry. Catalog and copy live in
  `src/lib/integrationCatalog.ts`; both clients render this answer and neither
  decides health for itself.
- **NO SECRET VALUE, AND NO PREFIX OF ONE, IS EVER RETURNED.** Per secret: booleans
  and a character count. Four characters of a Stripe key name the account mode and
  four of a Twilio SID name the account, so there is no safe prefix and none is
  sent. `length` is a count, not a sample, and it earns its place because a
  half-pasted key resolves exactly like a good one and fails every call.
  `test/getIntegrationsHealth.test.ts` serialises the whole response and searches
  it for every fake value AND every 4-character prefix.
- **The three questions are separate because they fail separately.** `declared`:
  some deployed function binds this name, walked from the built `__endpoint`s
  (`src/lib/declaredSecrets.ts`, the same walk `scripts/declared-secrets.js` uses,
  and the same structure the Firebase CLI validates). `resolves`: the name reached
  THIS function's environment. `liveness`: something was actually exercised.
- **This callable BINDS every secret it reports on**, and that binding is the
  mechanism rather than housekeeping: `process.env` in a Cloud Function carries
  only what that function declared, so an unbound name would be reported absent
  whether or not it exists. A frozen test asserts the binding matches the catalog.
  `AUNTIE_OPERATOR_UIDS` is bound too, because `wrapAdminCallable` goes through
  `isStaff`, which reads it.
- **Nothing paid is called just to say hello.** Liveness is claimed for exactly
  three, each free and local: Sentry (did `initSentry` really initialise, no event
  sent), Cloudinary (can a signed upload be signed, pure sha1, no network, and it
  is the actual failure mode rather than a proxy for it), Google Calendar (the
  stored connection, read through the SAME `readConnection` the Calendar section
  uses). Stripe, Twilio, SMTP2GO and Mapbox get `outcome: 'none'` and a sentence
  saying why, because an unexplained blank where a result should be reads as a
  failure.
- **`fail` and `error` are different, and `unknown` is the reason the enum has
  four members.** `fail` is a real known "not yet" (no Google account connected).
  `error` is the check itself breaking, and it renders `unknown`, never green and
  never `missing`: the credentials are fine, our ability to look is what broke,
  and sending an operator to reset a correct secret wastes the one action they
  had in them.
- `remediation` carries the exact `firebase functions:secrets:set NAME --project
  auntieos-ttpc` command plus the redeploy, and both clients print it VERBATIM. A
  client that paraphrased it would delete the only text that says what to do next.
  Empty when nothing is owed, so a remediation line always means something.
- `ownedBySection` is `googleCalendar` for the Google row and empty elsewhere.
  The OAuth connect flow already exists behind Settings > Google Calendar; this
  row reports and links, and does not rebuild it.
- `externalStep` names what this repo cannot do for the operator: Stripe Connect
  onboarding (needs a Connect client ID and secret no code here holds), the Twilio
  status-callback registration, the SMTP2GO event webhook. Named rather than
  half-built behind a button that cannot work.
- Mirrors: `auntieos-admin/src/api/integrations.ts` (React) and
  `android .../data/repository/IntegrationsRepository.kt`. Android keeps two
  DEVICE-ONLY probes beside this answer (its own Firestore round-trip and its own
  FCM registration token) because those are facts about the handset that no server
  can see; everything a server can know comes from here so the two clients cannot
  disagree.

## KinTale triage (admin-gated)

### listOrphanReports
- req `{}` (no arguments)
- res `{ reports: Array<{ _id: string, bodyCopy: string, sentVia: string,
  createdAt: string /* free-text ISO or blank */ }>, scanned: number }`
- Read only, admin-gated. An orphan is a `kin_care_reports` row carrying a
  migration provenance marker (`legacy_orphan` from Pass 1, `legacy_visit_logs`
  from the Pass 2 rename) with a blank `kinfolkId` and no `triageStatus`. It is
  completed care work with no session to bill it against, so it is money the
  operator cannot see until something surfaces it.
- **Not a filter over the KinTales list, on purpose.** That list is ordered
  `createdAt desc` and hard-capped at 200 so it never opens an unbounded
  listener, and whether an orphan lands inside that page is currently governed by
  a defect: `createdAt` holds two incompatible formats, free text on legacy rows
  (`"September 3, 2025 2:02pm"`) and ISO everywhere else. Firestore orders
  strings by UTF-8 byte, so every legacy row sorts above every ISO row in DESC,
  and legacy rows sort among themselves alphabetically by month name. Verified
  against prod 2026-08-01. The repair is
  `mytribe/scripts/backfillKinTaleCreatedAtProvenance.ts`: an imported row's
  `createdAt` becomes the ORIGINAL creation instant recovered from the previous
  system, the ingest instant keeps `_migratedAt`, and a new `createdAtSource`
  field (`live` / `original` / `import`) says which of the two `createdAt`
  actually is. After it the ordering becomes real, and orphans, sorted by when
  their visits were really written up in 2025 and early 2026, drift off the page
  as new reports accumulate. (An earlier ruling on 2026-08-01 redated imported
  rows to the ingest stamp instead. The operator reversed it on 2026-08-04 and
  that script is deleted.) This callable is one
  bounded, unordered, single-predicate read, correct under both regimes and
  served by Firestore's automatic per-field index; a second predicate, or an
  `orderBy` on another field, would force a composite index. The rest of the
  orphan test runs in memory, the same way `listUninvoicedSessions` filters
  `status` and `invoiceId`.
- `scanned` is the row count read before the in-memory filter, so an empty
  `reports` is distinguishable from a query that matched nothing at all.
- The blank test treats an ABSENT field and an empty string identically, matching
  Android's `KinCareReport.isUntriagedOrphan()` (`data/model/Models.kt`). A
  divergence there would hand the two clients different orphan sets from one
  collection.
- Write side is `triageOrphanReport` (ASSIGN, DUPLICATE, ARCHIVE), which both
  clients share.

### deleteKinTaleReportDraft (#1631, owner only)
- req `{ reportId: string }`, the bare `kin_care_reports` doc id (a slash is
  `invalid-argument`).
- res `{ ok: true, reportId }`.
- Deletes one unsent KinTale draft. Refuses, as `failed-precondition`, the same
  rows `purgeOldDrafts` refuses: a status other than DRAFT, any `sentAt`, and an
  untriaged migration orphan (`isUntriagedOrphan`, shared with the purge). A
  missing doc is `not-found`. Read and deleted in one transaction.
- Media and comments are not cascaded. Audited as
  `KINTALE_REPORT_DRAFT_DELETED`. Not in `AUNTIE_ALLOWED_CALLABLES`
  (destructive). Admin web, Android and the desktop console all call it.

## Generated KinTale drafts (#1563, staff)

`src/admin/kinTaleDrafts.ts`. A `generated_drafts` doc is a KinTale draft
(ruling D-2026-08-04). Admin web, Android and the desktop console all call
these two; none of them writes the send itself.

| Callable | Input | Output | Gate |
|---|---|---|---|
| `publishGeneratedDraft` | `{ draftId, bodyCopy, title?, trainsVoices? }` | `{ ok, reportId, alreadyPublished }` | admin or Auntie |
| `deleteGeneratedDraft` | `{ draftId }` | `{ ok, draftId }` | admin only (destructive) |

- `draftId` is the BARE document id. The admin web list namespaces draft rows
  as `generated_drafts/<id>`; a slash in `draftId` is `invalid-argument`.
- Publish writes `kin_care_reports/{new}` with `status: 'SENT'`,
  `sentAt: <now ISO>`, `sentVia: 'pending'`, `sessionId: ''` and
  `sourceDraftId`, and stamps the draft `status: 'published'`,
  `publishedReportId`, `publishedAt`, `approvedAt`, `approvedBy` and the edited
  `generatedCopy`, in one transaction. `onKinTaleCreate` then announces
  `kintale.published` (behind `householdNotificationsLive`) and the portal
  lists it.
- Idempotent on `publishedReportId`: a repeat call returns the first report's
  id with `alreadyPublished: true` and writes nothing.
- Refusals: `not-found` (no draft), `failed-precondition` (no household on the
  draft, or the household doc is gone), `invalid-argument` (blank body).
- #2911: publish, `sendGeneratedDraft` and `sendHouseholdPush` refuse words
  that hold a note to the office still standing as the generator wrote it
  (`failed-precondition`, `details.code: 'draft_has_office_notes'`; a push
  answers `'push_words_changed'`, which every screen meets by opening the draft
  for approval again). The message quotes the passage. The draft is untouched.
  `lib/officeNotes.ts` is the check.
- Delete refuses a published draft (`failed-precondition`). Both write an
  audit entry: `KINTALE_DRAFT_PUBLISHED`, and for a delete
  `KINTALE_DRAFT_DELETED` (a KinTale, or a draft with no type) or
  `MESSAGE_DRAFT_DELETED` (every other type, #2921). The delete's sentence
  names the kind ("Deleted an email draft").
- #2428: delete also refuses every other draft a household was sent
  (`failed-precondition`, `details.code: 'draft_already_sent'`): an Email or
  Text that is approved or stamped `sentAt`, and a Push whose `pushOutcome` is
  `sent` or `listed`. A held Push and one with no `pushOutcome` are deleted.
  `firestore.rules` refuses a direct delete of the same drafts.
- #2452: an Email or Text whose send got no answer (a claim marked
  `sendUnconfirmedAt`, or one older than 120 seconds) is kept as well, and the
  refusal says the send was not confirmed and never that it was sent
  (`failed-precondition`, `details.code: 'draft_send_unconfirmed'`). One whose
  claim is under 120 seconds old is refused with
  `details.code: 'draft_send_in_flight'`.

## Communicate Email and Text drafts (#2428, owner)

`src/admin/sendGeneratedDraft.ts`, exported from `src/admin/sendExternalMessage.ts`.
Admin web, Android and the desktop console all call it to approve and send an
Email or Text draft; none of them writes the approve or calls
`sendExternalMessage` for a draft any more.

| Callable | Input | Output | Gate |
|---|---|---|---|
| `sendGeneratedDraft` | `{ draftId, kinfolkId, body, subject?, trainsVoices? }` | `{ ok, outcome, channel, recipientRedacted, sentAt }` | admin only |

- `trainsVoices` (#2913, also on `publishGeneratedDraft` and
  `sendHouseholdPush`): `auntie`, `laina` or both, never empty; left out, it is
  Auntie. Read for the owner only. When the message reaches the household,
  the same write keeps `voice_choices/generated_draft__{draftId}` with
  `trainsVoices`, `ownWords` (the sentences in the sent copy that are not in
  `generated_copy`), `actorUid` and `atMs` (#2950). Nothing goes on the draft,
  which an Auntie who made it can read, and no client can read the record.
  The voice reader learns from `ownWords` and from nothing else on a draft. A
  draft sent unedited, an Auntie's send and a send that did not reach the
  household keep no record.
- `outcome` is `sent` (this call sent it) or `already_sent` (it went out
  before; nothing new was sent). `channel` is `email` or `sms`,
  read from the draft's type. `recipientRedacted` and `sentAt` are blank on
  `already_sent` for a draft an older client sent.
- There is no address in the request. The server sends to `email` or
  `phoneNumber` on `kinfolk/{kinfolkId}`, and refuses unless the draft was
  written for that household (`permission-denied`).
- One transaction checks the draft and claims it: `status: 'approved'`,
  `generatedCopy` (the words in `body`), `subject` (Email), `approvedAt`,
  `approvedBy`, `sendClaimedAt`. After the provider takes the message the draft
  is stamped `sentAt`, `sentChannel`, `sentTo` (masked) and
  `sentProviderMessageId`, and `sendClaimedAt` is removed.
- A Text is sent short (#2408, ruling 2026-11-14): the household short line
  (200 characters, cut between whole characters at the end of a word) and
  `More in MyTribe:` with a link to `/notifications?entry=personal-text-{draftId}`.
  The whole message is written to `notifications/personal-text-{draftId}`
  (`key: 'message.reply'`, `householdLine`, `householdTextMessage`) for the
  household's membership-checked sign-in, after the claim and before the text.
  The entry is removed when it is known nothing went out and kept when the
  send got no answer. A household with no MyTribe sign-in, or an entry that
  could not be written, gets the short text with a link to `/notifications`.
  An Email is sent whole and writes no entry. The draft keeps the whole
  message in `generatedCopy` either way.
- Only a draft that is not `approved` and has no `sentAt` is sent. A call for
  a stamped draft, or one approved with no claim on it (an older client sent
  it), answers `already_sent`. While a claim is under 120 seconds old the call
  is `aborted` with `details.code: 'draft_send_in_flight'`.
- When it is known nothing went out (the address is hard-bounced, the provider
  answered no, or the connection was never made) the claim is let go, the
  draft returns to the status it had with `sendFailedAt` set, and the error is
  rethrown. Nothing else lets a claim go.
- When the send got no answer (a timeout or a dropped connection after the
  request left) the claim is kept and the draft is marked `sendUnconfirmedAt`.
  That call, every later call for the draft, and a call that finds a claim
  older than 120 seconds are refused with `failed-precondition`,
  `details.code: 'draft_send_unconfirmed'`. Such a draft is never sent again.
- Refusals: `not-found` (no draft), `permission-denied` (another household's
  draft), `failed-precondition` (not an Email or Text, no address on file, an
  address that cannot be sent to, the household doc is gone),
  `invalid-argument` (blank words, an Email with no subject).
- The send is recorded as `sendExternalMessage` records one:
  `external_messages` and the `EXTERNAL_MESSAGE_SENT` audit entry, whose payload
  also names `draftId` and `kinfolkId`. Like `sendExternalMessage`, it does not
  read `householdNotificationsLive`.
- `firestore.rules` refuses a client update to an Email or Text draft that is
  `approved` or has `sentAt`, so a client that still approves with its own
  write cannot approve, and so cannot send, the same draft twice.

## Notifications inbox (recipient or admin)

The flat top-level `notifications` collection, written only by
`notifications/dispatcher.ts`. No client writes it directly; these six callables
are the whole mutation surface, and all six share one gate: a caller may act on a
notification whose `recipientUid` is their own uid, and an admin (admin claim,
`role === 'admin'`, or the `AUNTIE_OPERATOR_UIDS` staff gate) may act on any.

**A skip is not an error.** A missing doc, a doc with no `recipientUid`, and
another recipient's doc are all skipped without a write and without throwing, and
the count in the response says so. That is what lets a client whose list has gone
partially stale act on everything it legitimately can. It also means a returned
`0` is a real answer the client MUST surface: the React admin reports "Nothing was
archived. The notification may already be gone." rather than reading the resolve
as success. Argument keys are NOT uniform across the family, and the mismatch is
deliberate rather than an oversight, so a mirror that guesses will fail zod: the
read pair takes `notificationId`, the archive family takes `id` / `ids`.

### listMyNotifications (#1316, kinfolk)
- req `{ kinfolkId?: string, limit?: number /* 1..100, default 50 */, before?: number /* previous page's nextBefore, ms */ }`
- res `{ items: NotificationListItem[], unreadCount: number, hasMore: boolean, nextBefore: number | null }`
  where `NotificationListItem = { id, key, category, title, description, actorName,
  actorPhotoUrl, targetType, targetId, visitId: string | null, batchId: string | null,
  createdAt: string | null /* ISO */, readAt: string | null /* ISO, null while unread */,
  detail?: object }`
- GATE: signed in, `refuseAuntie`, `resolveKinfolkAccess`, then `recipientUid ==`
  on the query. Rows are the caller's own, newest first; archived rows
  (`archivedAt` carrying a value) are left out, and so is a row whose
  `data.kinfolkId` names a household other than the resolved tribe, so a kinfolk
  holding two tribes sees each tribe's rows under that tribe.
- **Unread is the ABSENCE of `readAt`** (the read callables stamp it, unread
  deletes it), so `unreadCount` is a capped scan of the newest 100 rows filtered
  in code, the same helper `getMyHome.unreadNotifications` uses. The bell badge
  reads the home field; this callable fires only when the bell is tapped.
- `visitId` / `batchId` come off the row's `data`, because `targetId` is a VISIT
  for per-visit events (`onBookingsWrite`) and a BATCH for whole-request events
  (`kincare.requested`, series approval, a declined request). Clients open the
  visit when `visitId` is set, the request when only `batchId` is, else Schedule.
- `nextBefore` is the oldest RAW row's `createdAt` on the page, not the oldest
  visible one, so a page of all-archived rows still hands back a cursor that moves.
- Needs the composite index `notifications: recipientUid ASC, createdAt DESC`.

### markNotificationRead / markNotificationUnread
- req `{ notificationId: string /* 1..200 */ }`
- res `{ ok: true }`
- Read stamps `readAt` (serverTimestamp); unread clears it with
  `FieldValue.delete()`, so on the wire it is ABSENT rather than blank. Clients
  model it as optional, never as an empty-string sentinel.

### bulkMarkNotificationsRead
- req `{ ids: string[] /* 1..200 entries, each 1..200 chars */ }`
- res `{ ok: true, marked: number }`
- `marked` counts what actually changed, so it is smaller than `ids.length` when
  the selection contained rows that were already read. **A client that sends
  already-read ids therefore gets a partial count back for a batch in which
  nothing went wrong**, which is why the React admin sends only the unread subset
  of its selection and labels the control with that count.
- Audited as `NOTIFICATIONS_BULK_READ`.

### archiveNotification / bulkArchiveNotifications
- req `{ id: string /* 1..200 */ }` and `{ ids: string[] /* 1..200 entries */ }`
- res `{ archived: number }` (0 or 1 for the single form)
- Merge-writes `archivedAt` (serverTimestamp) + `archivedByUid`. **Archiving is
  not deletion**: every field survives and the row is still readable, it simply
  drops out of the client's active feed.
- Audited as `NOTIFICATIONS_ARCHIVE`, including when the count is 0, so a refusal
  leaves evidence rather than silence.

### unarchiveNotification / bulkUnarchiveNotifications
- req `{ id: string /* 1..200 */ }` and `{ ids: string[] /* 1..200 entries */ }`
- res `{ unarchived: number }` (0 or 1 for the single form)
- Merge-writes `archivedAt: null`. **Null, not `FieldValue.delete()`**, for the
  same reason `unarchiveInvoice` does it: Firestore's `== null` matches only
  documents that HAVE the field, so an explicit null is the shape a future
  server-side "active only" predicate could use, while a deleted field is
  unreachable by any predicate. This deliberately diverges from
  `markNotificationUnread` above, whose field has no such predicate in its future.
  Both clients already read null and absent alike (Android's `archivedAt: String?`
  filtered with `isNullOrBlank()`, the React admin's single
  `isNotificationArchived` predicate), so neither needed a change to make a
  restored row reappear.
- `archivedByUid` is NOT cleared. It records who filed the row away, which stays
  true after a restore, and clearing it would erase the only trace on the document
  that an archive ever happened.
- Audited as `NOTIFICATIONS_UNARCHIVE`, a separate event rather than a flag inside
  the archive event's payload: the trail is queried by `event`, and folding the
  two together would make "what was filed away last week" answerable only by
  parsing payloads.
- **Why these exist.** Until 2026-08-01 `archivedAt` could only ever be stamped:
  no callable cleared it and no client listed archived rows, so Archive was a
  one-way door and a misfiled notification was unreachable from every surface.
  The Invoices screen already refuses that shape (`unarchiveInvoice` plus a
  three-state archive facet); a notification should not be the harder thing to
  undo.

- req `{ kinfolkId?: string, limit?: number, before?: number }`
  (`limit` is an integer 1..50, default 12, counted in KinTALES not photos;
  `before` is the previous page's `nextBefore`)
- res `{ photos: PhotoDto[], portraits: PortraitDto[], hasMore: boolean, nextBefore: number | null }`
  where `PhotoDto = { id, url, contentType: string | null, taleId, taleTitle, takenAtMs: number | null }`
  and `PortraitDto = { kinId, kinName, url }`
- GATE: `resolveKinfolkAccess`, then the `kinfolkId ==` predicate on the query.
  This reads the FLAT `kin_care_reports` collection, so unlike a subcollection
  read the path itself scopes nothing; those two together are the whole tenant
  boundary and both are asserted in `test/getMyKinPhotos.test.ts`.
- #399 item 1. Nothing could answer "all of this household's photos" before:
  `getMyKinTaleMedia` resolves the media of ONE tale whose id the caller
  already has.
- TWO SOURCES, and they are different kinds of thing. `photos` is the archive,
  `kin_care_reports.mediaFileIds` resolved through `media_files.storageUrl`
  (the same mapping `mediaDocToThumb` does for the feed's thumbnails).
  `portraits` is the ONE current photo per Kin on
  `families/{kinfolkId}/kin/{kinId}.photoUrl`, overwritten in place by
  `confirmKinPhotoUpload` with no history kept.
- NO PER-KIN FILTER, deliberately. `media_files` carries no reliable per-Kin
  key: `kinId` appears only on legacy and sandbox documents, `taggedKinIds` is
  written by one admin surface only, and `entityType` casing is inconsistent in
  production. A filter this callable could not honour is worse than no filter.
- PAGINATION IS BY TALE. A tale can carry twenty photos or none, so a
  photo-count page would either split a visit across pages or need a second
  cursor inside one. `nextBefore` is the last tale's `sentAtMs`, the same
  cursor `getMyKinTales` uses: strictly older than that instant, and the order
  is by PARSED send date across ISO and migrated free-text rows (see
  getMyKinTales below, #1775).
- `portraits` is populated on the FIRST page only (no `before`), and is empty
  after that: they have no timestamp to sort into the archive by, and repeating
  them under every scroll shows the same faces over and over.
- `sentAt > ''` keeps DRAFTs out, same as `getMyKinTales`: a photo on a tale the
  Auntie has not sent is not the household's to see. A media record that is
  missing or carries no `storageUrl` is simply absent, never a placeholder
  tile, and a file attached to two tales appears once, credited to the more
  recent.
- kinfolk portal only. `mytribe/web/src/screens/Gallery.tsx` is the surface.
## Portal KinTales list (kinfolk)
`src/portal/getMyKinTales.ts`, read through `src/lib/sentKinTales.ts` (shared
with `getMyKinPhotos`). Hand-typed on both clients (`mytribe/web/src/api/types.ts`,
`KinTaleDtos.kt` and `PortalApi.kt`); not in the contracts registry.
- req `{ kinfolkId?: string, before?: number, limit?: number }`. `before` is the
  last tale's `sentAtMs` from the previous page; tales strictly older come
  back. A non-finite or out-of-range `before` is `invalid-argument`. `limit`
  defaults to 20, max 50.
- res `{ tales: KinTale[], hasMore: boolean }`. Each tale has `sentAtMs:
  number | null` and, only when `sentAtMs` is null, `sentAtText?: string`, the
  stored `sentAt` text, so a client shows what was stored.
- ORDER: newest first by parsed send instant. `kin_care_reports.sentAt` holds
  ISO text for tales sent since May 2026 and the migration's free text
  ("September 3, 2025 2:02pm") for the migrated rows. The free text is read as
  America/Chicago wall time. Nothing is written; migrated rows keep their text.
- WHY NOT ONE QUERY: Firestore orders strings by byte, so every letter sorts
  above every digit and `orderBy('sentAt')` put all migrated rows first, by
  month name, with an ISO cursor below all of them. The ISO pager is now
  `sentAt < 'A'`; the free-text rows are a separate read (`sentAt >= 'A'`,
  capped at 500, `portal.kintales.legacyCapReached` is logged if hit) merged in
  by parsed instant.
- PAGE EDGES: a page never ends inside a tie (equal instants), so it may hold a
  row or two more than `limit`. Rows with no readable date sort last and all
  arrive on the page that exhausts the dated rows, with `hasMore: false`;
  clients stop paging when the last tale has no `sentAtMs`, so a tail split
  across pages would be unreachable.
- GATE and tenant scoping unchanged: `resolveKinfolkAccess`, `kinfolkId ==`.
## Card on file (kinfolk, billing access)
The four callables behind the portal's Billing Details "Manage" button
(`src/portal/billing.ts`, issue #399 item 3). Card state has no generated
contract: the registry in `scripts/contracts/registry.ts` publishes the invoice
and booking surfaces, and its header is explicit that adding a line is a
decision to publish. This surface reaches one client tree beyond the React
portal (the portal Android app, which hand-decodes JSON), so it is documented
here and hand-mirrored, like the rest of the account callables.
GATE, all four: the resolved `kinfolkId` must be in the CALLER's own
`clients/{uid}.kinfolkIds`, then `requireBillingActor` (billing access: the
PRIMARY, or a SECONDARY granted `billing_full`; D-2026-09-28-BILLING-ACCESS-PAYS,
PRIMARY-only before #1036). The card is the caller's own, on their own
`clients/{uid}`, so a secondary's card is not the primary's. Deliberately NOT
`resolveKinfolkAccess`: that resolver grants staff a cross-tenant resolution by
design, and every write here lands on `clients/{uid}` — the caller's own doc — so
an operator who stepped into a household would attach a card to their own
account under the household's name. `getMyAccount` already reports that state as
`impersonated: true`; this is its server-side half.
- req `{ kinfolkId?: string }`
- res `{ hasPaymentMethod: boolean, card: { brand, last4, expMonth, expYear } | null, updatedAtMs: number | null }`
- Reads the mirror on `clients/{uid}`; touches Stripe not at all.
- `card` is null both when there is no card AND when one exists whose display
  fields are incomplete. `hasPaymentMethod` is the separate flag that tells the
  two apart, so no client renders "Visa •••• undefined".
- req `{ kinfolkId?: string, successUrl: string /* url */, cancelUrl: string /* url */ }`
- res `{ checkoutUrl: string, sessionId: string }`
- Stripe Checkout in `mode: 'setup'`: collects a card, charges nothing. NOT the
  Stripe Billing Portal, which needs a portal configuration created in the
  Stripe dashboard that nothing in this repo can create or verify.
- Creates the `stripeCustomerId` on `clients/{uid}` lazily, on first use.
- Session metadata carries `purpose: 'save-card'`, `uid`, `familyId`,
  `kinfolkId`. `stripeWebhook` reads `purpose` in a branch that sits AHEAD of
  its metadata gate, because a setup session has no `invoiceId`.
- req `{ kinfolkId?: string }`
- res `{ hasPaymentMethod, card, updatedAtMs, changed: boolean }`
- Lists the customer's cards at Stripe, newest first, and mirrors the head onto
  `clients/{uid}`. Clears the mirror when Stripe holds none.
- THE PRIMARY COMPLETION PATH, not the webhook: the React portal calls it when
  the browser returns to `?billing=saved`, and the Android app calls it from
  "Refresh card" (that client leaves for an external browser and gets no return
  trip). The webhook branch is the backstop for a closed tab.
- Idempotent. A household with no `stripeCustomerId` gets its stored state back
  and Stripe is never called.
- req `{ kinfolkId?: string }`
- res `{ ok: true, alreadyEmpty: boolean }`
- `paymentMethods.detach` then clears the mirror. Removes an INSTRUMENT: no
  invoice, charge, or ledger row is touched, and unpaid invoices stay exactly
  as they were.
- Stripe's `resource_missing` is tolerated (already detached elsewhere) and the
  mirror is still cleared; any other Stripe fault throws `unavailable` and the
  mirror is left alone, so the screen never shows a card that is gone or hides
  one that is not.

### saveMyStaffProfile
- req `{ displayName: string, firstName: string, lastName: string, phone: string,
  title: string, bio: string }`. All six are required and the object is strict:
  any other key (a uid, `photoUrl`, `email`, `dashboardWidgets`) is refused with
  `invalid-argument`, never ignored.
- res `{ ok: true, profile: { ...the six fields as stored, trimmed }, changed: string[] }`
- Merge-writes the six fields plus `updatedAt` (ISO string) to
  `users/{uid}` on the CALLER's own document (`req.auth.uid`).
- Limits after trimming: `displayName` 1 to 120, `firstName` and `lastName` 80,
  `phone` 40, `title` 120, `bio` 2,000. A value past its limit, or a blank
  display name, is refused with a sentence written for the person saving.
- Staff only. The owner may call it; an Auntie is admitted by
  `lib/auntieAccess.ts`. `firestore.rules` refuses an Auntie every client write
  to `users/{uid}`, so this is her only save path. Admin web calls it for an
  Auntie; the owner's Account page keeps its direct write.
- Writes one `PROFILE_UPDATED` Activity Log line naming the changed fields
  (never their values). A save that changes nothing writes nothing.
### saveDashboardLayout
- req `{ tokens: string[] /* each `^[a-zA-Z]+:(compact|wide)$`, max 30 */ }`
- res `{ ok: true, tokens: string[] }` (echoes what was stored, so the client
  reconciles its optimistic order against the server instead of assuming)
- Merge-writes `users/{uid}.dashboardWidgets` plus
  `dashboardWidgetsUpdatedAt`, on the CALLER's own document (`req.auth.uid`);
  a uid in the payload is ignored.
- `users/{uid}` is client-writable for an admin (`firestore.rules`:
  `allow read, write: if isAuntie()`), so this callable is not an access gate.
  It exists for two other reasons: the rule validates nothing, and the existing
  clients write the WHOLE user document (android's `saveUserProfile` is a full
  `set`, which is why `HomeViewModel` re-reads the profile before every layout
  save so theme and nav prefs are not clobbered). The `{ merge: true }`
  field-scoped write here removes that hazard.
- The KEY half of a token is matched loosely (`[a-zA-Z]+`) on purpose: clients
  ship on different cadences, and every client already drops keys it does not
  recognize when parsing. The SIZE half is closed, because all three renderers
  branch on exactly `compact` and `wide`. Frozen in
  `test/callableContract.test.ts`.
- Reads need no callable. `users/{uid}` is already admin-readable, so
  `auntieos-admin/src/api/dashboardLayout.ts` reads the field directly, the same
  access `src/api/account.ts` uses for the rest of that document. Android reads
  it through `AuntieRepository.observeUserProfile`.
- Mirrors: `auntieos-admin/src/lib/dashboardLayout.ts` (the token model, React),
  `android .../ui/home/DashboardLayout.kt`, and the superseded
  `web/composeApp/.../screens/home/DashboardLayout.kt`. One field, three
  parsers, so a layout arranged on any surface opens arranged on the others.

## Branding (admin-gated)

### confirmBrandAssetUpload
- req `{ kind: 'businessLogo' | 'portalLogo', secureUrl: string /* url, <=2000 */ | null }`
- res `{ kind, logoUrl: string, logoRemovedAt: string }`
- `secureUrl: null` is the REMOVE action, on the same callable. One callable
  rather than a `removeBrandAsset` sibling because set and clear write the same
  two fields on the same doc under the same gate, and a second callable would be
  a second place for the "what does cleared mean" rule to drift.
- **There is deliberately no matching signer.** AuntieOS's already-deployed
  `/api/cloudinary/sign-upload` (`web/functions/index.js`) is what mints the
  signature, and BOTH admin clients already call it with entityType `BUSINESS`
  and entityId `business_settings` to upload the logo today. Adding a MyTribe
  signer for the same upload is the exact shape of the `signCloudinaryUpload`
  collision recorded at the top of `src/index.ts`. See `src/lib/brandAsset.ts`.
- Writes are field-scoped and merged: `businessLogo` sets top-level `logoUrl` +
  `logoRemovedAt`; `portalLogo` sets `mytribePortal.logoUrl` +
  `mytribePortal.logoRemovedAt` as a NESTED map, so a logo change can never blank
  the portal's theme, banner, home layout or chat config.
- `invalid-argument` when `secureUrl` is not provably ours:
  `assertCloudinaryUrlInFolder` requires https, host `res.cloudinary.com`, our
  cloud name, an `/image/upload/` asset, and the signed folder
  `tribetails/business/business_settings`. This is the only check between a
  client-supplied string and the CLIENT-FACING portal header, which is why the
  admin never writes `logoUrl` directly even though `firestore.rules` would let
  it (`business_settings` is `allow write: if isAuntie()`).
- `logoRemovedAt` exists so a CLEARED logo stays distinguishable from one that
  was NEVER SET. Both are `logoUrl === ''`; without the stamp an operator who
  presses Remove sees the identical empty panel a fresh install shows and cannot
  tell the removal landed. Mirrored in `auntieos-admin/src/api/settings.ts` and
  rendered by `logoStateLabel` (`src/lib/settingsFormat.ts`).
- **The Cloudinary asset is NOT deleted**, only the reference. These functions
  hold no Cloudinary delete credential, a mistaken removal would otherwise be
  unrecoverable, and the URL may still be live in an already-sent email. The
  admin's copy says so rather than implying a deletion that does not happen.
- A removal never touches Cloudinary config, so a clear still works when signing
  is misconfigured. Otherwise a bad logo could be stranded on the portal with no
  way to take it down.
- Reads need no callable. `getMyHome` already returns `businessLogoUrl` (which is
  `mytribePortal.logoUrl`) and the whole `portal` config to the kinfolk portal on
  every Home and Account load; the portal was simply discarding it. Limits are
  duplicated in `auntieos-admin/src/lib/brandAssetFile.ts` (5 MB, PNG/JPEG/WebP,
  48px..4000px) and enforced there BEFORE upload; SVG is refused on both sides.
- req `{ channel: 'email'|'sms', to: string, subject?: string /* required on email */, body: string, transactional?: boolean /* default false */, mirrorToChannel?: boolean /* default false, sms only */ }`
- res `{ ok: true, channel: 'email'|'sms', providerMessageId: string, recipientRedacted: string, mirrored: boolean, mirrorSkippedReason: 'not_requested'|'no_existing_thread'|'write_failed'|null }`
Mirrored by `auntieos-admin/src/api/externalSend.ts` and android's
`AuntieRepository.sendExternalMessage` / `decodeExternalSendResult`.
- `unavailable` on a provider failure (#1524). The message is
  `<Twilio|smtp2go> send failed (HTTP <status>, code <code>): <provider text>`
  when the error carries a status or code, else `<provider> send failed: <text>`;
  `details` is `{ channel, recipientRedacted, providerStatus?, providerCode? }`.
  The recipient is masked out of the provider's text. The shape is what
  `auntieos-admin/scripts/e2e-real/classify-run.mjs` reads off the logged line
  to tell a vendor 5xx from a refused request (D3-e); clients branch on `code`
  and may show the message, never parse it. See `src/lib/providerFailure.ts`.
- `mirrorToChannel` asks the server to ALSO record the send in `sms_messages`
  with `direction: 'outbound'`, so an Inbox Channels thread reads as a
  conversation rather than one-sided. Without it the reply lives only in
  `external_messages` and never appears in that list.
- **It is a request, not an instruction.** The server refuses unless the number
  ALREADY has a row in `sms_messages`, and the reason is a privacy posture, not a
  performance one: every other thing this callable writes stores the recipient
  REDACTED (`activity_log` via `writeAuditEntry`, and the `external_messages`
  record itself), while an `sms_messages` row stores `counterpartNumber` in the
  CLEAR. Mirroring into an existing thread adds no contact the collection did not
  already hold, put there by the person texting in through the
  signature-verified Twilio webhook. Mirroring to a new number would not. Full
  reasoning in `src/lib/smsChannelMirror.ts`.
- A caller therefore CANNOT smuggle a plaintext one-off contact into
  `sms_messages` by passing the flag. `ExternalSendPanel` (web) and
  `CommunicateViewModel` (android) send one-off texts to people who are not
  kinfolk and deliberately do not pass it at all.
- `invalid-argument` on `mirrorToChannel: true` with `channel: 'email'`. Refused
  rather than ignored: `emails` is a different collection with a different
  schema, and silently dropping the flag would let the operator's banner claim a
  row that was never written.
- **A mirror failure NEVER fails the call.** The provider send already happened,
  and reporting a failure to an operator who has already sent a text is how the
  same text gets sent twice. The mirror is attempted after the send and reported
  through `mirrored` / `mirrorSkippedReason`, which both clients render honestly.
- Clients branch on `mirrorSkippedReason` codes, never on message text. Absent
  `mirrored` (an older deployed function) reads as `false` in both mirrors, so a
  version skew understates rather than lies.
- The mirror row is keyed by the Twilio message SID, exactly as
  `twilioInboundSms` keys its own, so a retried send upserts one row instead of
  duplicating the reply in the operator's thread. Its schema is field-for-field
  the inbound one, because the Inbox readers, android's `observeSmsMessages` and
  `reconcile_comms.py` all parse that single shape.
- `reconcileStatus` is `'skipped'` when the row inherited a kinfolk link from the
  thread (already linked, so an LLM pass would re-derive a copied fact) and
  `'pending'` when it did not, so an unlinked reply still reaches the dossier by
  the same phone match every inbound row gets.
- Needs the composite index `sms_messages(counterpartNumber ASC, timestamp DESC)`
  added in `mytribe/firestore.indexes.json`. Without it deployed, the existing
  thread lookup fails and every mirror reports `write_failed` while the texts
  still send.

## Marketing blasts (admin-gated)

Scheduled campaigns to kinfolk, as against `broadcastMessage`, which sends now.
Two hand-built clients mirror these shapes: the React admin
(`auntieos-admin/src/api/marketingBlasts.ts`) and AuntieOS Android
(`android/.../ui/marketing/MarketingBlast.kt`). `scheduleMarketingBlast`'s
request is frozen by recursive signature in `test/callableContract.test.ts`.

The audience is ONE shape across this whole codebase: `audienceCriteria.ts`'s
`CriteriaSchema`, already shared by `broadcastMessage` and `saveAudienceSegment`.
A blast adds a third path, an explicit `audienceUids` list, which is the shape
the callable originally took.

### scheduleMarketingBlast (shape changed 2026-09-12)
- req `{ key: 'newsletter.announcement'|'survey.event'|'marketing.optin', fireAtMs: number /* epoch ms, not >60s in the past */, segmentId?: string | criteria?: Criteria | audienceUids?: string[] /* EXACTLY ONE */, data: Record<string, unknown>, title?: string, idempotencyKey?: string /* blast_<millis>_<suffix> */ }`
- res `{ ok: true, blastId: string, key: string, matched: number, noLinkedAccount: number, dispatched: number, suppressed: number, failed: number, deduped: boolean, pending: boolean }`
- **`idempotencyKey` (#814, 2026-09-12).** One key per SUBMISSION, held across
  every attempt at it, and it becomes the `marketingBlasts/{id}` document id.
  The row is written before the fan-out (see below), so it is also the
  idempotency record: a second attempt claims the same id, loses the `create()`,
  and is answered from the stored row with `deduped: true` instead of queueing a
  second set of scheduled notifications. `pending` is true while the first
  attempt's fan-out is still running, and the counts are then a snapshot rather
  than a total. A different caller's key is refused `already-exists` rather than
  handed somebody else's campaign. Optional: a payload without one behaves
  exactly as it did before. Both clients that adopt it also opt into ONE retry
  on a transport failure (`call(..., { idempotent: true })` / the Android
  choke point), which is only safe because of this key.
- The fan-out stays inside the callable, at `timeoutSeconds: 540` (raised from
  the 60s default in #814, matching `broadcastMessage`). A client that gives up
  at 20 seconds does not stop the container, so the budget that matters is this
  one. The row carries `fanoutState: 'running' | 'complete'`; a row still saying
  'running' after the invocation ended is a fan-out that was killed part-way,
  which is a different fact from a blast that queued nothing.
- **The shape change.** It used to take ONLY `audienceUids`, which is why nothing
  ever called it: a screen would have had to enumerate up to 5000 auth uids
  client-side, and no client can read the `kinfolk` collection's uid column that
  way. `segmentId` / `criteria` are resolved server-side by
  `admin/marketingAudience.ts` against the same `CriteriaSchema` a broadcast uses.
  Exactly one of the three; two is refused rather than resolved by handler
  precedence, and zero is refused rather than defaulted to everyone.
- `data` is the MERGE CONTEXT for the operator's own template for `key`
  (`emailTemplates/{key}`, authored in Template Bank), not the message copy. The
  three marketing catalog rows declare no fixed merge tokens, so the field is a
  free-form record on purpose.
- Each recipient still passes the marketing opt-in gate inside
  `enqueueNotification`: a household that never opted in resolves to every
  channel off and is counted in `suppressed`, never silently dropped. `failed`
  is kept separate from `suppressed` because they are different facts.
- `failed-precondition` `no_recipients` when the audience resolves to no linked
  account, and `audience_too_large` past 5000 resolved recipients.
- The `marketingBlasts/{id}` row is written BEFORE the fan-out, and its id rides
  on every scheduled copy as `data.blastId`. That is the whole mechanism behind
  cancel; writing the row afterwards (as it used to) left every queued copy
  anonymous and uncancellable.

### previewMarketingBlastAudience (net-new 2026-09-12)
- req `{ key: <same enum>, segmentId?: string | criteria?: Criteria | audienceUids?: string[] /* EXACTLY ONE */ }`
- res `{ ok: true, description: string, matched: number, noLinkedAccount: number, suppressedByPrefs: number, reachable: number }`
- Writes nothing. Deliberately does NOT throw on an empty audience the way
  scheduling does: "this reaches nobody" is the most useful thing a preview can
  say, and it can only say it by returning.
- `suppressedByPrefs` runs the dispatcher's OWN `resolveChannels` per recipient,
  so the number is a prediction of the send rather than an estimate of it.
- Four counted facts, none derived from another by subtraction, so a screen
  rendering them is never showing arithmetic dressed as data.

### previewMarketingBlastCopy (net-new 2026-11-05, #1587)
- req `{ key: <same enum>, data?: Record<string, unknown> }`
- res `{ ok: true, subject: string, text: string, html: string | null, usedFallback: boolean, fields: Array<{ name: string, source: 'automatic'|'provided'|'missing' }> }`
- Writes nothing and takes no audience. Renders the campaign's `emailTemplates/{key}`
  with the same `renderEmailParts` the sender uses, against `data` plus the business
  tokens the pipeline fills itself, so the preview cannot disagree with the inbox.
- `fields` names every merge field the template uses. `automatic` is filled by the
  pipeline for every send, `provided` has a non-blank value in `data`, `missing` is
  named by the template and supplied by nothing (a send would render it blank).
- A template document that does not exist is not an error: the sender falls back to
  generic wording, and so does this, with `usedFallback: true`.
### listMarketingBlasts (net-new 2026-09-12)
- req `{ limit?: number /* 1-200, default 100 */ }`
- res `{ ok: true, blasts: Array<{ id, key, title, fireAtMs, status: 'scheduled'|'sent'|'cancelled', audienceDescription, matched, noLinkedAccount, dispatched, suppressed, failed, cancelledAtMs: number|null, createdAtMs }> }`
- `status` is DERIVED on read from `fireAtMs` vs now and `cancelledAt`, never
  stored: a stored status would be wrong from the moment the 5-minute sweep
  fired, and nothing runs afterwards to correct it.
- `matched` falls back to a pre-change row's `audienceCount`, so a blast written
  before this change reports a real number instead of a confident zero.
- There is deliberately no open rate and no in-flight "sending" count. Nothing in
  this codebase records an email open, and a blast is promoted by a cron, so
  neither number exists to return.

### cancelMarketingBlast (net-new 2026-09-12)
- req `{ blastId: string }`
- res `{ ok: true, blastId: string, cancelled: number /* queued notifications deleted */ }`
- Deletes every pending `scheduledNotifications` doc carrying
  `data.blastId == blastId`, in batches of 400 (a 5000-recipient blast is far
  past Firestore's 500-write limit), then stamps `cancelledAt`.
- Equality on a nested field is served by Firestore's automatic single-field
  index. `mytribe/firestore.indexes.json` has no `fieldOverrides` entry for
  `scheduledNotifications`, so no index change is needed; adding an exemption on
  that collection's `data` field later would break this query.
- `failed-precondition` `already_fired` when the fire time has passed. Refused
  loudly rather than stamping a row "cancelled" over mail that already went out.
  `already_cancelled` on a second attempt.

- `previewVisitNotification` req `{ familyId?: string, key?: 'kintale.published'|'kincare.booking.cancel'|'kincare.changed'|'kincare.note.auntie'|'kincare.booking.confirm', sessionId?: string }`.
  Without `key` the answer is unchanged (`{ ok, willNotify, reason }`). With
  `key` it adds `name` and `channels`, from the dispatcher's own dry run
  (`previewHouseholdCopy`). With `sessionId` and a cancel or move key it also
  runs that visit's checks (a booking record to address, a move only of a
  confirmed visit), so the confirm cannot promise what the send will not do.
- `transitionBookingStatus` res gains `notice?: HouseholdNoticeDto` on a CANCEL
  that changed something; the cancel sends the household notice itself.
- `addBookingNote` res gains `notice?: HouseholdNoticeDto` on a staff note. The
  staff note notice (`kincare.note.auntie`) goes to the office only, so it reads
  `{ told: false, reason: 'not_a_household_notice' }`.
- `createKinCareSession` req gains `notifyHousehold?: boolean` (absent means no
  send; ignored for a visit recorded as completed); res gains
  `notice?: HouseholdNoticeDto` (`not_requested` when not sent). The send is
  `kincare.booking.confirm` with the request approval's payload, so the office
  also gets its copy, as on an approval.
- `dispatchVisitNotification` res gains `notice: HouseholdNoticeDto`.
- A KinTale sent by a direct Firestore write (`sentVia: 'pending'`) has its
  outcome recorded by `onKinTaleUpdate` at `visit_step_notices/kintale__{reportId}`
  (`{ kind: 'kintale', reportId, notified, reason, notice, recordedAt }`).
