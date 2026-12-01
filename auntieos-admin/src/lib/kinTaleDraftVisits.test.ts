import { describe, expect, it } from 'vitest';
import { isSavedVisitDraft, visitsWithSavedDraft } from './kinTaleDraftVisits';
import type { KinTaleEntry } from '../api/kinTales';
const row = (over: Partial<KinTaleEntry>): KinTaleEntry => ({ _id: 'r', sessionId: 's1', status: 'DRAFT', ...over }) as KinTaleEntry;
describe('visitsWithSavedDraft (#2257)', () => {
  it('marks a visit with an unsent draft', () => {
    expect([...visitsWithSavedDraft([row({}), row({ _id: 'r2', sessionId: 's2', status: 'SENT' })])]).toEqual(['s1']);
  });
  it('ignores a draft with no visit, one that carries a sent time, and a sent tale', () => {
    expect(isSavedVisitDraft(row({ sessionId: ' ' }))).toBe(false);
    expect(isSavedVisitDraft(row({ sentAt: '2026-07-16T16:00:00Z' }))).toBe(false);
    expect(isSavedVisitDraft(row({ status: 'SENT' }))).toBe(false);
    expect(visitsWithSavedDraft([]).size).toBe(0);
  });
});
