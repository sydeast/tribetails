import { DIRECT_SEND_KEYS } from './catalogKeys';
import type { NotificationDef, RecipientResolver } from './types';

/**
 * WHO a notification reaches, WHAT fires it, and WHAT the emitter puts in the
 * merge bag — the three facts that existed only in source code until #396.
 *
 * The operator's complaint was not that these facts were wrong. It was that
 * they were unreadable: "I am blind to what could be sent out to users. Meaning
 * we could be leaking info to the wrong ppl, but I have no idea because I dont
 * know the triggers and messages." Every answer below was already true of the
 * running system; none of it was on a screen.
 *
 * WHY THIS FILE AND NOT A FIELD ON THE CATALOG. Two of the three facts are not
 * the catalog's to hold. `recipientResolver` already lives there and is merely
 * projected (see `whoReceives`). But nothing in `catalog.ts` knows which
 * emitter calls `enqueueNotification` for a key, and nothing knows what that
 * call site puts in `data` — those are properties of the CALLER, and a catalog
 * row cannot be the source of truth for code it has never heard of. Recording
 * them here keeps the catalog a description of the message and this file a
 * description of the wiring.
 *
 * WHAT KEEPS IT HONEST. `test/notificationProvenance.test.ts`, modelled on the
 * TEMPLATE_FIELDS / seeds drift guard, checks all five directions:
 *   1. every catalog key is either emitted or explicitly listed in NEVER_FIRES,
 *      and never both;
 *   2. every `source` names a file that exists and contains that key literally;
 *   3. the set of files calling `enqueueNotification` is exactly the set of
 *      files named here, so a new emitter cannot land undocumented;
 *   4. the same, for `sendFromTemplate` and UNGATED_SENDS;
 *   5. nothing here still describes a key from RETIRED_NOTIFICATION_KEYS, so
 *      withdrawing a notification tells you to come and delete its paragraph
 *      instead of leaving you to work that out from a set difference.
 * Rule 3 is the one that matters: it fails the build for the next person who
 * adds an emitter and forgets this file, which is the only way a hand-authored
 * map stays true.
 *
 * Paths are relative to `mytribe/functions/`, which is what the drift guard
 * resolves and what an operator reading the screen can hand to an engineer.
 */

/** One call site that dispatches a catalog key. */
export interface EmitterDescriptor {
  /**
   * What actually happens in the business, in the operator's words. Not the
   * function name: "A household asks to cancel a visit", not "onBookingsWrite".
   */
  trigger: string;
  /** Where it lives, so the answer is checkable. Relative to mytribe/functions/. */
  source: string;
  /**
   * The keys this call site puts in `data`. THIS IS THE LEAK SURFACE: whatever
   * is listed here is available to every template token on every channel, and a
   * template that prints a key it should not is how the wrong person learns
   * something. `enrichTemplateData` adds the catalog's own merge fields on top;
   * those are listed separately in the DTO as `mergeFields`.
   */
  dataKeys: readonly string[];
  /**
   * Set only when the listed keys are not the whole story — a caller that
   * forwards an operator-supplied bag, for instance. An honest "and more",
   * rather than a fake key inside `dataKeys`.
   */
  dataNote?: string;
}

/** One outbound email that is NOT a catalog notification and so is NOT gated. */
export interface UngatedSend {
  /** The `emailTemplates/{id}` document that renders it. */
  templateId: string;
  /** What fires it, in business terms. */
  trigger: string;
  /** Where it lives, relative to mytribe/functions/. */
  source: string;
}

/**
 * The recipient rule, in plain words, for each resolver the catalog can name.
 * Mirrors `recipientResolver.ts` one-for-one; the drift guard asserts the two
 * cover the same set of resolvers.
 */
export const RECIPIENT_SENTENCES: Record<RecipientResolver, string> = {
  kinfolkAcct: "The household's own portal account: the kinfolk the event is about.",
  specificUid: 'One named person, chosen by whatever fired it.',
  businessAdmins:
    'Every business admin on the roster, one copy each.',
  auntieAssignedToKincare: 'The Auntie assigned to that visit, and only her.',
};

/**
 * Catalog key → every call site that dispatches it.
 *
 * A key with more than one entry really does have more than one trigger, and
 * the operator needs to see all of them: `invoice.payment.applied` fires from a
 * manual payment, from a Stripe webhook, AND from an invoice lifecycle change.
 * Since #866 each payment has exactly one of those as its sender (see the
 * ownership table on the catalog entry), so silencing one path silences a
 * whole kind of payment rather than a duplicate copy.
 */
