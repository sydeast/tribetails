/**
 * What an Activity Log entry's description says, in the operator's words
 * (#1747).
 *
 * Four writers used to put a Firestore path in the description: approving a
 * Communicate draft wrote "Approved generated_drafts/<id> (<kinfolkId>)", and
 * the server's KinTale draft callables wrote "Sent draft generated_drafts/<id>
 * as KinTale <reportId> (<kinfolkId>)" and "Deleted draft generated_drafts/<id>
 * (<kinfolkId>)", and deleting an unsent KinTale wrote "Deleted unsent KinTale
 * draft kin_care_reports/<id> (<kinfolkId>)". The Activity Log shows a
 * description as written, so the operator read a collection path and two ids.
 *
 * The writers now write {@link ACTIVITY_WORDS}. The entries already stored are
 * evidence rows and are never rewritten; {@link activityDescriptionWords} reads
 * them as the same words at display time. The ids stay on the entry as its
 * target and payload, which is where the evidence log keeps them.
 *
 * Same sentences as Android (`ui/admin/ActivityLogScreen.kt`), the desktop
 * console (`screens/activity/ActivityLogScreen.kt`) and the server
 * (`mytribe/functions/src/admin/kinTaleDrafts.ts`).
 */
export const ACTIVITY_WORDS = {
  draftApproved: 'Approved an Auntie AI draft',
  kinTaleDraftSent: 'Sent a KinTale draft',
  kinTaleDraftDeleted: 'Deleted a KinTale draft',
  /** #1839: a look at a household stored before the server wrote it in words. */
  householdOpened: 'Opened a household',
} as const;

/** The stored shapes, in full: the path, any ids after it, the household in brackets. */
const STORED_SHAPES: readonly (readonly [RegExp, string])[] = [
  [/^Approved generated_drafts\/\S+(?: \([^)]*\))?$/, ACTIVITY_WORDS.draftApproved],
  [/^Sent draft generated_drafts\/\S+ as KinTale \S+(?: \([^)]*\))?$/, ACTIVITY_WORDS.kinTaleDraftSent],
  [/^Deleted draft generated_drafts\/\S+(?: \([^)]*\))?$/, ACTIVITY_WORDS.kinTaleDraftDeleted],
  [/^Deleted unsent KinTale draft kin_care_reports\/\S+(?: \([^)]*\))?$/, ACTIVITY_WORDS.kinTaleDraftDeleted],
];

/** Any other mention of a draft's path, for a writer this file does not know. */
const DRAFT_PATH = /(?:generated_drafts|kin_care_reports)\/[\w-]+/g;

/**
 * #1752: the other writers that put an id or a catalog key in the sentence.
 * The server now writes these words (`mytribe/functions/src/lib/activityWords.ts`);
 * a row stored before that reads as the same words here. One difference: an
 * old notification row names the notification by its key in words, because
 * the catalog label lives on the server.
 */
/**
 * #1818, #1881: a stored key as words, brand words in their casing:
 * `CREATE_KINCARE_SESSION` reads "Create KinCare session", never "Create
 * kincare session". Same table as the server's `brandWords`
 * (`mytribe/functions/src/lib/auditEvents.ts`), Android and the desktop console.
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

const humanizeKey = brandWords;
const lowerWords = (raw: string): string =>
  raw
    .trim()
    .split(/[._\-\s]+/)
    .filter((w) => w !== '')
    .join(' ')
    .toLowerCase();
/**
 * #1818: the plain title of a line, for the kinds that have one. The same words
 * as the server's `AUDIT_EVENT_TITLES` (`mytribe/functions/src/lib/auditEvents.ts`),
 * Android and the desktop console. A kind not listed reads as its key through
 * {@link brandWords}.
 */
export const ACTIVITY_TITLES: Readonly<Record<string, string>> = {
  OPERATOR_CROSSTENANT_ACCESS: 'Household opened',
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
};

