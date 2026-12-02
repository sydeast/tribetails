// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const call = vi.fn();
vi.mock('../lib/fns', () => ({ call: (...a: unknown[]) => call(...a) }));

import { DeclinedRequests, declinedAskedLabel, type DeclinedVisit } from './DeclinedRequests';

const ZONE = 'America/Chicago';
const NOV19_9AM_CHI = Date.UTC(2026, 10, 19, 15, 0);
const NOV10_CHI = Date.UTC(2026, 10, 10, 18, 0);

function visit(over: Partial<DeclinedVisit> = {}): DeclinedVisit {
  return {
    kinfolkId: 'fam1',
    batchId: 'req_1',
    visitId: 'v1',
    kinfolkName: 'The Rivera Home',
    serviceType: '60 Minute',
    startTimeMs: NOV19_9AM_CHI,
    requestedDate: null,
    timeBlockLabel: null,
    declinedAtMs: NOV10_CHI,
    declineNote: 'We are full that day.',
    ...over,
  };
}

beforeEach(() => call.mockReset());

describe('declinedAskedLabel (#2031)', () => {
  it('reads the clock time asked for on the business clock', () => {
    expect(declinedAskedLabel(visit(), ZONE)).toMatch(/^Nov 19, 2026.*9:00/);
  });
  it('names a Time Block as its window, never a clock time', () => {
    expect(
      declinedAskedLabel(visit({ startTimeMs: null, requestedDate: '2026-11-26', timeBlockLabel: 'Midday (11 AM to 3 PM)' }), ZONE),
    ).toBe('Nov 26, 2026, Midday (11 AM to 3 PM)');
  });
  it('reads a day-only ask as its day, and says so when there is no date', () => {
    expect(declinedAskedLabel(visit({ startTimeMs: null, requestedDate: '2026-11-26' }), ZONE)).toBe('Nov 26, 2026');
    expect(declinedAskedLabel(visit({ startTimeMs: null }), ZONE)).toBe('No date on the request');
  });
});

describe('DeclinedRequests (#2031)', () => {
  it('lists each declined request with the household, KinCare, a Declined pill and the note sent', async () => {
    call.mockResolvedValue({ visits: [visit(), visit({ visitId: 'v2', kinfolkName: null, declineNote: null })] });
    render(<DeclinedRequests businessZone={ZONE} />);
    const list = await screen.findByRole('list', { name: 'Declined requests' });
    expect(list.querySelectorAll('li')).toHaveLength(2);
    expect(screen.getByText('The Rivera Home')).toBeInTheDocument();
    expect(screen.getByText('Unnamed Kinfolk')).toBeInTheDocument();
    expect(screen.getAllByText('DECLINED')).toHaveLength(2);
    expect(screen.getByText('Note sent: We are full that day.')).toBeInTheDocument();
    expect(screen.getByText('No note was sent.')).toBeInTheDocument();
    expect(call).toHaveBeenCalledWith('listDeclinedBookingRequests', {});
  });

  it('says plainly when nothing was declined', async () => {
    call.mockResolvedValue({ visits: [] });
    render(<DeclinedRequests businessZone={ZONE} />);
    expect(await screen.findByText('No declined requests.')).toBeInTheDocument();
  });

  it('shows a loading line while the read is in flight', async () => {
    let answer: (v: unknown) => void = () => {};
    call.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<DeclinedRequests businessZone={ZONE} />);
    expect(screen.getByText('Loading the declined requests…')).toBeInTheDocument();
    answer({ visits: [] });
    expect(await screen.findByText('No declined requests.')).toBeInTheDocument();
  });

  it('a failed read says so, with Try again that reads again', async () => {
    call.mockRejectedValueOnce(new Error('deadline-exceeded')).mockResolvedValueOnce({ visits: [visit()] });
    render(<DeclinedRequests businessZone={ZONE} />);
    expect(await screen.findByText('Could not load the declined requests')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('The Rivera Home')).toBeInTheDocument();
  });

  it('reads again when the screen says a request was answered', async () => {
    call.mockResolvedValue({ visits: [] });
    const view = render(<DeclinedRequests businessZone={ZONE} refreshKey={0} />);
    await screen.findByText('No declined requests.');
    view.rerender(<DeclinedRequests businessZone={ZONE} refreshKey={1} />);
    await screen.findByText('No declined requests.');
    expect(call).toHaveBeenCalledTimes(2);
  });
});
