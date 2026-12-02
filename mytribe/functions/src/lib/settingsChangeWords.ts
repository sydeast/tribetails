/**
 * #1982: a Settings save, said on the Activity Log in the words the Settings
 * screen uses, with the value before and after where that is safe to show.
 *
 * Before this every save wrote the same line, "Business settings saved", with
 * the stored field keys as its only detail ("fields: travelBufferMinutes").
 * Ten saves across five sections made ten identical rows.
 *
 * WHICH VALUES ARE SHOWN. Only a switch (on / off), a number, and a choice from
 * a short fixed list. Everything else, which is every piece of free text (the
 * business email, phone and address, payment handles and instructions, brand
 * copy), every price and every list or map (hours, blocks, the KinCare rate
 * card), is named as changed without its value. The Activity Log is a sealed
 * record that outlives the setting, and contact details, payment details and
 * money do not go into it (the same rule `lib/activityPayload.ts` holds client
 * lines to).
 *
 * A field missing from the table (one added to Settings later) still gets a
 * line, "Another setting changed", rather than its stored key on screen. The
 * stored keys stay in the payload under `settingKeys`, which the clients hide
 * (a key ending in "Keys" is never drawn) and the search box still finds.
 */

type Shown = 'switch' | 'number' | 'choice' | 'changed';

interface SettingWords {
  label: string;
  section: string;
  shown: Shown;
  /** Appended to a shown number: "30 to 31 minutes". */
  unit?: string;
}

const PROFILE = 'Business profile';
const HOURS = 'Business hours';
const KINCARE = 'KinCare Settings';
const BOOKING = 'Booking rules';
const VISITS = 'Visits and tracking';
const INVOICES = 'Invoices';
const PAYMENTS = 'Payments';
const CALENDAR = 'Calendar';
const NOTIFICATIONS = 'Notifications';
const PHONE = 'Phone line';
const BRANDING = 'Branding';

export const SETTING_WORDS: Readonly<Record<string, SettingWords>> = {
  businessName: { label: 'Business name', section: PROFILE, shown: 'changed' },
  businessEmail: { label: 'Email', section: PROFILE, shown: 'changed' },
  businessPhone: { label: 'Phone', section: PROFILE, shown: 'changed' },
  businessAddress: { label: 'Address', section: PROFILE, shown: 'changed' },
  privacyPolicyUrl: { label: 'Privacy policy link', section: PROFILE, shown: 'changed' },
  timeZone: { label: 'Business time zone', section: PROFILE, shown: 'choice' },
  weatherLocation: { label: 'Weather area', section: PROFILE, shown: 'changed' },

  businessHours: { label: 'Business hours', section: HOURS, shown: 'changed' },
  observeUsHolidays: { label: 'Observe US holidays', section: HOURS, shown: 'switch' },
  observedUsHolidays: { label: 'US holidays observed', section: HOURS, shown: 'changed' },
  companyHolidays: { label: 'Company holidays', section: HOURS, shown: 'changed' },
  specialHours: { label: 'Special hours', section: HOURS, shown: 'changed' },

  serviceRates: { label: 'KinCare types and rates', section: KINCARE, shown: 'changed' },
  serviceDurations: { label: 'KinCare durations', section: KINCARE, shown: 'changed' },
  serviceStartTimeBooking: { label: 'You set the start time', section: KINCARE, shown: 'changed' },

  defaultBookingMode: { label: 'Default booking mode', section: BOOKING, shown: 'choice' },
  allowTimeBlockBooking: { label: 'Time Blocks booking', section: BOOKING, shown: 'switch' },
  allowSpecificTimeBooking: { label: 'Exact times booking', section: BOOKING, shown: 'switch' },
  defaultCalendarView: { label: 'Calendar opens on', section: BOOKING, shown: 'choice' },
  defaultTimeBlockDurationHours: { label: 'Default block length', section: BOOKING, shown: 'number', unit: 'hours' },
  travelBufferMinutes: { label: 'Travel buffer', section: BOOKING, shown: 'number', unit: 'minutes' },
  timeBlocks: { label: 'Time blocks', section: BOOKING, shown: 'changed' },
  enableConflictDetection: { label: 'Block bookings during busy events', section: BOOKING, shown: 'switch' },
  autoConfirmRepeatKinfolk: { label: 'Auto-confirm repeat kinfolk', section: BOOKING, shown: 'switch' },

  enableGPSTrackingForAllVisits: { label: 'Track visits by GPS', section: VISITS, shown: 'switch' },
  enablePhotoLocationTagging: { label: 'Tag visit photos with where they were taken', section: VISITS, shown: 'switch' },
  requireArrivalDepartureVerification: { label: 'Verify arrival and departure by location', section: VISITS, shown: 'switch' },
  kinTaleRequired: { label: 'KinTale required', section: VISITS, shown: 'switch' },
  arrivalRadiusMeters: { label: 'Arrival radius', section: VISITS, shown: 'number', unit: 'meters' },
  autoStartTrackingOnVisitStart: { label: 'Start tracking when a visit starts', section: VISITS, shown: 'switch' },
  trackingAccuracy: { label: 'Tracking accuracy', section: VISITS, shown: 'choice' },
  saveRoutesForDays: { label: 'Keep visit routes for', section: VISITS, shown: 'number', unit: 'days' },
  allowClientLocationSharing: { label: 'Let kinfolk see visit locations', section: VISITS, shown: 'switch' },
  defaultEtaMinutes: { label: 'Default ETA', section: VISITS, shown: 'number', unit: 'minutes' },
  etaMinuteOptions: { label: 'ETA choices offered', section: VISITS, shown: 'changed' },
  draftRetentionDays: { label: 'Keep drafts for', section: VISITS, shown: 'number', unit: 'days' },
  draftRetentionOptions: { label: 'Draft choices offered', section: VISITS, shown: 'changed' },

  invoicePaymentTerms: { label: 'Payment terms', section: INVOICES, shown: 'changed' },

  venmoHandle: { label: 'Venmo handle', section: PAYMENTS, shown: 'changed' },
  paypalHandle: { label: 'PayPal', section: PAYMENTS, shown: 'changed' },
  cashappHandle: { label: 'Cash App', section: PAYMENTS, shown: 'changed' },
  paymentOptions: { label: 'Payment methods', section: PAYMENTS, shown: 'changed' },

  calendarSyncId: { label: 'Shared calendar', section: CALENDAR, shown: 'changed' },

  householdNotificationsLive: { label: 'Household notifications', section: NOTIFICATIONS, shown: 'switch' },
  householdNotificationHour: { label: 'Household notification hour', section: NOTIFICATIONS, shown: 'changed' },
  scheduleDigestHour: { label: 'Your daily schedule digest', section: NOTIFICATIONS, shown: 'changed' },

  voiceLiveTransferEnabled: { label: 'Let callers reach me live', section: PHONE, shown: 'switch' },

  logoUrl: { label: 'Logo', section: BRANDING, shown: 'changed' },
  brandWordmark: { label: 'App name', section: BRANDING, shown: 'changed' },
  brandTagline: { label: 'Tagline', section: BRANDING, shown: 'changed' },
  homeGreeting: { label: 'Home greeting', section: BRANDING, shown: 'changed' },
  homeAccentTail: { label: 'Home accent word', section: BRANDING, shown: 'changed' },
  mytribePortal: { label: 'Portal home', section: BRANDING, shown: 'changed' },
};