export const NOTIFICATION_EMITTERS: Record<string, readonly EmitterDescriptor[]> = {
  // ── Visits ──────────────────────────────────────────────────────────────
  'kincare.requested': [
    {
      // #532: ONE per request, not one per visit. The emitter moved from
      // onBookingsWrite (registered per visit, so a four-day request sent four
      // copies) up to the parent envelope doc.
      trigger: 'A household requests care.',
      source: 'src/triggers/onBookingEnvelopeCreate.ts',
      dataKeys: [
        'kinfolkId',
        'batchId',
        'bookingId',
        'serviceName',
        'startTimeMs',
        'startTimeMsList',
        // #1098: business-local nights of visits whose start time is not set yet.
        'requestedDateList',
        'visitCount',
      ],
    },
  ],
  'kincare.booking.confirm': [
    {
      // #536: ONE per request, not one per visit, on the grain #532 established.
      // Approving a four-day request used to send four copies from the per-visit
      // trigger below; the whole-request answer now comes from the approve core,
      // which is the code that knows the whole child set. #2919: sent through
      // `sendHouseholdNotice`, so the admin is told whether it reached them.
      trigger:
        'A whole booking request is approved, confirming every visit in it at once (an admin approves it, or the portal confirms it automatically).',
      source: 'src/notifications/householdNotice.ts',
      dataKeys: [
        'kinfolkId',
        'batchId',
        'bookingId',
        'serviceName',
        'startTimeMs',
        'visits',
        'visitCount',
        'nextVisit',
        'removed',
        'removedCount',
        'portalUrl',
        'bookingDate',
        'bookingTime',
        'householdBookingTime',
        // #2030: the office's note to the household with its yes; null when none.
        'note',
      ],
    },
    {
      // Still per visit, and still correct: batchUpdateBookings and the Android
      // schedule screen confirm single visits without going through the core.
      // Suppressed only when the visit carries the core's seriesApprovedAt stamp.
      trigger: 'One visit is confirmed or approved on its own.',
      source: 'src/triggers/onBookingsWrite.ts',
      dataKeys: [
        'kinfolkId',
        'batchId',
        'bookingId',
        'visitId',
        'serviceName',
        'startTimeMs',
        'visits',
        'visitCount',
        'nextVisit',
        'removed',
        'removedCount',
        'portalUrl',
        'bookingDate',
        'bookingTime',
        'householdBookingTime',
      ],
    },
    {
      // #1841: Schedule > New visit, when the admin leaves "Send the household a
      // confirmation" on. Same payload as a request approval (`bookingConfirmData`).
      trigger:
        'An admin puts a new visit on the schedule with "Send the household a confirmation" on. Never for a past visit recorded as completed.',
      source: 'src/notifications/householdNotice.ts',
      dataKeys: [
        'kinfolkId',
        'batchId',
        'bookingId',
        'serviceName',
        'startTimeMs',
        'visits',
        'visitCount',
        'nextVisit',
        'removed',
        'removedCount',
        'portalUrl',
        'bookingDate',
        'bookingTime',
        'householdBookingTime',
        'note',
      ],
    },
  ],
  'kincare.booking.cancel': [
    {
      trigger: 'A visit is cancelled.',
      source: 'src/triggers/onBookingsWrite.ts',
      dataKeys: ['kinfolkId', 'batchId', 'bookingId', 'visitId', 'serviceName', 'startTimeMs'],
    },
    {
      // #1838: the office's own cancel sends this itself, after the write, so the
      // admin is told who heard. The write carries `officeNoticeStamp`, and the
      // trigger above skips exactly that write.
      trigger:
        'An admin cancels a scheduled visit (Cancel on a visit, or Cancel on the Bookings list), or accepts a household cancellation request; the cancel itself sends it.',
      source: 'src/notifications/householdNotice.ts',
      dataKeys: ['kinfolkId', 'batchId', 'bookingId', 'visitId', 'serviceName', 'startTimeMs'],
    },
  ],
  'kincare.unavailable': [
    {
      trigger: 'A visit is marked unavailable.',
      source: 'src/triggers/onBookingsWrite.ts',
      dataKeys: ['kinfolkId', 'batchId', 'bookingId', 'visitId', 'serviceName', 'startTimeMs'],
    },
  ],
  'kincare.changed': [
    {
      trigger:
        'A confirmed visit is edited: its date, time, service or Auntie changes.',
      source: 'src/triggers/onBookingsWrite.ts',
      dataKeys: [
        'kinfolkId',
        'batchId',
        'bookingId',
        'visitId',
        'serviceName',
        'startTimeMs',
        'changedFields',
      ],
    },
    {
      // #2027: an admin move (Reschedule, or a drag on the Schedule grid) sends
      // this itself, stamped so the trigger above skips that write.
      trigger:
        'An admin moves a confirmed visit to a new date or time, or accepts the new time a household asked for; the move itself sends it.',
      source: 'src/notifications/householdNotice.ts',
      dataKeys: [
        'kinfolkId',
        'batchId',
        'bookingId',
        'visitId',
        'serviceName',
        'startTimeMs',
        'changedFields',
      ],
    },
    {
      // #1822: the owner adds a Kin to the household's upcoming visits; one
      // notice for the whole change, the trigger above skips those writes.
      trigger: 'The owner adds a Kin to the upcoming visits; one notice names every confirmed visit changed.',
      source: 'src/admin/addKinToUpcomingVisits.ts',
      dataKeys: [
        'kinfolkId',
        'kinId',
        'kinName',
        'kinAdded',
        'addedKinName',
        'changedFields',
        'serviceName',
        'startTimeMs',
        'visits',
        'visitCount',
        'nextVisit',
        'portalUrl',
        'bookingDate',
        'bookingTime',
        'removed',
        'removedCount',
        'householdBookingTime',
      ],
    },
  ],
  'kincare.reschedule.requested': [
    {
      trigger: 'A household asks to move a visit to a different time.',
      source: 'src/triggers/onBookingsWrite.ts',
      dataKeys: [
        'kinfolkId',
        'batchId',
        'bookingId',
        'visitId',
        'serviceName',
        'startTimeMs',
        'reason',
      ],
    },
  ],
  'kincare.cancel.requested': [
    {
      trigger: 'A household asks to cancel a visit.',
      source: 'src/triggers/onBookingsWrite.ts',
      dataKeys: [
        'kinfolkId',
        'batchId',
        'bookingId',
        'visitId',
        'serviceName',
        'startTimeMs',
        'reason',
      ],
    },
  ],
  'kincare.request.declined': [
    {
      trigger:
        'An operator turns down a booking request the household asked for, so nothing is booked. One message per request, not one per visit. It goes out only while the request is still waiting: cancelling a series that was already approved sends "KinCare booking cancelled" instead.',
      source: 'src/notifications/householdNotice.ts',
      dataKeys: [
        'kinfolkId',
        'batchId',
        'bookingId',
        'serviceName',
        'startTimeMs',
        'startTimeMsList',
        // #1098: business-local nights of visits whose start time is not set yet.
        'requestedDateList',
        'visitCount',
        'note',
      ],
    },
  ],
  'kin.removal.requested': [
    {
      trigger: 'A household asks the office to remove a Kin that has visits, KinTales, photos or records on file.',
      source: 'src/portal/kinWrites.ts',
      dataKeys: ['kinfolkId', 'kinId', 'flatKinId', 'kinName', 'reason', 'requestId'],
    },
  ],
  'kin.removal.archived': [
    {
      trigger: 'An operator archives a Kin the household asked to remove. Visits, invoices and KinTales are kept.',
      source: 'src/notifications/householdNotice.ts',
      dataKeys: ['kinfolkId', 'kinId', 'kinName', 'note', 'requestId'],
    },
  ],
  'kin.removal.declined': [
    {
      trigger: 'An operator declines a household request to remove a Kin. The Kin stays on the profile.',
      source: 'src/notifications/householdNotice.ts',
      dataKeys: ['kinfolkId', 'kinId', 'kinName', 'note', 'requestId'],
    },
  ],
  'kincare.cancel.declined': [
    {
      trigger:
        'An operator declines a cancellation ask, so the visit stays on the schedule. Accepting one has no notification of its own: it cancels the visit, and "KinCare booking cancelled" already reaches the household.',
      source: 'src/notifications/householdNotice.ts',
      dataKeys: [
        'kinfolkId',
        'batchId',
        'bookingId',
        'visitId',
        'serviceName',
        'startTimeMs',
        'reason',
        'note',
      ],
    },
  ],
  'kincare.auntie.on_my_way': [
    {
      trigger:
        'An Auntie taps "On my way" on a visit in the Android app, or an operator marks it on the way from Auntie Time in the web admin. Both send the same message.',
      source: 'src/admin/dispatchVisitNotification.ts',
      dataKeys: [
        'familyId',
        'batchId',
        'bookingId',
        'visitId',
        'event',
        'serviceType',
        'scheduledAtMs',
        'auntieDisplayName',
        'recipientDisplayName',
        'etaMinutes',
      ],
    },
  ],
  'kincare.auntie.arrived': [
    {
      trigger:
        'An Auntie taps "Arrived" on a visit in the Android app, or an operator clocks it in from Auntie Time in the web admin. Both send the same message.',
      source: 'src/admin/dispatchVisitNotification.ts',
      dataKeys: [
        'familyId',
        'batchId',
        'bookingId',
        'visitId',
        'event',
        'serviceType',
        'scheduledAtMs',
        'auntieDisplayName',
        'recipientDisplayName',
      ],
    },
  ],
  'kincare.auntie.departed': [
    {
      trigger:
        'An Auntie taps "Departed" on a visit in the Android app, or an operator clocks it out from Auntie Time in the web admin. Both send the same message.',
      source: 'src/admin/dispatchVisitNotification.ts',
      dataKeys: [
        'familyId',
        'batchId',
        'bookingId',
        'visitId',
        'event',
        'serviceType',
        'scheduledAtMs',
        'auntieDisplayName',
        'recipientDisplayName',
        'reportPreviewUrl',
      ],
    },
  ],
  'kincare.note.kinfolk': [
    {
      trigger: 'A household member posts a note on a visit.',
      source: 'src/triggers/onBookingNoteCreate.ts',
      dataKeys: [
        'kinfolkId',
        'batchId',
        'bookingId',
        'visitId',
        'noteId',
        'authorUid',
        'preview',
      ],
    },
  ],
  'kincare.note.auntie': [
    {
      trigger: 'The office or an Auntie posts a note on a visit. The writer is not sent it.',
      source: 'src/triggers/onBookingNoteCreate.ts',
      dataKeys: [
        'kinfolkId',
        'batchId',
        'bookingId',
        'visitId',
        'noteId',
        'authorUid',
        'actorName',
        'preview',
      ],
    },
  ],
  'kincare.upcoming.reminder': [
    {
      // #1884: this row picks the channels. The Booking rules switch decides whether the check runs.
      trigger:
        'The hourly check finds a visit starting in 24 to 48 hours. It runs only while "Remind kinfolk 24 to 48 hours before a visit" is on in Booking rules.',
      source: 'src/scheduled/kincareReminderCron.ts',
      dataKeys: ['kinfolkId', 'bookingId', 'serviceName', 'startTimeMs', 'timeBlockId', 'serviceId'],
    },
  ],
  'assignment.assigned': [
    {
      // #536: ONE per approved request, not one per visit. `writeEnvelope`
      // stamps the same default assignee on every child, so the per-visit
      // trigger below sent an Auntie four "a visit is yours" messages for one
      // four-day request, before anybody had approved it. It no longer
      // dispatches anything on a request create; her summary comes from the
      // approve core, which knows the whole child set and who is on each visit.
      trigger:
        'A whole booking request is approved, and an Auntie is on one or more of its visits (an admin approves it, or the portal confirms it automatically).',
      source: 'src/admin/approveBookingSeriesCore.ts',
      dataKeys: [
        'kinfolkId',
        'batchId',
        'bookingId',
        'assignedAuntieUid',
        'serviceName',
        'startTimeMs',
        'visits',
        'visitCount',
        'nextVisit',
        'removed',
        'removedCount',
        'portalUrl',
        'bookingDate',
        'bookingTime',
      ],
    },
    {
      // Still per visit, and still correct: somebody was put on ONE existing
      // visit, which is one piece of news. The structured date fields carry the
      // single day so the enumerating seed renders for this emitter too.
      trigger: 'An Auntie is assigned to a single existing visit that had nobody on it.',
      source: 'src/triggers/onBookingsWrite.ts',
      dataKeys: [
        'kinfolkId',
        'batchId',
        'bookingId',
        'visitId',
        'serviceName',
        'startTimeMs',
        'assignedAuntieUid',
        'visits',
        'visitCount',
        'nextVisit',
        'removed',
        'removedCount',
        'portalUrl',
        'bookingDate',
        'bookingTime',
      ],
    },
  ],
  'assignment.changed': [
    {
      trigger:
        'A visit an Auntie is on changes under her: reassigned away, unassigned, cancelled, or edited.',
      source: 'src/triggers/onBookingsWrite.ts',
      dataKeys: [
        'kinfolkId',
        'batchId',
        'bookingId',
        'visitId',
        'serviceName',
        'startTimeMs',
        'assignedAuntieUid',
        'changeKind',
        'changedFields',
      ],
    },
    {
      // #1822: one per Auntie for a Kin added to her upcoming visits.
      trigger: 'The owner adds a Kin to the upcoming visits; each Auntie on them hears once, naming her days.',
      source: 'src/admin/addKinToUpcomingVisits.ts',
      dataKeys: [
        'kinfolkId',
        'kinId',
        'kinName',
        'kinAdded',
        'addedKinName',
        'assignedAuntieUid',
        'changeKind',
        'changedFields',
        'serviceName',
        'startTimeMs',
        'visits',
        'visitCount',
        'nextVisit',
        'portalUrl',
        'bookingDate',
        'bookingTime',
        'removed',
        'removedCount',
      ],
    },
  ],
  'schedule.upcoming.digest': [
    {
      trigger: 'The scheduled digest runs and rolls up the next window of visits.',
      source: 'src/scheduled/scheduleDigestCron.ts',
      dataKeys: ['windowStartMs', 'windowEndMs', 'count', 'items'],
    },
  ],

  // ── KinTales ────────────────────────────────────────────────────────────
  'kintale.published': [
    {
      trigger: 'A KinTale is created already published.',
      source: 'src/triggers/onKinTaleCreate.ts',
      dataKeys: ['kinfolkId', 'taleId', 'authorDisplayName'],
    },
    {
      trigger: 'A draft KinTale is published.',
      source: 'src/triggers/onKinTaleUpdate.ts',
      dataKeys: ['kinfolkId', 'taleId', 'authorDisplayName'],
    },
    {
      // THE EASY ONE TO MISS. `dispatchVisitNotification` maps its `report_sent`
      // event to `kincare.report.sent`, which is a RETIRED key: the alias table
      // canonicalizes it onto this row. So an Auntie sending the visit report
      // fires kintale.published, and a reader who only looked for the literal
      // string in the source would never find this third trigger.
      trigger: 'An Auntie sends the visit report from an app that still uses the old visit-report message.',
      source: 'src/admin/dispatchVisitNotification.ts',
      dataKeys: [
        'familyId',
        'batchId',
        'bookingId',
        'visitId',
        'event',
        'serviceType',
        'scheduledAtMs',
        'auntieDisplayName',
        'recipientDisplayName',
        'reportPreviewUrl',
        'taleId',
      ],
    },
  ],
  'kintale.comment.added': [
    {
      trigger: 'Someone comments on a KinTale.',
      source: 'src/triggers/onKinTaleCommentCreate.ts',
      dataKeys: ['kinfolkId', 'taleId', 'commentId', 'authorUid', 'authorRole', 'preview', 'authorName', 'taleTitle'],
    },
  ],
  'kintale.note.added': [
    {
      trigger: 'An already-published KinTale gains new text or new photos.',
      source: 'src/triggers/onKinTaleUpdate.ts',
      dataKeys: [
        'kinfolkId',
        'taleId',
        'authorDisplayName',
        'bodyChanged',
        'mediaAdded',
        'addedMediaCount',
      ],
    },
  ],

  // ── Money ───────────────────────────────────────────────────────────────
  'invoice.new': [
    {
      trigger: 'An admin creates an invoice.',
      source: 'src/admin/createInvoice.ts',
      dataKeys: ['kinfolkId', 'invoiceId'],
    },
    {
      trigger:
        'An admin revises a declined quote and sends it back out. It goes out on the same notification that issued it, because it is the same quote, marked as sent again.',
      source: 'src/admin/resendQuote.ts',
      dataKeys: ['kinfolkId', 'invoiceId', 'isQuote', 'resent'],
    },
    {
      // #906: `postInvoiceEvent` reaches this same call site now. It used to
      // dispatch `invoice.new` itself, for an invoice its arbitrary merge had
      // just created; it no longer creates invoices, and its one remaining
      // payload delegates the draft send to this handler.
      //
      // #2087: a quote goes out here too. It is saved as a draft only the
      // office sees, and sending it (later, or at once when it was made with
      // "Send to kinfolk now" on, which createQuote routes through this same
      // handler) issues it on this notification, marked as a quote.
      trigger:
        'An admin reviews a draft invoice and sends it, or sends a quote. A quote goes out on this same notification and says it is a quote.',
      source: 'src/admin/reviewAndSendDraftInvoice.ts',
      dataKeys: ['kinfolkId', 'invoiceId', 'isQuote'],
    },
  ],
  'invoice.receipt': [
    {
      trigger: 'A receipt PDF is generated for a paid invoice.',
      source: 'src/admin/generateReceipt.ts',
      dataKeys: ['kinfolkId', 'invoiceId'],
    },
  ],
  'invoice.reminder': [
    {
      trigger: 'An admin presses "Send reminder" on an invoice.',
      source: 'src/admin/sendInvoiceReminder.ts',
      dataKeys: ['kinfolkId', 'invoiceId', 'invoiceDueDate', 'amountMinor', 'currency'],
    },
    {
      trigger: 'The nightly invoice sweep finds an invoice due soon.',
      source: 'src/scheduled/invoiceRemindersCron.ts',
      dataKeys: ['kinfolkId', 'invoiceId', 'invoiceDueDate', 'amountMinor', 'currency'],
    },
  ],
  'invoice.overdue': [
    {
      trigger: 'The nightly invoice sweep finds an invoice past its due date.',
      source: 'src/scheduled/invoiceRemindersCron.ts',
      dataKeys: [
        'kinfolkId',
        'invoiceId',
        'invoiceDueDate',
        'amountMinor',
        'currency',
        'daysPastDue',
      ],
    },
  ],
  'invoice.payment.applied': [
    {
      trigger:
        'An admin records a payment against an invoice. Ticked, the household and the office are told. Unticked, only the office is told, and only when the payment paid the invoice off.',
      source: 'src/admin/recordPayment.ts',
      dataKeys: ['kinfolkId', 'invoiceId', 'paymentId'],
    },
    {
      trigger: 'Stripe reports a card payment succeeded.',
      source: 'src/billing/stripeWebhook.ts',
      dataKeys: ['kinfolkId', 'invoiceId', 'stripeEventId'],
    },
    {
      trigger:
        'The admin applies an amount of account credit that pays an invoice off. Credit that pays only part of an invoice tells nobody.',
      source: 'src/lib/accountCredit.ts',
      dataKeys: ['kinfolkId', 'invoiceId', 'amountDue', 'currency', 'dueDate', 'paymentId'],
    },
    {
      trigger: 'An open invoice is marked paid off in some way other than the ones above.',
      source: 'src/triggers/onInvoicesWrite.ts',
      dataKeys: ['kinfolkId', 'invoiceId', 'amountDue', 'currency', 'dueDate'],
    },
  ],
  'invoice.charge.failed': [
    {
      trigger: 'Stripe reports a charge failed.',
      source: 'src/billing/stripeWebhook.ts',
      dataKeys: ['kinfolkId', 'invoiceId', 'stripeEventId'],
    },
  ],
  'invoice.payment.disputed': [
    {
      trigger: 'Stripe opens or updates a dispute (chargeback) on a payment.',
      source: 'src/billing/stripeDispute.ts',
      dataKeys: [
        'kinfolkId',
        'invoiceId',
        'disputeId',
        'disputeStatus',
        'disputeReason',
        'disputeAmount',
        'stripeEventId',
      ],
    },
  ],
  'invoice.payment.unapplied': [
    {
      trigger: 'A card payment completes on an invoice that is already paid, or through a checkout that had already been replaced.',
      source: 'src/billing/stripeWebhook.ts',
      dataKeys: ['kinfolkId', 'invoiceId', 'stripeEventId', 'unappliedAmount', 'unappliedReason'],
    },
  ],
  'quote.accepted': [
    {
      // Both halves of this row come from ONE call. The catalog gives
      // quote.accepted a secondary resolver, so the single dispatch below fans
      // out to the household and to the office; there is no separate office
      // emitter to look for.
      trigger: 'A household member with billing access accepts a quote, which turns it into a bill they can pay.',
      source: 'src/portal/quoteDecision.ts',
      dataKeys: ['kinfolkId', 'invoiceId', 'invoiceNumber', 'actorName', 'actorUid'],
    },
  ],
  'quote.denied': [
    {
      trigger: 'A household member with billing access declines a quote. The quote stays on their screen, marked declined.',
      source: 'src/portal/quoteDecision.ts',
      dataKeys: ['kinfolkId', 'invoiceId', 'invoiceNumber', 'actorName', 'actorUid'],
    },
  ],

  'broadcast.message': [
    {
      // NOT an `enqueueNotification` caller, and the only row here that is not.
      // `broadcastMessage` resolves each recipient through `resolveChannels`
      // against this row itself and then sends on the channels that survive, so
      // the gate governs it exactly like any other key while the dispatch path
      // is its own. The drift guard below knows about both shapes.
      trigger: 'An admin sends an announcement to a segment of households.',
      source: 'src/admin/broadcastMessage.ts',
      dataKeys: ['subject', 'body'],
      dataNote: 'The subject and body are whatever the operator typed into the composer.',
    },
  ],

  // ── Household, account, messages ────────────────────────────────────────
  'message.received': [
    {
      trigger: 'A household sends a message from the portal.',
      source: 'src/portal/sendKinfolkMessage.ts',
      dataKeys: ['kinfolkId', 'kinfolkName', 'messageId', 'preview'],
    },
  ],
  'message.reply': [
    {
      trigger: 'The office replies to a household in Messages.',
      source: 'src/admin/conversations.ts',
      dataKeys: ['kinfolkId', 'kinfolkName', 'messageId', 'preview'],
    },
    {
      // #2061: the household's settings row for a one-to-one push. The push
      // carries the office's own words, so no template is read.
      trigger: 'The office approves a Push draft for one household in Communicate.',
      source: 'src/admin/sendHouseholdPush.ts',
      // #2295: the notice names the draft it was sent from.
      dataKeys: ['kinfolkId', 'draftId'],
    },
  ],
  'pets.updated': [
    {
      trigger:
        "A kin's record changes in a way the household can see. Changes only staff can see send nothing.",
      source: 'src/triggers/onFamilyKinWrite.ts',
      dataKeys: ['kinfolkId', 'kinId'],
    },
  ],
  'pet.marked.inactive': [
    {
      trigger: 'A kin is moved to an inactive status (rehomed, deceased, archived).',
      source: 'src/triggers/onFamilyKinWrite.ts',
      dataKeys: ['kinfolkId', 'kinId', 'kinName', 'status'],
    },
  ],
  'profile.updated': [
    {
      trigger: "A household's profile is edited.",
      source: 'src/triggers/onFamilyProfileWrite.ts',
      dataKeys: ['kinfolkId'],
    },
  ],
  'account.welcome.kinfolk': [
    {
      trigger: 'An invited household member accepts their invite and finishes setup.',
      source: 'src/membership/acceptInvite.ts',
      dataKeys: ['kinfolkId', 'invitedEmail', 'role'],
    },
  ],
  // `account.welcome.business` sat here, with two emitters: the office copy of
  // an accepted invite (membership/acceptInvite.ts) and a hand-granted kinfolk
  // claim (admin/setKinfolkClaim.ts). The operator retired the whole
  // notification on 2026-08-18 ("I did not need that type of notification"),
  // and #458 removed the catalog row, both emitters and the seed template with
  // it. See RETIRED_NOTIFICATION_KEYS in notifications/catalog.ts.
  'invite.expired': [
    {
      trigger: 'The invite sweep expires an invite nobody accepted.',
      source: 'src/scheduled/expireStaleInvites.ts',
      dataKeys: ['kinfolkId', 'inviteId', 'invitedEmail'],
    },
  ],

  // ── Ratings ─────────────────────────────────────────────────────────────
  'rating.submitted.bad': [
    {
      trigger: 'A household leaves a rating at or below the bad-rating threshold.',
      source: 'src/triggers/onRatingCreate.ts',
      dataKeys: ['kinfolkId', 'ratingId', 'bookingId', 'score', 'comment', 'submittedByUid'],
    },
  ],
  'rating.submitted.good': [
    {
      trigger: 'A household leaves a rating above the bad-rating threshold.',
      source: 'src/triggers/onRatingCreate.ts',
      dataKeys: ['kinfolkId', 'ratingId', 'bookingId', 'score', 'comment', 'submittedByUid'],
    },
  ],

  // ── Security and auth ───────────────────────────────────────────────────
  'auth.password.reset': [
    {
      trigger: 'Someone asks for a password reset link.',
      source: 'src/auth/requestPasswordReset.ts',
      dataKeys: ['link', 'email', 'displayName', 'business', 'Business'],
    },
  ],
  'auth.failedLogin.attempts': [
    {
      trigger:
        'Failed sign-ins on one account cross the warning threshold. This copy goes to that person only; business admins get "Repeated failed sign-ins on a kinfolk account".',
      source: 'src/auth/loginSecurity.ts',
      dataKeys: ['email', 'attemptsInWindow'],
    },
  ],
  'security.failedLogin.attempts.operator': [
    {
      trigger:
        'Failed sign-ins on a kinfolk account cross the warning threshold (5 in 10 minutes). One copy goes to each business admin on the roster (while the roster is empty, the operators named in the server settings).',
      source: 'src/auth/loginSecurity.ts',
      dataKeys: ['kinfolkUid', 'kinfolkEmail', 'kinfolkName', 'attemptsInWindow', 'warnStartedAtMs'],
      dataNote:
        'Plus `kinfolkId` when the account holds exactly one household. `kinfolkName` is the household name, ' +
        'else the account name, else the email local part. Sent with a dedupeKey naming the account and the ' +
        'saved burst start, and re-sent for that same burst by a later failed login within 10 minutes if it ' +
        'did not go out. A re-send carries the count at that moment.',
    },
  ],
  'auth.account.locked': [
    {
      trigger:
        'Failed sign-ins lock an account. This copy goes to the locked-out person only; business admins get "Kinfolk account locked after failed logins".',
      source: 'src/auth/loginSecurity.ts',
      dataKeys: ['email', 'lockStartedAtMs'],
    },
  ],
  'security.account.locked.operator': [
    {
      trigger:
        'Failed sign-ins lock a kinfolk account. One copy goes to each business admin on the roster (while the roster is empty, the operators named in the server settings).',
      source: 'src/auth/loginSecurity.ts',
      dataKeys: ['kinfolkUid', 'kinfolkEmail', 'kinfolkName', 'lockStartedAtMs'],
      dataNote:
        'Plus `kinfolkId` when the account holds exactly one household. `kinfolkName` is the household name, ' +
        'else the account name, else the email local part. Sent with a dedupeKey naming the account and the ' +
        'saved lock start, and re-sent for that same lock by a later failed login if it did not go out.',
    },
  ],
  'security.failedLogin.budgetExhausted.operator': [
    {
      trigger:
        'The sign-in guard stops counting failed sign-ins for a real kinfolk account that has reached 15 for the day. One copy goes to each business admin on the roster (while the roster is empty, the operators named in the server settings). Addresses that are not accounts never alert.',
      source: 'src/auth/loginSecurity.ts',
      dataKeys: ['kinfolkUid', 'kinfolkEmail', 'kinfolkName', 'reportLimit', 'budgetExhaustedAtMs'],
      dataNote:
        'Plus `kinfolkId` when the account holds exactly one household. Saved on failedLoginEmailRateLimits/{emailHash} ' +
        'before it is sent, sent with a dedupeKey naming the account and that saved moment, and re-sent by a later ' +
        'refusal within 24 hours if it did not go out.',
    },
  ],
  'security.account.locked.spike.operator': [
    {
      trigger:
        '3 or more distinct kinfolk accounts lock within 30 minutes. One copy goes to each business admin on the roster (while the roster is empty, the operators named in the server settings).',
      source: 'src/auth/loginSecurity.ts',
      dataKeys: ['lockedAccounts', 'windowMinutes', 'spikeStartedAtMs'],
      dataNote:
        'Saved on securitySignals/lockSpike before it is sent, sent with a dedupeKey naming that saved moment, and ' +
        're-sent by a later lock within the 30 minutes if it did not go out. A re-send carries the count at that moment.',
    },
  ],
  'security.breach_attempt.kinfolk': [
    {
      trigger: 'A secure-reset confirmation is attempted against an account that did not ask.',
      source: 'src/security/confirmSecureReset.ts',
      dataKeys: ['kinfolkEmail', 'timestampIso', 'ip', 'userAgent', 'incidentId'],
    },
  ],
  'security.breach_attempt.staff': [
    {
      trigger: 'A secure-reset confirmation is attempted against a staff account that did not ask.',
      source: 'src/security/confirmSecureReset.ts',
      dataKeys: ['staffEmail', 'timestampIso', 'ip', 'userAgent', 'incidentId'],
    },
  ],

  // ── Marketing ───────────────────────────────────────────────────────────
  'newsletter.announcement': [
    {
      trigger: 'An admin schedules a marketing blast as a newsletter.',
      source: 'src/admin/scheduleMarketingBlast.ts',
      dataKeys: ['audienceUid', 'blastId'],
      dataNote:
        'Plus every merge field the blast form sends, verbatim. `blastId` names the ' +
        'marketingBlasts row this copy belongs to, and is what cancelMarketingBlast queries on.',
    },
  ],
  'survey.event': [
    {
      trigger: 'An admin schedules a marketing blast as a survey.',
      source: 'src/admin/scheduleMarketingBlast.ts',
      dataKeys: ['audienceUid', 'blastId'],
      dataNote:
        'Plus every merge field the blast form sends, verbatim. `blastId` names the ' +
        'marketingBlasts row this copy belongs to, and is what cancelMarketingBlast queries on.',
    },
  ],
  'marketing.optin': [
    {
      trigger: 'An admin schedules a marketing blast as an opt-in request.',
      source: 'src/admin/scheduleMarketingBlast.ts',
      dataKeys: ['audienceUid', 'blastId'],
      dataNote:
        'Plus every merge field the blast form sends, verbatim. `blastId` names the ' +
        'marketingBlasts row this copy belongs to, and is what cancelMarketingBlast queries on.',
    },
  ],
};

