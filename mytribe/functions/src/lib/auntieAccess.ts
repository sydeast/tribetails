/**
 * THE ENTIRE SERVER-SIDE ADMIN/AUNTIE BOUNDARY, IN ONE LIST.
 *
 * Issue #944, operator ruling 2026-09-22. Spec:
 * docs/superpowers/specs/2026-09-22-admin-auntie-access-design.md
 *
 * An Auntie is a caretaker: a contractor or employee. She sees household
 * information because she cannot do the job without it, and she does not see
 * money, ever. Firestore rules enforce that for direct client reads and writes.
 * They enforce NOTHING for a callable, because a callable runs on the Admin
 * SDK, which does not evaluate rules at all. This file is the other half.
 *
 * WHY A TABLE RATHER THAN 135 EDITED CALL SITES. `wrapAdminCallable` already
 * takes the callable's name and already wraps 135 of them, so the boundary can
 * live in one place instead of being spread one line at a time across the
 * admin tree. Two things follow, and both are the point:
 *
 *   1. A reviewer reads ONE file to see everything an Auntie may invoke.
 *   2. ABSENT MEANS REFUSED. A callable nobody has thought about is owner-only,
 *      a typo in this list grants nothing rather than granting the wrong thing,
 *      and a callable added next month is owner-only until somebody opens it on
 *      purpose. The failure mode of forgetting is a support ticket, not a
 *      breach.
 *
 * HOW TO DECIDE A NEW ENTRY. Same procedure as the rules walk, first match wins:
 *   1. Does it touch invoices, payments, credits, balances, payouts, pricing or
 *      Stripe? Owner. This is the bright line and it has no exceptions.
 *   2. Does it read or write a dossier, or household_bank? Owner.
 *   3. Does it mint, revoke or list a claim, or edit staff/business config?
 *      Owner.
 *   4. Is it marketing, the business phone, security, or audit oversight? Owner.
 *   5. Does the Auntie's job require it: a household or kin record, a visit she
 *      works, a KinTale, media, a 411, the household conversation, her own
 *      schedule or her own notification preferences? Add it here.
 *   6. Destructive (delete, archive, bulk mutate)? Owner, even under 5.
 *   7. Anything else: leave it out, and add the callable to section 12 of the
 *      spec so the operator can rule on it.
 *
 * `test/auntieAccess.test.ts` asserts every name below is a callable this
 * codebase actually exports, so the set cannot rot into strings that gate
 * nothing.
 */

/**
 * The value of the `staffRole` custom claim that means "caretaker". The owner
 * carries `admin: true` and no `staffRole` at all; see `staffGate.ts`.
 */
export const STAFF_ROLE_AUNTIE = 'auntie';

/**
 * Callables an Auntie may invoke. Everything not listed is owner-only.
 *
 * Grouped by the reason, because the reason is what a reviewer is checking.
 */
