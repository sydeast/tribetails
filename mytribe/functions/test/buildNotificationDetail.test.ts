import { describe, it, expect, vi, beforeEach } from 'vitest';
import { buildDbMock } from './_helpers/mockDb';

/**
 * The R5 write-back: the entity detail a notification CARD renders.
 *
 * The operator's complaint was specific: "I see the A KinCare visit was
 * assigned and the CTAs for the workflow but I do not see the KinCare/Booking
 * details. Who requested, For which kinfolk, what date, what time, wheres the
 * notes." Every one of those five was already resolvable from the same entities
 * `enrichTemplateData` reads for outbound email; none of them reached the card.
 * So these tests are written against the operator's list, one assertion per
 * question, because that list is the acceptance criterion.
 */

const mocks = vi.hoisted(() => ({ dbFn: vi.fn(), logEventFn: vi.fn() }));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: mocks.logEventFn }));

beforeEach(() => {
  mocks.dbFn.mockReset();
  mocks.logEventFn.mockReset();
});

import {
  buildNotificationDetail,
  cardDetailFieldsFor,
  CARD_DETAIL_FIELDS,
  OFFICE_ONLY_DETAIL_FIELDS,
  STAFF_ONLY_DETAIL_FIELDS,
} from '../src/notifications/buildNotificationDetail';

/** A booking-assignment fixture: envelope + session + family + pets. */
function assignmentDb() {
  return buildDbMock({
    docs: {
      'business_settings/business_settings': { timeZone: 'America/New_York' },
      'families/fam1': { displayName: 'The Rivera Home', primaryUid: 'cli1' },
      'families/fam1/bookings/batch1': {
        notes: 'Gate code is 4417, Rex is shy with strangers.',
        requestedByUid: 'cli1',
      },
      'families/fam1/bookings/batch1/kinCares/v1': {
        serviceName: 'Drop-in visit',
        // 2026-06-15T18:30:00Z == 2:30 PM America/New_York
        startTime: { toMillis: () => Date.UTC(2026, 5, 15, 18, 30) },
        kinNames: ['Rex'],
      },
    },
  });
}

describe('buildNotificationDetail answers the operator’s five questions', () => {
  it('resolves who requested it, for which kinfolk, which kin, the date, the time and the notes', async () => {
    mocks.dbFn.mockReturnValue(assignmentDb().db);

    const detail = await buildNotificationDetail(
      'assignment.assigned',
      'auntie1',
      { kinfolkId: 'fam1', batchId: 'batch1', visitId: 'v1' },
      'Dana Ruiz',
      'staff',
    );

    expect(detail).toBeDefined();
    expect(detail!.requestedBy).toBe('Dana Ruiz'); // who requested
    expect(detail!.kinfolkName).toBe('The Rivera Home'); // for which kinfolk
    expect(detail!.kinName).toBe('Rex'); // which kin
    // #2777: the office's card in the auntieOS form, business clock (New York).
    expect(detail!.bookingDate).toBe('Jun 15, 2026'); // what date
    expect(detail!.bookingTime).toBe('14:30'); // what time
    expect(detail!.notes).toBe('Gate code is 4417, Rex is shy with strangers.'); // the notes
    expect(detail!.serviceType).toBe('Drop-in visit');
  });

  /**
   * The notes live on the ENVELOPE, not the visit session. A dispatch carrying
   * `{batchId, visitId}` resolves the session, finds no `notes` there, and has
   * to walk up. Without that walk this field is blank for every real booking
   * notification, which is precisely the "wheres the notes" complaint.
   */
  it('reads notes from the booking envelope when the visit session carries none', async () => {
    const ctx = buildDbMock({
      docs: {
        'families/fam1': { displayName: 'The Rivera Home' },
        'families/fam1/bookings/batch1': { notes: 'Leave the porch light on.' },
        'families/fam1/bookings/batch1/kinCares/v1': { serviceName: 'Walk' },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    const detail = await buildNotificationDetail(
      'assignment.assigned',
      'auntie1',
      { kinfolkId: 'fam1', batchId: 'batch1', visitId: 'v1' },
      'Dana Ruiz',
      'staff',
    );

    expect(detail!.notes).toBe('Leave the porch light on.');
  });

  it('prefers a value the emitter already supplied over anything it could read', async () => {
    mocks.dbFn.mockReturnValue(assignmentDb().db);

    const detail = await buildNotificationDetail(
      'assignment.assigned',
      'auntie1',
      { kinfolkId: 'fam1', batchId: 'batch1', visitId: 'v1', kinName: 'Rex and Willow' },
      'Dana Ruiz',
      'staff',
    );

    expect(detail!.kinName).toBe('Rex and Willow');
  });

  /**
   * ABSENT, NOT BLANK. A renderer must be able to tell "no detail" from "detail
   * whose every field is empty" without inspecting each key, and a blank string
   * on a card reads as a fact the system knows and is refusing to say.
   */
  it('omits fields it cannot resolve rather than writing blanks', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock().db);

    const detail = await buildNotificationDetail(
      'assignment.assigned',
      'auntie1',
      {},
      'Dana Ruiz',
      'staff',
    );

    expect(detail).toEqual({ requestedBy: 'Dana Ruiz' });
    expect('bookingDate' in detail!).toBe(false);
    expect('notes' in detail!).toBe(false);
  });

  it('returns undefined, not an empty object, when nothing at all resolved', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock().db);

    // No actor either: a system-emitted notification with unresolvable entities.
    const detail = await buildNotificationDetail('assignment.assigned', '', {}, null, 'staff');

    expect(detail).toBeUndefined();
  });

  /**
   * A card detail is an enrichment, never a precondition. If the entity reads
   * blow up entirely the notification must still dispatch with its catalog
   * title and its CTAs; the operator loses the extra lines, not the alert.
   */
  it('degrades to the actor and never throws when the entity reads fail', async () => {
    mocks.dbFn.mockImplementation(() => {
      throw new Error('firestore is down');
    });

    const detail = await buildNotificationDetail(
      'assignment.assigned',
      'auntie1',
      { kinfolkId: 'fam1' },
      'Dana Ruiz',
      'staff',
    );

    expect(detail).toEqual({ requestedBy: 'Dana Ruiz' });
    expect(mocks.logEventFn).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'detail.enrich.failed', severity: 'warn' }),
    );
  });

  it('asks for exactly the card fields, so a token added here is a token resolved', () => {
    // Guards the pairing between the requested set and what the projection
    // reads: a field added to one and not the other is silently never resolved.
    expect([...CARD_DETAIL_FIELDS].sort()).toEqual(
      [
        'amount',
        'bookingDate',
        'bookingTime',
        'dueDate',
        'invoiceNumber',
        'kinName',
        'kinfolkName',
        'notes',
        'serviceType',
      ].sort(),
    );
  });
});

