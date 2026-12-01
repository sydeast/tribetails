// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Async } from '../lib/async';
import { GENERATED_DRAFTS_MAX, type GeneratedDraftRow } from '../api/drafts';

const h = vi.hoisted(() => ({ drafts: { current: { status: 'loading' } as unknown } }));
vi.mock('./widgets/homeData', () => ({ useDraftsStream: () => h.drafts.current }));

import { CommunicateSavedDrafts } from './CommunicateSavedDrafts';

const setDrafts = (state: Async<GeneratedDraftRow[]>) => (h.drafts.current = state);
function draft(over: Partial<GeneratedDraftRow>): GeneratedDraftRow {
  return {
    _id: 'gd-1',
    kinfolk_id: 'fam1',
    kinfolkName: 'Dre East',
    communicationType: 'email',
    generatedCopy: 'Mabel had a good walk today.\nMore below.',
    status: 'pending',
    createdOn: '2026-11-30T15:00:00.000Z',
    ...over,
  };
}

beforeEach(() => setDrafts({ status: 'loading' }));

/** #1999 (ruling 2026-12-01, option a): Communicate lists its own saved drafts. */
describe('CommunicateSavedDrafts', () => {
  it('lists Email, Text, Push and the other composer drafts, never a KinTale draft', () => {
    setDrafts({
      status: 'ready',
      data: [
        draft({ _id: 'gd-email' }),
        draft({ _id: 'gd-sms', communicationType: undefined, communication_type: 'sms', generatedCopy: 'Running late' }),
        draft({ _id: 'gd-push', communicationType: 'push', generatedCopy: 'New photos' }),
        draft({ _id: 'gd-social', communicationType: 'social_post', generatedCopy: 'Sunny day' }),
        draft({ _id: 'gd-tale', communicationType: 'visit_report', generatedCopy: 'A KinTale' }),
        draft({ _id: 'gd-blank', communicationType: '', generatedCopy: 'An untyped KinTale' }),
      ],
    });
    render(<CommunicateSavedDrafts onOpen={() => {}} />);
    const list = screen.getByTestId('saved-drafts');
    const rows = within(list).getAllByRole('button');
    expect(rows.map((r) => r.querySelector('.communicate__saved-type')?.textContent)).toEqual([
      'Email',
      'SMS',
      'Push',
      'Social',
    ]);
    expect(within(list).queryByText('A KinTale')).toBeNull();
    expect(within(list).queryByText('An untyped KinTale')).toBeNull();
    expect(rows[0]).toHaveTextContent('Mabel had a good walk today.');
    expect(rows[0]).toHaveTextContent('Draft · Dre East · Nov 30, 2026');
  });

  it('keeps a held Push, and leaves out one sent, published or approved and sent', () => {
    setDrafts({
      status: 'ready',
      data: [
        draft({ _id: 'gd-held', communicationType: 'push', status: 'approved', pushOutcome: 'held' }),
        draft({ _id: 'gd-pushed', communicationType: 'push', status: 'approved', pushOutcome: 'sent' }),
        draft({ _id: 'gd-sent', status: 'approved', sentAt: '2026-11-30T16:00:00.000Z', sentChannel: 'email' }),
        draft({ _id: 'gd-pub', publishedReportId: 'r1' }),
      ],
    });
    render(<CommunicateSavedDrafts onOpen={() => {}} />);
    const rows = within(screen.getByTestId('saved-drafts')).getAllByRole('button');
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveTextContent('Held');
  });

  it('opens the row in its composer and marks the open one', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    setDrafts({ status: 'ready', data: [draft({ _id: 'gd-a' }), draft({ _id: 'gd-b', generatedCopy: 'Second' })] });
    render(<CommunicateSavedDrafts openDraftId="gd-b" onOpen={onOpen} />);
    const rows = within(screen.getByTestId('saved-drafts')).getAllByRole('button');
    expect(rows[1]).toHaveAttribute('aria-current', 'true');
    expect(rows[0]).not.toHaveAttribute('aria-current');
    await user.click(rows[0]!);
    expect(onOpen).toHaveBeenCalledWith('gd-a');
  });

  it('says so while loading, when empty, and when the read fails', () => {
    const { unmount } = render(<CommunicateSavedDrafts onOpen={() => {}} />);
    expect(screen.getByText('Loading saved drafts…')).toBeInTheDocument();
    unmount();
    setDrafts({ status: 'ready', data: [draft({ communicationType: 'visit_report' })] });
    const second = render(<CommunicateSavedDrafts onOpen={() => {}} />);
    expect(screen.getByText('No saved drafts.')).toBeInTheDocument();
    second.unmount();
    setDrafts({ status: 'error', message: 'denied' });
    render(<CommunicateSavedDrafts onOpen={() => {}} />);
    expect(screen.getByText(/denied/)).toBeInTheDocument();
    expect(screen.queryByTestId('saved-drafts')).toBeNull();
  });

  it('says when it read the newest drafts only', () => {
    const many = Array.from({ length: GENERATED_DRAFTS_MAX }, (_, i) =>
      draft({ _id: `gd-${String(i)}`, communicationType: i === 0 ? 'email' : 'visit_report' }),
    );
    setDrafts({ status: 'ready', data: many });
    render(<CommunicateSavedDrafts onOpen={() => {}} />);
    expect(screen.getByTestId('saved-drafts-capped')).toHaveTextContent(
      `Read from the newest ${String(GENERATED_DRAFTS_MAX)} drafts; older ones are not listed.`,
    );
  });
});
