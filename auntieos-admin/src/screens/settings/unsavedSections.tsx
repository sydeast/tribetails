import { createContext, useCallback, useContext, useEffect, useId, useMemo, useState, type ReactNode } from 'react';
import { useBlocker, useRouter } from '@tanstack/react-router';
import { Dialog } from '../../components/Dialog';
import { GhostButton, PrimaryButton } from '../../components/Buttons';

/**
 * #1981: which Settings sections hold edits that are not saved yet.
 *
 * Each section already knows its own `dirty` (it lights its Cancel and Save).
 * It reports that here with `useReportUnsaved(dirty)`, and Settings uses the
 * answer three ways: a mark on the section in the list, a dialog before the
 * operator leaves Settings by the app's own links, and the browser's own
 * prompt before a reload or a closed tab. A section switch keeps the edits, as
 * it did before; the mark is what says they are there.
 *
 * A section can hold several editors (Notifications has the schedule and the
 * gate list), so each reporter registers under its own id and the section is
 * unsaved while any one of them is.
 */

type Report = (reporter: string, dirty: boolean) => void;

const ReportContext = createContext<Report | null>(null);

/** Reports this editor's unsaved state to the section it sits in. A no-op outside Settings. */
export function useReportUnsaved(dirty: boolean): void {
  const report = useContext(ReportContext);
  const id = useId();
  useEffect(() => {
    if (report === null) return;
    report(id, dirty);
  }, [report, id, dirty]);
  useEffect(() => {
    if (report === null) return;
    return () => report(id, false);
  }, [report, id]);
}

/** Wraps one section's panel so its editors report under that section. */
export function UnsavedSectionScope({
  section,
  onReport,
  children,
}: {
  section: string;
  onReport: (section: string, reporter: string, dirty: boolean) => void;
  children: ReactNode;
}) {
  const report = useCallback<Report>((reporter, dirty) => onReport(section, reporter, dirty), [onReport, section]);
  return <ReportContext.Provider value={report}>{children}</ReportContext.Provider>;
}

/** The registry Settings holds: section id to the reporters that are dirty. */
export function useUnsavedSections(): {
  unsaved: ReadonlySet<string>;
  onReport: (section: string, reporter: string, dirty: boolean) => void;
} {
  const [bySection, setBySection] = useState<ReadonlyMap<string, ReadonlySet<string>>>(new Map());
  const onReport = useCallback((section: string, reporter: string, dirty: boolean) => {
    setBySection((prev) => {
      const current = prev.get(section) ?? new Set<string>();
      if (current.has(reporter) === dirty) return prev;
      const nextSet = new Set(current);
      if (dirty) nextSet.add(reporter);
      else nextSet.delete(reporter);
      const next = new Map(prev);
      if (nextSet.size === 0) next.delete(section);
      else next.set(section, nextSet);
      return next;
    });
  }, []);
  const unsaved = useMemo(() => new Set(bySection.keys()), [bySection]);
  return { unsaved, onReport };
}

/** "Booking rules", "Booking rules and Business profile", "A, B and C". */
export function sectionList(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/**
 * Asks before the operator leaves Settings with unsaved edits. A move inside
 * the app opens a dialog (Stay, or Leave without saving). A reload or a closed
 * tab gets the browser's own prompt. Nothing is asked while nothing is unsaved.
 */
export function UnsavedLeaveGuard({ sections }: { sections: readonly string[] }) {
  // Settings is also rendered outside a router in tests.
  const router = useRouter({ warn: false }) as ReturnType<typeof useRouter> | null;
  if (router === null || sections.length === 0) return null;
  return <Guard sections={sections} />;
}

function Guard({ sections }: { sections: readonly string[] }) {
  const blocker = useBlocker({
    shouldBlockFn: ({ current, next }) => current.pathname !== next.pathname,
    enableBeforeUnload: true,
    withResolver: true,
  });
  if (blocker.status !== 'blocked') return null;
  return (
    <Dialog
      title="Leave without saving?"
      onClose={() => blocker.reset()}
      footer={
        <>
          <GhostButton label="Stay" onClick={() => blocker.reset()} />
          <PrimaryButton label="Leave without saving" onClick={() => blocker.proceed()} />
        </>
      }
    >
      <p>
        {sectionList(sections)} {sections.length === 1 ? 'has' : 'have'} changes that are not saved. They are lost if
        you leave.
      </p>
    </Dialog>
  );
}
