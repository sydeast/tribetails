// Canonical audit event keys. Values are SCREAMING_SNAKE_CASE per the
// `activity_log` collection convention adopted across AuntieOS Android
// (data/admin/AuditLog.kt + ActivityLogEntry) and Web. Older dot-kebab
// values were retired 2026-05-19 when the Functions writer was repointed
// from `auditLog` to `activity_log`.
//
// Call sites reference these by KEY (e.g. AUDIT_EVENTS.AUTH_LOGIN_SUCCESS),
// so changing values does not require touching emit sites. Tests that
// assert literal event strings need updating to SCREAMING_SNAKE values.
export const AUDIT_EVENTS = {
  AUTH_SIGNUP_CLAIMED: 'AUTH_SIGNUP_CLAIMED',
  AUTH_LOGIN_SUCCESS: 'AUTH_LOGIN_SUCCESS',
  AUTH_LOGIN_FAIL: 'AUTH_LOGIN_FAIL',
  AUTH_LOGOUT_ALL: 'AUTH_LOGOUT_ALL',
  AUTH_RECOVERY_REQUESTED: 'AUTH_RECOVERY_REQUESTED',
  AUTH_RECOVERY_TRIGGERED: 'AUTH_RECOVERY_TRIGGERED',
  AUTH_CONTACT_SWAPPED: 'AUTH_CONTACT_SWAPPED',
  AUTH_BIOMETRIC_LOCKOUT: 'AUTH_BIOMETRIC_LOCKOUT',
  AUTH_PASSWORD_RESET_REQUESTED: 'AUTH_PASSWORD_RESET_REQUESTED',
  AUTH_PASSWORD_RESET_COMPLETED: 'AUTH_PASSWORD_RESET_COMPLETED',

  MEMBERSHIP_TRIBE_PROVISIONED: 'MEMBERSHIP_TRIBE_PROVISIONED',
  MEMBERSHIP_TRIBE_MIGRATED_V1: 'MEMBERSHIP_TRIBE_MIGRATED_V1',
  MEMBERSHIP_INVITE_SENT: 'MEMBERSHIP_INVITE_SENT',
  MEMBERSHIP_INVITE_ACCEPTED: 'MEMBERSHIP_INVITE_ACCEPTED',
  MEMBERSHIP_INVITE_REVOKED: 'MEMBERSHIP_INVITE_REVOKED',
  MEMBERSHIP_INVITE_EXPIRED: 'MEMBERSHIP_INVITE_EXPIRED',
  /** #1277: an invite went out but its `invite.auntie-notify` copy did not (a missing review base URL). Status FAILURE, so the daily error digest lists it. */
  MEMBERSHIP_INVITE_AUNTIE_NOTICE_SKIPPED: 'MEMBERSHIP_INVITE_AUNTIE_NOTICE_SKIPPED',
  MEMBERSHIP_MEMBER_REMOVED: 'MEMBERSHIP_MEMBER_REMOVED',
  MEMBERSHIP_SECONDARY_LABEL_CHANGED: 'MEMBERSHIP_SECONDARY_LABEL_CHANGED',

  PERM_GRANTED: 'PERM_GRANTED',
  PERM_REVOKED: 'PERM_REVOKED',
  PERM_BILLING_GRANTED: 'PERM_BILLING_GRANTED',
  PERM_BILLING_REVOKED: 'PERM_BILLING_REVOKED',
  /**
   * #2228: an Auntie's staff role ended (`grant-staff-role.mjs --role none`, or
   * her `clients/{uid}` doc deleted), so she left the business admin list and
   * her work devices were unregistered from business notices in the same step.
   * Written by `lib/staffAccessEnd.ts`, only when something changed.
   */
  PERM_STAFF_ROLE_REMOVED: 'PERM_STAFF_ROLE_REMOVED',
  /**
   * #2248: an owner's admin claim was removed (`setAdminClaim` with admin off
   * deletes `admins/{uid}`), so the account left the business admin list and
   * its admin-app devices were unregistered from business notices in the same
   * step. Written by `lib/staffAccessEnd.ts` from `onAdminRecordDelete`, only
   * when something changed.
   */
  PERM_OWNER_CLAIM_REMOVED: 'PERM_OWNER_CLAIM_REMOVED',

  SECRETS_TRIBEPIN_SET: 'SECRETS_TRIBEPIN_SET',
  SECRETS_TRIBEPIN_CHANGE_REQUESTED: 'SECRETS_TRIBEPIN_CHANGE_REQUESTED',
  SECRETS_TRIBEPIN_VALIDATED: 'SECRETS_TRIBEPIN_VALIDATED',

  CONTENT_SHARE_LINK_CREATED: 'CONTENT_SHARE_LINK_CREATED',
  CONTENT_SHARE_LINK_REVOKED: 'CONTENT_SHARE_LINK_REVOKED',
  CONTENT_SHARE_LINK_EXPIRED: 'CONTENT_SHARE_LINK_EXPIRED',
  CONTENT_KINTALE_INGESTED: 'CONTENT_KINTALE_INGESTED',
  CONTENT_KINTALE_PHOTO_UPLOADED: 'CONTENT_KINTALE_PHOTO_UPLOADED',
  CONTENT_KINTALE_COMMENT_POSTED: 'CONTENT_KINTALE_COMMENT_POSTED',
  CONTENT_KINTALE_NOTE_ADDED: 'CONTENT_KINTALE_NOTE_ADDED',

  // Billing audit IS captured (creation/payment-status events), but per the
  // 2026-05-19 audit-scope decision we do NOT audit:
  //  - card / payment-method contents
  //  - billing reads (statement/invoice GET calls)
  // Only state transitions (created/paid/failed/method-changed) get logged
  // because they are needed to investigate disputed activity.
  BILLING_INVOICE_CREATED: 'BILLING_INVOICE_CREATED',
  // A quote is an invoice in QUOTE status (no separate model). The createQuote
  // callable mints it and the household answers it through acceptQuote /
  // denyQuote (portal/quoteDecision.ts), which are what finally emit the
  // quote.accepted and quote.denied catalog keys. This comment used to claim
  // the accept/deny flow already existed somewhere; it did not, and neither key
  // had an emitter anywhere in the repo until 2026-08-18 (issue #385).
  BILLING_QUOTE_CREATED: 'BILLING_QUOTE_CREATED',
  /** The household accepted a quote, so it is a bill from that moment on. */
  BILLING_QUOTE_ACCEPTED: 'BILLING_QUOTE_ACCEPTED',
  /** The household declined a quote. A different fact from the operator cancelling one. */
  BILLING_QUOTE_DENIED: 'BILLING_QUOTE_DENIED',
  /**
   * The office revised a declined quote and sent it back out
   * (admin/resendQuote.ts, issue #448). The resend CLEARS the decline off the
   * doc, so this entry is the only lasting record that the household ever said
   * no to it.
   */
  BILLING_QUOTE_RESENT: 'BILLING_QUOTE_RESENT',
  /**
   * #2087: a quote saved with "Send to kinfolk now" off (a draft only the
   * office sees) was sent to the household, who can answer it from then on.
   */
  BILLING_QUOTE_SENT: 'BILLING_QUOTE_SENT',
  /**
   * #2088: the office turned a quote into a draft invoice. The household hears
   * about the invoice when the office sends it.
   */
  BILLING_QUOTE_CONVERTED: 'BILLING_QUOTE_CONVERTED',
  /** #2088: the office withdrew a quote. It is cancelled and its visits went back on the list. */
  BILLING_QUOTE_WITHDRAWN: 'BILLING_QUOTE_WITHDRAWN',
  BILLING_INVOICE_PAID: 'BILLING_INVOICE_PAID',
  BILLING_INVOICE_FAILED: 'BILLING_INVOICE_FAILED',
  // #2344: a card was declined on an invoice that was already paid, or after
  // the payment from the same checkout had landed. The household is sent no
  // "charge failed" notice for it; this line is what the owner sees instead.
  BILLING_CARD_DECLINED_AFTER_PAYMENT: 'BILLING_CARD_DECLINED_AFTER_PAYMENT',
  // #884: an account credit payment notification was retried
  // CREDIT_NOTICE_MAX_ATTEMPTS times and never delivered. The name carries
  // NOTIFICATION so the admin activity feeds (web, Android, desktop) file it
  // under their Notifications chip.
  BILLING_PAYMENT_NOTIFICATION_GAVE_UP: 'BILLING_PAYMENT_NOTIFICATION_GAVE_UP',
  BILLING_RECEIPT_ISSUED: 'BILLING_RECEIPT_ISSUED',
  // Stage 3 / 16.2: a PDF render of an invoice was generated + stored (admin
  // download or kinfolk-portal download). The doc id only; no PII in payload.
  BILLING_INVOICE_PDF_GENERATED: 'BILLING_INVOICE_PDF_GENERATED',
  BILLING_PAYMENT_METHOD_CHANGED: 'BILLING_PAYMENT_METHOD_CHANGED',
  // Manual on-demand resend of an invoice reminder for ONE invoice
  // (sendInvoiceReminder callable). Mirrors the per-invoice dispatch the
  // invoiceRemindersCron does on its daily scan, but admin-initiated now.
  BILLING_REMINDER_SENT: 'BILLING_REMINDER_SENT',
  // Admin reviews and sends a DRAFT invoice to the household
  // (reviewAndSendDraftInvoice callable): DRAFT -> open, dispatches the
  // invoice.new notification. Distinct from BILLING_INVOICE_CREATED because
  // the invoice doc already existed as a draft; this is the review/publish
  // step, not the mint step.
  BILLING_DRAFT_INVOICE_SENT: 'BILLING_DRAFT_INVOICE_SENT',
  // Task 5.1: an invoice's fields and/or its line items were edited
  // (updateInvoice callable). Logged because it can CHANGE WHAT IS OWED after
  // the household has already seen a figure, which is exactly the kind of
  // state transition the note above says must be investigable.
  BILLING_INVOICE_UPDATED: 'BILLING_INVOICE_UPDATED',
  // Task 5.1: an invoice was archived or restored (archiveInvoice /
  // unarchiveInvoice). Archiving hides it from the operator's default view and
  // from the outstanding totals, so it is a deliberate decision to stop
  // chasing money, not a cosmetic filter.
  BILLING_INVOICE_ARCHIVED: 'BILLING_INVOICE_ARCHIVED',
  BILLING_INVOICE_UNARCHIVED: 'BILLING_INVOICE_UNARCHIVED',
  // #2090: the owner wrote off what was left on an invoice (writeOffInvoice).
  // Real money given up, so it is its own line, never folded into an archive.
  BILLING_INVOICE_WRITTEN_OFF: 'BILLING_INVOICE_WRITTEN_OFF',
  // #1113: the operator retried closing the open Stripe payment links of a
  // paid invoice after the automatic pass could not (retryInvoiceCheckoutClose).
  BILLING_CHECKOUT_CLOSE_RETRIED: 'BILLING_CHECKOUT_CLOSE_RETRIED',
  // W2-1 (ADR-0002): the invoice<->session link was manually curated through
  // linkInvoiceSessions (both directions in one transaction). Logged because
  // the link decides which visits an invoice bills for, so moving it after a
  // household has seen a figure is investigable state.
  BILLING_INVOICE_SESSIONS_LINKED: 'BILLING_INVOICE_SESSIONS_LINKED',
  // #408: completed work was taken out of the un-invoiced queue without being
  // billed, or put back into it (setSessionDoNotInvoice). Two keys rather than
  // one flag inside a payload, for the same reason the dispute keys are split:
  // "what have we decided never to bill for" has to be answerable by querying
  // `event`, and a decision not to charge a household for real work is exactly
  // what somebody asks about six months later.
  BILLING_SESSION_DO_NOT_INVOICE_SET: 'BILLING_SESSION_DO_NOT_INVOICE_SET',
  BILLING_SESSION_DO_NOT_INVOICE_CLEARED: 'BILLING_SESSION_DO_NOT_INVOICE_CLEARED',
  // W2-1 (ADR-0002): a row was created in the ROOT payments collection
  // (recordPayment callable): the display ledger the payment screens read,
  // distinct from BILLING_INVOICE_PAID which covers the invoice-settling
  // subcollection write in markInvoicePaid.
  BILLING_PAYMENT_RECORDED: 'BILLING_PAYMENT_RECORDED',
  // A cardholder's bank pulled a settled card payment back (`stripeWebhook`,
  // `charge.dispute.created` / `charge.dispute.closed`). Audited at `critical`
  // because it is the one place money leaves the account without anybody here
  // deciding it should, and because the invoice DELIBERATELY keeps reading
  // paid: this entry plus the invoice's `disputeStatus` flag ARE the record
  // that the money is contested. See `billing/stripeDispute.ts` for why
  // un-paying the invoice would be the dishonest answer, not the safe one.
  BILLING_PAYMENT_DISPUTED: 'BILLING_PAYMENT_DISPUTED',
  // The resolution (won / lost / warning_closed). Its own key rather than a
  // flag inside the payload for the same reason NOTIFICATIONS_UNARCHIVE is
  // separate: the trail is queried by `event`, so "which disputes have closed,
  // and how" must be answerable without reading every payload.
  BILLING_PAYMENT_DISPUTE_CLOSED: 'BILLING_PAYMENT_DISPUTE_CLOSED',
  // The money itself moving (`charge.dispute.funds_withdrawn` /
  // `charge.dispute.funds_reinstated`), which is a DIFFERENT fact from where the
  // contest stands: a dispute sits at `needs_response` for weeks with the
  // balance already debited. Separate keys for the same reason the close is
  // separate. "Which disputes have actually taken money out of the balance"
  // has to be answerable by querying `event`, not by reading every payload.
  // Withdrawal is `critical` (money gone, and nobody here decided it should be);
  // the reinstatement is the good half and is audited at `info`.
  BILLING_PAYMENT_DISPUTE_FUNDS_WITHDRAWN: 'BILLING_PAYMENT_DISPUTE_FUNDS_WITHDRAWN',
  BILLING_PAYMENT_DISPUTE_FUNDS_REINSTATED: 'BILLING_PAYMENT_DISPUTE_FUNDS_REINSTATED',
  // A SECOND Stripe payment landed on an invoice that had already taken one
  // (`stripeWebhook`, issue #826). Its own key rather than a payload flag on
  // BILLING_INVOICE_PAID, because the invoice was NOT paid again: the money
  // went to the household's account balance instead, and "which households paid
  // twice" has to be answerable by querying `event`.
  //
  // `critical`, on the same grounds as the dispute keys: money moved in a way
  // nobody here decided it should, and with no refunds ever (operator ruling,
  // 2026-08-06) an account-balance credit is the entire remedy. Somebody has to
  // know it happened.
  BILLING_PAYMENT_DUPLICATE_CREDITED: 'BILLING_PAYMENT_DUPLICATE_CREDITED',
  // Docket Q5 (2026-09-27): the webhook no longer writes the event above. A card
  // charge that lands on an invoice already paid (or a stale checkout round) is
  // recorded as an UNAPPLIED payment linked to the invoice and flagged for the
  // admin, who decides what it becomes. Account credit only when the admin
  // enters an amount (#988); never a refund. The old key stays for the entries
  // already written under it.
  BILLING_PAYMENT_UNAPPLIED: 'BILLING_PAYMENT_UNAPPLIED',
  // The owner gave a household account credit by hand, with a reason
  // (`admin/giveAccountCredit.ts`, operator ruling 2026-09-27, docket Q6).
  // The only path that adds credit with no payment behind it.
  BILLING_ACCOUNT_CREDIT_GIVEN: 'BILLING_ACCOUNT_CREDIT_GIVEN',
  // #1872: the admin applied an amount of a household's account credit to one
  // open invoice (`admin/applyAccountCredit.ts`, operator ruling 2026-11-11).
  // The only path that spends credit, and only by an amount she enters.
  BILLING_ACCOUNT_CREDIT_APPLIED: 'BILLING_ACCOUNT_CREDIT_APPLIED',
  // #1003: the owner decided what an unapplied card payment becomes: some or
  // all of it as account credit, some or all of it on another open invoice of
  // the same household, and the rest kept as recorded.
  // `admin/resolveUnappliedPayment.ts`.
  BILLING_UNAPPLIED_PAYMENT_DECIDED: 'BILLING_UNAPPLIED_PAYMENT_DECIDED',

  THEME_BRAND_TOKENS_UPDATED: 'THEME_BRAND_TOKENS_UPDATED',
  THEME_KINFOLK_OVERRIDES_UPDATED: 'THEME_KINFOLK_OVERRIDES_UPDATED',


  NOTIFICATION_DISPATCHED: 'NOTIFICATION_DISPATCHED',
  NOTIFICATION_RECEIVED: 'NOTIFICATION_RECEIVED',
  NOTIFICATION_VIEWED: 'NOTIFICATION_VIEWED',

  BOOKING_SUBMITTED: 'BOOKING_SUBMITTED',
  PROFILE_UPDATED: 'PROFILE_UPDATED',

  // #901: `families/{id}/homeAccess/current` was written (saveHomeAccess). Its
  // own event rather than PROFILE_UPDATED, for two reasons: the two callables
  // write different documents, and `reportTruncatedCustomFields.ts` reads
  // PROFILE_UPDATED entries whose `payload.fields` names `customFields` as its
  // evidence that a portal save touched `families/{id}` itself, which a home
  // access save did not.
  //
  // The payload carries FIELD NAMES ONLY. The fields behind this event are the
  // gate code, the key location and the Wi-Fi password; a value copied in here
  // would be a second store of a household secret, with a wider reader set than
  // the document it came from and no way to take it back once chained.
  HOME_ACCESS_UPDATED: 'HOME_ACCESS_UPDATED',

  // #447: the Kin tagged in one `media_files` doc were changed (saveMediaTags).
  // Audited for the same reason PROFILE_UPDATED is: a tag says a named animal
  // was present at a visit, which is a claim about a household's record, and
  // until this callable landed the field was writable by any admin client with
  // nothing recorded at all. The payload carries the before and after lists, so
  // an accidental clear is recoverable from the trail rather than gone.
  MEDIA_TAGS_UPDATED: 'MEDIA_TAGS_UPDATED',

  // #397 S2: a `media_files` doc was destroyed (deleteMediaFile). The row is
  // gone once this fires, so the trail is the only surviving record that the
  // file existed and who removed it. The payload carries `storageUrl` because
  // the Cloudinary asset outlives the document (see deleteMediaFile.ts), and
  // that URL is the only route back to it afterwards.
  MEDIA_FILE_DELETED: 'MEDIA_FILE_DELETED',
  // ISSUE #519: the two retention purges, one entry per RUN rather than per
  // deleted document. A run that clears three thousand route points would
  // otherwise write three thousand chained audit entries and drown the trail it
  // exists to keep readable; the entry carries the count, the cutoff, and which
  // retention setting produced it, which is what an operator asking "what
  // happened to my routes" actually needs. A run that deletes nothing still
  // writes one, because "the job ran and found nothing" and "the job did not
  // run" are different answers.
  RETENTION_ROUTES_PURGED: 'RETENTION_ROUTES_PURGED',
  RETENTION_DRAFTS_PURGED: 'RETENTION_DRAFTS_PURGED',
  // A run that refused: the window was unreadable, zero, negative or absurd, so
  // nothing was deleted. Recorded at `warn` because a purge silently not running
  // is how an archive quietly grows forever.
  RETENTION_PURGE_SKIPPED: 'RETENTION_PURGE_SKIPPED',

  // formSchema admin authoring callables (saveFormSchema / deleteFormSchema).
  // Already SCREAMING_SNAKE per memory project_orphan_triage_shipped, kept
  // unchanged.
  SAVE_FORM_SCHEMA: 'SAVE_FORM_SCHEMA',
  DELETE_FORM_SCHEMA: 'DELETE_FORM_SCHEMA',

  // Orphan KinTale triage actions (M5 server-bound replacement for client-
  // emitted audits). Action types here match the SCREAMING_SNAKE strings
  // used in AuntieOS Android repo + Web __fb bridge prior to the refactor.
  TRIAGE_ORPHAN_REPORT_ASSIGN: 'TRIAGE_ORPHAN_REPORT_ASSIGN',
  TRIAGE_ORPHAN_REPORT_DUPLICATE: 'TRIAGE_ORPHAN_REPORT_DUPLICATE',
  TRIAGE_ORPHAN_REPORT_ARCHIVE: 'TRIAGE_ORPHAN_REPORT_ARCHIVE',

  // #1631: an unsent `kin_care_reports` draft deleted by hand
  // (deleteKinTaleReportDraft), not by the purgeOldDrafts retention job.
  KINTALE_REPORT_DRAFT_DELETED: 'KINTALE_REPORT_DRAFT_DELETED',
  // #1563: a `generated_drafts` KinTale sent to its household as a
  // `kin_care_reports` doc (publishGeneratedDraft), and an unsent one deleted
  // (deleteGeneratedDraft).
  KINTALE_DRAFT_PUBLISHED: 'KINTALE_DRAFT_PUBLISHED',
  KINTALE_DRAFT_DELETED: 'KINTALE_DRAFT_DELETED',
  // #2921: any other unsent Communicate draft deleted (email, text, push,
  // social, blog, general). The sentence says which.
  MESSAGE_DRAFT_DELETED: 'MESSAGE_DRAFT_DELETED',

  ERROR_RULE_DENY: 'ERROR_RULE_DENY',
  ERROR_FUNCTION_FAILURE: 'ERROR_FUNCTION_FAILURE',

  // Admin feature-flag toggles (setFeatureFlags callable).
  ADMIN_FEATURE_FLAGS_UPDATED: 'ADMIN_FEATURE_FLAGS_UPDATED',
  // #713: one tag was deleted from a business_settings vocabulary AND stripped
  // off every kinfolk (or kin) doc carrying it. Audited because the strip is
  // not recoverable: the vocabulary row can be re-added, but which households
  // held the tag is gone the moment the batch commits. The payload carries the
  // record ids so the trail can answer that.
  BUSINESS_TAG_REMOVED: 'BUSINESS_TAG_REMOVED',
  // #2205: tags added to, or recoloured on, a business_settings tag list
  // through changeBusinessTags, one named tag at a time. Payload lists each
  // change as { action, scope, name }.
  BUSINESS_TAGS_CHANGED: 'BUSINESS_TAGS_CHANGED',
  // #1990: one tag renamed on a business_settings tag list AND on every
  // kinfolk (or kin) doc carrying it. Payload { scope, from, to,
  // recordsTouched, recordIds }.
  BUSINESS_TAG_RENAMED: 'BUSINESS_TAG_RENAMED',
  // #1593: Settings saved through saveBusinessSettings. Payload names the
  // top-level fields the save changed, never their values.
  BUSINESS_SETTINGS_UPDATED: 'BUSINESS_SETTINGS_UPDATED',

  // Care-ops session callables (1E §A.9): server-bound create + reschedule of
  // kin_care_sessions, replacing client-side patches so the audit is bound to
  // the mutation. Series-level approve/cancel (1G) on the parent booking doc.
  CREATE_KINCARE_SESSION: 'CREATE_KINCARE_SESSION',
  RESCHEDULE_BOOKING: 'RESCHEDULE_BOOKING',
  APPROVE_BOOKING_SERIES: 'APPROVE_BOOKING_SERIES',
  CANCEL_BOOKING_SERIES: 'CANCEL_BOOKING_SERIES',
  // Batch transition of N individual booking visits at once
  // (batchUpdateBookings callable): APPROVE -> confirmed, REJECT/CANCEL ->
  // cancelled (kinCares envelope ids, mirrored onto kin_care_sessions), or
  // APPROVE -> ACCEPTED, REJECT/CANCEL -> REJECTED (android's native
  // enhanced_bookings ids). Applied per-id and audited as one batch action.
  BOOKING_BATCH_ACTION: 'BOOKING_BATCH_ACTION',
  // #438: an operator ruled on a kinfolk's cancellation ask
  // (resolveBookingCancellationRequest). Separate from BOOKING_BATCH_ACTION,
  // which records the office cancelling of its own accord: this one records an
  // ANSWER to a household that asked, and a decline changes no status at all,
  // so it would otherwise leave no trace of a decision anyone made.
  CANCEL_REQUEST_RESOLVED: 'CANCEL_REQUEST_RESOLVED',
  // #1408: an operator answered a household's request to remove a Kin with
  // history (resolveKinRemovalRequest): archived it, or declined. A decline
  // changes no Kin, so this is the only trace of that decision.
  KIN_REMOVAL_REQUEST_RESOLVED: 'KIN_REMOVAL_REQUEST_RESOLVED',
  // #1493: the admin's Kin Archive / Restore (setKinArchived, #1492). Admin
  // Android wrote these same actionTypes from the client and web wrote none;
  // the callable now writes one for every client, and the values are
  // unchanged so the Activity Log reads old and new entries alike.
  ARCHIVE_KIN: 'ARCHIVE_KIN',
  RESTORE_KIN: 'RESTORE_KIN',
  // A3: ONE operator transition on ONE flat `kin_care_sessions` row
  // (transitionBookingStatus callable): APPROVE / REJECT / CANCEL / COMPLETE.
  // These four used to be a bare client `updateDoc` on the session document
  // with no audit at all; the callable is now their only path. The payload
  // records the action the operator CHOSE alongside the from/to statuses, which
  // is the only place the reject-vs-cancel distinction survives: the collection
  // stores both outcomes as `CANCELLED`.
  BOOKING_STATUS_TRANSITION: 'BOOKING_STATUS_TRANSITION',
  // The same callable REFUSING: a missing session, a status the state machine
  // cannot read, or a transition illegal from the row's current status. Logged
  // because "who tried to complete a cancelled visit" is exactly the question
  // an audit trail exists to answer, and a success-only trail cannot.
  BOOKING_TRANSITION_REFUSED: 'BOOKING_TRANSITION_REFUSED',
  // #397 L19: the IN-VISIT clock on one flat `kin_care_sessions` row
  // (setVisitLifecycle callable): On my way / Arrived / Departed / Undo
  // arrival. Kept apart from BOOKING_STATUS_TRANSITION above, which records the
  // four OPERATOR decisions, because the two answer different questions after
  // the fact: that one is "who approved, cancelled or completed this visit",
  // this one is "when did the Auntie actually arrive and leave, and who said
  // so". The payload carries whether the household was told, and why not when
  // it was not, since a clock-in that notified nobody is a different event from
  // one that did.
  VISIT_LIFECYCLE_SET: 'VISIT_LIFECYCLE_SET',
  // The same callable REFUSING: a missing session, an unreadable status, or an
  // action illegal from the row's current status (clocking out of a visit
  // nobody clocked into is the one this exists for). Same reasoning as
  // BOOKING_TRANSITION_REFUSED: a success-only trail cannot answer "who tried".
  VISIT_LIFECYCLE_REFUSED: 'VISIT_LIFECYCLE_REFUSED',
  // #397 L19: an operator edited the descriptive fields of one visit
  // (updateKinCareSession callable): serviceType, notes, duration, the Kin
  // roster. Records the field NAMES written, never their values.
  UPDATE_KINCARE_SESSION: 'UPDATE_KINCARE_SESSION',
  // #1822: the owner put a Kin adopted after a booking on the household's
  // upcoming visits (addKinToUpcomingVisits callable). Written only when at
  // least one visit changed; the payload names the Kin and the visit count.
  ADD_KIN_TO_UPCOMING_VISITS: 'ADD_KIN_TO_UPCOMING_VISITS',
  // #582: `verifyVisitArrival` measured a recorded arrival against the
  // household's stored coordinate. Written on EVERY outcome, including the ones
  // that verify nothing (no household coordinate, a fix too imprecise to be
  // evidence), because "the check did not run, and why" is the question an
  // operator asks when a visit completes unverified. The payload carries the
  // distance, the radius and the reported accuracy; it never carries the
  // coordinate the Auntie's device sent, which is measured and discarded.
  VISIT_ARRIVAL_LOCATION_CHECK: 'VISIT_ARRIVAL_LOCATION_CHECK',
  // B6: admin manually blocks a window so kinfolk can't book it (createBlockedTimeSlot).
  CREATE_BLOCKED_TIME_SLOT: 'CREATE_BLOCKED_TIME_SLOT',
  // #574: the same window unblocked again (deleteBlockedTimeSlot). Recorded
  // separately from the create rather than folded into it, because the delete
  // removes the only record the block ever had: once the document is gone,
  // "why was that afternoon closed, and who reopened it" has no other source.
  // Only an operator-authored INTERNAL_MANUAL slot can reach this event; a
  // Google Calendar mirror is refused before the delete.
  DELETE_BLOCKED_TIME_SLOT: 'DELETE_BLOCKED_TIME_SLOT',
  // #2025: the same window's time or reason changed (updateBlockedTimeSlot),
  // with the window as it was on the payload. Only an INTERNAL_MANUAL slot.
  UPDATE_BLOCKED_TIME_SLOT: 'UPDATE_BLOCKED_TIME_SLOT',
  // Booking-write busy-conflict guard (`lib/bookingBusyConflict.ts`): an admin
  // explicitly booked over a Google Calendar busy import via
  // `overrideBusyConflict: true`. Never emitted for a kinfolk-initiated
  // request, which has no override. Logged because it is the one moment the
  // operator knowingly double-books their own calendar, which is exactly the
  // state a later "why is this visit here" question needs to find.
  BOOKING_BUSY_CONFLICT_OVERRIDDEN: 'BOOKING_BUSY_CONFLICT_OVERRIDDEN',
  // Visit-overlap guard (`lib/visitOverlapConflict.ts`, #397 M11/M12/M13): an
  // admin explicitly wrote over a visit that was already on the books, via
  // `overrideVisitConflict: true` — a second visit in the same window, a visit
  // dragged onto another, or a blocked-out window a promised visit occupies.
  // The sibling of BOOKING_BUSY_CONFLICT_OVERRIDDEN and separate from it,
  // because the two answer different questions after the fact: that one is
  // "the operator booked over their own calendar", this one is "the operator
  // double-booked an hour that was already promised".
  VISIT_OVERLAP_CONFLICT_OVERRIDDEN: 'VISIT_OVERLAP_CONFLICT_OVERRIDDEN',

  // O-8 AI copy gen: staff creates a tale-title backfill batch
  // (aiBackfillTaleTitles callable) and the poll cron applies the finished
  // results to kin_care_reports (aiBatchPollCron).
  AI_TALE_TITLES_BATCH_CREATED: 'AI_TALE_TITLES_BATCH_CREATED',
  AI_TALE_TITLES_APPLIED: 'AI_TALE_TITLES_APPLIED',

  // Bulk mark-as-read of the caller's own notifications
  // (bulkMarkNotificationsRead callable). Companion to the single
  // NOTIFICATION_VIEWED markNotificationRead emits.
  NOTIFICATIONS_BULK_READ: 'NOTIFICATIONS_BULK_READ',

  // Recipient (or admin) archives notification(s) out of the active inbox
  // (archiveNotification / bulkArchiveNotifications callables). Sets
  // `archivedAt`; recipient-scoped exactly like the mark-read guard.
  NOTIFICATIONS_ARCHIVE: 'NOTIFICATIONS_ARCHIVE',

  // The inverse (unarchiveNotification / bulkUnarchiveNotifications): a row put
  // back into the active inbox. Its own event rather than a flag inside
  // NOTIFICATIONS_ARCHIVE's payload, because the audit trail is queried by
  // `event`, and folding a restore into the archive event would make "what did
  // this operator file away last week" answerable only by reading payloads.
  NOTIFICATIONS_UNARCHIVE: 'NOTIFICATIONS_UNARCHIVE',

  // Tribal Intel generator (Phase 12 / spec 23): admin create/update/delete of
  // training_documents notes that the nightly reconcile pipeline folds into the
  // targeted client's Dossier and pet Kin411. The write is server-bound so the
  // audit entry is structurally tied to the mutation.
  CREATE_TRAINING_DOCUMENT: 'CREATE_TRAINING_DOCUMENT',
  UPDATE_TRAINING_DOCUMENT: 'UPDATE_TRAINING_DOCUMENT',
  DELETE_TRAINING_DOCUMENT: 'DELETE_TRAINING_DOCUMENT',

  // Integrations / scheduling (slice 8): admin-initiated server-side import of
  // a shared Google Calendar's Busy intervals into private `booking_time_slots`
  // BLOCKED slots. The read + Firestore write happen server-side via ADC so no
  // service-account key ships in any client bundle.
  INTEGRATION_CALENDAR_SYNC: 'INTEGRATION_CALENDAR_SYNC',

  // Task 7.2, the OAuth half: connecting a Google account AuntieOS may WRITE
  // to, dropping that connection, and pushing visits onto the chosen calendar.
  // Kept separate from INTEGRATION_CALENDAR_SYNC above because the blast radius
  // differs: that one imports availability through a service account, these act
  // on a real person's calendar under their own consent. The payloads carry the
  // account address and counts and NEVER the refresh token, because an audit
  // entry is readable by any Auntie, which is exactly who must not be handed a
  // standing credential.
  INTEGRATION_CALENDAR_CONNECTED: 'INTEGRATION_CALENDAR_CONNECTED',
  INTEGRATION_CALENDAR_DISCONNECTED: 'INTEGRATION_CALENDAR_DISCONNECTED',
  INTEGRATION_CALENDAR_PUSH: 'INTEGRATION_CALENDAR_PUSH',

  // Stage 2 step 5 (Communicate external send): admin sends a one-off email or
  // SMS to an arbitrary recipient. The recipient is REDACTED in the audit
  // payload (masked local-part / middle digits) so the activity_log never
  // stores a plaintext contact for a one-off blast. EXTERNAL_SUPPRESSION_ADDED
  // records an opt-out written to `message_suppressions` so future sends are
  // blocked at the source.
  EXTERNAL_MESSAGE_SENT: 'EXTERNAL_MESSAGE_SENT',
  EXTERNAL_SUPPRESSION_ADDED: 'EXTERNAL_SUPPRESSION_ADDED',
  // #1083: an admin cleared a hard bounce on an address in `message_suppressions`. An
  // opt-out is never cleared. actorUid is who cleared it; the address is redacted.
  EXTERNAL_SUPPRESSION_CLEARED: 'EXTERNAL_SUPPRESSION_CLEARED',

  // Stage 2 step 6 (Communicate broadcast): admin saves a reusable audience
  // segment (a saved kinfolk filter) and sends a multichannel broadcast
  // (in-app / email / sms / push) to everyone the segment resolves to. The
  // broadcast audit payload carries per-channel sent/skipped/failed counts and
  // never a plaintext recipient (the fan-out honors message_suppressions and
  // records only aggregate counts in `broadcasts`).
  AUDIENCE_SEGMENT_SAVED: 'AUDIENCE_SEGMENT_SAVED',
  AUDIENCE_SEGMENT_DELETED: 'AUDIENCE_SEGMENT_DELETED',
  BROADCAST_SENT: 'BROADCAST_SENT',
  // #823. A broadcast whose fan-out was stopped part-way by the operator. Its own
  // event rather than a SENT with a different sentence, because "we contacted 900
  // households and deliberately did not contact the other 4,100" is the kind of
  // fact somebody reads the audit trail to find, and a SENT row would bury it.
  // Nothing already sent is recalled; the payload's `sent` / `neverSent` split is
  // the whole record.
  BROADCAST_STOPPED: 'BROADCAST_STOPPED',

  // Marketing blasts: a SCHEDULED campaign, as against the broadcast above,
  // which sends now. The payload carries the blast id, the catalog key, the
  // fire time and the dispatched/suppressed counts, and never a recipient: the
  // audience is described by its criteria, exactly as a broadcast's is.
  // CANCELLED records a queued campaign called back before it fired, with the
  // number of scheduled copies deleted.
  MARKETING_BLAST_SCHEDULED: 'MARKETING_BLAST_SCHEDULED',
  MARKETING_BLAST_CANCELLED: 'MARKETING_BLAST_CANCELLED',

  // Stage 2 step 7 (Inbox conversations / Message Auntie 16.4): two-way threads
  // between a kinfolk household and the auntie. SENT = kinfolk -> auntie (portal),
  // REPLIED = auntie -> kinfolk (admin). Body is not stored in the audit payload,
  // only the kinfolkId + message id.
  CONVERSATION_MESSAGE_SENT: 'CONVERSATION_MESSAGE_SENT',
  CONVERSATION_REPLIED: 'CONVERSATION_REPLIED',
  // markAllThreadsRead: ONE row for the whole bulk clear, carrying the count and
  // the thread ids it touched. A state change over other people's messages
  // should be attributable, the same reason the notifications bulk read is.
  CONVERSATIONS_BULK_READ: 'CONVERSATIONS_BULK_READ',

  // RULING O-6 (docs/RULING_O-6_OPERATOR_TRUST_2026-07-13.md) hardening 2:
  // staff cross-tenant power is total (any kinfolkId, any household), so the
  // audit trail is the compensating control.
  //
  // #1839, operator ruling 2026-11-12 (reverses O-6 for the owner only): an
  // AUNTIE's look at a household. resolveKinfolkAccess is the one writer; it
  // writes the line, with her name and the household's in the description,
  // when she resolves a household (her assigned tribes included), at most once
  // per household per ten-minute window, so one screen open is one line. The
  // owner's own looks write nothing on any path. Rows stored before the ruling
  // carry the owner's looks too, under the same key; the admin clients show
  // every row of this kind as "Household opened" in plain words.
  OPERATOR_CROSSTENANT_ACCESS: 'OPERATOR_CROSSTENANT_ACCESS',

  // Dashboard-widget ops (AO-39/40/41): admin-only quick-log + tracker writes.
  // All go through server-bound callables so the audit entry is structurally
  // tied to the mutation. Reads (listExpenses/listSupplies/listExpirations/
  // optimizeRoute) are NOT audited, matching the read-callable convention.
  EXPENSE_LOGGED: 'EXPENSE_LOGGED',
  SUPPLY_ADJUSTED: 'SUPPLY_ADJUSTED',
  SUPPLY_UPSERTED: 'SUPPLY_UPSERTED',
  EXPIRATION_UPSERTED: 'EXPIRATION_UPSERTED',
  // A brand logo was set or cleared on `business_settings`
  // (confirmBrandAssetUpload). Payload carries the kind (businessLogo /
  // portalLogo) and the action, never the URL: the asset is operator-supplied
  // branding, and the doc itself is the record of what it currently is.
  BRANDING_ASSET_UPDATED: 'BRANDING_ASSET_UPDATED',
  // #957: the shared email frame (`business_settings/email_frame`) was saved
  // or reset (saveEmailFrame). Payload names each changed field with its new
  // value, or null for a reset: colors, short text and an image URL.
  EMAIL_FRAME_UPDATED: 'EMAIL_FRAME_UPDATED',

  // Shared `vet_clinics` catalog writes (punchlist B4). Until these landed, the
  // only mutation on this collection was `submitVetClinic` (create, unaudited)
  // plus two DIRECT client writes from the Kotlin trees, so a clinic's phone
  // number could be changed, or the row hard-deleted, with nothing recorded.
  //
  // This collection is audited where the create path is not, because an update
  // FANS OUT: correcting a clinic rewrites the denormalized name/phone/address
  // on every `kinfolk` doc linked to it. One call can therefore change the
  // number a sitter dials in an emergency across many households, so the
  // payload carries that household count and the trail says how far it reached.
  VET_CLINIC_UPDATED: 'VET_CLINIC_UPDATED',
  // Archive and unarchive share one event, separated by `payload.archived`,
  // matching the set-and-clear-on-one-doc convention in CALLABLE_CONTRACT.md.
  VET_CLINIC_ARCHIVED: 'VET_CLINIC_ARCHIVED',
  // Refusals: a duplicate rename, a missing clinic, a redundant archive flip.
  // A success-only trail cannot answer "who tried to rename a clinic onto
  // another one", which is the shape an accidental catalog merge takes.
  VET_CLINIC_WRITE_REFUSED: 'VET_CLINIC_WRITE_REFUSED',
  // #909: a household created through `createKinfolk`. The admin clients wrote
  // this same actionType through `logActivity` until the create moved server
  // side, and the rules closed direct creates; the value is unchanged so the
  // Activity Log reads old and new entries alike. A `duplicateOf` answer writes
  // nothing and is not audited.
  CREATE_KINFOLK: 'CREATE_KINFOLK',

  // #1049: `saveEmergencyContacts` refused a save from a caller who may edit
  // that household's contacts (an invalid contact, a household member, none at
  // all, a deleted household). Emergency Contacts are required
  // (D-829-EMERGENCY-CONTACT), so a household whose save keeps being refused is
  // one the operator needs to see. Written on every client's refusal, the
  // portals included. The payload carries the household, the error code and the
  // refusal message with any phone-shaped digits masked; never a name or phone.
  EMERGENCY_CONTACT_SAVE_REFUSED: 'EMERGENCY_CONTACT_SAVE_REFUSED',

  // #1935: an admin changed what a notification says by text message or by
  // push (`saveTemplateChannels`). The payload names the template and which
  // channels changed, never the wording itself.
  ADMIN_TEMPLATE_WORDING_UPDATED: 'ADMIN_TEMPLATE_WORDING_UPDATED',
  // ── Declared ahead of their writers (#1820) ──────────────────────────────
  // The Activity Log lane lands as a chain of PRs that each add lines for
  // actions that leave none today. Their keys are declared here in one go, with
  // a title each in AUDIT_EVENT_TITLES below, so those PRs do not all edit this
  // object. A key with no writer yet is harmless: nothing emits it.

  // A notification marked unread again. It was written as NOTIFICATION_VIEWED,
  // which reads as the opposite of what happened.
  NOTIFICATION_MARKED_UNREAD: 'NOTIFICATION_MARKED_UNREAD',
  // A payment that leaves a balance. It was written as BILLING_INVOICE_PAID.
  BILLING_PAYMENT_PARTIAL: 'BILLING_PAYMENT_PARTIAL',
  // A notice that did not go out, or not on every channel: held by the send
  // switch, turned off, a channel the household switched off, no sign-in, no
  // address, or a send that failed. It was written as NOTIFICATION_DISPATCHED
  // (#1819) or not at all (#1905). Writer: `notifications/noticeAudit.ts`.
  NOTIFICATION_NOT_SENT: 'NOTIFICATION_NOT_SENT',

  // Kinfolk and Kin records. CREATE_KINFOLK, ARCHIVE_KIN and RESTORE_KIN above
  // already exist; these are the edits that left no line.
  UPDATE_KINFOLK: 'UPDATE_KINFOLK',
  UPDATE_KINFOLK_TAGS: 'UPDATE_KINFOLK_TAGS',
  ARCHIVE_KINFOLK: 'ARCHIVE_KINFOLK',
  RESTORE_KINFOLK: 'RESTORE_KINFOLK',
  CREATE_KIN: 'CREATE_KIN',
  UPDATE_KIN: 'UPDATE_KIN',
  UPDATE_KIN_TAGS: 'UPDATE_KIN_TAGS',
  SECONDARY_KINFOLK_SAVED: 'SECONDARY_KINFOLK_SAVED',
  SECONDARY_KINFOLK_REMOVED: 'SECONDARY_KINFOLK_REMOVED',
  HOUSEHOLD_DATA_SAVED: 'HOUSEHOLD_DATA_SAVED',

  // A KinTale sent from the visit composer, and KinTale template upkeep.
  CONTENT_KINTALE_SENT: 'CONTENT_KINTALE_SENT',
  KINTALE_TEMPLATE_CREATED: 'KINTALE_TEMPLATE_CREATED',
  KINTALE_TEMPLATE_SAVED: 'KINTALE_TEMPLATE_SAVED',
  KINTALE_TEMPLATE_ARCHIVED: 'KINTALE_TEMPLATE_ARCHIVED',
  KINTALE_TEMPLATE_RESTORED: 'KINTALE_TEMPLATE_RESTORED',
  KINTALE_TEMPLATE_DELETED: 'KINTALE_TEMPLATE_DELETED',

  // Email and message templates.
  TEMPLATE_CREATED: 'TEMPLATE_CREATED',
  TEMPLATE_SAVED: 'TEMPLATE_SAVED',
  TEMPLATE_DELETED: 'TEMPLATE_DELETED',
  TEMPLATE_ASSIGNED: 'TEMPLATE_ASSIGNED',
  TEMPLATE_UNASSIGNED: 'TEMPLATE_UNASSIGNED',
  TEMPLATE_CONVERTED: 'TEMPLATE_CONVERTED',

  // The in-visit clock. The admin clients wrote these four through
  // `logActivity` after their own direct write until #2037; the server now
  // writes them from the committed write (`lib/visitStepNotice.ts`), under the
  // same keys, so old and new lines read alike.
  VISIT_ON_MY_WAY: 'VISIT_ON_MY_WAY',
  VISIT_ARRIVED: 'VISIT_ARRIVED',
  VISIT_DEPARTED: 'VISIT_DEPARTED',
  VISIT_UNDO_ARRIVAL: 'VISIT_UNDO_ARRIVAL',
  // #2250: a wrong Departed tap taken back inside its few minutes.
  VISIT_UNDO_DEPARTED: 'VISIT_UNDO_DEPARTED',
} as const;