/** A line's title: its plain title, or its key in words. Never the key itself. */
export function activityTitleWords(actionType: string): string {
  const key = actionType.trim().toUpperCase();
  if (key === '') return 'Event';
  return ACTIVITY_TITLES[key] ?? brandWords(key);
}

const CHANNEL_WORDS: Record<string, string> = { email: 'email', sms: 'text message', push: 'push notification' };
const channelWords = (c: string): string => CHANNEL_WORDS[c.trim().toLowerCase()] ?? lowerWords(c);
function channelList(raw: string): string {
  const words = raw
    .split(',')
    .map((c) => c.trim())
    .filter((c) => c !== '')
    .map(channelWords);
  if (words.length === 0) return '';
  if (words.length === 1) return ` by ${words[0]}`;
  return ` by ${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`;
}

/** A stored notification key, or the id that stood in when the key was missing. */
function notificationQuoted(keyOrId: string): string {
  const k = keyOrId.trim();
  return k.includes('.') ? `"${humanizeKey(k)}"` : 'a notification';
}

const STATUS_WORDS: Record<string, string> = {
  DRAFT: 'draft',
  PENDING: 'requested',
  SCHEDULED: 'scheduled',
  ON_MY_WAY: 'on the way',
  ARRIVED: 'arrived',
  DEPARTED: 'departed',
  COMPLETED: 'completed',
  CANCELLED: 'cancelled',
};

/** A stored visit status in words ("ON_MY_WAY" reads "on the way"). Also #1814's clock line. */
export const statusWords = (s: string): string => STATUS_WORDS[s.trim().toUpperCase()] ?? lowerWords(s);

const ACTION_WORDS: Record<string, { done: string; attempt: string }> = {
  APPROVE: { done: 'Approved the visit', attempt: 'approve the visit' },
  REJECT: { done: 'Declined the visit', attempt: 'decline the visit' },
  CANCEL: { done: 'Cancelled the visit', attempt: 'cancel the visit' },
  COMPLETE: { done: 'Completed the visit', attempt: 'complete the visit' },
  ON_MY_WAY: { done: 'Marked the visit on the way', attempt: 'mark the visit on the way' },
  ARRIVED: { done: 'Marked the arrival', attempt: 'mark the arrival' },
  DEPARTED: { done: 'Marked the departure', attempt: 'mark the departure' },
  UNDO_ARRIVAL: { done: 'Undid the arrival', attempt: 'undo the arrival' },
  UNDO_DEPARTED: { done: 'Undid the departure', attempt: 'undo the departure' },
};

const done = (a: string): string => ACTION_WORDS[a]?.done ?? humanizeKey(a);
const attempt = (a: string): string => ACTION_WORDS[a]?.attempt ?? lowerWords(a);

const ARRIVAL_CHECK_WORDS: Record<string, string> = {
  within: 'within the household radius',
  outside: 'outside the household radius',
  unverified: 'location not verified',
  household_location_unknown: "the household's location is not set",
};

const PATTERN_WORDS: Record<string, string> = { individual: 'individual dates', weekly: 'weekly' };
const SESSION_FIELD_WORDS: Record<string, string> = {
  serviceType: 'service',
  notes: 'notes',
  serviceDurationMinutes: 'length',
  kinIds: 'kin',
  kinNames: 'kin',
};

function editedFields(raw: string): string {
  const words = [
    ...new Set(
      raw
        .split(',')
        .map((f) => f.trim())
        .filter((f) => f !== '')
        .map((f) => SESSION_FIELD_WORDS[f] ?? lowerWords(f.replace(/([a-z])([A-Z])/g, '$1 $2'))),
    ),
  ];
  return words.length === 0 ? 'Edited a visit' : `Edited a visit: ${words.join(', ')}`;
}