/**
 * Catalog rows that no code dispatches. A row listed here is a real row with a
 * real template and real toggles, and toggling it changes nothing, because
 * nothing calls `enqueueNotification` with that key. The gate screen badges
 * these rows "Never fires" so the operator stops treating their state as a
 * control.
 *
 * `invoice.updated` joined the list on 2026-09-22 (#906). Its ONE emitter was
 * `postInvoiceEvent`, which sent it for any write onto an invoice that already
 * existed. That callable now accepts only the draft send and delegates it to
 * `reviewAndSendDraftInvoice`, which sends `invoice.new` — the right key for a
 * bill a household is seeing for the first time. Nothing else ever dispatched
 * `invoice.updated`: `updateInvoice` deliberately tells nobody (#884, an edit
 * moves no money, and the audit entry is the office's record). The row, its
 * template and its toggles are untouched, so the day an edit notice is wanted
 * it has somewhere to go; until then the gate screen says so out loud instead
 * of showing the operator a switch that does nothing.
 *
 * Before that the list was EMPTY, and had been since #430. `quote.accepted`
 * and `quote.denied` were its only two entries: the catalog carried the
 * switches, nothing anywhere sent
 * them, and `createQuote.ts` carried a comment saying accept/deny were handled
 * elsewhere when they were handled nowhere. #430 built the two callables
 * (`portal/quoteDecision.ts`) that a household actually answers a quote with,
 * so both keys now have a genuine emitter and both are documented above.
 *
 * The list stays, because the next dead row wants somewhere honest to sit and
 * the drift guard demands every catalog key be either emitted or named here.
 */