export type AuditEvent = (typeof AUDIT_EVENTS)[keyof typeof AUDIT_EVENTS];

/**
 * THE LINES ONLY THE SERVER WRITES (#2162). Each key here is one a server
 * writer in `src/` emits itself, through `writeAuditEntry`: a notice dispatched
 * or delivered, a payment or dispute from Stripe, a sign-in, a retention run,
 * and every callable that records its own work (a series approved, a visit
 * moved, a form schema saved). The `logActivity` callable refuses all of them
 * from every sign-in, the owner's included, so a line of this kind always
 * means the server did the thing. A client copy could only be a second line
 * for the same act, or a line for an act that never happened.
 *
 * Keys not listed stay open to the owner, so a new client line needs no change
 * here. A key declared above with no server writer yet (the Kinfolk and Kin
 * record keys) is not listed until a
 * server writer exists. `test/serverOnlyAuditEvents.test.ts` fails when a
 * writer in `src/` emits a key missing here, and when a key here has no writer
 * left.
 */
export const SERVER_ONLY_AUDIT_EVENTS: ReadonlySet<string> = new Set<string>([
  // Sign-in and recovery.
  AUDIT_EVENTS.AUTH_CONTACT_SWAPPED,
  AUDIT_EVENTS.AUTH_LOGIN_FAIL,
  AUDIT_EVENTS.AUTH_LOGIN_SUCCESS,
  AUDIT_EVENTS.AUTH_LOGOUT_ALL,
  AUDIT_EVENTS.AUTH_PASSWORD_RESET_REQUESTED,
  AUDIT_EVENTS.AUTH_RECOVERY_REQUESTED,
  AUDIT_EVENTS.AUTH_RECOVERY_TRIGGERED,
  // Membership, permissions and secrets.
  AUDIT_EVENTS.MEMBERSHIP_INVITE_ACCEPTED,
  AUDIT_EVENTS.MEMBERSHIP_INVITE_AUNTIE_NOTICE_SKIPPED,
  AUDIT_EVENTS.MEMBERSHIP_INVITE_EXPIRED,
  AUDIT_EVENTS.MEMBERSHIP_INVITE_REVOKED,
  AUDIT_EVENTS.MEMBERSHIP_INVITE_SENT,
  AUDIT_EVENTS.MEMBERSHIP_MEMBER_REMOVED,
  AUDIT_EVENTS.MEMBERSHIP_SECONDARY_LABEL_CHANGED,
  AUDIT_EVENTS.MEMBERSHIP_TRIBE_MIGRATED_V1,
  AUDIT_EVENTS.MEMBERSHIP_TRIBE_PROVISIONED,
  AUDIT_EVENTS.PERM_BILLING_GRANTED,
  AUDIT_EVENTS.PERM_BILLING_REVOKED,
  AUDIT_EVENTS.PERM_GRANTED,
  AUDIT_EVENTS.PERM_REVOKED,
  AUDIT_EVENTS.PERM_STAFF_ROLE_REMOVED,
  AUDIT_EVENTS.PERM_OWNER_CLAIM_REMOVED,
  AUDIT_EVENTS.SECRETS_TRIBEPIN_SET,
  AUDIT_EVENTS.SECRETS_TRIBEPIN_VALIDATED,
  AUDIT_EVENTS.OPERATOR_CROSSTENANT_ACCESS,
  // Money.
  AUDIT_EVENTS.BILLING_ACCOUNT_CREDIT_APPLIED,
  AUDIT_EVENTS.BILLING_ACCOUNT_CREDIT_GIVEN,
  AUDIT_EVENTS.BILLING_CARD_DECLINED_AFTER_PAYMENT,
  AUDIT_EVENTS.BILLING_CHECKOUT_CLOSE_RETRIED,
  AUDIT_EVENTS.BILLING_DRAFT_INVOICE_SENT,
  AUDIT_EVENTS.BILLING_INVOICE_ARCHIVED,
  AUDIT_EVENTS.BILLING_INVOICE_CREATED,
  AUDIT_EVENTS.BILLING_INVOICE_FAILED,
  AUDIT_EVENTS.BILLING_INVOICE_PAID,
  AUDIT_EVENTS.BILLING_PAYMENT_PARTIAL,
  AUDIT_EVENTS.BILLING_INVOICE_PDF_GENERATED,
  AUDIT_EVENTS.BILLING_INVOICE_SESSIONS_LINKED,
  AUDIT_EVENTS.BILLING_INVOICE_UNARCHIVED,
  AUDIT_EVENTS.BILLING_INVOICE_UPDATED,
  AUDIT_EVENTS.BILLING_INVOICE_WRITTEN_OFF,
  AUDIT_EVENTS.BILLING_PAYMENT_DISPUTE_CLOSED,
  AUDIT_EVENTS.BILLING_PAYMENT_DISPUTE_FUNDS_REINSTATED,
  AUDIT_EVENTS.BILLING_PAYMENT_DISPUTE_FUNDS_WITHDRAWN,
  AUDIT_EVENTS.BILLING_PAYMENT_DISPUTED,
  AUDIT_EVENTS.BILLING_PAYMENT_NOTIFICATION_GAVE_UP,
  AUDIT_EVENTS.BILLING_PAYMENT_RECORDED,
  AUDIT_EVENTS.BILLING_PAYMENT_UNAPPLIED,
  AUDIT_EVENTS.BILLING_QUOTE_ACCEPTED,
  AUDIT_EVENTS.BILLING_QUOTE_CONVERTED,
  AUDIT_EVENTS.BILLING_QUOTE_CREATED,
  AUDIT_EVENTS.BILLING_QUOTE_DENIED,
  AUDIT_EVENTS.BILLING_QUOTE_RESENT,
  AUDIT_EVENTS.BILLING_QUOTE_SENT,
  AUDIT_EVENTS.BILLING_QUOTE_WITHDRAWN,
  AUDIT_EVENTS.BILLING_RECEIPT_ISSUED,
  AUDIT_EVENTS.BILLING_REMINDER_SENT,
  AUDIT_EVENTS.BILLING_SESSION_DO_NOT_INVOICE_CLEARED,
  AUDIT_EVENTS.BILLING_SESSION_DO_NOT_INVOICE_SET,
  AUDIT_EVENTS.BILLING_UNAPPLIED_PAYMENT_DECIDED,
  AUDIT_EVENTS.EXPENSE_LOGGED,
  AUDIT_EVENTS.SUPPLY_ADJUSTED,
  AUDIT_EVENTS.SUPPLY_UPSERTED,
  AUDIT_EVENTS.EXPIRATION_UPSERTED,
  // Notices, messages and sends.
  AUDIT_EVENTS.NOTIFICATION_DISPATCHED,
  AUDIT_EVENTS.NOTIFICATION_NOT_SENT,
  AUDIT_EVENTS.NOTIFICATION_RECEIVED,
  AUDIT_EVENTS.NOTIFICATION_VIEWED,
  AUDIT_EVENTS.NOTIFICATION_MARKED_UNREAD,
  AUDIT_EVENTS.NOTIFICATIONS_ARCHIVE,
  AUDIT_EVENTS.NOTIFICATIONS_BULK_READ,
  AUDIT_EVENTS.NOTIFICATIONS_UNARCHIVE,
  AUDIT_EVENTS.CONVERSATION_MESSAGE_SENT,
  AUDIT_EVENTS.CONVERSATION_REPLIED,
  AUDIT_EVENTS.CONVERSATIONS_BULK_READ,
  AUDIT_EVENTS.EXTERNAL_MESSAGE_SENT,
  AUDIT_EVENTS.EXTERNAL_SUPPRESSION_ADDED,
  AUDIT_EVENTS.EXTERNAL_SUPPRESSION_CLEARED,
  AUDIT_EVENTS.AUDIENCE_SEGMENT_DELETED,
  AUDIT_EVENTS.AUDIENCE_SEGMENT_SAVED,
  AUDIT_EVENTS.BROADCAST_SENT,
  AUDIT_EVENTS.BROADCAST_STOPPED,
  AUDIT_EVENTS.MARKETING_BLAST_CANCELLED,
  AUDIT_EVENTS.MARKETING_BLAST_SCHEDULED,
  // Bookings and visits the callables and triggers record themselves.
  AUDIT_EVENTS.APPROVE_BOOKING_SERIES,
  AUDIT_EVENTS.CANCEL_BOOKING_SERIES,
  AUDIT_EVENTS.BOOKING_BATCH_ACTION,
  AUDIT_EVENTS.BOOKING_BUSY_CONFLICT_OVERRIDDEN,
  AUDIT_EVENTS.BOOKING_STATUS_TRANSITION,
  AUDIT_EVENTS.BOOKING_SUBMITTED,
  AUDIT_EVENTS.BOOKING_TRANSITION_REFUSED,
  AUDIT_EVENTS.CANCEL_REQUEST_RESOLVED,
  AUDIT_EVENTS.CREATE_BLOCKED_TIME_SLOT,
  AUDIT_EVENTS.DELETE_BLOCKED_TIME_SLOT,
  AUDIT_EVENTS.UPDATE_BLOCKED_TIME_SLOT,
  AUDIT_EVENTS.CREATE_KINCARE_SESSION,
  AUDIT_EVENTS.UPDATE_KINCARE_SESSION,
  AUDIT_EVENTS.ADD_KIN_TO_UPCOMING_VISITS,
  AUDIT_EVENTS.RESCHEDULE_BOOKING,
  AUDIT_EVENTS.VISIT_ARRIVAL_LOCATION_CHECK,
  AUDIT_EVENTS.VISIT_LIFECYCLE_REFUSED,
  AUDIT_EVENTS.VISIT_LIFECYCLE_SET,
  AUDIT_EVENTS.VISIT_OVERLAP_CONFLICT_OVERRIDDEN,
  // #2037: the four clock steps, written from the committed session write. An
  // installed admin client from before #2037 still sends its own copy after the
  // write; refusing it here is what keeps the step to one line.
  AUDIT_EVENTS.VISIT_ON_MY_WAY,
  AUDIT_EVENTS.VISIT_ARRIVED,
  AUDIT_EVENTS.VISIT_DEPARTED,
  AUDIT_EVENTS.VISIT_UNDO_ARRIVAL,
  AUDIT_EVENTS.VISIT_UNDO_DEPARTED,
  AUDIT_EVENTS.INTEGRATION_CALENDAR_CONNECTED,
  AUDIT_EVENTS.INTEGRATION_CALENDAR_DISCONNECTED,
  AUDIT_EVENTS.INTEGRATION_CALENDAR_PUSH,
  AUDIT_EVENTS.INTEGRATION_CALENDAR_SYNC,
  // Households, Kin and their records.
  AUDIT_EVENTS.CREATE_KINFOLK,
  // #2161: setKinfolkArchived, the owner-only Archive / Restore of a household.
  AUDIT_EVENTS.ARCHIVE_KINFOLK,
  AUDIT_EVENTS.RESTORE_KINFOLK,
  // #1959: `saveSecondaryKinfolk` / `removeSecondaryKinfolk` write these after the commit.
  AUDIT_EVENTS.SECONDARY_KINFOLK_SAVED,
  AUDIT_EVENTS.SECONDARY_KINFOLK_REMOVED,
  AUDIT_EVENTS.ARCHIVE_KIN,
  AUDIT_EVENTS.RESTORE_KIN,
  AUDIT_EVENTS.KIN_REMOVAL_REQUEST_RESOLVED,
  AUDIT_EVENTS.HOME_ACCESS_UPDATED,
  AUDIT_EVENTS.EMERGENCY_CONTACT_SAVE_REFUSED,
  AUDIT_EVENTS.PROFILE_UPDATED,
  AUDIT_EVENTS.VET_CLINIC_ARCHIVED,
  AUDIT_EVENTS.VET_CLINIC_UPDATED,
  AUDIT_EVENTS.VET_CLINIC_WRITE_REFUSED,
  // KinTales, media and drafts.
  AUDIT_EVENTS.CONTENT_KINTALE_COMMENT_POSTED,
  AUDIT_EVENTS.CONTENT_KINTALE_INGESTED,
  AUDIT_EVENTS.CONTENT_KINTALE_NOTE_ADDED,
  AUDIT_EVENTS.CONTENT_SHARE_LINK_CREATED,
  AUDIT_EVENTS.CONTENT_SHARE_LINK_EXPIRED,
  AUDIT_EVENTS.CONTENT_SHARE_LINK_REVOKED,
  AUDIT_EVENTS.KINTALE_DRAFT_DELETED,
  AUDIT_EVENTS.MESSAGE_DRAFT_DELETED,
  AUDIT_EVENTS.KINTALE_DRAFT_PUBLISHED,
  AUDIT_EVENTS.KINTALE_REPORT_DRAFT_DELETED,
  // #1821: `sendKinTaleReport` writes the send's line in the send transaction.
  AUDIT_EVENTS.CONTENT_KINTALE_SENT,
  // #1892: `onKinTaleTemplateWrite` writes these from the committed template write.
  AUDIT_EVENTS.KINTALE_TEMPLATE_CREATED,
  AUDIT_EVENTS.KINTALE_TEMPLATE_SAVED,
  AUDIT_EVENTS.KINTALE_TEMPLATE_ARCHIVED,
  AUDIT_EVENTS.KINTALE_TEMPLATE_RESTORED,
  AUDIT_EVENTS.KINTALE_TEMPLATE_DELETED,
  AUDIT_EVENTS.AI_TALE_TITLES_APPLIED,
  AUDIT_EVENTS.AI_TALE_TITLES_BATCH_CREATED,
  AUDIT_EVENTS.MEDIA_FILE_DELETED,
  AUDIT_EVENTS.MEDIA_TAGS_UPDATED,
  // Settings, branding, forms and training.
  AUDIT_EVENTS.ADMIN_FEATURE_FLAGS_UPDATED,
  AUDIT_EVENTS.ADMIN_TEMPLATE_WORDING_UPDATED,
  AUDIT_EVENTS.BRANDING_ASSET_UPDATED,
  AUDIT_EVENTS.BUSINESS_SETTINGS_UPDATED,
  AUDIT_EVENTS.BUSINESS_TAG_REMOVED,
  AUDIT_EVENTS.BUSINESS_TAGS_CHANGED,
  AUDIT_EVENTS.BUSINESS_TAG_RENAMED,
  AUDIT_EVENTS.EMAIL_FRAME_UPDATED,
  AUDIT_EVENTS.THEME_BRAND_TOKENS_UPDATED,
  AUDIT_EVENTS.THEME_KINFOLK_OVERRIDES_UPDATED,
  AUDIT_EVENTS.SAVE_FORM_SCHEMA,
  AUDIT_EVENTS.DELETE_FORM_SCHEMA,
  AUDIT_EVENTS.TEMPLATE_CREATED,
  AUDIT_EVENTS.TEMPLATE_SAVED,
  AUDIT_EVENTS.TEMPLATE_DELETED,
  AUDIT_EVENTS.TEMPLATE_ASSIGNED,
  AUDIT_EVENTS.TEMPLATE_UNASSIGNED,
  AUDIT_EVENTS.CREATE_TRAINING_DOCUMENT,
  AUDIT_EVENTS.DELETE_TRAINING_DOCUMENT,
  AUDIT_EVENTS.UPDATE_TRAINING_DOCUMENT,
  // Upkeep and failures.
  AUDIT_EVENTS.RETENTION_DRAFTS_PURGED,
  AUDIT_EVENTS.RETENTION_PURGE_SKIPPED,
  AUDIT_EVENTS.RETENTION_ROUTES_PURGED,
  AUDIT_EVENTS.TRIAGE_ORPHAN_REPORT_ARCHIVE,
  AUDIT_EVENTS.TRIAGE_ORPHAN_REPORT_ASSIGN,
  AUDIT_EVENTS.TRIAGE_ORPHAN_REPORT_DUPLICATE,
  AUDIT_EVENTS.ERROR_FUNCTION_FAILURE,
]);

