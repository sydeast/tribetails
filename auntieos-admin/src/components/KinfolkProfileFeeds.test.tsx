// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, within } from '@testing-library/react';
import type { Async } from '../lib/async';

vi.mock('@tanstack/react-router', () => ({
  Link: ({
    to,
    params,
    search,
    className,
    children,
  }: {
    to: string;
    params?: Record<string, string>;
    search?: Record<string, string>;
    className?: string;
    children: ReactNode;
  }) => (
    <a href={hrefOf(to, params, search)} className={className}>
      {children}
    </a>
  ),
}));

/**
 * The href a router `Link` would produce, path params substituted first (a
 * visit's own route is `/sessions/$sessionId` since #753), then any search.
 */
function hrefOf(
  to: string,
  params?: Record<string, string>,
  search?: Record<string, string>,
): string {
  const path = Object.entries(params ?? {}).reduce((acc, [k, v]) => acc.replace(`$${k}`, v), to);
  const q = new URLSearchParams(search ?? {}).toString();
  return q === '' ? path : `${path}?${q}`;
}


const useCollection = vi.fn();
vi.mock('../lib/firestore', async (orig) => ({
  ...(await orig<typeof import('../lib/firestore')>()),
  useCollection: (spec: unknown) => useCollection(spec),
}));

// #1592: services are named from the KinCare catalog. "Long walk" runs 60
// minutes, so a stored `visit_60` reads as "Long walk".
vi.mock('../lib/useBookingCatalog', () => ({
  useBookingCatalog: () => ({
    serviceRates: { 'Long walk': '45' },
    serviceDurations: { 'Long walk': '60' },
    timeBlocks: [],
  }),
}));
// #2095: the Upcoming panel reads the business zone (a business_settings read).
vi.mock('../lib/useBusinessZone', () => ({ useBusinessZone: () => 'America/Chicago' }));

import {
  RecentKinTalesPanel,
  UpcomingVisitsPanel,
  HouseholdInvoicesPanel,
} from './KinfolkProfileFeeds';

function ready<T>(data: T[]): Async<T[]> {
  return { status: 'ready', data };
}

beforeEach(() => {
  useCollection.mockReset();
});