export const NEVER_FIRES: readonly string[] = ['invoice.updated'];

/**
 * Email the platform sends that the notification gate does NOT govern.
 *
 * These go out through `sendFromTemplate`, straight to an address, with no
 * catalog row, no channel resolution and no recipient preference. Every toggle
 * on the gate screen is irrelevant to them. They are listed so the answer to
 * "what could be sent out to users" is the whole answer and not just the part
 * that happens to be gated.
 *
 * `broadcastMessage` and `sendExternalMessage` are deliberately NOT here: they
 * render operator-authored bodies rather than a fixed template id, and #386 is
 * separately giving broadcast a catalog row of its own. When that lands, this
 * list is unaffected.
 */
/**
 * What fires each direct-send key, keyed by the key itself.
 *
 * The KEY LIST is not repeated here. `DIRECT_SEND_KEYS` (notifications/
 * catalogKeys.ts, #423) is the one honest list of keys handed straight to
 * `sendFromTemplate`, and `catalogKeys.test.ts` greps the source for every such
 * literal and fails when that list drifts. A second list here would be a second
 * thing to forget. What this map adds is the part the gate needs and the key
 * list does not carry: what actually sets each one off, and where that lives.
 */
const UNGATED_TRIGGERS: Record<string, { trigger: string; source: string }> = {
  'invite.primary': {
    trigger:
      'A tribe is set up, an invite is made by hand, or a household is invited to the portal.',
    source: 'src/admin/inviteKinfolkToPortal.ts',
  },
  'invite.secondary': {
    // #1018 item 3: both mintInviteFromPrimary and the portal's
    // addSecondaryContact fire this, through the shared sendPrimaryInviteEmails
    // helper, which is where the literal template id actually lives.
    trigger: 'A household primary invites a second member, from the admin or from MyTribe.',
    source: 'src/lib/inviteEmails.ts',
  },
  'invite.auntie-notify': {
    trigger: 'A household primary invites a second member, from the admin or from MyTribe, and the office is copied.',
    source: 'src/lib/inviteEmails.ts',
  },
  'invite.primary-receipt': {
    trigger: 'A household primary invites a second member, from the admin or from MyTribe, and the primary gets a receipt.',
    source: 'src/lib/inviteEmails.ts',
  },
  'invite.verify-email': {
    trigger: 'An invite is accepted and the address needs verifying.',
    source: 'src/membership/acceptInvite.ts',
  },
  'recovery.requested': {
    trigger: 'A household asks to recover its primary account.',
    source: 'src/recovery/requestPrimaryRecovery.ts',
  },
  'recovery.completed': {
    trigger: 'An admin completes a primary-account recovery.',
    source: 'src/admin/executePrimaryRecovery.ts',
  },
  'error.daily-digest': {
    trigger: 'The daily error digest runs.',
    source: 'src/scheduled/errorDailyDigest.ts',
  },
};

