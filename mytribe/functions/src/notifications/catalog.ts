import type { Category, Channel, NotificationDef } from './types';

/**
 * Notification catalog, single source of truth.
 *
 * Adding a new notification:
 * 1. Pick a unique dotted key under an appropriate namespace.
 * 2. Add a row below; pick `audience`, `audiences` (stream taxonomy: kinfolk /
 *    business / staff; at least one, never business AND staff), `category`,
 *    `allowedChannels`, `required`, `kinfolkFacing`, `alwaysEnabled`,
 *    `deliveryMode`, `recipientResolver`, and `templates`.
 * 3. Seed template docs in Firestore: `emailTemplates/{templates.email}`,
 *    `smsTemplates/{templates.sms}`, `pushTemplates/{templates.push}`.
 *
 * Mode quick-reference:
 *   trigger   , fire immediately on enqueue. Default.
 *   debounced , collapse rapid changes; emit once inactive (debounceMs).
 *   batched   , append items; scheduler emits digest every batchWindowMs.
 *   scheduled , fire at explicit fireAt timestamp (caller-provided).
 *
 * Required vs alwaysEnabled — READ THIS BEFORE WORDING ANY UI (#451):
 *   required.email = true       → email is on unless the OPERATOR turns the
 *                                 channel off in the gate. A recipient's own
 *                                 pref cannot turn it off; the operator's can
 *                                 (resolveChannels step 2 beats step 3).
 *   alwaysEnabled = true        → ADVISORY ONLY. Nothing enforces it. Ruling #7
 *                                 (2026-06-08, warn-but-allow-off) deliberately
 *                                 removed enforcement, and resolveChannels has
 *                                 no alwaysEnabled check at all, so the operator
 *                                 can silence any of these rows and it will then
 *                                 genuinely stop sending to everyone.
 *   lockedOnStreams.kinfolk     → ENFORCED (operator ruling on #2382, 2026-11-20:
 *                                 payment, invoice, KinTale and booking
 *                                 confirmations are required on and cannot be
 *                                 disabled). On the kinfolk stream the operator
 *                                 cannot turn the notification or its email off:
 *                                 the save refuses it and `resolveChannels` /
 *                                 `notificationDisabledFor` ignore a stored off
 *                                 (see `withConfirmationLock` in prefs.ts). Text
 *                                 and push stay gateable, and the household still
 *                                 chooses them. The household launch switch
 *                                 (`householdNotificationsLive`) still holds these
 *                                 until launch; this lock is about settings only.
 *                                 The lock also makes email required on that
 *                                 stream alone (`requiredOnStream`), so the
 *                                 household cannot turn it off either, while an
 *                                 owner copy of the same row keeps her own prefs.
 *   kinfolkFacing = false       → hidden from kinfolk prefs UI (still sent).
 *
 * So no surface may caption alwaysEnabled or required.email "Always on" or
 * "Required" full stop. The settled words are "Meant to stay on" for
 * alwaysEnabled, "Required for Kinfolk" for a lockedOnStreams.kinfolk row on
 * the owner's gate, and, on a recipient's own screen, "Set by your business" /
 * "Set by Tribe Tails Pet Care" for a channel that recipient cannot change.
 *
 * The five lockedOnStreams.kinfolk rows: `invoice.new` (invoice),
 * `invoice.receipt` and `invoice.payment.applied` (payment), `kintale.published`
 * (KinTale) and `kincare.booking.confirm` (booking). notificationCatalog.test.ts
 * pins exactly this set.
 */

const DEBOUNCE_30_MIN = 30 * 60 * 1000;
const BATCH_5_MIN = 5 * 60 * 1000;