/**
 * The sentence for one visit step the web clock tap just took (#1797). Same
 * words as the server's `visitTransitionWords`
 * (`mytribe/functions/src/lib/activityWords.ts`); `activityWords.test.ts` pins
 * the two together. No session id: that stays in the entry's target.
 */
export function visitTransitionWords(action: string, from: string, to: string): string {
  return `${done(action.trim().toUpperCase())}: ${statusWords(from)} to ${statusWords(to)}`;
}

const ACTION = '(APPROVE|REJECT|CANCEL|COMPLETE|ON_MY_WAY|ARRIVED|DEPARTED|UNDO_ARRIVAL)';
const ACTION_ON_SESSION = `^${ACTION} on session \\S+: `;

/**
 * #2458: an old line does not say whether the text after "invoice" is its
 * number or its stored id, so this goes by shape: the ids the server mints
 * start `inv_`, older ones are 20 letters and digits. Anything else is a
 * number and is kept. `(none)` is how the oldest held-payment lines said none.
 */
function isStoredInvoiceId(token: string): boolean {
  return token.startsWith('inv_') || token === '(none)' || /^[A-Za-z0-9]{20}$/.test(token);
}

/** Inside a sentence, the server's words (`lib/invoiceNaming.ts`): "invoice 1042" or "an invoice with no number". */
function storedInvoiceName(token: string): string {
  return isStoredInvoiceId(token) ? 'an invoice with no number' : `invoice ${token}`;
}

/** Opening a sentence: "Invoice 1042" or "Invoice with no number". */
function storedInvoiceLead(token: string): string {
  return isStoredInvoiceId(token) ? 'Invoice with no number' : `Invoice ${token}`;
}

function usd(cents: number): string {
  return `$${(cents / 100).toFixed(2)}`;
}