describe('RecentKinTalesPanel', () => {
  it('lists sent tales newest first, each linking to its own report', () => {
    useCollection.mockReturnValue(
      ready([
        { _id: 'r1', kinfolkId: 'k1', status: 'SENT', title: 'Trail day', bodyCopy: 'One stick.', sentAt: '2026-08-10T09:42:00Z' },
        { _id: 'r2', kinfolkId: 'k1', status: 'SENT', title: 'Bath day', bodyCopy: 'Tolerated it.', sentAt: '2026-08-01T09:00:00Z' },
        { _id: 'r3', kinfolkId: 'k1', status: 'DRAFT', title: 'Not sent', bodyCopy: '', sentAt: '' },
      ]),
    );
    render(<RecentKinTalesPanel kinfolkId="k1" />);

    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(within(links[0] as HTMLElement).getByText('Trail day')).toBeInTheDocument();
    expect(links[0]).toHaveAttribute('href', '/kintales?kinTaleId=r1');
    expect(screen.queryByText('Not sent')).toBeNull();
  });

  it('counts only the sent ones, and says "total" while the read is under its cap', () => {
    useCollection.mockReturnValue(
      ready([
        { _id: 'r1', kinfolkId: 'k1', status: 'SENT', sentAt: '2026-08-10T09:00:00Z' },
        { _id: 'r2', kinfolkId: 'k1', status: 'DRAFT', sentAt: '' },
      ]),
    );
    render(<RecentKinTalesPanel kinfolkId="k1" />);
    expect(screen.getByText('1 total')).toBeInTheDocument();
  });

  /**
   * The subset trap: the card counts SENT tales, the cap applies to the raw
   * read. A read that came back holding every row it was allowed is truncated
   * however few of them were sent, so the meta must not call itself a total.
   */
  it('refuses to call a capped read a total, even when few of its rows are sent', () => {
    const rows = Array.from({ length: 200 }, (_, i) => ({
      _id: `r${i}`,
      kinfolkId: 'k1',
      status: i < 150 ? 'SENT' : 'DRAFT',
      sentAt: `2026-08-01T00:00:${String(i % 60).padStart(2, '0')}Z`,
    }));
    useCollection.mockReturnValue(ready(rows));
    render(<RecentKinTalesPanel kinfolkId="k1" />);
    expect(screen.getByText('5 of 150+ loaded')).toBeInTheDocument();
  });
  it('says nothing about a count while the read is still in flight', () => {
    useCollection.mockReturnValue({ status: 'loading' });
    const { container } = render(<RecentKinTalesPanel kinfolkId="k1" />);
    expect(container.textContent).not.toMatch(/total/);
    expect(screen.getByRole('status')).toBeInTheDocument();
  });

  it('surfaces a failed read fail-loud instead of an empty feed', () => {
    useCollection.mockReturnValue({ status: 'error', message: 'permission-denied' });
    render(<RecentKinTalesPanel kinfolkId="k1" />);
    expect(screen.getByRole('alert')).toHaveTextContent('permission-denied');
    expect(screen.queryByText(/No KinTales sent/i)).toBeNull();
  });

  it('says the household has none when the read really is empty', () => {
    useCollection.mockReturnValue(ready([]));
    render(<RecentKinTalesPanel kinfolkId="k1" />);
    expect(screen.getByText('No KinTales sent to this household yet.')).toBeInTheDocument();
  });

  /**
   * The kin detail screen's narrowing: the same household read, kept to the
   * tales that name this pet. A legacy tale naming no pets stays (it may well
   * be about this one), a tale naming only the other pet goes, and the count
   * says how many are about THIS pet, not how many the household has.
   */
  it('narrows to one pet, keeps legacy rows, and heads the panel with the pet', () => {
    useCollection.mockReturnValue(
      ready([
        { _id: 'r1', kinfolkId: 'k1', status: 'SENT', title: 'Both dogs', kinIds: ['p1', 'p2'], sentAt: '2026-08-10T09:00:00Z' },
        { _id: 'r2', kinfolkId: 'k1', status: 'SENT', title: 'Only Gravy', kinIds: ['p2'], sentAt: '2026-08-09T09:00:00Z' },
        { _id: 'r3', kinfolkId: 'k1', status: 'SENT', title: 'Legacy, unnamed', sentAt: '2026-08-08T09:00:00Z' },
        { _id: 'r4', kinfolkId: 'k1', status: 'SENT', title: 'Nobody', kinIds: [], sentAt: '2026-08-07T09:00:00Z' },
      ]),
    );
    render(<RecentKinTalesPanel kinfolkId="k1" kin={{ kinId: 'p1', kinName: 'Biscuit' }} />);
    expect(screen.getByRole('heading', { name: "Biscuit's KinTales" })).toBeInTheDocument();
    expect(screen.getByText('Both dogs')).toBeInTheDocument();
    expect(screen.getByText('Legacy, unnamed')).toBeInTheDocument();
    expect(screen.queryByText('Only Gravy')).toBeNull();
    expect(screen.queryByText('Nobody')).toBeNull();
    expect(screen.getByText('2 total')).toBeInTheDocument();
  });

  it('names the pet in its empty line', () => {
    useCollection.mockReturnValue(ready([]));
    render(<RecentKinTalesPanel kinfolkId="k1" kin={{ kinId: 'p1', kinName: 'Biscuit' }} />);
    expect(screen.getByText('No KinTales about Biscuit yet.')).toBeInTheDocument();
  });
});