describe('buildNotificationDetail on invoice-class keys', () => {
  it('resolves the invoice number, amount and due date', async () => {
    const ctx = buildDbMock({
      docs: {
        'invoices/inv1': { invoiceNumber: 'TT-1001', amountDue: 120, dueDate: 'Jul 5, 2026' },
        'families/fam1': { displayName: 'The Rivera Home' },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    const detail = await buildNotificationDetail(
      'invoice.new',
      'cli1',
      { invoiceId: 'inv1', kinfolkId: 'fam1' },
      'Auntie Syd',
      'kinfolk',
    );

    expect(detail).toMatchObject({
      invoiceNumber: 'TT-1001',
      amount: '$120.00',
      dueDate: 'Jul 5, 2026',
      kinfolkName: 'The Rivera Home',
      requestedBy: 'Auntie Syd',
    });
  });
});
/**
 * Issue #380: staff-typed booking notes were reaching the household's card.
 *
 * The `notes` field on a booking or a KinCare session is admin-writable —
 * `admin/createKinCareSession.ts`, `admin/createMultiDateBookingRequest.ts`, the
 * `isAuntie()` update branch in `firestore.rules`, and
 * `admin/transitionBookingStatus.ts`, which appends a cancellation reason to it
 * verbatim. It was copied onto `notifications/{id}.detail` for every recipient,
 * and `firestore.rules` lets a kinfolk read their own notification document
 * field for field, so an operator remark such as "client disputes last invoice,
 * do not discuss pricing" was one document read away from the household.
 *
 * The fix is audience-aware, not a blanket delete: operator ruling R5 asked for
 * the notes ON THE ADMIN CARD, and staff and business copies still carry them.
 */
describe('buildNotificationDetail withholds staff-only fields from a household copy', () => {
  /** A booking whose notes are an internal operator remark, not a message home. */
  function disputedBookingDb() {
    return buildDbMock({
      docs: {
        'families/fam1': { displayName: 'The Rivera Home', primaryUid: 'cli1' },
        'families/fam1/bookings/batch1': {
          notes: 'Client disputes last invoice, do not discuss pricing.',
        },
        'families/fam1/bookings/batch1/kinCares/v1': {
          serviceName: 'Drop-in visit',
          kinNames: ['Rex'],
        },
      },
    });
  }
  const changedVisit = { kinfolkId: 'fam1', batchId: 'batch1', visitId: 'v1' };
  it('does not put the booking notes on the kinfolk copy of kincare.changed', async () => {
    mocks.dbFn.mockReturnValue(disputedBookingDb().db);
    const detail = await buildNotificationDetail(
      'kincare.changed',
      'cli1',
      changedVisit,
      'Auntie Syd',
      'kinfolk',
    );
    expect(detail).toBeDefined();
    expect('notes' in detail!).toBe(false);
    // ABSENT, not blanked: the rest of the card is untouched by the redaction.
    expect(detail!.kinfolkName).toBe('The Rivera Home');
    expect(detail!.kinName).toBe('Rex');
    expect(detail!.serviceType).toBe('Drop-in visit');
    expect(detail!.requestedBy).toBe('Auntie Syd');
  });
  it('still puts the same booking notes on the business copy of the same event', async () => {
    mocks.dbFn.mockReturnValue(disputedBookingDb().db);
    const detail = await buildNotificationDetail(
      'kincare.changed',
      'admin1',
      changedVisit,
      'Auntie Syd',
      'business',
    );
    expect(detail!.notes).toBe('Client disputes last invoice, do not discuss pricing.');
  });
  it('still puts them on a staff copy', async () => {
    mocks.dbFn.mockReturnValue(disputedBookingDb().db);
    const detail = await buildNotificationDetail(
      'assignment.assigned',
      'auntie1',
      changedVisit,
      'Auntie Syd',
      'staff',
    );
    expect(detail!.notes).toBe('Client disputes last invoice, do not discuss pricing.');
  });
  /**
   * The layer that actually closes the leak. Trimming `notes` out of the
   * REQUESTED fields only stops the enricher fetching it; the enricher's context
   * starts as a spread of the emitter's own merge bag, so a caller that passed
   * `data.notes` would hand the value straight through. No emitter does that
   * today, and `portal/requestBooking.ts` handles a `notes` argument, so the
   * write guard is what keeps a future one from re-opening this.
   */
  it('withholds notes from a household copy even when the emitter supplied them', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock({ docs: { 'families/fam1': { displayName: 'The Rivera Home' } } }).db);
    const detail = await buildNotificationDetail(
      'kincare.changed',
      'cli1',
      { kinfolkId: 'fam1', notes: 'Do not discuss pricing.' },
      'Auntie Syd',
      'kinfolk',
    );
    expect('notes' in detail!).toBe(false);
  });
  it('names notes as staff-only and drops exactly that from the kinfolk field set', () => {
    expect([...STAFF_ONLY_DETAIL_FIELDS]).toEqual(['notes']);
    // #2777: plus the office's own date and time, which only the office's card reads.
    expect([...cardDetailFieldsFor('staff')]).toEqual([...CARD_DETAIL_FIELDS, ...OFFICE_ONLY_DETAIL_FIELDS]);
    expect([...cardDetailFieldsFor('business')]).toEqual([...CARD_DETAIL_FIELDS, ...OFFICE_ONLY_DETAIL_FIELDS]);
    // #1831: plus the request's dates, which only the household's line reads.
    expect([...cardDetailFieldsFor('kinfolk')]).toEqual([
      ...CARD_DETAIL_FIELDS.filter((f) => f !== 'notes'),
      'bookingDates',
    ]);
  });
});
describe('the card names the KinCare, not its stored key (#1749)', () => {
  const settings = (rates: Record<string, string>, durations: Record<string, string>) => ({
    timeZone: 'America/New_York',
    serviceRates: rates,
    serviceDurations: durations,
  });
  it('a visit stored as visit_60 reads "60 Minute" on the Service row', async () => {
    mocks.dbFn.mockReturnValue(
      buildDbMock({
        docs: {
          'business_settings/business_settings': settings({ '30Minute': '25', '60Minute': '40' }, { '30Minute': '30', '60Minute': '60' }),
          'families/fam1': { displayName: 'The Rivera Home' },
        },
      }).db,
    );
    const detail = await buildNotificationDetail(
      'kincare.auntie.departed',
      'cli1',
      { kinfolkId: 'fam1', serviceType: 'visit_60' },
      null,
      'kinfolk',
    );
    expect(detail!.serviceType).toBe('60 Minute');
  });
  it('a code the KinCare list cannot place leaves no Service row', async () => {
    mocks.dbFn.mockReturnValue(
      buildDbMock({
        docs: {
          'business_settings/business_settings': settings({ Walk: '20', Sit: '30' }, { Walk: '60', Sit: '60' }),
          'families/fam1': { displayName: 'The Rivera Home' },
        },
      }).db,
    );
    const detail = await buildNotificationDetail(
      'kincare.auntie.departed',
      'cli1',
      { kinfolkId: 'fam1', serviceType: 'visit_60' },
      null,
      'kinfolk',
    );
    expect(detail?.serviceType).toBeUndefined();
  });
});
describe('the office note to the household rides on the card (#2030)', () => {
  it('puts the accept note on the household copy of the confirmation', async () => {
    mocks.dbFn.mockReturnValue(assignmentDb().db);
    const detail = await buildNotificationDetail(
      'kincare.booking.confirm',
      'cli1',
      { kinfolkId: 'fam1', batchId: 'batch1', note: '  Booked. Bring the spare key.  ' },
      'Syd',
      'kinfolk',
    );
    expect(detail?.householdNote).toBe('Booked. Bring the spare key.');
    // The booking's own notes field stays off the household copy (#380).
    expect(detail?.notes).toBeUndefined();
  });
  it('puts the decline note on the household copy of the decline', async () => {
    mocks.dbFn.mockReturnValue(assignmentDb().db);
    const detail = await buildNotificationDetail(
      'kincare.request.declined',
      'cli1',
      { kinfolkId: 'fam1', batchId: 'batch1', note: 'We are full that week.' },
      'Syd',
      'kinfolk',
    );
    expect(detail?.householdNote).toBe('We are full that week.');
  });
  it('carries no householdNote when the office left none', async () => {
    mocks.dbFn.mockReturnValue(assignmentDb().db);
    const detail = await buildNotificationDetail(
      'kincare.booking.confirm',
      'cli1',
      { kinfolkId: 'fam1', batchId: 'batch1', note: null },
      'Syd',
      'kinfolk',
    );
    expect(detail).not.toHaveProperty('householdNote');
  });
  it('never lifts a note onto a key that is not an answer to the household', async () => {
    mocks.dbFn.mockReturnValue(assignmentDb().db);
    const detail = await buildNotificationDetail(
      'kincare.changed',
      'cli1',
      { kinfolkId: 'fam1', batchId: 'batch1', visitId: 'v1', note: 'Staff remark' },
      'Syd',
      'kinfolk',
    );
    expect(detail).not.toHaveProperty('householdNote');
    expect(JSON.stringify(detail ?? {})).not.toContain('Staff remark');
  });
});

/**
 * #2777: the office's card reads every visit time the way auntieOS does: the
 * business zone, the 24-hour clock, the month as a word, no weekday. The
 * emitters send a household-worded pair for their templates ("Mon, Jun 15",
 * "2:30 PM"); that pair stays the household's and never reaches the office's card.
 */
describe('the office card reads the visit on the auntieOS clock (#2777)', () => {
  // 2026-11-19T22:05Z: 14:05 in Los Angeles, 16:05 in Chicago. The emitter pair
  // below is a different reading on purpose, so the test sees which one lands.
  const ms = Date.UTC(2026, 10, 19, 22, 5);
  const settingsDb = (zone: string) =>
    buildDbMock({
      docs: {
        'business_settings/business_settings': { timeZone: zone },
        'families/fam1': { displayName: 'The Rivera Home', primaryUid: 'cli1' },
      },
    }).db;
  // What `approveBookingSeriesCore` and `addKinToUpcomingVisits` send.
  const emitterBag = {
    kinfolkId: 'fam1',
    kinName: 'Rex',
    startTimeMs: ms,
    bookingDate: 'Thu, Nov 19',
    bookingTime: '5:05 PM',
  };
  it('writes the staff copy in the business zone, 24-hour, month as a word, no weekday', async () => {
    mocks.dbFn.mockReturnValue(settingsDb('America/Los_Angeles'));
    const detail = await buildNotificationDetail('kincare.changed', 'admin1', { ...emitterBag }, null, 'staff');
    expect(detail!.bookingDate).toBe('Nov 19, 2026');
    expect(detail!.bookingTime).toBe('14:05');
  });
  it('follows the business zone, not the emitter string or the machine clock', async () => {
    mocks.dbFn.mockReturnValue(settingsDb('Asia/Kolkata'));
    const detail = await buildNotificationDetail('kincare.changed', 'admin1', { ...emitterBag }, null, 'business');
    // 22:05Z is 03:35 the next morning in Kolkata.
    expect(detail!.bookingDate).toBe('Nov 20, 2026');
    expect(detail!.bookingTime).toBe('03:35');
  });
  it('reads midnight as 00:00, never 24:00', async () => {
    mocks.dbFn.mockReturnValue(settingsDb('UTC'));
    const midnight = Date.UTC(2026, 10, 19, 0, 0);
    const detail = await buildNotificationDetail(
      'kincare.changed',
      'admin1',
      { kinfolkId: 'fam1', startTimeMs: midnight },
      null,
      'staff',
    );
    expect(detail!.bookingTime).toBe('00:00');
  });
  it('leaves the household copy worded for the household', async () => {
    mocks.dbFn.mockReturnValue(settingsDb('America/Los_Angeles'));
    const detail = await buildNotificationDetail('kincare.changed', 'cli1', { ...emitterBag }, null, 'kinfolk');
    expect(detail!.bookingDate).toBe('Thu, Nov 19');
    expect(detail!.bookingTime).toBe('5:05 PM');
    expect('officeBookingDate' in detail!).toBe(false);
    expect('officeBookingTime' in detail!).toBe(false);
  });
  it('does not change the data the templates render from', async () => {
    mocks.dbFn.mockReturnValue(settingsDb('America/Los_Angeles'));
    const data = { ...emitterBag };
    await buildNotificationDetail('kincare.changed', 'admin1', data, null, 'staff');
    expect(data).toEqual(emitterBag);
  });
  it('keeps the emitter pair when the visit has no instant to read', async () => {
    mocks.dbFn.mockReturnValue(settingsDb('America/Los_Angeles'));
    const detail = await buildNotificationDetail(
      'kincare.changed',
      'admin1',
      { kinfolkId: 'fam1', bookingDate: 'Night of Fri, Jun 12', bookingTime: 'start time to be set' },
      null,
      'staff',
    );
    expect(detail!.bookingDate).toBe('Night of Fri, Jun 12');
    expect(detail!.bookingTime).toBe('start time to be set');
  });
});
/**
 * #2245: an older "Kinfolk requested a KinCare visit" row read "Fri, Aug 21 ·
 * 6:00 PM" while the visit it opened read 5:00 PM. Since #2777 (#2780 here,
 * #2781 / #2795 on the clients) the office row and the visit drawer read the
 * same instant on the same business clock. The fixture is shared with the
 * client twins, which assert the drawer reads the same date and time:
 *   admin web  auntieos-admin/src/lib/requestNoticeVisitTime.test.ts
 *   Android    ui/admin/RequestNoticeVisitTimeTest.kt
 *   desktop    web/screens/schedule/BookingWhenTest.kt
 */
describe('a visit request notice and the visit it opens read the same time (#2245)', () => {
  const settingsDb = buildDbMock({
    docs: {
      'business_settings/business_settings': { timeZone: 'America/Chicago' },
      'families/fam1': { displayName: 'The Rivera Home', primaryUid: 'cli1' },
    },
  }).db;
  // What `onBookingEnvelopeCreate` sends for a one-visit request.
  const requestBag = (ms: number) => ({
    kinfolkId: 'fam1',
    batchId: 'b1',
    bookingId: 'b1',
    serviceName: 'Drop-in visit',
    startTimeMs: ms,
    startTimeMsList: [ms],
    requestedDateList: [],
    visitCount: 1,
  });
  it('reads 17:00 for a summer visit at 22:00Z (Central daylight time)', async () => {
    mocks.dbFn.mockReturnValue(settingsDb);
    const ms = Date.UTC(2026, 7, 21, 22, 0);
    const detail = await buildNotificationDetail('kincare.requested', 'admin1', requestBag(ms), null, 'staff');
    expect(detail!.bookingDate).toBe('Aug 21, 2026');
    expect(detail!.bookingTime).toBe('17:00');
  });
  it('reads 17:00 for a winter visit at 23:00Z (Central standard time)', async () => {
    mocks.dbFn.mockReturnValue(settingsDb);
    const ms = Date.UTC(2026, 0, 16, 23, 0);
    const detail = await buildNotificationDetail('kincare.requested', 'admin1', requestBag(ms), null, 'staff');
    expect(detail!.bookingDate).toBe('Jan 16, 2026');
    expect(detail!.bookingTime).toBe('17:00');
  });
});