export const AUNTIE_ALLOWED_CALLABLES: ReadonlySet<string> = new Set<string>([
  // ── KinTales: her core output ──────────────────────────────────────────
  // A KinTale draft is a direct client write governed by firestore.rules, not
  // a callable. These are the callables its lifecycle reaches for, the send
  // among them since #2058.
  'dispatchVisitNotification', // Android + desktop announce a send through this
  'previewVisitNotification', // the clock confirm asks who would be told (#1840)
  'createShareLink', // share a tale with someone outside the household
  'addKinTaleComment', // comments are write-closed in rules; this is the only path
  'getKinTaleComments',
  // #2461 ruling, 2026-11-20: "auntie sees the full kintale". Both reads are
  // read-only. The loves count on a KinTale she opens; pressing Love
  // (toggleKinTaleLove) is not hers and stays off this list.
  'getKinTaleReaction',
  // The labels of a KinTale's custom field answers. For her the handler lists
  // the KinTale form only (`appliesTo: 'KINTALE'`); the other forms, and the
  // editing callables, stay the owner's.
  'listFormSchemas',
  'listOrphanReports', // a tale that landed without a household
  'triageOrphanReport', // assign / mark duplicate / archive bad data
  // #1563: send a generated KinTale draft to its household. Deleting one
  // (deleteGeneratedDraft) is destructive (rule 6) and stays with the owner.
  // The handler holds her to KinTale drafts (type exactly `visit_report`) that
  // she made (`createdBy` is her uid, #2443), the ones the rules let her read;
  // any other draft is the owner's.
  'publishGeneratedDraft',
  // #2058: sending a visit's KinTale. Marks it sent and stamps its own copy of
  // the care tasks in one transaction, which a client write could not do.
  'sendKinTaleReport',
  // #2163, operator ruling 2026-11-13: an Auntie never sees Templates (email,
  // SMS, push). listTemplates, listTemplateBindings and listCategories were
  // here, but only the Templates screens call them on any client, so they
  // came out. The KinTale checklist bank below is a different collection,
  // read by the KinTale composer, and stays.
  'listChecklistBank',
  'saveMediaTags', // which kin are in this photo
  'setMediaProfilePhoto',

  // ── Visits and her own schedule ────────────────────────────────────────
  // #2187 ruling, 2026-11-20 ("owner-only"): only the owner makes a New
  // visit, so createKinCareSession is not here. Admin web does not draw New
  // visit for her, and the rules refuse her a visit created directly.
  'updateKinCareSession',
  'setVisitLifecycle', // On my way / Arrived / Departed, the in-visit clock
  'verifyVisitArrival',
  'listPendingBookingRequests', // the Incoming-requests queue
  'listDeclinedBookingRequests', // #2031: the declines in the same Bookings History she reads
  'createBlockedTimeSlot', // her own availability
  'deleteBlockedTimeSlot',
  'updateBlockedTimeSlot', // #2025: the same block, its time or reason changed
  'optimizeRoute',
  'getLocalWeather',

  // ── The households she serves ──────────────────────────────────────────
  'listMembers',
  'saveEmergencyContacts',
  'listEmergencyContacts',
  'submitVetClinic', // propose a clinic; curating the catalog stays with the owner
  'addBookingNote',
  'addInternalBookingNote',
  // #1580: filtered on her claim, so an Auntie's list never carries an admin-only note.
  'listVisitInternalNotes',
  // #1408: a household's pending request to remove a Kin, read on the Kin's
  // admin profile. Answering it (resolveKinRemovalRequest) archives a Kin,
  // which is destructive (rule 6), so that half stays with the owner.
  'listKinRemovalRequests',

  // ── Household callables the ADMIN clients call (#984, docket Q1) ─────────
  // These live in portal/ and resolve the household through
  // resolveKinfolkAccess; listed, an Auntie takes its staff branch instead of
  // the kinfolk one. They stay only because the admin app calls them.
  //
  // Operator ruling 2026-09-27 (docket Q1): an Auntie never uses the portal.
  // #984 had also listed ten portal-only callables here (getMyKin,
  // getMyKinTales, getMyKinPhotos, getMyVisits, getMyBookings,
  // getMyTribeProfile, saveTribeProfile, saveHomeAccess, addKin, updateKin).
  // No admin client calls any of them, so they came out, and householdStaffFlag
  // now refuses her on each. Do not put a portal-only callable back here: the
  // portal refuses her at sign-in (getMyAccess), and this list is what the
  // admin app needs. Other portal callables she is refused on, and why:
  //   getMyHome, getMyInvoices, getMyInvoicePdf: money (rule 1).
  //   archiveKin: destructive (rule 6).
  //   addSecondaryContact: grants a person portal access, billing_full
  //     included (rules 1 and 3).
  //   sendKinfolkMessage, getMyConversation, markThreadRead, generate: the
  //     household's side of the thread. Her side is replyToConversation and
  //     friends below (rule 7).
  //   requestBookingCancellation, requestBookingReschedule: the household
  //     asking. She answers through the admin resolve callables (rule 7).
  'getMyKinTaleMedia', // admin web KinTale detail (api/kinTaleDetail.ts)
  // #1822 / #1862: the Kin a visit covers, names and ids only. The visit's Kin
  // editor on Auntie Time reads it (she corrects the roster on site, through
  // updateKinCareSession above) when choosing Kin is switched on.
  'getHouseholdKinRoster',
  // 2026-09-27 Q3: the secondary kinfolk on a household (no portal account).
  // Household information, so she may read and add; removing is destructive
  // (rule 6), so removeSecondaryKinfolk is left out.
  'listSecondaryKinfolk',
  'saveSecondaryKinfolk',

  // ── Talking to a household ─────────────────────────────────────────────
  // She is the counterparty on these threads, not an observer of them.
  'listConversations',
  'getConversationThread',
  'getLatestConversationMessage',
  'replyToConversation',
  'markConversationRead',
  'markConversationUnread',
  'markAllThreadsRead',
  // getRecordingAudio was here. It plays the business line's voicemails and
  // call recordings, which only the Inbox Channels panel lists, and that panel
  // is the owner's on every client (#2444; the rules give `voicemails` and
  // `calls_log` to the owner). The business phone is rule 4, so it came out.

  // ── Herself ────────────────────────────────────────────────────────────
  'getMyAdminNotificationPrefs',
  'saveMyAdminNotificationPrefs',
  // #2182: the notification types SHE can receive and what the business set
  // for them, so her own choices can be drawn. The owner's Settings >
  // Notifications read (getBusinessNotificationOverrides) stays off this list.
  'getMyStaffNotificationOptions',
  // #2164: the KinCare list (names and lengths, never a rate), the business
  // clock, the Time Blocks and their mode, the arrival rule and "KinTale
  // required". Business Settings itself stays owner-only.
  'getStaffWorkSettings',
  'markNotificationRead',
  'archiveNotification',
  'bulkMarkNotificationsRead',
  'listStaff', // the Assigned Auntie picker renders from this
  // #1820: the Activity Log line for her own taps (On my way, Arrived,
  // Departed, a sent KinTale). Writing a line, never reading the log: reading
  // is audit oversight (rule 4) and stays with the owner. This is the path
  // the admin clients log through, and it was refusing her, so her taps left
  // no line. The server works out and records that she is the Auntie
  // (lib/auditActor.ts), and the callable refuses her any line it does not list
  // for her (`AUNTIE_LOGGABLE_EVENTS` in admin/logActivity.ts): never money,
  // sign-in, permissions, settings or anything destructive.
  'logActivity',

  // ── Her Home board ─────────────────────────────────────────────────────
  // #2208, operator ruling 2026-11-14: an Auntie sees and works Supplies and
  // Expirations on Home. These are what the two cards call: the supplies list,
  // its +1 restock and its add/edit form, and the expirations list and its
  // add/edit form (#2285). Neither carries money (a supply is a name, a unit
  // and two counts; an expiration is a label, a kind, a date and its
  // household). Neither collection has a delete callable. The other
  // dashboard-widget callables stay off: logExpense and listExpenses are money
  // (rule 1).
  'listSupplies',
  'adjustSupply',
  'upsertSupply',
  'listExpirations',
  'upsertExpiration',
  // #2215: saving her own Home layout. The handler writes the caller's own
  // user record and only the layout field, so she can arrange no board but
  // hers. Without it she could never bring a hidden card onto her Home.
  'saveDashboardLayout',
  // #2287, ruling 2026-11-13 (her Account page stays): saving her own Account
  // profile. The handler writes the caller's own user record and only the name,
  // phone, title and bio fields. Her photo is setMediaProfilePhoto above, which
  // takes a USER target from her only when it is her own record.
  'saveMyStaffProfile',
]);

/**
 * May an Auntie invoke this callable? Unknown name means no.
 *
 * Deliberately total and side-effect free: the gate reads this and nothing
 * else, so what an Auntie can reach is decidable by reading the set above.
 */
export function auntieMayCall(name: string): boolean {
  return AUNTIE_ALLOWED_CALLABLES.has(name);
}