describe('UpcomingVisitsPanel', () => {
  const now = new Date('2026-08-17T12:00:00Z');

  it('#1592: names the KinCare, and the dot and the pill wear its tone', () => {
    useCollection.mockReturnValue(
      ready([{ _id: 's1', kinfolkId: 'k1', status: 'SCHEDULED', startTime: '2026-08-19T09:00:00Z', serviceType: 'visit_60' }]),
    );
    const { container } = render(<UpcomingVisitsPanel kinfolkId="k1" now={now} />);

    expect(screen.getByText('Long walk')).toHaveAttribute('data-tone', 'teal');
    expect(container.querySelector('.kfeed__dot')).toHaveAttribute('data-tone', 'teal');
    expect(screen.queryByText('visit_60')).toBeNull();
  });

  it('shows the booked visits inside the window and links each to its session', () => {
    useCollection.mockReturnValue(
      ready([
        { _id: 's1', kinfolkId: 'k1', status: 'SCHEDULED', startTime: '2026-08-19T09:00:00Z', serviceType: 'Walk' },
        { _id: 's2', kinfolkId: 'k1', status: 'COMPLETED', startTime: '2026-08-20T09:00:00Z', serviceType: 'Walk' },
      ]),
    );
    render(<UpcomingVisitsPanel kinfolkId="k1" now={now} />);

    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', '/sessions/s1');
    expect(screen.getByText('Walk')).toBeInTheDocument();
  });
  /**
   * #809 (parity with Android's `VisitLine`): each row has to open ITS OWN
   * session, not just any session -- a row that always opened the first one
   * would still pass a test asserting only that links exist.
   */
  it('links each of several visits to the session it names, not to each other', () => {
    useCollection.mockReturnValue(
      ready([
        { _id: 's1', kinfolkId: 'k1', status: 'SCHEDULED', startTime: '2026-08-18T09:00:00Z', serviceType: 'Walk' },
        { _id: 's2', kinfolkId: 'k1', status: 'SCHEDULED', startTime: '2026-08-19T09:00:00Z', serviceType: 'Drop-in' },
      ]),
    );
    render(<UpcomingVisitsPanel kinfolkId="k1" now={now} />);

    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveAttribute('href', '/sessions/s1');
    expect(links[1]).toHaveAttribute('href', '/sessions/s2');
  });
  it('draws each visit as the mock line: a dot in the service tone, then who it is for (#755)', () => {
    useCollection.mockReturnValue(
      ready([
        {
          _id: 's1',
          kinfolkId: 'k1',
          status: 'SCHEDULED',
          startTime: '2026-08-19T09:00:00Z',
          serviceType: 'Drop-in',
          kinNames: ['Biscuit', 'Gravy'],
        },
      ]),
    );
    const { container } = render(<UpcomingVisitsPanel kinfolkId="k1" now={now} />);
    // A separated line, not a boxed tile: the visit row is the mock's `.visit`.
    const row = container.querySelector('.kfeed__row--visit');
    expect(row).not.toBeNull();
    // The dot resolves its colour through the kit's tone attribute, so a drop-in
    // is orange here for the same reason its service pill is.
    expect(row!.querySelector('.kfeed__dot')).toHaveAttribute('data-tone', 'orange');
    expect(within(row as HTMLElement).getByText('Biscuit, Gravy')).toBeInTheDocument();
  });

  it('says how far ahead it is looking, and drops a visit beyond that', () => {
    useCollection.mockReturnValue(
      ready([{ _id: 'far', kinfolkId: 'k1', status: 'SCHEDULED', startTime: '2026-09-30T09:00:00Z' }]),
    );
    render(<UpcomingVisitsPanel kinfolkId="k1" now={now} />);
    expect(screen.getByText('next 7 days')).toBeInTheDocument();
    expect(screen.getByText('No visits booked in the next 7 days.')).toBeInTheDocument();
  });

  it('narrows to one pet, and says so when nothing is booked for it', () => {
    useCollection.mockReturnValue(
      ready([
        { _id: 'mine', kinfolkId: 'k1', status: 'SCHEDULED', startTime: '2026-08-19T09:00:00Z', serviceType: 'Walk', kinIds: ['p1'] },
        { _id: 'theirs', kinfolkId: 'k1', status: 'SCHEDULED', startTime: '2026-08-20T09:00:00Z', serviceType: 'Drop-in', kinIds: ['p2'] },
      ]),
    );
    const { unmount } = render(
      <UpcomingVisitsPanel kinfolkId="k1" kin={{ kinId: 'p1', kinName: 'Biscuit' }} now={now} />,
    );
    expect(screen.getAllByRole('link')).toHaveLength(1);
    expect(screen.getByText('Walk')).toBeInTheDocument();
    expect(screen.queryByText('Drop-in')).toBeNull();
    unmount();

    useCollection.mockReturnValue(ready([]));
    render(<UpcomingVisitsPanel kinfolkId="k1" kin={{ kinId: 'p1', kinName: 'Biscuit' }} now={now} />);
    expect(screen.getByText('No visits booked for Biscuit in the next 7 days.')).toBeInTheDocument();
  });
});