/** Exact key match, so a client line such as `AUTH_PASSWORD_CHANGED` is never caught by a prefix. */
export function isServerOnlyAuditEvent(actionType: string): boolean {
  return SERVER_ONLY_AUDIT_EVENTS.has(actionType);
}

/**
 * What `logActivity` answers when a client sends one of the kinds above. Every
 * admin client shows a callable's own sentence as it is (`plainCallableMessage`
 * on web, Android and the desktop console), so this is the text on screen.
 */
export const SERVER_ONLY_EVENT_REFUSAL =
  'This activity is recorded by the system on its own, so it cannot be added from the app.';

/**
 * The title a line carries on the Activity Log, in the operator's words, for
 * the keys declared ahead of their writers (#1820). Brand words keep their
 * casing: Kin, Kinfolk, KinTale.
 *
 * Those keys, plus older keys whose words from the key misread the screen
 * they come from (#2075 Tribal Intel, #2076 notification archive and
 * restore). Any other key still takes its title from the key itself.
 */
export const AUDIT_EVENT_TITLES = {
  NOTIFICATION_MARKED_UNREAD: 'Notification marked unread',
  BILLING_PAYMENT_PARTIAL: 'Part payment recorded',
  NOTIFICATION_NOT_SENT: 'Notification not sent',

  UPDATE_KINFOLK: 'Kinfolk updated',
  UPDATE_KINFOLK_TAGS: 'Kinfolk tags changed',
  ARCHIVE_KINFOLK: 'Kinfolk archived',
  RESTORE_KINFOLK: 'Kinfolk restored',
  CREATE_KIN: 'Kin added',
  UPDATE_KIN: 'Kin updated',
  UPDATE_KIN_TAGS: 'Kin tags changed',
  SECONDARY_KINFOLK_SAVED: 'Secondary Kinfolk saved',
  SECONDARY_KINFOLK_REMOVED: 'Secondary Kinfolk removed',
  HOUSEHOLD_DATA_SAVED: 'Household details saved',

  CONTENT_KINTALE_SENT: 'KinTale sent',
  KINTALE_TEMPLATE_CREATED: 'KinTale template created',
  KINTALE_TEMPLATE_SAVED: 'KinTale template saved',
  KINTALE_TEMPLATE_ARCHIVED: 'KinTale template archived',
  KINTALE_TEMPLATE_RESTORED: 'KinTale template restored',
  KINTALE_TEMPLATE_DELETED: 'KinTale template deleted',

  TEMPLATE_CREATED: 'Template created',
  TEMPLATE_SAVED: 'Template saved',
  TEMPLATE_DELETED: 'Template deleted',
  TEMPLATE_ASSIGNED: 'Template assigned',
  TEMPLATE_UNASSIGNED: 'Template unassigned',
  TEMPLATE_CONVERTED: 'Template converted to visual',

  VISIT_ON_MY_WAY: 'Visit: on my way',
  VISIT_ARRIVED: 'Visit: arrived',
  VISIT_DEPARTED: 'Visit: departed',
  VISIT_UNDO_ARRIVAL: 'Visit: arrival undone',
  VISIT_UNDO_DEPARTED: 'Visit: departure undone',
  NOTIFICATIONS_ARCHIVE: 'Notification archived',
  NOTIFICATIONS_UNARCHIVE: 'Notification restored',
  CREATE_TRAINING_DOCUMENT: 'Tribal Intel note added',
  UPDATE_TRAINING_DOCUMENT: 'Tribal Intel note changed',
  DELETE_TRAINING_DOCUMENT: 'Tribal Intel note deleted',
} as const satisfies Partial<Record<AuditEvent, string>>;

