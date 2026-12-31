import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import { buildDbMock } from './_helpers/mockDb';

const mocks = vi.hoisted(() => ({ dbFn: vi.fn(), logEventFn: vi.fn() }));
vi.mock('../src/lib/firestoreAdmin', () => ({ db: mocks.dbFn, auth: vi.fn(), getAdmin: vi.fn() }));
vi.mock('../src/lib/logger', () => ({ logEvent: mocks.logEventFn }));

beforeEach(() => {
  mocks.dbFn.mockReset();
  mocks.logEventFn.mockReset();
});

import { enrichTemplateData, TEMPLATE_FIELDS } from '../src/notifications/enrichTemplateData';

describe('enrichTemplateData: invoice.new (the canonical gap)', () => {
  it('hydrates invoiceNumber/amount/dueDate/kinfolkName/kinName from fetched docs', async () => {
    const ctx = buildDbMock({
      docs: {
        'invoices/inv1': {
          invoiceNumber: 'TT-1001',
          total: 120,
          amountDue: 120,
          dueDate: 'Jul 5, 2026',
          kinfolkName: 'The Rivera Home',
          kinfolkId: 'fam1',
        },
        'families/fam1': { displayName: 'The Rivera Home', primaryUid: 'cli1' },
      },
      queryDocs: {
        kin: [{ id: 'k1', data: { kinfolkId: 'fam1', name: 'Rex', status: 'active' } }],
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    const out = await enrichTemplateData('invoice.new', 'cli1', {
      invoiceId: 'inv1',
      kinfolkId: 'fam1',
    });

    expect(out.invoiceNumber).toBe('TT-1001');
    expect(out.amount).toBe('$120.00');
    expect(out.dueDate).toBe('Jul 5, 2026');
    expect(out.kinfolkName).toBe('The Rivera Home');
    expect(out.kinName).toBe('Rex');
  });

  it('does NOT overwrite an emitter-provided value', async () => {
    const ctx = buildDbMock({
      docs: {
        'invoices/inv1': { invoiceNumber: 'TT-1001', amountDue: 120 },
        'families/fam1': { displayName: 'The Rivera Home' },
      },
      queryDocs: { kin: [] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    const out = await enrichTemplateData('invoice.new', 'cli1', {
      invoiceId: 'inv1',
      kinfolkId: 'fam1',
      invoiceNumber: 'CUSTOM-OVERRIDE',
      kinfolkName: 'Emitter Name',
    });

    expect(out.invoiceNumber).toBe('CUSTOM-OVERRIDE');
    expect(out.kinfolkName).toBe('Emitter Name');
  });

  it('unresolved entity → no throw, no literal token, logs the miss', async () => {
    const ctx = buildDbMock({ docs: {}, queryDocs: { kin: [] } });
    mocks.dbFn.mockReturnValue(ctx.db);

    const out = await enrichTemplateData('invoice.new', 'cli1', {
      invoiceId: 'missing',
      kinfolkId: 'famX',
    });

    // Fields stay unset (Handlebars + scrub will blank them). Never a raw token.
    expect(out.invoiceNumber).toBeUndefined();
    expect(out.amount).toBeUndefined();
    expect(JSON.stringify(out)).not.toContain('{{');
    expect(mocks.logEventFn).toHaveBeenCalled();
  });
});

describe('enrichTemplateData: the business merge fields (#1381)', () => {
  it('fills {{business}} and {{Business}} from business_settings', async () => {
    const ctx = buildDbMock({ docs: { 'business_settings/business_settings': { businessName: 'Test Business' } } });
    mocks.dbFn.mockReturnValue(ctx.db);
    const out = await enrichTemplateData('newsletter.announcement', 'u1', {});
    expect(out.business).toBe('Test Business');
    const reset = await enrichTemplateData('auth.password.reset', 'u1', {});
    expect(reset.Business).toBe('Test Business');
  });
  it('reads "your Auntie" / "Your Auntie" when the name is unset', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock({ docs: {} }).db);
    const out = await enrichTemplateData('marketing.optin', 'u1', {});
    expect(out.business).toBe('your Auntie');
    const declined = await enrichTemplateData('kincare.request.declined', 'u1', {});
    expect(declined.Business).toBe('Your Auntie');
  });
  it('lets an emitter-provided value win', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock({ docs: { 'business_settings/business_settings': { businessName: 'Test Business' } } }).db);
    const out = await enrichTemplateData('marketing.optin', 'u1', { business: 'Emitter Name' });
    expect(out.business).toBe('Emitter Name');
  });
  it('no household seed template still names Tribe Tails', () => {
    const dir = join(__dirname, '../../seeds/notificationTemplates');
    for (const key of [
      'account.welcome.kinfolk', 'auth.account.locked', 'auth.failedLogin.attempts', 'auth.password.reset',
      'invoice.new', 'kincare.cancel.declined', 'kincare.request.declined', 'marketing.optin',
      'newsletter.announcement', 'survey.event',
    ]) {
      for (const f of readdirSync(join(dir, key))) {
        expect(readFileSync(join(dir, key, f), 'utf8'), `${key}/${f}`).not.toMatch(/Tribe Tails/);
      }
    }
  });
});
describe('enrichTemplateData: bookings', () => {
  it('kincare.booking.confirm: maps serviceName→serviceType, names from family + booking, and leaves the emitter’s dates alone', async () => {
    // Jul 4 2026 18:30 UTC = 14:30 America/New_York (EDT, UTC-4).
    const startMs = Date.UTC(2026, 6, 4, 18, 30);
    const ctx = buildDbMock({
      docs: {
        'families/fam1': { displayName: 'The Rivera Home', primaryUid: 'cli1' },
        'families/fam1/bookings/b1/kinCares/v1': {
          kinNames: ['Rex', 'Bella'],
          serviceType: 'Dog Walk',
        },
        'business_settings/business_settings': { timeZone: 'America/New_York' },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    const out = await enrichTemplateData('kincare.booking.confirm', 'cli1', {
      kinfolkId: 'fam1',
      batchId: 'b1',
      visitId: 'v1',
      bookingId: 'v1',
      serviceName: 'Dog Walk',
      startTimeMs: startMs,
      // #536: the emitters format these two now. The seed no longer references
      // them; they are carried only so the Firestore template document that is
      // still live in production keeps rendering until the operator re-imports.
      bookingDate: 'Sat, Jul 4',
      bookingTime: '2:30 PM',
    });

    expect(out.serviceType).toBe('Dog Walk');
    expect(out.kinfolkName).toBe('The Rivera Home');
    expect(out.kinName).toBe('Rex, Bella');
    expect(out.bookingDate).toBe('Sat, Jul 4');
    expect(out.bookingTime).toBe('2:30 PM');
  });

  it('kincare.booking.confirm: does NOT hydrate bookingDate/bookingTime any more (the emitter owns them)', async () => {
    // The key's templates enumerate `visits` instead of naming one day, so the
    // enricher has no business inventing a single date for them. A dispatch that
    // omits them leaves them unset and the senders scrub the residual token:
    // never a wrong day, and never a raw `{{bookingDate}}`.
    const ctx = buildDbMock({
      docs: {
        'families/fam1': { displayName: 'The Rivera Home', primaryUid: 'cli1' },
        'business_settings/business_settings': { timeZone: 'America/New_York' },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    const out = await enrichTemplateData('kincare.booking.confirm', 'cli1', {
      kinfolkId: 'fam1',
      batchId: 'b1',
      bookingId: 'b1',
      serviceName: 'Dog Walk',
      startTimeMs: Date.UTC(2026, 6, 4, 18, 30),
    });

    expect(out.bookingDate).toBeUndefined();
    expect(out.bookingTime).toBeUndefined();
    expect(JSON.stringify(out)).not.toContain('{{');
  });

  it('kincare.requested (business audience): kinfolkName comes from the family, NOT the staff recipient', async () => {
    const ctx = buildDbMock({
      docs: {
        // recipient is a staff admin; must not be used as the kinfolk name.
        'clients/admin1': { displayName: 'Auntie Admin' },
        'staff/admin1': { displayName: 'Auntie Admin' },
        'families/fam1': { displayName: 'The Rivera Home', primaryUid: 'cli1' },
      },
      queryDocs: { kin: [{ id: 'k1', data: { kinfolkId: 'fam1', name: 'Rex', status: 'active' } }] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    const out = await enrichTemplateData('kincare.requested', 'admin1', {
      kinfolkId: 'fam1',
      serviceName: 'Dog Walk',
      bookingDate: 'Jul 4',
    });

    expect(out.kinfolkName).toBe('The Rivera Home');
    expect(out.kinName).toBe('Rex');
    expect(out.serviceType).toBe('Dog Walk');
  });
});

/**
 * #532. `kincare.requested` is the one notification about a REQUEST rather than
 * a visit, so its date token has to carry a whole envelope. Times are noon UTC
 * so the America/New_York default zone cannot roll one onto the previous day.
 */
describe('enrichTemplateData: bookingDates spans a whole envelope (#532)', () => {
  const noonUtc = (day: number) => Date.UTC(2026, 8, day, 16, 0);

  async function requested(data: Record<string, unknown>) {
    const ctx = buildDbMock({
      docs: {
        'staff/admin1': { displayName: 'Auntie Admin' },
        'families/fam1': { displayName: 'The Rivera Home', primaryUid: 'cli1' },
      },
      queryDocs: { kin: [{ id: 'k1', data: { kinfolkId: 'fam1', name: 'Rex', status: 'active' } }] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    return enrichTemplateData('kincare.requested', 'admin1', { kinfolkId: 'fam1', ...data });
  }

  it('four visits read as a count and a range, not four dates', async () => {
    const out = await requested({
      startTimeMsList: [noonUtc(4), noonUtc(5), noonUtc(6), noonUtc(7)],
    });
    expect(out.bookingDates).toBe('4 visits, Sep 4 to Sep 7');
  });

  it('one visit keeps the weekday-led spelling the other booking templates use', async () => {
    const out = await requested({ startTimeMsList: [noonUtc(4)] });
    expect(out.bookingDates).toBe('Fri, Sep 4');
  });

  it('a thirty-visit standing request still fits one line', async () => {
    const out = await requested({
      startTimeMsList: Array.from({ length: 30 }, (_, i) => noonUtc(1 + i)),
    });
    expect(out.bookingDates).toBe('30 visits, Sep 1 to Sep 30');
  });

  it('falls back to the single startTimeMs when the list is missing', async () => {
    // The dispatch that could not read its children still names a date.
    const out = await requested({ startTimeMs: noonUtc(4) });
    expect(out.bookingDates).toBe('Fri, Sep 4');
  });

  it('leaves the token blank when there is no date at all, for the senders to scrub', async () => {
    const out = await requested({});
    expect(out.bookingDates ?? '').toBe('');
  });
});

/**
 * #1098: an Overnight is requested as a NIGHT; the operator sets its start when
 * approving. The request notification names that night and says the time is
 * still to come, rather than going blank, saying "Invalid Date", or inventing
 * midnight. `requestedDateList` carries the nights (business-local dates).
 */
describe('enrichTemplateData: bookingDates with nights awaiting a start time (#1098)', () => {
  const noonUtc = (day: number) => Date.UTC(2026, 8, day, 16, 0);
  async function requested(data: Record<string, unknown>) {
    const ctx = buildDbMock({
      docs: { 'families/fam1': { displayName: 'The Rivera Home', primaryUid: 'cli1' } },
      queryDocs: { kin: [{ id: 'k1', data: { kinfolkId: 'fam1', name: 'Rex', status: 'active' } }] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    return enrichTemplateData('kincare.requested', 'admin1', { kinfolkId: 'fam1', ...data });
  }

  it('a lone night reads as its date and "start time to be set"', async () => {
    const out = await requested({ startTimeMs: null, startTimeMsList: [], requestedDateList: ['2026-09-04'] });
    expect(out.bookingDates).toBe('Fri, Sep 4, start time to be set');
  });

  it('never shifts the night a day earlier in an American zone, never midnight, never Invalid Date', async () => {
    const out = await requested({ startTimeMsList: [], requestedDateList: ['2026-10-09'] });
    expect(out.bookingDates).toBe('Fri, Oct 9, start time to be set');
    expect(String(out.bookingDates)).not.toMatch(/Invalid|12:00/);
  });

  it('a night next to a timed visit is counted in the span, earliest first', async () => {
    const out = await requested({ startTimeMsList: [noonUtc(7)], requestedDateList: ['2026-09-04'] });
    expect(out.bookingDates).toBe('2 visits, Sep 4 to Sep 7, 1 start time to be set');
  });

  it('several nights say how many times are still to be set', async () => {
    const out = await requested({ startTimeMsList: [], requestedDateList: ['2026-09-05', '2026-09-04'] });
    expect(out.bookingDates).toBe('2 visits, Sep 4 to Sep 5, 2 start times to be set');
  });

  it('a per-visit message about a night with no time names the night, not a blank', async () => {
    const ctx = buildDbMock({
      docs: {
        'families/fam1': { displayName: 'The Rivera Home', primaryUid: 'cli1' },
        'families/fam1/bookings/b1/kinCares/v1': {
          status: 'requested', startTime: null, startTimePending: true, requestedDate: '2026-10-09',
        },
      },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const out = await enrichTemplateData('kincare.cancel.requested', 'admin1', {
      kinfolkId: 'fam1', batchId: 'b1', visitId: 'v1', startTimeMs: null,
    });
    expect(out.bookingDate).toBe('Fri, Oct 9');
  });

  it('ignores a malformed night rather than printing it', async () => {
    const out = await requested({ startTimeMsList: [noonUtc(4)], requestedDateList: ['not-a-date', 7] });
    expect(out.bookingDates).toBe('Fri, Sep 4');
  });
});
describe('enrichTemplateData: pets + invoice variants', () => {
  it('pets.updated: kinName from families/{id}/kin/{kinId}.name (precise)', async () => {
    const ctx = buildDbMock({ docs: { 'families/fam1/kin/k9': { name: 'Mochi' } } });
    mocks.dbFn.mockReturnValue(ctx.db);

    const out = await enrichTemplateData('pets.updated', 'kinUid', {
      kinfolkId: 'fam1',
      kinId: 'k9',
    });

    expect(out.kinName).toBe('Mochi');
  });

  it('invoice.reminder: amount from emitter amountMinor (cents), invoiceNumber from invoice doc', async () => {
    const ctx = buildDbMock({
      docs: { 'invoices/inv9': { invoiceNumber: 'TT-9', amountDue: 999 } },
      queryDocs: { kin: [{ id: 'k1', data: { kinfolkId: 'fam1', name: 'Rex', status: 'active' } }] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    const out = await enrichTemplateData('invoice.reminder', 'cli1', {
      invoiceId: 'inv9',
      kinfolkId: 'fam1',
      amountMinor: 4550,
      currency: 'usd',
    });

    expect(out.amount).toBe('$45.50');
    expect(out.invoiceNumber).toBe('TT-9');
    expect(out.kinName).toBe('Rex');
  });

  it('invoice.reminder: the amount token groups thousands (#1488)', async () => {
    const ctx = buildDbMock({
      docs: { 'invoices/inv9': { invoiceNumber: 'TT-9', amountDue: 999 } },
      queryDocs: { kin: [{ id: 'k1', data: { kinfolkId: 'fam1', name: 'Rex', status: 'active' } }] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
    const out = await enrichTemplateData('invoice.reminder', 'cli1', {
      invoiceId: 'inv9',
      kinfolkId: 'fam1',
      amountMinor: 123450,
      currency: 'usd',
    });
    expect(out.amount).toBe('$1,234.50');
  });

  // #932: this used to be "invoice in family subcollection is found when flat
  // doc is absent", the fallback read of the RETIRED `families/{id}/invoices`
  // path. It hid a failed backfill: the merge fields hydrated from a copy the
  // migration was trying to delete, so a half-run backfill looked like success.
  // The fallback is gone; the miss is now reported instead.
  it('does NOT read the retired family subcollection when the flat doc is absent', async () => {
    const ctx = buildDbMock({
      docs: {
        // Present, and deliberately ignored: only a reader would find it.
        'families/fam1/invoices/inv7': { invoiceNumber: 'TT-7', amountDue: 30, date: 'Jul 1, 2026' },
        'families/fam1': { displayName: 'The Rivera Home' },
      },
      queryDocs: { kin: [{ id: 'k1', data: { kinfolkId: 'fam1', name: 'Rex', status: 'active' } }] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    const out = await enrichTemplateData('invoice.overdue', 'cli1', {
      invoiceId: 'inv7',
      kinfolkId: 'fam1',
    });

    // Nothing invoice-shaped is hydrated: the flat doc is the only store.
    expect(out.bookingDate).toBeUndefined();
    expect(out.invoiceNumber).toBeUndefined();
    expect(out.amount).toBeUndefined();
    // The rest of the context still hydrates: this is not a thrown enrich.
    expect(out.kinfolkName).toBe('The Rivera Home');
    expect(out.kinName).toBe('Rex');
  });

  it('reports a missing flat invoice at warn severity, naming the family to check', async () => {
    const ctx = buildDbMock({
      docs: { 'families/fam1': { displayName: 'The Rivera Home' } },
      queryDocs: { kin: [] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    await enrichTemplateData('invoice.overdue', 'cli1', {
      invoiceId: 'inv7',
      kinfolkId: 'fam1',
    });

    const missed = mocks.logEventFn.mock.calls
      .map((c) => c[0])
      .filter((e: { event?: string }) => e?.event === 'enrich.invoice.flat_missing');
    expect(missed).toHaveLength(1);
    expect(missed[0].severity).toBe('warn');
    expect(missed[0].extra).toMatchObject({ key: 'invoice.overdue', id: 'inv7', familyId: 'fam1' });
  });

  it('legacy invoice without any date string falls back to createdAt (invoice.overdue bookingDate)', async () => {
    // 2026-07-03 fix: pre-`date` invoice docs rendered {{bookingDate}} blank.
    const createdMs = Date.UTC(2026, 5, 15, 12, 0, 0); // Jun 15, 2026
    const ctx = buildDbMock({
      docs: {
        'invoices/legacy1': { invoiceNumber: 'TT-1', createdAt: { toMillis: () => createdMs } },
        'families/fam1': { displayName: 'The Rivera Home' },
      },
      queryDocs: { kin: [{ id: 'k1', data: { kinfolkId: 'fam1', name: 'Rex', status: 'active' } }] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    const out = await enrichTemplateData('invoice.overdue', 'cli1', {
      invoiceId: 'legacy1',
      kinfolkId: 'fam1',
    });

    expect(out.bookingDate).toMatch(/Jun 15, 2026/);
  });

  it('legacy invoice with no date and no createdAt leaves bookingDate absent (senders scrub)', async () => {
    const ctx = buildDbMock({
      docs: {
        'invoices/legacy2': { invoiceNumber: 'TT-2' },
        'families/fam1': { displayName: 'The Rivera Home' },
      },
      queryDocs: { kin: [{ id: 'k1', data: { kinfolkId: 'fam1', name: 'Rex', status: 'active' } }] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);

    const out = await enrichTemplateData('invoice.overdue', 'cli1', {
      invoiceId: 'legacy2',
      kinfolkId: 'fam1',
    });

    expect(out.bookingDate).toBeUndefined();
  });
});

describe('enrichTemplateData: no-op cases', () => {
  it('returns data unchanged for a key with no enrichable fields (profile.updated)', async () => {
    const ctx = buildDbMock();
    mocks.dbFn.mockReturnValue(ctx.db);
    const input = { kinfolkId: 'fam1', score: 2 };
    const out = await enrichTemplateData('profile.updated', 'admin1', input);
    expect(out).toEqual(input);
  });

  it('does not clobber when every needed field is already supplied (no fetch path)', async () => {
    const ctx = buildDbMock();
    mocks.dbFn.mockReturnValue(ctx.db);
    const input = {
      invoiceId: 'inv1',
      invoiceNumber: 'GIVEN',
      amount: '$9.00',
      dueDate: 'soon',
      kinfolkName: 'Given Home',
      kinName: 'Given Pet',
    };
    const out = await enrichTemplateData('invoice.new', 'cli1', input);
    expect(out).toMatchObject(input);
  });
});

// #1039: one quote.accepted dispatch reaches the billing recipient and the
// office. Only the copy addressed to the person who acted says "You".
describe('enrichTemplateData: recipient is the actor (#1039)', () => {
  const base = { kinfolkId: 'fam1', kinName: 'Rex', actorName: 'Sam', actorUid: 'u-sam' };

  it('says "You" on the copy addressed to the person who acted', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock().db);
    const out = await enrichTemplateData('quote.accepted', 'u-sam', base);
    expect(out.actorName).toBe('You');
  });

  it('keeps the name on every other copy (the PRIMARY, the office)', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock().db);
    expect((await enrichTemplateData('quote.accepted', 'u-primary', base)).actorName).toBe('Sam');
    expect((await enrichTemplateData('quote.denied', 'admin1', base)).actorName).toBe('Sam');
  });

  it('leaves actorName alone when the emitter passed no actorUid', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock().db);
    const out = await enrichTemplateData('quote.accepted', 'u-sam', { ...base, actorUid: undefined });
    expect(out.actorName).toBe('Sam');
  });
});

describe('TEMPLATE_FIELDS mirrors the on-disk seed tokens (drift guard)', () => {
  const seedsDir = join(__dirname, '..', '..', 'seeds', 'notificationTemplates');

  /**
   * Every name a template asks the CONTEXT for.
   *
   * Two shapes, because #536 gave `kincare.booking.confirm` the first block
   * helpers in the corpus (`{{#each visits}}`, per the visit-date rendering
   * spec):
   *
   *   - a plain `{{token}}` or `{{a.b}}` reference, as before; and
   *   - the SUBJECT of a block helper, `{{#each visits}}` / `{{#if removed}}`,
   *     which is just as much a context field as a plain token and would
   *     otherwise be invisible to this guard.
   *
   * `{{this.x}}` inside a block is deliberately NOT counted. It names a field of
   * the loop's current item, not of the context, so the enricher can never fill
   * it and listing it in TEMPLATE_FIELDS would describe nothing.
   */
  function tokensForKey(key: string): string[] {
    const dir = join(seedsDir, key);
    const files = readdirSync(dir);
    const found = new Set<string>();
    for (const f of files) {
      const raw = readFileSync(join(dir, f), 'utf8');
      const re = /\{\{\s*(?:#(?:each|if|unless|with)\s+)?([\w.]+)\s*\}\}/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(raw)) !== null) {
        const token = m[1];
        if (token === 'this' || token.startsWith('this.')) continue;
        // `{{else}}` is part of an `if` block, not a field (#2092: invoice.new).
        if (token === 'else') continue;
        found.add(token);
      }
    }
    return [...found].sort();
  }

  const seedKeys = readdirSync(seedsDir).sort();

  it('covers exactly the same set of keys as the seeds directory', () => {
    expect(Object.keys(TEMPLATE_FIELDS).sort()).toEqual(seedKeys);
  });

  for (const key of readdirSync(seedsDir).sort()) {
    it(`${key}: token set matches seeds`, () => {
      const expected = tokensForKey(key);
      const actual = [...(TEMPLATE_FIELDS[key] ?? [])].sort();
      expect(actual).toEqual(expected);
    });
  }
});
/**
 * #1749: a household read "All wrapped up with your visit_60". The stored
 * `serviceType` is a code; {{serviceType}} must carry the KinCare's name, the
 * same name the portal schedule shows (`lib/serviceDisplayName.ts`).
 */
describe('enrichTemplateData: {{serviceType}} names the KinCare (#1749)', () => {
  const SETTINGS = {
    timeZone: 'America/New_York',
    serviceRates: { '30Minute': '25', '60Minute': '40', Overnight: '90' },
    serviceDurations: { '30Minute': '30', '60Minute': '60', Overnight: '720' },
  };
  it('resolves a code the emitter passed as serviceType (the auntie departed push)', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock({ docs: { 'business_settings/business_settings': SETTINGS } }).db);
    const out = await enrichTemplateData('kincare.auntie.departed', 'cli1', {
      kinfolkId: 'fam1',
      serviceType: 'visit_60',
    });
    expect(out.serviceType).toBe('60 Minute');
  });
  it('resolves a code that arrived as serviceName (the booking trigger and the reminder cron)', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock({ docs: { 'business_settings/business_settings': SETTINGS } }).db);
    const out = await enrichTemplateData('kincare.booking.cancel', 'cli1', {
      kinfolkId: 'fam1',
      serviceName: '30minute',
      startTimeMs: Date.UTC(2026, 10, 7, 15, 0),
    });
    expect(out.serviceType).toBe('30 Minute');
  });
  it('resolves the code stored on the visit when the emitter sent none', async () => {
    mocks.dbFn.mockReturnValue(
      buildDbMock({
        docs: {
          'business_settings/business_settings': SETTINGS,
          'families/fam1/bookings/b1/kinCares/v1': { serviceType: 'visit_60', kinNames: ['Biscuit'] },
        },
      }).db,
    );
    const out = await enrichTemplateData('kincare.changed', 'cli1', {
      kinfolkId: 'fam1',
      batchId: 'b1',
      visitId: 'v1',
    });
    expect(out.serviceType).toBe('60 Minute');
  });
  it('a code the catalog cannot place reads "KinCare", never the code', async () => {
    const twoHours = {
      serviceRates: { Walk: '20', Sit: '30' },
      serviceDurations: { Walk: '60', Sit: '60' },
    };
    mocks.dbFn.mockReturnValue(buildDbMock({ docs: { 'business_settings/business_settings': twoHours } }).db);
    const out = await enrichTemplateData('kincare.auntie.arrived', 'cli1', { serviceType: 'visit_60' });
    expect(out.serviceType).toBe('KinCare');
  });
  it('keeps a label that is already a name', async () => {
    mocks.dbFn.mockReturnValue(buildDbMock({ docs: { 'business_settings/business_settings': SETTINGS } }).db);
    const out = await enrichTemplateData('kincare.auntie.on_my_way', 'cli1', { serviceType: 'Drop-in visit' });
    expect(out.serviceType).toBe('Drop-in visit');
  });
});

describe('enrichTemplateData: an invoice is read only for its own household', () => {
  const OTHER = {
    invoiceNumber: 'TT-2002',
    total: 310,
    amountDue: 310,
    dueDate: 'Dec 1, 2026',
    date: 'Nov 20, 2026',
    kinfolkName: 'The Okafor Home',
    kinfolkId: 'fam2',
  };
  const seed = (invoice: Record<string, unknown>) => {
    const ctx = buildDbMock({
      docs: { 'invoices/inv2': invoice, 'families/fam1': { displayName: 'The Rivera Home', primaryUid: 'cli1' } },
      queryDocs: { kin: [] },
    });
    mocks.dbFn.mockReturnValue(ctx.db);
  };
  const ALL = ['invoiceNumber', 'amount', 'dueDate', 'bookingDate', 'kinfolkName'];
  it.each(['invoice.payment.applied', 'invoice.new', 'invoice.overdue'])(
    '%s: another household\'s invoice fills nothing, and the household is named from its own record',
    async (key) => {
      seed(OTHER);
      const out = await enrichTemplateData(key, 'cli1', { invoiceId: 'inv2', kinfolkId: 'fam1' }, ALL);
      expect(out.invoiceNumber).toBeUndefined();
      expect(out.amount).toBeUndefined();
      expect(out.dueDate).toBeUndefined();
      expect(out.bookingDate).toBeUndefined();
      expect(out.kinfolkName).toBe('The Rivera Home');
      expect(JSON.stringify(out)).not.toMatch(/TT-2002|310|Okafor|Dec 1/);
      expect(mocks.logEventFn).toHaveBeenCalledWith(
        expect.objectContaining({ severity: 'warn', event: 'enrich.invoice.other_household' }),
      );
    },
  );
  it('the office copy is held to the same rule', async () => {
    seed(OTHER);
    const out = await enrichTemplateData('invoice.payment.applied', 'admin1', { invoiceId: 'inv2', familyId: 'fam1' }, ALL);
    expect(out.invoiceNumber).toBeUndefined();
    expect(out.amount).toBeUndefined();
  });
  it('the emitter\'s own amount still shows', async () => {
    seed(OTHER);
    const out = await enrichTemplateData('invoice.reminder', 'cli1', { invoiceId: 'inv2', kinfolkId: 'fam1', amountMinor: 4550 }, ALL);
    expect(out.amount).toBe('$45.50');
    expect(out.invoiceNumber).toBeUndefined();
  });
  it('the household\'s own invoice fills as before', async () => {
    seed({ ...OTHER, kinfolkId: 'fam1' });
    const out = await enrichTemplateData('invoice.payment.applied', 'cli1', { invoiceId: 'inv2', kinfolkId: 'fam1' }, ALL);
    expect(out).toMatchObject({ invoiceNumber: 'TT-2002', amount: '$310.00', dueDate: 'Dec 1, 2026' });
    expect(mocks.logEventFn).not.toHaveBeenCalledWith(expect.objectContaining({ event: 'enrich.invoice.other_household' }));
  });
  it('a notice that names no household, and an invoice that carries none, fill as before', async () => {
    seed(OTHER);
    const noHousehold = await enrichTemplateData('invoice.payment.applied', 'cli1', { invoiceId: 'inv2' }, ALL);
    expect(noHousehold).toMatchObject({ invoiceNumber: 'TT-2002', amount: '$310.00' });
    const { kinfolkId: _dropped, ...legacy } = OTHER;
    seed(legacy);
    const legacyOut = await enrichTemplateData('invoice.payment.applied', 'cli1', { invoiceId: 'inv2', kinfolkId: 'fam1' }, ALL);
    expect(legacyOut).toMatchObject({ invoiceNumber: 'TT-2002', amount: '$310.00' });
  });
});
describe('#2487: a KinTale or bill names its own Kin, not the roster', () => {
  const roster = {
    kin: [
      { id: 'k1', data: { kinfolkId: 'fam1', name: 'Rex', status: 'active' } },
      { id: 'k2', data: { kinfolkId: 'fam1', name: 'Biscuit', status: 'active' } },
    ],
  };
  it("a KinTale names the Kin on the tale's visit", async () => {
    mocks.dbFn.mockReturnValue(
      buildDbMock({
        docs: {
          'kin_care_reports/t1': { kinfolkId: 'fam1', sessionId: 'vis_v1' },
          'kin_care_sessions/vis_v1': { kinfolkId: 'fam1', kinNames: ['Rex'] },
        },
        queryDocs: roster,
      }).db,
    );
    const out = await enrichTemplateData('kintale.published', 'cli1', { kinfolkId: 'fam1', taleId: 't1' });
    expect(out.kinName).toBe('Rex');
  });
  it('a KinTale with no visit names the Kin it was written for (kinIds)', async () => {
    mocks.dbFn.mockReturnValue(
      buildDbMock({ docs: { 'kin_care_reports/t1': { kinfolkId: 'fam1', kinIds: ['k2'] } }, queryDocs: roster }).db,
    );
    const out = await enrichTemplateData('kintale.published', 'cli1', { kinfolkId: 'fam1', taleId: 't1' });
    expect(out.kinName).toBe('Biscuit');
  });
  it("another household's KinTale fills nothing from the tale; the roster is the fallback", async () => {
    mocks.dbFn.mockReturnValue(
      buildDbMock({
        docs: {
          'kin_care_reports/t1': { kinfolkId: 'fam2', sessionId: 'vis_x' },
          'kin_care_sessions/vis_x': { kinfolkId: 'fam2', kinNames: ['Stranger'] },
        },
        queryDocs: roster,
      }).db,
    );
    const out = await enrichTemplateData('kintale.published', 'cli1', { kinfolkId: 'fam1', taleId: 't1' });
    expect(out.kinName).toBe('Rex, Biscuit');
    expect(String(out.kinName)).not.toContain('Stranger');
  });
  it("a bill names the Kin on the visits it bills", async () => {
    mocks.dbFn.mockReturnValue(
      buildDbMock({
        docs: {
          'invoices/inv1': { kinfolkId: 'fam1', invoiceNumber: 'INV-1', amountDue: 10, sessionIds: ['vis_v1'] },
          'kin_care_sessions/vis_v1': { kinNames: ['Rex'] },
        },
        queryDocs: roster,
      }).db,
    );
    const out = await enrichTemplateData('invoice.new', 'cli1', { kinfolkId: 'fam1', invoiceId: 'inv1' });
    expect(out.kinName).toBe('Rex');
  });
  it('a bill with no visits on it still names the household Kin rather than nobody', async () => {
    mocks.dbFn.mockReturnValue(
      buildDbMock({ docs: { 'invoices/inv1': { kinfolkId: 'fam1', invoiceNumber: 'INV-1', amountDue: 10 } }, queryDocs: roster }).db,
    );
    const out = await enrichTemplateData('invoice.new', 'cli1', { kinfolkId: 'fam1', invoiceId: 'inv1' });
    expect(out.kinName).toBe('Rex, Biscuit');
  });
});
describe('#2487: an address is never a household name', () => {
  it('skips a stored household name that is an address and reads the person instead', async () => {
    mocks.dbFn.mockReturnValue(
      buildDbMock({
        docs: {
          'families/fam1': { displayName: 'catch@hanasamku.com', primaryUid: 'cli1' },
          'clients/cli1': { displayName: 'Maya Rivera' },
        },
        queryDocs: { kin: [] },
      }).db,
    );
    const out = await enrichTemplateData('kintale.published', 'cli1', { kinfolkId: 'fam1' });
    expect(out.kinfolkName).toBe('Maya Rivera');
  });
  it('leaves the name blank rather than print an address when that is all there is', async () => {
    mocks.dbFn.mockReturnValue(
      buildDbMock({
        docs: {
          'families/fam1': { displayName: 'catch@hanasamku.com', primaryUid: 'cli1' },
          'clients/cli1': { displayName: 'catch@hanasamku.com' },
        },
        queryDocs: { kin: [] },
      }).db,
    );
    const out = await enrichTemplateData('kintale.published', 'cli1', { kinfolkId: 'fam1' });
    expect(out.kinfolkName).toBeUndefined();
  });
  it("a bill's visit from another household names nothing", async () => {
    mocks.dbFn.mockReturnValue(
      buildDbMock({
        docs: {
          'invoices/inv1': { kinfolkId: 'fam1', invoiceNumber: 'INV-1', amountDue: 10, sessionIds: ['vis_a', 'vis_b'] },
          'kin_care_sessions/vis_a': { kinfolkId: 'fam1', kinNames: ['Rex'] },
          'kin_care_sessions/vis_b': { kinfolkId: 'fam2', kinNames: ['Stranger'] },
        },
        queryDocs: { kin: [] },
      }).db,
    );
    const out = await enrichTemplateData('invoice.new', 'cli1', { kinfolkId: 'fam1', invoiceId: 'inv1' });
    expect(out.kinName).toBe('Rex');
  });
});