describe('HouseholdInvoicesPanel', () => {
  function invoice(over: Record<string, unknown> = {}) {
    return {
      _id: 'i1',
      kinfolkId: 'k1',
      invoiceNumber: 'TT-2048',
      date: '2026-08-01',
      total: 280,
      amountDue: 0,
      status: 'paid',
      editScope: 'none',
      sessionIds: [],
      ...over,
    };
  }

  it('heads the card with what is really outstanding', () => {
    useCollection.mockReturnValue(
      ready([invoice(), invoice({ _id: 'i2', status: 'open', amountDue: 40, invoiceNumber: 'TT-2049' })]),
    );
    render(<HouseholdInvoicesPanel kinfolkId="k1" />);
    expect(screen.getByText('$40.00 outstanding')).toBeInTheDocument();
  });

  it('#1976 a past-due open invoice reads Past due; a paid one with the same old due date does not', () => {
    useCollection.mockReturnValue(
      ready([
        invoice({ _id: 'o', status: 'open', amountDue: 40, invoiceNumber: 'TT-3', dueDate: '2020-01-01' }),
        invoice({ _id: 'p', status: 'paid', invoiceNumber: 'TT-4', dueDate: '2020-01-01' }),
      ]),
    );
    render(<HouseholdInvoicesPanel kinfolkId="k1" />);
    expect(screen.getAllByText('Past due')).toHaveLength(1);
  });

  it('carries the state the server stamped, not a two-value paid/unpaid guess', () => {
    useCollection.mockReturnValue(
      ready([
        invoice({ _id: 'c', status: 'cancelled', invoiceNumber: 'TT-1', date: '2026-08-03' }),
        invoice({ _id: 'q', status: 'quote', invoiceNumber: 'TT-2', date: '2026-08-02' }),
        invoice({ _id: 'o', status: 'open', amountDue: 40, invoiceNumber: 'TT-3', date: '2026-08-01' }),
      ]),
    );
    render(<HouseholdInvoicesPanel kinfolkId="k1" />);
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
    expect(screen.getByText('Quote')).toBeInTheDocument();
    expect(screen.getByText('Open')).toBeInTheDocument();
    // A cancelled bill is never dressed up as paid.
    expect(screen.queryByText('Paid')).toBeNull();
    // The state wears the kit's uppercase status capsule (the mock's `.pill`),
    // in the tone the state earns: an open bill is orange.
    const open = screen.getByText('Open');
    expect(open).toHaveClass('den-statuspill');
    expect(open).toHaveAttribute('data-tone', 'orange');
  });
  it('draws a paid invoice as a teal capsule on a separated line, not a boxed tile (#755)', () => {
    useCollection.mockReturnValue(ready([invoice()]));
    const { container } = render(<HouseholdInvoicesPanel kinfolkId="k1" />);
    const row = container.querySelector('.kfeed__row--invoice');
    expect(row).not.toBeNull();
    const paid = within(row as HTMLElement).getByText('Paid');
    expect(paid).toHaveClass('den-statuspill');
    expect(paid).toHaveAttribute('data-tone', 'teal');
  });

  it('shows the balance while one is owed and the total once it is settled', () => {
    useCollection.mockReturnValue(
      ready([
        invoice({ _id: 'o', status: 'open', amountDue: 40, total: 280, invoiceNumber: 'TT-3', date: '2026-08-02' }),
        invoice({ _id: 'p', status: 'paid', amountDue: 0, total: 280, invoiceNumber: 'TT-4', date: '2026-08-01' }),
      ]),
    );
    render(<HouseholdInvoicesPanel kinfolkId="k1" />);
    expect(screen.getByText('$40.00')).toBeInTheDocument();
    expect(screen.getByText('$280.00')).toBeInTheDocument();
  });

  it('links each row to the invoice it names', () => {
    useCollection.mockReturnValue(ready([invoice()]));
    render(<HouseholdInvoicesPanel kinfolkId="k1" />);
    expect(screen.getByRole('link')).toHaveAttribute('href', '/invoices?invoiceId=i1');
    expect(screen.getByText('TT-2048 · Aug 1, 2026')).toBeInTheDocument();
  });
});