/**
 * Email the platform sends that the notification gate does NOT govern.
 *
 * These go out through `sendFromTemplate`, straight to an address, with no
 * catalog row, no channel resolution and no recipient preference. Every toggle
 * on the gate screen is irrelevant to them. They are listed so the answer to
 * "what could be sent out to users" is the whole answer and not just the gated
 * part.
 *
 * `broadcast.message` is deliberately absent: #424 gave broadcasts a real
 * catalog row, and the gate governs them now, so a broadcast belongs in the
 * matrix rather than in this footnote.
 */
export const UNGATED_SENDS: readonly UngatedSend[] = DIRECT_SEND_KEYS.map((d) => ({
  templateId: d.key,
  trigger: UNGATED_TRIGGERS[d.key]?.trigger ?? d.label,
  source: UNGATED_TRIGGERS[d.key]?.source ?? '',
}));

/**
 * The recipient rule for one catalog row, as one sentence per resolver.
 *
 * Two sentences when the row has a `secondaryResolver`, because that is a row
 * that notifies two different sets of people from a single event and reading
 * only the first sentence is how someone concludes a message stays inside the
 * household when it also lands in the office.
 */
export function whoReceives(def: NotificationDef): string[] {
  const out = [RECIPIENT_SENTENCES[def.recipientResolver]];
  if (def.secondaryResolver && def.secondaryResolver !== def.recipientResolver) {
    out.push(RECIPIENT_SENTENCES[def.secondaryResolver]);
  }
  return out;
}