const CATALOG_LIST: NotificationDef[] = [
  // ─────────────────────────────────────────────────────────
  // VISIT (KinCare lifecycle)
  // ─────────────────────────────────────────────────────────
  {
    key: 'kincare.booking.confirm',
    label: 'KinCare booking confirmed',
    audience: 'both',
    audiences: { kinfolk: true, business: true },
    category: 'visit',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: true,
    alwaysEnabledStreams: { kinfolk: true },
    lockedOnStreams: { kinfolk: true },
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    secondaryResolver: 'businessAdmins',
    templates: { email: 'kincare.booking.confirm', sms: 'kincare.booking.confirm', push: 'kincare.booking.confirm' },
    description: 'KinCare booking confirmed.',
    householdTitle: 'Your booking is confirmed',
    householdDescription: 'Names the Kin and the day and time, or how many KinCare sessions there are and when they start.',
  },
  {
    key: 'kincare.booking.cancel',
    label: 'KinCare booking cancelled',
    audience: 'both',
    audiences: { kinfolk: true, business: true },
    category: 'visit',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: true,
    alwaysEnabledStreams: { kinfolk: true },
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    secondaryResolver: 'businessAdmins',
    templates: { email: 'kincare.booking.cancel', sms: 'kincare.booking.cancel', push: 'kincare.booking.cancel' },
    description: 'KinCare booking cancelled.',
    householdTitle: 'A booking of yours was cancelled',
    householdDescription: 'Names the Kin and the day and time of the KinCare session that is off.',
  },
  {
    key: 'kincare.auntie.on_my_way',
    label: 'Your Auntie is on the way',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'visit',
    allowedChannels: ['email', 'sms', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    templates: { email: 'kincare.auntie.on_my_way', sms: 'kincare.auntie.on_my_way', push: 'kincare.auntie.on_my_way' },
    description: 'Auntie en route to KinCare (optional ETA).',
    householdTitle: 'Your Auntie is on the way',
    householdDescription: 'When your Auntie is on the way to your home, with an arrival estimate when there is one.',
  },
  {
    key: 'kincare.auntie.arrived',
    label: 'Your Auntie has arrived',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'visit',
    allowedChannels: ['email', 'sms', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    templates: { email: 'kincare.auntie.arrived', sms: 'kincare.auntie.arrived', push: 'kincare.auntie.arrived' },
    description: 'Auntie arrived at KinCare.',
    householdTitle: 'Your Auntie has arrived',
    householdDescription: 'When your Auntie arrives for a KinCare session.',
  },
  {
    key: 'kincare.auntie.departed',
    label: 'Your Auntie has departed',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'visit',
    allowedChannels: ['email', 'sms', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    templates: { email: 'kincare.auntie.departed', sms: 'kincare.auntie.departed', push: 'kincare.auntie.departed' },
    description: 'Auntie departed KinCare.',
    householdTitle: 'Your Auntie has left',
    householdDescription: 'When your Auntie finishes and leaves your home.',
  },
  // NOTE (2026-07-24): `kincare.report.sent` used to live here, a second row
  // for the same real-world moment as `kintale.published`. It is now an alias
  // (see NOTIFICATION_KEY_ALIASES below), not a catalog row.
  {
    key: 'kincare.unavailable',
    label: 'KinCare marked unavailable',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'visit',
    allowedChannels: ['email', 'sms', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    templates: { email: 'kincare.unavailable', sms: 'kincare.unavailable', push: 'kincare.unavailable' },
    description: 'KinCare marked unavailable (typically blocked home access).',
    householdTitle: "A KinCare session can't go ahead",
    householdDescription: "When a KinCare session can't go ahead, for example when your Auntie can't get into your home.",
  },
  {
    key: 'kincare.requested',
    label: 'Kinfolk requested a KinCare visit',
    audience: 'business',
    audiences: { business: true },
    category: 'visit',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: false,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: { email: 'kincare.requested', sms: 'kincare.requested', push: 'kincare.requested' },
    description: 'Kinfolk requested a KinCare visit.',
  },
  {
    // Run-4 #13 audit: in BOTH bucket lists ("updates/deletes/requests changes to KinCare").
    key: 'kincare.changed',
    label: 'KinCare updated or change requested',
    audience: 'both',
    audiences: { kinfolk: true, business: true },
    category: 'visit',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: true,
    alwaysEnabledStreams: { kinfolk: true },
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    // Run-4 #13: in BOTH buckets -> also notify the kinfolk their KinCare changed.
    // onBookingsWrite passes recipientUid (the kinfolk account uid); a missing uid
    // resolves to [] (tryResolve catches), so business-only still works.
    secondaryResolver: 'kinfolkAcct',
    templates: { email: 'kincare.changed', sms: 'kincare.changed', push: 'kincare.changed' },
    description: 'Kinfolk/Auntie updated, deleted, or requested changes to KinCare.',
    householdTitle: 'A KinCare session on your schedule changed',
    householdDescription: 'When a KinCare session on your schedule is changed, deleted, or has a change requested.',
  },
  {
    key: 'kincare.note.kinfolk',
    label: 'Kinfolk added a note to a KinCare',
    audience: 'business',
    audiences: { staff: true },
    category: 'visit',
    allowedChannels: ['email', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: { email: 'kincare.note.kinfolk', push: 'kincare.note.kinfolk' },
    description: 'Kinfolk added a note to the note box Kinfolk can see on a KinCare.',
  },
  {
    // Vendor-parity (2026-07-02): the office hears when a kinfolk asks to cancel
    // a visit. NOT a status change; requestBookingCancellation stamps
    // cancelRequestedAt on the kinCares doc and onBookingsWrite fires this.
    key: 'kincare.cancel.requested',
    label: 'Kinfolk requested a cancellation',
    audience: 'business',
    audiences: { business: true },
    category: 'visit',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: false,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: { email: 'kincare.cancel.requested', sms: 'kincare.cancel.requested', push: 'kincare.cancel.requested' },
    description: 'A Kinfolk asked to cancel a KinCare visit.',
  },
  {
    // #438: the office ruled on that ask and the visit is STAYING. The accept
    // half needs no key of its own -- accepting sets the visit to cancelled and
    // `kincare.booking.cancel` above already reaches the household -- but a
    // decline changes no status, so this is the only way the answer the portal
    // promised ever arrives. Fired by onBookingsWrite when
    // `cancelRequestStatus` goes pending -> declined.
    key: 'kincare.cancel.declined',
    label: 'Your cancellation request was declined',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'visit',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    templates: {
      email: 'kincare.cancel.declined',
      sms: 'kincare.cancel.declined',
      push: 'kincare.cancel.declined',
    },
    description: 'A KinCare session the household asked to cancel is kept on the schedule.',
    householdTitle: 'Your cancellation request was declined',
    householdDescription: 'When {business} keeps a KinCare session you asked to cancel.',
  },
  {
    // #533: the answer to a booking request the office turned down. NOT
    // `kincare.booking.cancel`: those visits were never confirmed, so nothing
    // came off the household's schedule and "your visit was cancelled" would
    // describe an event that never happened. Dispatched ONCE for the whole
    // envelope by admin/manageBookingSeries, on the #532 grain.
    key: 'kincare.request.declined',
    label: 'Your care request was declined',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'visit',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    templates: {
      email: 'kincare.request.declined',
      sms: 'kincare.request.declined',
      push: 'kincare.request.declined',
    },
    description: 'A care request the household asked for could not be taken.',
    householdTitle: 'Your care request was declined',
    householdDescription: "When {business} can't take a KinCare session you requested.",
  },
  {
    // #399 item 2: the office hears when a kinfolk proposes a new time for a
    // visit. NOT a status change and NOT a move; requestBookingReschedule
    // stamps rescheduleRequestedAt on the kinCares doc and onBookingsWrite
    // fires this. The visit only moves when an operator accepts, through
    // admin/resolveBookingRescheduleRequest, and the household hears about
    // THAT through the existing kincare.changed key.
    key: 'kincare.reschedule.requested',
    label: 'Kinfolk proposed a new KinCare time',
    audience: 'business',
    audiences: { business: true },
    category: 'visit',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: false,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: {
      email: 'kincare.reschedule.requested',
      sms: 'kincare.reschedule.requested',
      push: 'kincare.reschedule.requested',
    },
    description: 'A Kinfolk asked to move a KinCare visit to a different time.',
  },
  {
    // Vendor-parity (2026-07-02): the office hears when an Auntie writes a visit
    // note. Mirrors kincare.note.kinfolk but for staff-authored notes; emitted by
    // the same onBookingNoteCreate trigger.
    // #2277: the owner writes these notes too, so neither line says an Auntie
    // did. The notice names its writer ({{actorName}}, the row's actor) and is
    // never sent to her.
    key: 'kincare.note.auntie',
    label: 'Note added to a KinCare',
    audience: 'business',
    audiences: { business: true },
    category: 'visit',
    allowedChannels: ['email', 'sms', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: { email: 'kincare.note.auntie', sms: 'kincare.note.auntie', push: 'kincare.note.auntie' },
    description: 'The office or an Auntie added a note to a KinCare visit.',
  },

  // ─────────────────────────────────────────────────────────
  // KINTALE
  // ─────────────────────────────────────────────────────────
  {
    // 2026-07-24: absorbed the old `kincare.report.sent` row. A KinTale IS the
    // visit report, so the household had two switches for one thing.
    key: 'kintale.published',
    label: 'KinTale published',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'kintale',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: false,
    lockedOnStreams: { kinfolk: true },
    kinfolkFacing: true,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    templates: { email: 'kintale.published', sms: 'kintale.published', push: 'kintale.published' },
    description: 'Your Auntie published a KinTale, the written recap of a KinCare visit.',
    householdTitle: 'Your KinTale is ready',
    householdDescription: 'When your Auntie posts the KinTale from a KinCare session.',
  },
  {
    // Run-4 #13 audit: in BOTH bucket lists ("Comment is added to a KinTale").
    key: 'kintale.comment.added',
    label: 'New comment on a KinTale (comment box)',
    audience: 'both',
    audiences: { kinfolk: true, staff: true },
    category: 'kintale',
    allowedChannels: ['email', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'batched',
    batchKey: 'kintale-comments',
    batchWindowMs: BATCH_5_MIN,
    recipientResolver: 'kinfolkAcct',
    // Run-4 #13: in BOTH buckets -> also notify the business of the new comment.
    secondaryResolver: 'businessAdmins',
    templates: { email: 'kintale.comment.added', push: 'kintale.comment.added' },
    description:
      'Someone posted in the comment box under a KinTale. Collected into one message every 5 minutes.',
    householdTitle: 'New comment on your KinTale',
    householdDescription: 'When someone comments on one of your KinTales. New comments arrive together in one message.',
  },
  {
    // The trigger is onKinTaleUpdate: an ALREADY-SENT KinTale gains more body
    // text or more photos. That is the KinTale itself, not the comment box.
    key: 'kintale.note.added',
    label: 'Auntie added to a KinTale after sending',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'kintale',
    allowedChannels: ['email', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    templates: { email: 'kintale.note.added', push: 'kintale.note.added' },
    description:
      'Your Auntie added more words or more photos to a KinTale you already received.',
    householdTitle: 'Your Auntie added to a KinTale',
    householdDescription: 'When your Auntie adds more words or photos to a KinTale you already received.',
  },
  // ─────────────────────────────────────────────────────────
  // INVOICE / QUOTE / PAYMENT
  // ─────────────────────────────────────────────────────────
  {
    key: 'invoice.new',
    label: 'New invoice or quote issued',
    audience: 'both',
    audiences: { kinfolk: true, business: true },
    category: 'invoice',
    allowedChannels: ['email', 'push'],
    required: { email: true },
    alwaysEnabled: true,
    alwaysEnabledStreams: { kinfolk: true },
    lockedOnStreams: { kinfolk: true },
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    secondaryResolver: 'businessAdmins',
    templates: { email: 'invoice.new', push: 'invoice.new' },
    description: 'New invoice/quote issued.',
    householdTitle: 'You have a new invoice or quote',
    householdDescription: 'Shows the number, the amount and, for an invoice, the day it is due.',
  },
  {
    key: 'invoice.updated',
    label: 'Invoice or quote updated',
    audience: 'both',
    audiences: { kinfolk: true, business: true },
    category: 'invoice',
    allowedChannels: ['email', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    secondaryResolver: 'businessAdmins',
    templates: { email: 'invoice.updated', push: 'invoice.updated' },
    description: 'Invoice/quote updated.',
    householdTitle: 'Your invoice or quote changed',
    householdDescription: 'Names which one changed by its number, so you can open the new version.',
  },
  {
    key: 'invoice.receipt',
    label: 'Receipt issued for an invoice',
    audience: 'kinfolk',
    audiences: { kinfolk: true, business: true },
    category: 'invoice',
    allowedChannels: ['email', 'push'],
    required: { email: true },
    alwaysEnabled: true,
    alwaysEnabledStreams: { kinfolk: true },
    lockedOnStreams: { kinfolk: true },
    kinfolkFacing: true,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    secondaryResolver: 'businessAdmins',
    templates: { email: 'invoice.receipt', push: 'invoice.receipt' },
    description: 'Receipt issued for an invoice.',
    householdTitle: 'Your receipt for a paid invoice',
    householdDescription: 'Sent once a payment is recorded, with the invoice number.',
  },
  {
    key: 'invoice.reminder',
    label: 'Invoice payment reminder',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'invoice',
    allowedChannels: ['email', 'sms', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'scheduled',
    recipientResolver: 'kinfolkAcct',
    templates: { email: 'invoice.reminder', sms: 'invoice.reminder', push: 'invoice.reminder' },
    description: 'Invoice payment reminder.',
    householdTitle: 'Reminder to pay your invoice',
    householdDescription: 'A reminder before an invoice of yours is due.',
  },
  {
    // #871: ONE SENDER. `invoiceOverdueCron` (scheduled/invoiceRemindersCron.ts)
    // is the only code that sends this, once per invoice, and only for a bill
    // `invoiceStateOf` reads as `open` whose due day is before the business's
    // today (lib/invoiceChase.ts). `onInvoicesWrite` no longer sends it.
    key: 'invoice.overdue',
    label: 'Invoice overdue notice',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'invoice',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: true,
    kinfolkFacing: false,
    deliveryMode: 'scheduled',
    recipientResolver: 'kinfolkAcct',
    templates: { email: 'invoice.overdue', sms: 'invoice.overdue', push: 'invoice.overdue' },
    description: 'Invoice overdue notice.',
    householdTitle: 'Your invoice is overdue',
    householdDescription: 'When an invoice of yours is past its due date.',
  },
  {
    key: 'invoice.charge.failed',
    label: 'Invoice charge or payment failed',
    audience: 'both',
    audiences: { kinfolk: true, business: true },
    category: 'invoice',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: true,
    alwaysEnabledStreams: { kinfolk: true },
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    secondaryResolver: 'businessAdmins',
    templates: { email: 'invoice.charge.failed', sms: 'invoice.charge.failed', push: 'invoice.charge.failed' },
    description: 'Invoice charge or payment attempt failed.',
    householdTitle: "Your payment didn't go through",
    householdDescription: "When a payment on your invoice doesn't go through.",
  },
  {
    // Run-4 #13 audit: Kinfolk sees "Payment/credit applied"; Business sees "Invoice Paid".
    //
    // #866: ONE SENDER PER PAYMENT PATH. Each payment gets at most one of these.
    //
    //   Path                                   Pays the invoice with   Sends this notice
    //   -------------------------------------  ----------------------  ---------------------------------
    //   Card (Stripe), full or the remainder   stripeWebhook patch     stripeWebhook, once per payment
    //   Admin: markInvoicePaid, then           markInvoicePaid         recordPayment (household only
    //     recordPayment (React, Android)                                 when Send Confirmation is ticked)
    //   Admin: recordPayment with `apply`      stageApply              recordPayment (household only
    //                                                                    when ticked)
    //   Admin partial (bill stays open)        (not paid)              recordPayment (household only
    //                                                                    when ticked)
    //   Android Payments screen: recordPayment (not paid by it)        recordPayment (household only
    //     without `apply`                                                when ticked; the screen has no
    //                                                                    toggle, so never)
    //   Account credit draw: onInvoiceAutoApply drawAccountCredit,     drawAccountCredit, once, when the
    //     trigger or the runAutoApply callable   stamps                  draw pays the bill off (#884 review)
    //                                            accountCredit:<id>
    //   Any other write that pays the bill     (unstamped)             onInvoicesWrite
    //   updateInvoice lowering the total to    updateInvoice, stamps   nobody (#884): no money moved; the
    //     what was already paid                  updateInvoice:<uuid>    audit (`settledByEdit`) is the record
    //
    // #884: onInvoicesWrite sends only when the write moves the invoice from
    // `open` into `paid`, both read by invoiceStateOf. Never on create, never for
    // a $0 invoice, a quote, a draft, a credit or a redeemed credit.
    //
    // WHO GETS A COPY (operator ruling on #866, as on main). Every enqueue writes
    // the office copy (`businessAdmins`) beside any household copy (`kinfolkAcct`).
    //   - Card and account credit: household and office, once per payment.
    //   - Admin, ticked, household has a portal account: household and office,
    //     full or partial. The office copy is the same "Payment received" template
    //     the household gets, not an "Invoice Paid" message.
    //   - Admin, unticked, paying the invoice off (#1973): the office, and the
    //     household on their notifications list only, nothing emailed, texted or
    //     pushed (`listOnlyFor`). The record form says "the household is only
    //     notified once it is paid off", and #866 had made that untrue.
    //   - Admin, no portal account: the office alone, and only when this payment
    //     paid the invoice off. In the two-step flow recordPayment learns that by claiming the
    //     `markInvoicePaid:<id>` owner stamp (`paymentAppliedNoticeClaim`) in its
    //     own transaction, where `<id>` is the `settledByInvoicePaymentId` both
    //     admin clients pass from step 1. No id, or another id, never claims.
    //   - An unticked partial, or a payment that paid nothing off: nobody.
    //
    // Card, markInvoicePaid, recordPayment's apply and the account credit draw
    // stamp `paymentAppliedNoticeOwner` in the write that pays the invoice, and so
    // does updateInvoice when an edit settles it (#884, an owner that sends
    // nothing). `onInvoicesWrite` stays silent for a write that changed the stamp.
    // The rule and its reasons: lib/paymentAppliedOwner.ts.
    //
    // A CRASH AFTER THE COMMIT.
    //   - stripeWebhook, for `invoice.payment.applied` and `invoice.charge.failed`
    //     alike, writes `followupTracked` with the event record, then stamps
    //     `auditWrittenAt` and `noticeSentAt` on `stripeEvents/{id}`, answering
    //     500 until both are done. A retry of a TRACKED event finishes what is
    //     missing; an event recorded before this code is never followed up again.
    //     The audit entry has a deterministic id, so it is written at most once.
    //     A notice nobody can receive is final: `noticeSkippedReason`, and 200.
    //   - recordPayment stamps `confirmationEmailSent` and `officeNoticeSentAt` on
    //     its row, and a same-key retry sends whichever copy is due and not
    //     stamped, never an office-only copy that is already stamped.
    key: 'invoice.payment.applied',
    label: 'Payment or credit applied to an invoice',
    audience: 'both',
    audiences: { kinfolk: true, business: true },
    category: 'invoice',
    allowedChannels: ['email', 'push'],
    // Email is required for the household copy only, through the lock
    // (`requiredOnStream`). Not a flat `required.email`: that would force the
    // owner's own copy on too, over her own receive preferences (#2382 review).
    required: {},
    alwaysEnabled: false,
    lockedOnStreams: { kinfolk: true },
    kinfolkFacing: true,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    // Run-4 #13: in BOTH buckets -> "Invoice Paid" also notifies the business.
    secondaryResolver: 'businessAdmins',
    templates: { email: 'invoice.payment.applied', push: 'invoice.payment.applied' },
    description: 'Payment or credit applied to an invoice.',
    householdTitle: 'Payment applied to your invoice',
    householdDescription: 'Names the invoice a payment or account credit went to.',
  },
  {
    // A chargeback: the cardholder's bank pulled a settled card payment back.
    // BUSINESS-ONLY, and that is the deliberate part. The household is not
    // told, for two reasons: they already know (their own bank did it on their
    // instruction), and every honest thing this system could say to them
    // depends on a decision the operator has not made yet — the invoice keeps
    // reading paid on purpose (see `billing/stripeDispute.ts`), so a household
    // message would either contradict their own invoice or imply a debt the
    // operator may never assert. One key covers open AND close, because the
    // operator wants both halves of the same money event and would not
    // sensibly silence one while keeping the other.
    key: 'invoice.payment.disputed',
    label: 'Card payment disputed (chargeback)',
    audience: 'business',
    audiences: { business: true },
    category: 'invoice',
    allowedChannels: ['email', 'push'],
    required: { email: true },
    // Not silenceable: this is the only push notification the operator gets for
    // money leaving the account, and disputes carry a response deadline.
    alwaysEnabled: true,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: { email: 'invoice.payment.disputed', push: 'invoice.payment.disputed' },
    description: 'A card payment was disputed with the cardholder’s bank, or that dispute closed.',
  },
  {
    // A card charge landed on an invoice that was not owed it: already paid, or
    // paid on a checkout opened before an earlier payment (operator ruling
    // 2026-09-27, docket Q5). The webhook records it as an UNAPPLIED payment
    // and does nothing else with the money; the admin decides what it becomes
    // (account credit only when the admin enters an amount, #988; never a
    // refund). BUSINESS-ONLY for the dispute key's reason: every honest thing
    // to tell the household depends on that decision.
    key: 'invoice.payment.unapplied',
    label: 'Card payment not applied (held for a decision)',
    audience: 'business',
    audiences: { business: true },
    category: 'invoice',
    allowedChannels: ['email', 'push'],
    required: { email: true },
    // Not silenceable: money is sitting unassigned until somebody decides.
    alwaysEnabled: true,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: { email: 'invoice.payment.unapplied', push: 'invoice.payment.unapplied' },
    // #2345: also an invoice that could not take the payment at all (a draft,
    // a quote, a credit, nothing owed on its total, another household's).
    description:
      'A card payment arrived for an invoice that could not take it (already paid, cancelled, a draft or a quote, a credit) and was held for a decision.',
  },
  {
    key: 'quote.accepted',
    label: 'Kinfolk accepted a quote',
    audience: 'both',
    audiences: { kinfolk: true, business: true },
    category: 'invoice',
    allowedChannels: ['email', 'push'],
    required: { email: true },
    alwaysEnabled: true,
    alwaysEnabledStreams: { kinfolk: true },
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    secondaryResolver: 'businessAdmins',
    templates: { email: 'quote.accepted', push: 'quote.accepted' },
    description: 'Quote accepted confirmation.',
    // Not "You accepted a quote": the household copy goes to the billing
    // recipient, who may be a different member from the one who accepted.
    householdTitle: 'A quote was accepted',
    householdDescription: 'Confirmation that your household accepted a quote.',
  },
  {
    key: 'quote.denied',
    label: 'Kinfolk denied a quote',
    audience: 'business',
    audiences: { business: true },
    category: 'invoice',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: false,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: { email: 'quote.denied', sms: 'quote.denied', push: 'quote.denied' },
    description: 'Kinfolk denied a quote.',
  },

  // ─────────────────────────────────────────────────────────
  // SCHEDULE
  // ─────────────────────────────────────────────────────────
  {
    key: 'kincare.upcoming.reminder',
    label: 'Upcoming KinCare reminder',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'schedule',
    allowedChannels: ['email', 'sms', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'scheduled',
    recipientResolver: 'kinfolkAcct',
    templates: { email: 'kincare.upcoming.reminder', sms: 'kincare.upcoming.reminder', push: 'kincare.upcoming.reminder' },
    description: 'Upcoming KinCare reminder (default 24-48 hours before).',
    householdTitle: 'Reminder before your KinCare session',
    householdDescription: 'A reminder before each KinCare session on your schedule.',
  },
  {
    key: 'schedule.upcoming.digest',
    label: 'Daily schedule digest',
    audience: 'business',
    audiences: { staff: true },
    category: 'schedule',
    allowedChannels: ['email', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: false,
    deliveryMode: 'scheduled',
    recipientResolver: 'businessAdmins',
    templates: { email: 'schedule.upcoming.digest', push: 'schedule.upcoming.digest' },
    description: 'Upcoming schedule digest for business.',
  },
  {
    // Vendor-parity (2026-07-02): staff assignment notifications. Emitted by
    // onBookingsWrite when a visit's assignedAuntieUid is first set; the resolver
    // reads assignedAuntieUid from the dispatch data.
    key: 'assignment.assigned',
    label: 'A KinCare visit was assigned to you',
    audience: 'business',
    audiences: { staff: true },
    category: 'schedule',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: false,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'auntieAssignedToKincare',
    templates: { email: 'assignment.assigned', sms: 'assignment.assigned', push: 'assignment.assigned' },
    description: 'A KinCare visit was assigned to an Auntie.',
  },
  {
    // Vendor-parity (2026-07-02): fired to the affected Auntie when their assigned
    // visit is reassigned, canceled, or has its details changed.
    key: 'assignment.changed',
    label: 'Your KinCare assignment changed',
    audience: 'business',
    audiences: { staff: true },
    category: 'schedule',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: false,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'auntieAssignedToKincare',
    templates: { email: 'assignment.changed', sms: 'assignment.changed', push: 'assignment.changed' },
    description: 'An assigned KinCare visit was changed, reassigned, or cancelled.',
  },

  // ─────────────────────────────────────────────────────────
  // MESSAGES (inbox)
  // ─────────────────────────────────────────────────────────
  {
    // Vendor-parity (2026-07-02): the office hears when a kinfolk sends a 1:1
    // message from the portal. Emitted by sendKinfolkMessage.
    key: 'message.received',
    label: 'New message from a Kinfolk',
    audience: 'business',
    audiences: { business: true },
    category: 'messages',
    allowedChannels: ['email', 'sms', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: { email: 'message.received', sms: 'message.received', push: 'message.received' },
    description: 'A Kinfolk sent your business a message.',
  },
  {
    // #1874: the other direction of `message.received`, one household at a
    // time. The office answers a household's message from the conversation
    // screen (`replyToConversation`), and the household hears about it on its
    // notifications list and its own channels. Before this row a reply showed
    // on the portal Messages page and nowhere else, so a household that was
    // not looking at that page never knew one had come in.
    //
    // Gated like every household notice: the send gate
    // (`householdNotificationsLive`), the operator's channel switches, and the
    // household's own preferences. One notice per reply (`dedupeKey` is the
    // message id), so two replies a minute apart are two notices.
    key: 'message.reply',
    // The household's notifications list row is `householdTitle` and
    // `householdDescription` (the dispatcher writes those on the household's
    // copy, #2093); the label and description are the operator's matrix row.
    label: 'You have a new message',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'messages',
    allowedChannels: ['email', 'sms', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    templates: { email: 'message.reply', sms: 'message.reply', push: 'message.reply' },
    description: 'A reply to you in Messages.',
    householdTitle: 'New message from {business}',
    householdDescription: 'When {business} writes to you in Messages.',
  },
  {
    // The other direction of `message.received`: the office writes one message
    // and sends it to a whole audience segment (admin/broadcastMessage.ts,
    // Communicate step 6).
    //
    // WHY THIS ROW EXISTS (#386). broadcastMessage does its own fan-out (it
    // never calls `enqueueNotification`, because there is no template for
    // ad-hoc operator-authored copy), but it stamps this key on the
    // `notifications/{id}` inbox doc it writes, and it now resolves each
    // recipient's channels through `resolveChannels` like every other send. A
    // key with no catalog row cannot be gated by the operator and cannot be
    // silenced by a household, which is exactly the bug. The templates below
    // are therefore never looked up; they exist because every row carries a
    // full set (see normalizeAllChannels).
    //
    // NOT marketing-class ON PURPOSE. A broadcast is the operational channel
    // (closures, weather, schedule changes), and `marketingCategory` is an
    // opt-IN gate that `resolveChannels` puts beyond the operator's reach.
    // Real campaigns have their own path: scheduleMarketingBlast over
    // newsletter.announcement / survey.event / marketing.optin. Broadcast keeps
    // the opt-OUT compliance it already ships: `message_suppressions` on email
    // and SMS, plus the shared unsubscribe footer on every broadcast email.
    key: 'broadcast.message',
    label: 'Announcements from the office',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'messages',
    allowedChannels: ['email', 'sms', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    templates: { email: 'broadcast.message', sms: 'broadcast.message', push: 'broadcast.message' },
    description: 'One-off announcements the office sends to a group of households.',
    householdTitle: 'Announcements from {business}',
    householdDescription: 'Announcements {business} sends to many households at once.',
  },

  // ─────────────────────────────────────────────────────────
  // HOME (pets / profile / home access)
  // ─────────────────────────────────────────────────────────
  {
    key: 'pets.updated',
    label: 'Kin updated or added',
    audience: 'both',
    audiences: { kinfolk: true, staff: true },
    category: 'home',
    allowedChannels: ['email', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'debounced',
    debounceMs: DEBOUNCE_30_MIN,
    debounceStrategy: 'snapshot',
    recipientResolver: 'businessAdmins',
    secondaryResolver: 'kinfolkAcct',
    templates: { email: 'pets.updated', push: 'pets.updated' },
    description: 'Kinfolk or an Auntie added a Kin or changed one.',
    householdTitle: 'Your Kin were updated',
    householdDescription: 'Names the Kin whose profile was added or edited.',
  },
  {
    key: 'profile.updated',
    label: 'Profile updated',
    audience: 'both',
    audiences: { kinfolk: true, staff: true },
    category: 'home',
    allowedChannels: ['email', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'debounced',
    debounceMs: DEBOUNCE_30_MIN,
    debounceStrategy: 'snapshot',
    recipientResolver: 'businessAdmins',
    secondaryResolver: 'kinfolkAcct',
    templates: { email: 'profile.updated', push: 'profile.updated' },
    description: 'Kinfolk/Auntie updated Profile (30-min inactive debounce).',
    householdTitle: 'Your profile was updated',
    householdDescription: 'Lets you know your household details were edited, so you can check them.',
  },

  // ─────────────────────────────────────────────────────────
  // ACCOUNT / AUTH SECURITY
  // ─────────────────────────────────────────────────────────
  {
    key: 'account.welcome.kinfolk',
    label: 'Welcome to MyTribe',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'account',
    allowedChannels: ['email'],
    required: { email: true },
    alwaysEnabled: true,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'specificUid',
    templates: { email: 'account.welcome.kinfolk' },
    description: 'Welcome email to Kinfolk on account creation (invite redemption).',
    householdTitle: 'Welcome to MyTribe',
    householdDescription: 'The welcome message you get when your MyTribe account is created.',
  },
  // `account.welcome.business` used to sit here, between the kinfolk welcome and
  // the invite-expired row. It is retired: see RETIRED_NOTIFICATION_KEYS below.
  {
    // Run-4: "Kinfolk's MyTribe Invite Expired" (Business bucket). Emitted by the
    // expireStaleInvites cron when a pending invite passes its expiresAt.
    key: 'invite.expired',
    label: 'A MyTribe invite expired',
    audience: 'business',
    audiences: { business: true },
    category: 'account',
    allowedChannels: ['email'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: { email: 'invite.expired' },
    description: "A Kinfolk's MyTribe invite expired before they accepted it.",
  },
  {
    key: 'auth.password.reset',
    label: 'Password reset link',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'account',
    allowedChannels: ['email'],
    required: { email: true },
    alwaysEnabled: true,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'specificUid',
    templates: { email: 'auth.password.reset' },
    // #905: sent by the reset trigger itself, never through the dispatcher, so
    // no household switch or business override can stop a reset.
    external: true,
    description: 'The link you ask for when you reset your password.',
    householdTitle: 'Your password reset link',
    householdDescription: 'Sent only when a reset is asked for, with a link to choose a new password.',
  },
  {
    // The household's copy only. Business admins get
    // `security.failedLogin.attempts.operator` below (#877). This row used to
    // fan out to them through `secondaryResolver: 'businessAdmins'` with the
    // household's own template, so an operator read a warning about "your
    // Tribe Tails account" that named no household.
    key: 'auth.failedLogin.attempts',
    label: 'Repeated failed login attempts',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'account',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: true,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'specificUid',
    templates: { email: 'auth.failedLogin.attempts', sms: 'auth.failedLogin.attempts', push: 'auth.failedLogin.attempts' },
    description: 'Repeated failed login attempts detected (5 in 10 min).',
    householdTitle: 'Repeated failed sign-ins',
    householdDescription: 'A warning when there are repeated failed sign-in attempts on your account.',
  },
  {
    // The household's copy only. Business admins get
    // `security.account.locked.operator` below (#869): this row's `specificUid`
    // resolver tags every recipient `clients`, so an operator sent THIS key had
    // their prefs read from a clients doc they do not have and got the
    // household's "I've locked your account" template.
    key: 'auth.account.locked',
    label: 'Account locked after failed logins',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'account',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: true,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'specificUid',
    templates: { email: 'auth.account.locked', sms: 'auth.account.locked', push: 'auth.account.locked' },
    description: 'Account locked after 10 failed login attempts in 20 min.',
    householdTitle: 'Your account was locked',
    householdDescription: 'When your account is locked after too many failed sign-in attempts.',
  },

  // ─────────────────────────────────────────────────────────
  // SECURITY
  // ─────────────────────────────────────────────────────────
  {
    // #869: the operator's copy of a kinfolk lockout. Resolved through the
    // business admin roster (lib/businessAdmins.ts), so recipients are STAFF and
    // their prefs, email, phone and push tokens come from staff/. Fired by
    // auth/loginSecurity.ts with a dedupeKey naming the household and the lock
    // start, so two lockouts inside the #832 window stay two alerts.
    key: 'security.account.locked.operator',
    label: 'Kinfolk account locked after failed logins',
    audience: 'business',
    audiences: { business: true },
    category: 'security',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true, push: true },
    alwaysEnabled: true,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: {
      email: 'security.account.locked.operator',
      sms: 'security.account.locked.operator',
      push: 'security.account.locked.operator',
    },
    description:
      'A Kinfolk account locked after 10 failed sign-in attempts in 20 minutes. It clears after 30 minutes or on a password reset.',
  },
  {
    // #877: the operator's copy of the 5-failure warning, shaped like the lock
    // alert above. Resolved through the business admin roster, so recipients
    // are STAFF. Fired by auth/loginSecurity.ts with a dedupeKey naming the
    // household and the saved burst start, so a retry of one burst is refused
    // and a later burst sends.
    key: 'security.failedLogin.attempts.operator',
    label: 'Repeated failed sign-ins on a Kinfolk account',
    audience: 'business',
    audiences: { business: true },
    category: 'security',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true, push: true },
    alwaysEnabled: true,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: {
      email: 'security.failedLogin.attempts.operator',
      sms: 'security.failedLogin.attempts.operator',
      push: 'security.failedLogin.attempts.operator',
    },
    description:
      'A Kinfolk account had 5 failed sign-in attempts in 10 minutes. It is not locked yet; it locks at 10 in 20 minutes.',
  },
  {
    // #891: the operator's signal that an account's failed-login reports stopped
    // counting. recordFailedLogin takes 15 reports per email per 24 hours; slow
    // reports can spend that without warning, and then nothing warns or locks
    // for a day. Fired by auth/loginSecurity.ts on the refusal, once per account
    // per exhaustion (dedupeKey names the account and the saved exhaustion).
    key: 'security.failedLogin.budgetExhausted.operator',
    label: 'Sign-in protection paused on a Kinfolk account',
    audience: 'business',
    audiences: { business: true },
    category: 'security',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true, push: true },
    alwaysEnabled: true,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: {
      email: 'security.failedLogin.budgetExhausted.operator',
      sms: 'security.failedLogin.budgetExhausted.operator',
      push: 'security.failedLogin.budgetExhausted.operator',
    },
    description:
      'A Kinfolk account used its 15 failed sign-in reports for the day. For 24 hours more failures neither warn nor lock.',
  },
  {
    // #891: one alert when LOCK_SPIKE_ACCOUNTS (3) distinct kinfolk accounts
    // lock inside LOCK_SPIKE_WINDOW_MS (30 minutes). Each lock still sends
    // security.account.locked.operator; this is the pattern across them. Fired
    // by auth/loginSecurity.ts with a dedupeKey naming the saved spike start.
    key: 'security.account.locked.spike.operator',
    label: 'Several Kinfolk accounts locked at once',
    audience: 'business',
    audiences: { business: true },
    category: 'security',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true, push: true },
    alwaysEnabled: true,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: {
      email: 'security.account.locked.spike.operator',
      sms: 'security.account.locked.spike.operator',
      push: 'security.account.locked.spike.operator',
    },
    description: '3 or more Kinfolk accounts locked within 30 minutes.',
  },
  {
    key: 'security.breach_attempt.kinfolk',
    label: 'Unsolicited password reset attempt',
    audience: 'business',
    audiences: { business: true },
    category: 'security',
    allowedChannels: ['email', 'push'],
    required: { email: true, push: true },
    alwaysEnabled: true,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: {
      email: 'security.breach_attempt.kinfolk',
      push: 'security.breach_attempt.kinfolk',
    },
    // Fired by /account/secure-reset; also files a securityIncidents audit doc and
    // lands in the in-app inbox via the dispatcher write to notifications/.
    description:
      "Someone tried to reset a Kinfolk's password without asking. A security incident record is filed automatically.",
  },
  {
    // #892 review: the same secure-reset flow, when the account holds the admin
    // claim. Staff land on the portal's email action page too, and an alert
    // labelled "Kinfolk email" would misname whose account it was.
    key: 'security.breach_attempt.staff',
    label: 'Unsolicited password reset attempt on a staff account',
    audience: 'business',
    audiences: { business: true },
    category: 'security',
    allowedChannels: ['email', 'push'],
    required: { email: true, push: true },
    alwaysEnabled: true,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: {
      email: 'security.breach_attempt.staff',
      push: 'security.breach_attempt.staff',
    },
    description:
      'A staff account flagged a password reset it did not ask for and set a new password. A security incident record is filed automatically.',
  },

  // ─────────────────────────────────────────────────────────
  // RATINGS / PET STATE
  // ─────────────────────────────────────────────────────────
  {
    key: 'rating.submitted.bad',
    label: 'Kinfolk left a low rating (1-3 stars)',
    audience: 'business',
    audiences: { business: true },
    category: 'ratings',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: false,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: { email: 'rating.submitted.bad', sms: 'rating.submitted.bad', push: 'rating.submitted.bad' },
    description: 'Kinfolk submitted a low rating (1-3 stars).',
  },
  {
    key: 'rating.submitted.good',
    label: 'Kinfolk left a positive rating (4-5 stars)',
    audience: 'business',
    audiences: { business: true },
    category: 'ratings',
    allowedChannels: ['email', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: { email: 'rating.submitted.good', push: 'rating.submitted.good' },
    description: 'Kinfolk submitted a positive rating (4-5 stars).',
  },
  {
    key: 'pet.marked.inactive',
    label: 'Kinfolk marked a Kin as inactive',
    audience: 'business',
    audiences: { business: true },
    // #1944: a Kin's record, so it files under Home and Kin. It said 'ratings',
    // and the Ratings chip listed it although no rating is involved.
    category: 'home',
    allowedChannels: ['email', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: { email: 'pet.marked.inactive', push: 'pet.marked.inactive' },
    description: 'Kinfolk marked a Kin as inactive.',
  },
  {
    // #1408: a household asked the office to remove a Kin that has history
    // (portal/kinWrites.ts requestKinRemoval). Nothing changes until the office
    // archives it or declines, so this is how the ask reaches anyone.
    key: 'kin.removal.requested',
    label: 'Kinfolk asked to remove a Kin',
    audience: 'business',
    audiences: { business: true },
    category: 'home',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: false,
    kinfolkFacing: false,
    deliveryMode: 'trigger',
    recipientResolver: 'businessAdmins',
    templates: { email: 'kin.removal.requested', sms: 'kin.removal.requested', push: 'kin.removal.requested' },
    description: 'A household asked to remove a Kin that has KinCare sessions, KinTales, photos or records on file.',
  },
  {
    // #1408: the office archived the Kin the household asked to remove
    // (admin/kinRemovalRequests.ts). Every visit, invoice and KinTale is kept.
    key: 'kin.removal.archived',
    label: 'Your Kin removal request was done',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'home',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    templates: { email: 'kin.removal.archived', sms: 'kin.removal.archived', push: 'kin.removal.archived' },
    description: 'The office archived a Kin the household asked to remove.',
    householdTitle: 'A Kin you asked to remove was removed',
    householdDescription: 'When {business} removes a Kin you asked to have taken off your profile.',
  },
  {
    // #1408: the office kept the Kin the household asked to remove. A decline
    // changes nothing on the Kin, so this is the only way the answer arrives.
    key: 'kin.removal.declined',
    label: 'Your Kin removal request was declined',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'home',
    allowedChannels: ['email', 'sms', 'push'],
    required: { email: true },
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'trigger',
    recipientResolver: 'kinfolkAcct',
    templates: { email: 'kin.removal.declined', sms: 'kin.removal.declined', push: 'kin.removal.declined' },
    description: 'The office declined to remove a Kin the household asked to remove.',
    householdTitle: 'Your Kin removal request was declined',
    householdDescription: 'When {business} keeps a Kin you asked to have removed.',
  },

  // ─────────────────────────────────────────────────────────
  // MARKETING
  // ─────────────────────────────────────────────────────────
  {
    key: 'newsletter.announcement',
    label: 'Newsletters and announcements',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'marketing',
    allowedChannels: ['email', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'scheduled',
    recipientResolver: 'specificUid',
    templates: { email: 'newsletter.announcement', push: 'newsletter.announcement' },
    marketingCategory: 'newsletter',
    description: 'Newsletters & announcements.',
    householdTitle: 'News and announcements',
    householdDescription: 'From {business}. Off until you opt in.',
  },
  {
    key: 'survey.event',
    label: 'Surveys and community events',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'marketing',
    allowedChannels: ['email', 'push'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'scheduled',
    recipientResolver: 'specificUid',
    templates: { email: 'survey.event', push: 'survey.event' },
    marketingCategory: 'survey',
    description: 'Surveys & community events.',
    householdTitle: 'Surveys and community events',
    householdDescription: 'Surveys and community event invitations, if you opt in.',
  },
  {
    key: 'marketing.optin',
    label: 'General marketing updates',
    audience: 'kinfolk',
    audiences: { kinfolk: true },
    category: 'marketing',
    allowedChannels: ['email'],
    required: {},
    alwaysEnabled: false,
    kinfolkFacing: true,
    deliveryMode: 'scheduled',
    recipientResolver: 'specificUid',
    templates: { email: 'marketing.optin' },
    marketingCategory: 'marketing',
    description: 'General marketing opt-in (must include unsubscribe footer).',
    householdTitle: 'Offers and updates',
    householdDescription: 'General updates and offers from {business}, if you opt in.',
  },
];

const ALL_CHANNELS: Channel[] = ['email', 'sms', 'push'];

/**
 * New model (2026-06-25): the Business Settings per-notification matrix is the GATE.
 * Every notification exposes all three channels (Email/SMS/Push); the operator
 * enables/disables/locks each channel, and users (admin + kinfolk) choose, in their
 * own settings, which enabled channels they actually receive. So no catalog entry may
 * pre-restrict its channels: we force allowedChannels to all three, and fill a template
 * id for every channel (default = the key; a per-entry custom id still wins) so any
 * channel the operator enables can resolve a template and deliver.
 */
function normalizeAllChannels(def: NotificationDef): NotificationDef {
  const templates: Partial<Record<Channel, string>> = { ...def.templates };
  for (const ch of ALL_CHANNELS) {
    if (!templates[ch]) templates[ch] = def.key;
  }
  return { ...def, allowedChannels: [...ALL_CHANNELS], templates };
}

export const NOTIFICATION_CATALOG: Readonly<Record<string, NotificationDef>> = Object.freeze(
  Object.fromEntries(CATALOG_LIST.map((def) => [def.key, normalizeAllChannels(def)])),
);

/**
 * Whether [def] renders always-on/required for [stream]'s copy. `alwaysEnabledStreams`
 * scopes the legacy flat `alwaysEnabled` to specific streams (e.g. a booking confirm
 * stays required for the kinfolk while the owner may silence their own copy); absent,
 * `alwaysEnabled` applies to every stream the key serves.
 */
export function alwaysEnabledForStream(
  def: NotificationDef,
  stream: 'kinfolk' | 'business' | 'staff',
): boolean {
  if (!def.alwaysEnabled) return false;
  if (!def.alwaysEnabledStreams) return true;
  return def.alwaysEnabledStreams[stream] === true;
}

/**
 * Whether [def]'s copy on [stream] is locked on (ruling on #2382, 2026-11-20):
 * no setting turns the notification or its email off for that stream. Unlike
 * `alwaysEnabledForStream` this is enforced, in `withConfirmationLock`
 * (prefs.ts) and in `saveBusinessNotificationOverride`.
 */
export function lockedOnForStream(
  def: NotificationDef,
  stream: 'kinfolk' | 'business' | 'staff',
): boolean {
  return def.lockedOnStreams?.[stream] === true;
}

/**
 * Whether [channel] is required for [stream]'s copy of [def]: the catalog's
 * `required` (every stream), or email on a stream the confirmation lock covers
 * (#2382). The lock's email requirement is scoped to that stream, so a locked
 * row that also serves the owner leaves her own copy to her own preferences.
 * `resolveChannels` and the household catalog read this, never `required` alone.
 */
export function requiredOnStream(
  def: NotificationDef,
  channel: Channel,
  stream: 'kinfolk' | 'business' | 'staff',
): boolean {
  return def.required[channel] === true || (channel === 'email' && lockedOnForStream(def, stream));
}

/**
 * A retired key that now resolves to a canonical catalog row.
 *
 * Aliases are how a catalog row gets merged into another WITHOUT stranding the
 * preferences and business overrides already stored against the old key. The
 * old key keeps working everywhere a key is accepted (dispatch, template
 * resolution, stored prefs, stored overrides); it just no longer appears in the
 * catalog, so the settings UI shows one switch instead of two.
 *
 * Deleting an alias entry is a data-loss event: every kinfolk and operator who
 * set a preference under that key silently reverts to defaults. Aliases stay.
 */
export interface NotificationKeyAlias {
  /** The catalog row this legacy key now resolves to. */
  canonical: string;
  /**
   * The category the legacy row used to sit in. Preference resolution falls
   * back to it, so a household that muted the whole legacy category row does
   * not silently start receiving the merged notification.
   */
  legacyCategory: Category;
}

/**
 * 2026-07-24: `kincare.report.sent` and `kintale.published` were two switches
 * for one event. A KinTale IS the visit report:
 *   - `kincare.report.sent` was dispatched by the `dispatchVisitNotification`
 *     callable (event `report_sent`) when an Auntie taps Send on a KinTale.
 *   - `kintale.published` is dispatched by the `onKinTaleCreate` trigger on the
 *     same `kin_care_reports` document.
 * Both told the same household the same thing, and both linked to the same
 * KinTale. `kintale.published` is the canonical key; the old one is an alias.
 */
export const NOTIFICATION_KEY_ALIASES: Readonly<Record<string, NotificationKeyAlias>> =
  Object.freeze({
    'kincare.report.sent': { canonical: 'kintale.published', legacyCategory: 'visit' },
  });

/**
 * A key that was withdrawn outright, with nothing taking its place.
 *
 * This is the OTHER way a catalog row ends, and it is not an alias. An alias
 * says "that notification is still sent, under a different name"; a retirement
 * says "that notification is not sent any more, by anyone". There is no
 * canonical key to point at, so putting one of these in
 * NOTIFICATION_KEY_ALIASES would be a lie with teeth: `canonicalNotificationKey`
 * would redirect it, and every preference and business override stored under
 * the retired key would silently start governing some unrelated notification.
 *
 * What an entry here buys is the one thing the alias list also buys, and the
 * only one that still applies: an admin who reaches for the key they remember
 * gets told it was retired on purpose, instead of "unknown key", which reads
 * like a typo they should correct rather than a decision someone made.
 */
export interface RetiredNotificationKey {
  /** ISO date the row came out of the catalog. */
  retiredOn: string;
  /** Why, in the words an admin should hear when they ask for the key. */
  reason: string;
}

/**
 * 2026-08-18: `account.welcome.business` told the office that an invited
 * kinfolk had finished setting up their MyTribe account. It was emitted from
 * `membership/acceptInvite.ts` and `admin/setKinfolkClaim.ts`.
 *
 * The operator deleted its template during the 2026-08-17 admin walk and then
 * ruled on it directly: "that was my doing I did not need that type of
 * notification. I should be able to delete templates without being yelled at."
 *
 * So the row is gone rather than left to throw. Nothing enqueues the key, no
 * seed recreates its template, and it is no longer a live catalog key, which
 * means `deleteTemplate` has nothing left to warn about if a document under
 * that name ever reappears.
 */
export const RETIRED_NOTIFICATION_KEYS: Readonly<Record<string, RetiredNotificationKey>> =
  Object.freeze({
    'account.welcome.business': {
      retiredOn: '2026-08-18',
      reason:
        'The office no longer wants to be told when an invited Kinfolk finishes ' +
        'account setup. Retired at the operator’s request; nothing replaces it.',
    },
  });

/** True when [key] was a catalog row that has since been withdrawn outright. */
export function isRetiredNotificationKey(key: string): boolean {
  return Object.prototype.hasOwnProperty.call(RETIRED_NOTIFICATION_KEYS, key);
}

/** The canonical key for [key]; returns [key] unchanged when it is not an alias. */
export function canonicalNotificationKey(key: string): string {
  return NOTIFICATION_KEY_ALIASES[key]?.canonical ?? key;
}

/** Every retired key that resolves to [canonicalKey], in declaration order. */
export function legacyKeysFor(canonicalKey: string): string[] {
  return Object.entries(NOTIFICATION_KEY_ALIASES)
    .filter(([, alias]) => alias.canonical === canonicalKey)
    .map(([key]) => key);
}

/** The categories the retired keys for [canonicalKey] used to live under. */
export function legacyCategoriesFor(canonicalKey: string): Category[] {
  return Object.values(NOTIFICATION_KEY_ALIASES)
    .filter((alias) => alias.canonical === canonicalKey)
    .map((alias) => alias.legacyCategory);
}

/**
 * Resolves a key (canonical OR alias) to its catalog row. Throws on anything
 * else, naming the key exactly as the caller passed it, so a typo stays loud.
 */
export function getNotificationDef(key: string): NotificationDef {
  const def = NOTIFICATION_CATALOG[canonicalNotificationKey(key)];
  if (!def) throw new Error(`notificationCatalog: unknown key '${key}'`);
  return def;
}

export function listNotificationKeys(): string[] {
  return Object.keys(NOTIFICATION_CATALOG);
}