const UNKNOWN: SettingWords = { label: 'Another setting', section: 'Settings', shown: 'changed' };

/** A choice value as words: "time_block" reads "time block", "week" stays "week". */
function choiceWords(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (t === '' || t.length > 40) return null;
  // A time zone ("America/Los_Angeles") keeps its own casing, underscores as spaces.
  if (t.includes('/')) return t.replace(/_/g, ' ');
  return t.replace(/[_-]+/g, ' ').replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase();
}

/** The shown text of one value, or null when it cannot be shown as words. */
function valueWords(words: SettingWords, v: unknown): string | null {
  switch (words.shown) {
    case 'switch':
      return typeof v === 'boolean' ? (v ? 'on' : 'off') : v === undefined || v === null ? 'off' : null;
    case 'number': {
      const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
      return Number.isFinite(n) ? String(n) : v === undefined || v === null ? 'not set' : null;
    }
    case 'choice':
      return v === undefined || v === null ? 'not set' : choiceWords(v);
    default:
      return null;
  }
}

/**
 * One changed setting as a line: "Travel buffer: 30 to 31 minutes", "Track
 * visits by GPS: off to on", or "Address changed" when the value is not shown.
 */
export function changeLine(field: string, before: unknown, after: unknown): string {
  const words = SETTING_WORDS[field] ?? UNKNOWN;
  const from = valueWords(words, before);
  const to = valueWords(words, after);
  if (from === null || to === null || words.shown === 'changed') return `${words.label} changed`;
  const unit = words.unit !== undefined && to !== 'not set' ? ` ${words.unit}` : '';
  if (from === to) return `${words.label} changed`;
  if (from === 'not set') return `${words.label} set to ${to}${unit}`;
  return `${words.label}: ${from} to ${to}${unit}`;
}

export interface SettingsChangeSummary {
  /** The row's sentence: one change in full, or the count and the names. */
  description: string;
  /** The sections the save touched, in table order, e.g. ["Booking rules"]. */
  sections: string[];
  /** One line per changed setting, see `changeLine`. */
  changed: string[];
}

/** The Activity Log words for one Settings save. `before` is the stored doc, `after` the written fields. */
export function settingsChangeSummary(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
): SettingsChangeSummary {
  const fields = Object.keys(after);
  const order = Object.keys(SETTING_WORDS);
  fields.sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (ia < 0 ? order.length : ia) - (ib < 0 ? order.length : ib);
  });
  const changed = fields.map((f) => changeLine(f, before[f], after[f]));
  const sections: string[] = [];
  for (const f of fields) {
    const s = (SETTING_WORDS[f] ?? UNKNOWN).section;
    if (!sections.includes(s)) sections.push(s);
  }
  const where = sections.join(', ');
  let description: string;
  if (changed.length === 1) {
    description = `${where}: ${changed[0]}`;
  } else {
    const labels = [...new Set(fields.map((f) => (SETTING_WORDS[f] ?? UNKNOWN).label))];
    description = `${where}: ${changed.length} settings changed (${labels.join(', ')})`;
  }
  return { description, sections, changed };
}