/**
 * What each merge field and emitter data key IS, in the operator's words
 * (#1592).
 *
 * The notification gate's "What the body can carry" list is a leak audit: it
 * answers "could this message tell the wrong person something". It printed the
 * raw keys (`kinfolkId`, `startTimeMsList`, `ip`), which only a developer can
 * read. The keys are server constants (`TEMPLATE_FIELDS` in
 * enrichTemplateData.ts and the emitters' `dataKeys` in provenance.ts), so
 * their words live here beside the emitters, and `test/mergeFieldLabels.test.ts` fails
 * the build when a key is added without one.
 *
 * An id is labelled a "reference": the message can carry a pointer to the
 * record, which is what the audit needs to know, but it is not a name.
 *
 * Clients read these off the gate matrix (`mergeFieldLabels` on each row) and
 * split an unlabelled key into words themselves, so a server older than the
 * client still shows words.
 */
export const MERGE_FIELD_LABELS: Readonly<Record<string, string>> = {
  Business: 'Business name',
  business: 'Business name',
  date: 'Date of the digest',
  failures: 'List of failures, one per line',
  sentryUrl: 'Link to Sentry',
  total: 'Number of failures',
  actorName: 'Name of who did it',
  actorUid: 'Reference to who did it',
  addedKinName: 'Name of the Kin added to the visits',
  addedMediaCount: 'Number of photos added',
  amount: 'Amount',
  amountDue: 'Amount due',
  amountMinor: 'Amount',
  assignedAuntieUid: 'Assigned Auntie reference',
  attemptsInWindow: 'Failed sign-in count',
  audienceUid: 'Recipient reference',
  auntieDisplayName: "Auntie's name",
  authorDisplayName: "Author's name",
  authorRole: "Author's role",
  authorUid: 'Author reference',
  batchId: 'Booking request reference',
  blastId: 'Marketing blast reference',
  body: 'Message text',
  bodyChanged: 'Whether the text changed',
  bookingDate: 'Visit date',
  bookingDates: 'Visit dates',
  bookingId: 'Visit reference',
  bookingTime: 'Visit time',
  budgetExhaustedAtMs: 'When sign-in attempts ran out',
  changeKind: 'What kind of change',
  changedFields: 'What changed',
  claimUrl: 'Claim link',
  comment: 'Comment text',
  commentId: 'Comment reference',
  count: 'Count',
  currency: 'Currency',
  daysPastDue: 'Days past due',
  displayName: "Recipient's name",
  disputeAmount: 'Disputed amount',
  disputeId: 'Dispute reference',
  disputeReason: 'Dispute reason',
  disputeStatus: 'Dispute status',
  draftId: 'Draft reference',
  dueDate: 'Due date',
  email: 'Email address',
  etaMinutes: 'Minutes until arrival',
  event: 'What happened',
  familyId: 'Household reference',
  flatKinId: 'Kin reference',
  incidentId: 'Incident reference',
  inviteId: 'Invite reference',
  invitedEmail: 'Invited email address',
  invoiceDueDate: 'Invoice due date',
  invoiceId: 'Invoice reference',
  invoiceNumber: 'Invoice number',
  ip: 'Sign-in IP address',
  isQuote: 'Whether it is a quote',
  items: 'Line items',
  kinAdded: 'A Kin was added to these visits',
  kinId: 'Kin reference',
  kinName: "Kin's name",
  kinfolkEmail: 'Kinfolk email',
  kinfolkId: 'Household reference',
  kinfolkName: 'Kinfolk name',
  kinfolkUid: 'Kinfolk account reference',
  link: 'Link',
  lockStartedAtMs: 'When the lock started',
  lockedAccounts: 'Locked accounts',
  mediaAdded: 'Photos added',
  messageId: 'Message reference',
  nextVisit: 'Next visit',
  'nextVisit.date': 'Next visit date',
  'nextVisit.time': 'Next visit time',
  'nextVisit.weekday': 'Next visit weekday',
  note: 'Note text',
  noteId: 'Note reference',
  paymentId: 'Payment reference',
  portalUrl: 'Portal link',
  preview: 'Message preview',
  ratingId: 'Rating reference',
  reason: 'Reason',
  recipientDisplayName: "Recipient's name",
  removed: 'Visits taken off the request',
  removedCount: 'Number removed',
  reportLimit: 'Alert threshold',
  reportPreviewUrl: 'Report preview link',
  requestId: 'Request reference',
  requestedDateList: 'Requested dates',
  resent: 'Whether it was sent again',
  role: 'Role',
  scheduledAtMs: 'Scheduled time',
  score: 'Rating score',
  serviceName: 'Service name',
  serviceType: 'Service',
  spikeStartedAtMs: 'When the spike started',
  staffEmail: 'Staff email',
  startTimeMs: 'Start time',
  startTimeMsList: 'Start times',
  status: 'Status',
  stripeEventId: 'Stripe event reference',
  subject: 'Subject',
  submittedByUid: 'Submitter reference',
  taleId: 'KinTale reference',
  timestampIso: 'Time',
  unappliedAmount: 'Unapplied amount',
  unappliedReason: 'Why it was not applied',
  userAgent: 'Browser and device',
  verifyUrl: 'Verification link',
  visitCount: 'Number of visits',
  visitId: 'Visit reference',
  visits: 'Visits',
  warnStartedAtMs: 'When the warning started',
  windowEndMs: 'Window end',
  windowMinutes: 'Window length in minutes',
  windowStartMs: 'Window start',
  // #2487: keys the emitters send that this table did not list.
  authorName: "Author's name",
  householdBookingTime: 'Visit time as the household sees it',
  officeCopy: "Set on the office's copy",
  serviceId: 'Service reference',
  taleTitle: 'KinTale title',
  timeBlockId: 'Time block reference',
  // #2487: the portal invite and recovery emails' own fields.
  auntieReviewUrl: 'Invite review link',
  expiresInDays: 'Days until the invite expires',
  primaryDisplayName: "Inviter's or invitee's name",
  secondaryDisplayName: "Invitee's name",
  tribeName: 'Household name',
};

/** The labels for these keys, only those this table has. */
export function mergeFieldLabelsFor(keys: Iterable<string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of keys) {
    const label = MERGE_FIELD_LABELS[key];
    if (label) out[key] = label;
  }
  return out;
}