/** A held card payment decided, stored as bare cents and ids, in the server's words now. */
function heldPaymentDecidedWords(credited: number, applied: number, invoice: string, kept: number): string {
  const parts: string[] = [];
  if (credited > 0) parts.push(`${usd(credited)} to account credit`);
  if (applied > 0) parts.push(`${usd(applied)} to ${storedInvoiceName(invoice)}`);
  if (kept > 0) parts.push(`${usd(kept)} kept as recorded`);
  const lead = `Held card payment of ${usd(credited + applied + kept)} decided`;
  if (parts.length === 0) return lead;
  const list = parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]!}`;
  return `${lead}: ${list}`;
}

/** Stored shape -> the words the server writes now. First match wins, so the specific shapes lead. */
const ID_SHAPES: readonly (readonly [RegExp, (m: RegExpExecArray) => string])[] = [
  [/^Notification (\S+) delivered via (\S+)$/, (m) => `Delivered ${notificationQuoted(m[1]!)} by ${channelWords(m[2]!)}`],
  [/^Notification (.+?) dispatched to (.*)$/, (m) => `Sent ${notificationQuoted(m[1]!)}${channelList(m[2]!)}`],
  [/^Notification (\S+) archived$/, (m) => `Archived ${notificationQuoted(m[1]!)}`],
  [
    /^Notification (\S+) restored to the active inbox$/,
    (m) => `Restored ${notificationQuoted(m[1]!)} to the notifications list`,
  ],
  [/^Notification (\S+) viewed$/, (m) => `Viewed ${notificationQuoted(m[1]!)}`],
  [/^Notification (\S+) marked unread$/, (m) => `Marked ${notificationQuoted(m[1]!)} unread`],
  [
    new RegExp(`${ACTION_ON_SESSION}(\\w+) -> (\\w+)$`),
    (m) => `${done(m[1]!)}: ${statusWords(m[2]!)} to ${statusWords(m[3]!)}`,
  ],
  [
    new RegExp(`${ACTION_ON_SESSION}already (\\w+), no write$`),
    (m) => `Did not ${attempt(m[1]!)}: the visit was already ${statusWords(m[2]!)}`,
  ],
  [new RegExp(`^${ACTION} refused: session '[^']*' not found$`), (m) => `Could not ${attempt(m[1]!)}: the visit was not found`],
  [
    new RegExp(`^${ACTION} refused: unreadable status on session '[^']*'$`),
    (m) => `Could not ${attempt(m[1]!)}: the visit's status could not be read`,
  ],
  [
    new RegExp(`^${ACTION} refused: illegal from (\\w+)$`),
    (m) => `Could not ${attempt(m[1]!)}: the visit is ${statusWords(m[2]!)}`,
  ],
  [/^COMPLETE refused: session '[^']*' has no (.+) recorded$/, (m) => `Could not complete the visit: no ${m[1]} recorded`],
  [
    /^COMPLETE refused: session '[^']*' arrival was recorded (\d+)m from the household \(radius (\d+)m\)$/,
    (m) => `Could not complete the visit: arrival was recorded ${m[1]}m from the household (radius ${m[2]}m)`,
  ],
  [new RegExp(`^${ACTION} refused: (.+)$`), (m) => `Could not ${attempt(m[1]!)}: ${m[2]}`],
  [
    /^Arrival location check on session \S+: (\S+)$/,
    (m) => `Arrival location check: ${ARRIVAL_CHECK_WORDS[m[1]!] ?? lowerWords(m[1]!)}`,
  ],
  [/^Account credit of (\d+) cents given to household \S+$/, (m) => `Gave $${(Number(m[1]) / 100).toFixed(2)} account credit`],
  [
    /^Admin created (\d+) visit\(s\) \(([^)]*)\) for \S+$/,
    (m) => {
      const n = Number(m[1]);
      const p = PATTERN_WORDS[m[2]!.trim()] ?? lowerWords(m[2]!);
      return `Created ${n} ${n === 1 ? 'visit' : 'visits'}${p === '' ? '' : ` (${p})`}`;
    },
  ],
  [
    /^Assigned orphan KinTale \S+ to kinfolk (.*) \([^)]*\)$/,
    (m) =>
      m[1]!.trim() === ''
        ? 'Assigned a KinTale from Needs triage'
        : `Assigned a KinTale from Needs triage to ${m[1]!.trim()}`,
  ],
  [/^Marked orphan KinTale \S+ as duplicate of \S+$/, () => 'Marked a KinTale in Needs triage as a duplicate'],
  [/^Archived orphan KinTale \S+ as bad data: (.*)$/, (m) => `Archived a KinTale from Needs triage as bad data: ${m[1]}`],
  [/^Invoice PDF generated for \S+$/, () => 'Made the PDF for an invoice'],
  [/^Kinfolk downloaded invoice PDF for \S+$/, () => 'Household downloaded the PDF for an invoice'],
  [/^Vet clinic (update|archive) refused: '[^']*' not found$/, (m) => `Vet clinic ${m[1]} refused: the clinic was not found`],
  [/^Edited session \S+: (.*)$/, (m) => editedFields(m[1]!)],
  [/^Synced visit \S+ to Google Calendar \((\w+)\)$/, (m) => `Synced a visit to Google Calendar (${m[1]})`],
  [
    /^AI tale titles applied from batch \S+ \((\d+) applied, (\d+) skipped, (\d+) errored\)$/,
    (m) => `Applied AI KinTale titles (${m[1]} applied, ${m[2]} skipped, ${m[3]} errored)`,
  ],
  [
    /^Invite \S+ was sent, but the Auntie notice was not: (.*)$/,
    (m) => `An invite was sent, but the Auntie notice was not: ${m[1]}`,
  ],
  [
    /^Payment notification for invoice \S+ was not delivered after (\d+) retries$/,
    (m) => `A payment notification was not delivered after ${m[1]} retries`,
  ],
  // #2458: invoice and payment lines stored before #2453 named the invoice by
  // its stored id, and one gave money as bare cents. A real number is kept.
  [
    /^Invoice (\S+) settled by a manually-recorded payment$/,
    (m) => `${storedInvoiceLead(m[1]!)} settled by a manually-recorded payment`,
  ],
  [
    /^Partial payment recorded against invoice (\S+); a balance is still owed$/,
    (m) => `Partial payment recorded against ${storedInvoiceName(m[1]!)}; a balance is still owed`,
  ],
  [/^Payment row recorded against invoice (\S+)$/, (m) => `Payment row recorded against ${storedInvoiceName(m[1]!)}`],
  [
    /^Payment ledger row recorded for invoice (\S+): (the app stopped after paying it off and before recording the row)$/,
    (m) => `Payment ledger row recorded for ${storedInvoiceName(m[1]!)}: ${m[2]!}`,
  ],
  [
    /^Unapplied payment \S+ decided: (\d+) cents to account credit, (\d+) cents to invoice (\S+), (\d+) cents kept as recorded$/,
    (m) => heldPaymentDecidedWords(Number(m[1]), Number(m[2]), m[3]!, Number(m[4])),
  ],
  // #1839: a look at a household stored before the server wrote it in words
  // ("OPERATOR_CROSSTENANT_ACCESS uid=<id> target=<id>"). Same words as
  // Android and the desktop console.
  [/^OPERATOR_CROSSTENANT_ACCESS(?: uid=\S+)?(?: target=\S+)?$/, () => ACTIVITY_WORDS.householdOpened],
  // #1818: a visit request, stored with the pattern as its key.
  [
    /^Kinfolk submitted (\d+) visit\(s\) \(([^)]*)\)$/,
    (m) => {
      const n = Number(m[1]);
      const p = PATTERN_WORDS[m[2]!.trim()] ?? lowerWords(m[2]!);
      return `Kinfolk asked for ${n} ${n === 1 ? 'visit' : 'visits'}${p === '' ? '' : ` (${p})`}`;
    },
  ],
  // #1818: a line whose writer gave no sentence, stored as its key and the
  // actor's uid ("CREATE_KINCARE_SESSION uid=<id>", "<KEY> (client-actor=<id>)").
  // The title already says it, so the line adds nothing.
  [/^[A-Z][A-Z0-9_]*(?: uid=\S*)?(?: target=\S*)?(?: \(client-actor=[^)]*\))?$/, () => ''],
];

