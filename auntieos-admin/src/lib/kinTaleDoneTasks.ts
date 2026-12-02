import type { KinTaleTemplate } from './kinTale/model';
import { decodeFieldResponses } from './kinTaleChecklist';
import { decodeCareTaskCopy } from '../api/kinTaleTemplates';

/**
 * #2057: the Moments ticked on a KinTale, as the admin detail and its
 * "View as kinfolk" box show them.
 *
 * A SENT tale carries its own copy of its care tasks, `careTasks`, stamped by
 * the server (`mytribe/functions/src/lib/careTaskStamp.ts`). Its `done` list is
 * what the household feed reads (`checklistFromStamp`), so the admin reads the
 * same list and the two can never disagree. A tale without the copy (a draft,
 * or a sent tale the backfill has not reached) falls back to its ticked
 * `fieldResponses`, labelled off the template it was written under, the way
 * the feed's own fallback does. A tick whose label cannot be found is left out
 * rather than shown as its stored key.
 */
export interface DoneTask {
  key: string;
  text: string;
  /** The Kin it was done for, in tick order. Empty for a once-per-visit task. */
  kinIds: string[];
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return v !== null && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function str(v: unknown): string {
  return typeof v === 'string' ? v.trim() : '';
}

function group(rows: readonly { key: string; text: string; kinId: string }[], perVisit: ReadonlySet<string>): DoneTask[] {
  const byKey = new Map<string, DoneTask>();
  for (const r of rows) {
    if (r.key === '' || r.text === '') continue;
    let row = byKey.get(r.key);
    if (!row) {
      row = { key: r.key, text: r.text, kinIds: [] };
      byKey.set(r.key, row);
    }
    if (r.kinId !== '' && !perVisit.has(r.key) && !row.kinIds.includes(r.kinId)) row.kinIds.push(r.kinId);
  }
  return [...byKey.values()];
}

export function doneTasksOf(
  entry: { careTasks?: unknown; fieldResponses?: unknown },
  template: KinTaleTemplate | null,
): DoneTask[] {
  const copy = decodeCareTaskCopy(entry.careTasks);
  const stamp = asRecord(entry.careTasks);
  if (copy !== null && stamp !== null) {
    const perVisit = new Set(copy.items.filter((i) => i.scope.toUpperCase() !== 'PER_PET').map((i) => i.key));
    const done = (stamp['done'] as unknown[]).flatMap((d) => {
      const o = asRecord(d);
      return o ? [{ key: str(o['key']), text: str(o['text']), kinId: str(o['kinId']) }] : [];
    });
    return group(done, perVisit);
  }
  if (template === null) return [];
  const items = new Map(template.checklistItems.map((i) => [i.key, i]));
  const perVisit = new Set(
    template.checklistItems.filter((i) => i.scope.toUpperCase() !== 'PER_PET').map((i) => i.key),
  );
  const ticked = Object.values(decodeFieldResponses(entry.fieldResponses))
    .filter((r) => r.boolValue === true)
    .map((r) => ({ key: r.fieldKey, text: (items.get(r.fieldKey)?.text ?? '').trim(), kinId: r.kinId.trim() }));
  return group(ticked, perVisit);
}

/** "Biscuit", "Biscuit and Mochi", "Biscuit, Mochi and Pip". */
export function kinNameList(names: readonly string[]): string {
  const clean = names.map((n) => n.trim()).filter((n) => n !== '');
  if (clean.length <= 1) return clean[0] ?? '';
  return `${clean.slice(0, -1).join(', ')} and ${clean[clean.length - 1]}`;
}

/**
 * A done task as its chip reads in the household's feed: "Fed for Biscuit"
 * when it was done for named Kin, else just "Fed" (the portal's
 * `careTaskLabel`). A Kin whose name is not on file is left out of the list.
 */
export function doneTaskLabel(task: DoneTask, kinName: (kinId: string) => string): string {
  const forKin = kinNameList(task.kinIds.map(kinName));
  return forKin === '' ? task.text : `${task.text} for ${forKin}`;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;

function visitDay(visitDate: string, now: Date): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(visitDate.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(d.getTime())) return null;
  const base = `${WEEKDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${String(d.getDate())}`;
  return d.getFullYear() === now.getFullYear() ? base : `${base}, ${String(d.getFullYear())}`;
}

function clock12(iso: string): string | null {
  if (iso.trim() === '') return null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return null;
  const d = new Date(ms);
  const h = d.getHours() % 12 === 0 ? 12 : d.getHours() % 12;
  return `${String(h)}:${String(d.getMinutes()).padStart(2, '0')} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
}

/**
 * The household feed's visit line, "Tue, Nov 10 · Arrived 9:02 AM · Departed
 * 9:45 AM": the visit's day, then the arrival and departure the clock taps
 * stamped on the visit. The kinfolk view uses the household's 12-hour clock,
 * since it shows what the household reads. A missing or unreadable part is
 * left out, and '' when there is nothing to say.
 */
export function kinfolkVisitLine(visitDate: string, arrivedAtIso: string, departedAtIso: string, now = new Date()): string {
  const arrived = clock12(arrivedAtIso);
  const departed = clock12(departedAtIso);
  return [visitDay(visitDate, now), arrived ? `Arrived ${arrived}` : null, departed ? `Departed ${departed}` : null]
    .filter((p): p is string => p !== null)
    .join(' · ');
}