/**
 * #1818, #1881: a stored key as words, brand words in their casing:
 * `CREATE_KINCARE_SESSION` reads "Create KinCare session", never "Create
 * kincare session". The admin clients' `humanizeAction` uses the same table.
 */
const BRAND_WORDS: Readonly<Record<string, string>> = {
  kin: 'Kin',
  kinfolk: 'Kinfolk',
  kintale: 'KinTale',
  kintales: 'KinTales',
  kincare: 'KinCare',
  auntie: 'Auntie',
  tribe: 'Tribe',
  ai: 'AI',
  gps: 'GPS',
  pdf: 'PDF',
  sms: 'SMS',
};
export function brandWords(raw: string): string {
  const words = raw
    .trim()
    .split(/[._\-\s]+/)
    .filter((w) => w !== '')
    .map((w) => BRAND_WORDS[w.toLowerCase()] ?? w.toLowerCase());
  if (words.length === 0) return '';
  const first = words[0]!;
  words[0] = first.charAt(0).toUpperCase() + first.slice(1);
  return words.join(' ');
}

/**
 * #1818: the sentence a line carries when its writer gave none: the line's
 * title in words, from `AUDIT_EVENT_TITLES` or the key itself.
 */
export function auditEventWords(event: string): string {
  const titles: Readonly<Record<string, string>> = AUDIT_EVENT_TITLES;
  return titles[event] ?? brandWords(event);
}