/**
 * #1819: a notice that was held back, stored before the server wrote it in
 * words. Those rows read "NOTIFICATION_DISPATCHED uid=<id>" with the reason as
 * a stored key in the payload. Same words as the server's
 * (`mytribe/functions/src/lib/activityWords.ts`), Android and the desktop
 * console, except that the notification is named by its key in words.
 */
const NOT_SENT_REASON_WORDS: Record<string, string> = {
  household_notices_off: 'notices to households are turned off',
  household_prefs_suppressed: 'this notification is turned off in Settings',
  household_has_no_portal_account: 'nobody in the household has a MyTribe sign-in',
  no_recipient: 'there was nobody to send it to',
};

export function noticeNotSentWords(key: string, reason: string): string {
  const name = notificationQuoted(key);
  const r = reason.trim();
  if (r === 'household_notices_off') return `Held back ${name}: ${NOT_SENT_REASON_WORDS[r]}`;
  const why = NOT_SENT_REASON_WORDS[r];
  return why === undefined ? `Did not send ${name}` : `Did not send ${name}: ${why}`;
}

/** A stored description as the operator reads it. Text with no id or path passes through. */
export function activityDescriptionWords(description: string): string {
  const text = description.trim();
  for (const [shape, words] of STORED_SHAPES) {
    if (shape.test(text)) return words;
  }
  for (const [shape, words] of ID_SHAPES) {
    const m = shape.exec(text);
    if (m) return words(m);
  }
  return text.replace(DRAFT_PATH, 'a draft');
}
