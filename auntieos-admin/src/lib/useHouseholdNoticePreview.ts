import { useEffect, useState } from 'react';
import { previewHouseholdNotice } from '../api/visitNoticePreview';
import { type BulkNoticeHousehold, type HouseholdNoticeKey, type HouseholdNoticePreview } from './householdNoticeWords';

/**
 * #1816, #1838, #2027, #1841: the server's answer to "who will this action's
 * notice reach, and how?", asked each time a confirm opens.
 *
 * Asked fresh every time, never cached: a household can accept its invite, or
 * the owner can flip the switch, between two confirms (the #1840 rule).
 *
 * @param familyId the household, or `null` when no confirm is open. `''` (a
 *        row naming no household) asks by [sessionId] alone when there is one,
 *        and otherwise says nothing, never "checking" forever.
 * @returns `checking` until the answer lands, `unknown` when the call failed.
 */
export function useHouseholdNoticePreview(
  familyId: string | null,
  key: HouseholdNoticeKey,
  /** #1838/#2027: the visit a cancel or move is about; the server then runs the visit's own checks too. */
  sessionId?: string,
): HouseholdNoticePreview {
  const [preview, setPreview] = useState<HouseholdNoticePreview>({ status: 'checking' });

  useEffect(() => {
    if (familyId === null) {
      setPreview({ status: 'checking' });
      return;
    }
    if (familyId.trim() === '' && (sessionId === undefined || sessionId.trim() === '')) {
      setPreview({ status: 'unknown' });
      return;
    }
    let live = true;
    setPreview({ status: 'checking' });
    (sessionId === undefined ? previewHouseholdNotice(familyId, key) : previewHouseholdNotice(familyId, key, sessionId)).then(
      (answer) => {
        if (live) setPreview({ status: 'ready', ...answer });
      },
      (err: unknown) => {
        console.warn('[householdNotice] could not ask who will be told', err);
        if (live) setPreview({ status: 'unknown' });
      },
    );
    return () => {
      live = false;
    };
  }, [familyId, key, sessionId]);

  return familyId === null ? { status: 'checking' } : preview;
}

/**
 * #2283: the same question for every household a bulk cancel or move reaches,
 * asked once per household each time the confirm opens. `null` when no confirm
 * is open.
 */
export function useBulkNoticePreview(
  households: readonly BulkNoticeHousehold[] | null,
  key: HouseholdNoticeKey,
): { name: string; preview: HouseholdNoticePreview }[] {
  const [answers, setAnswers] = useState<ReadonlyMap<string, HouseholdNoticePreview>>(new Map());
  const askKey = households === null ? '' : households.map((h) => `${h.familyId}|${h.sessionId}`).join(',');
  useEffect(() => {
    if (households === null) {
      setAnswers(new Map());
      return;
    }
    let live = true;
    setAnswers(new Map());
    for (const h of households) {
      const id = `${h.familyId}|${h.sessionId}`;
      const settle = (p: HouseholdNoticePreview) => {
        if (live) setAnswers((prev) => new Map(prev).set(id, p));
      };
      if (h.familyId === '' && h.sessionId === '') {
        settle({ status: 'unknown' });
        continue;
      }
      previewHouseholdNotice(h.familyId, key, h.sessionId).then(
        (answer) => settle({ status: 'ready', ...answer }),
        (err: unknown) => {
          console.warn('[householdNotice] could not ask who will be told', err);
          settle({ status: 'unknown' });
        },
      );
    }
    return () => {
      live = false;
    };
    // `askKey` stands for `households`: a new array with the same households asks nothing new.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askKey, key]);
  if (households === null) return [];
  return households.map((h) => ({
    name: h.name,
    preview: answers.get(`${h.familyId}|${h.sessionId}`) ?? { status: 'checking' },
  }));
}
