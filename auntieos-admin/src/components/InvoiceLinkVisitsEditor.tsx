import { useState } from 'react';
import { linkInvoiceSessions } from '../api/invoicesWrite';
import { sessionsForKinfolkQuery, type SessionEntry } from '../api/sessions';
import type { LinkInvoiceSessionsResult } from '../contracts/invoiceContracts.generated';
import { useCollection } from '../lib/firestore';
import { humanizeDate } from '../lib/invoiceFormat';
import { visitBusinessDay } from '../lib/invoiceLedger';
import { businessTodayIso } from '../lib/businessZoneTime';
import { bookingServiceName, type BookingCatalog } from '../lib/bookingFormat';
import { useBookingCatalog } from '../lib/useBookingCatalog';
import { useBusinessZone } from '../lib/useBusinessZone';
import { sessionState, sessionStateInfo } from '../lib/sessionFormat';
import { AsyncRegion } from './AsyncRegion';
import { Banner } from './Banner';
import { GhostButton, PrimaryButton } from './Buttons';
import './InvoiceLinkVisitsEditor.css';

/**
 * #1245: the "Link visits" editor on the admin web invoice detail. Admin
 * Android (`InvoiceDetailViewModel.saveLinks`) and the desktop console's Link
 * Sessions dialog (#1197) already edit this set; until this, web only showed
 * how many visits an invoice was linked to.
 *
 * Rendered INLINE inside the invoice detail, never as a second `<Dialog>`: the
 * detail is already one, and two would fight over Escape and the focus trap.
 *
 * THE PENDING SET IS SEEDED FROM `invoice.sessionIds`, NEVER FROM THE ROWS ON
 * SCREEN. The callable takes the full new set, so an id missing from the
 * request is an unlink. A linked visit the household list did not load (blank
 * or different `kinfolkId` on a legacy row, or past the list's cap) still gets
 * a row of its own below, still checked, and still sent.
 *
 * A VISIT ON ANOTHER INVOICE IS SHOWN, NOT HIDDEN, AND CANNOT BE TICKED.
 * Taking it would leave the other invoice still claiming the same work, and
 * since #1254 the server refuses it (`session_on_other_invoice`, shown in the
 * error banner verbatim), so this is the early, visible form of that rule. Absent, empty and whitespace
 * `invoiceId` are all "unclaimed", the rule `listUninvoicedSessions` uses.
 * #1609 ADDS ONE MORE: a CANCELLED visit is shown and cannot be newly ticked,
 * because work that did not happen is not billable and `linkInvoiceSessions`
 * refuses it (`session_cancelled`). One already in this invoice's set stays
 * togglable so it can be unlinked. Android and desktop apply the same rule.
 *
 * #2091: LINKING DOES NOT ADD A PRICE, AND THE EDITOR SAYS SO. A linked visit
 * leaves the un-invoiced list, but its price is not put on this invoice. The
 * moment a new visit is ticked, a warning says that, and the saved message
 * repeats it for the visits the server reports in `linkedWithoutLine`. A visit
 * a line on this invoice bills stays ticked and cannot be unticked here: the
 * server refuses it (`session_billed_on_line`), because unlinking it would put
 * billed work back on the un-invoiced list. Removing its line in Edit unlinks
 * it (#1970).
 */
export interface InvoiceLinkVisitsEditorProps {
  invoiceId: string;
  kinfolkId: string;
  /** The invoice's stored `sessionIds`, read once when the editor opens. */
  linkedIds: readonly string[];
  /** #2091: the visits a line on this invoice bills. They stay linked here. */
  billedIds?: readonly string[];
  /** False when this invoice's lines are locked (paid, cancelled, accepted), so Edit cannot remove one. */
  linesEditable?: boolean;
  onCancel: () => void;
  onSaved: (result: LinkInvoiceSessionsResult) => void;
  /** Told when a save starts and ends, so the host can refuse to close mid-save. */
  onBusyChange?: (busy: boolean) => void;
}

/**
 * The confirmation once the server saved the set. Same wording as Android and
 * the desktop console. #2091: when a visit was linked with no line to bill it,
 * the message says its price was not added, from the server's own list.
 */
export function linkVisitsSavedText(
  result: Pick<LinkInvoiceSessionsResult, 'added' | 'removed'> & { linkedWithoutLine?: readonly string[] },
): string {
  const a = result.added.length;
  const r = result.removed.length;
  if (a === 0 && r === 0) return 'Linked visits unchanged.';
  const parts: string[] = [];
  if (a > 0) parts.push(`${String(a)} linked`);
  if (r > 0) parts.push(`${String(r)} unlinked`);
  const withoutLine = new Set(result.linkedWithoutLine ?? []);
  const unpriced = result.added.filter((id) => withoutLine.has(id)).length;
  const priceNote =
    unpriced === 0
      ? ''
      : unpriced === 1
        ? ' The linked visit no longer shows as un-invoiced, and its price was not added to this invoice.'
        : ` The ${String(unpriced)} linked visits no longer show as un-invoiced, and their prices were not added to this invoice.`;
  return `Visits saved: ${parts.join(', ')}.${priceNote}`;
}
/** #2091: why a billed visit's tick is locked. Edit is named only when Edit can remove the line. */
export function billedHereNote(linesEditable: boolean): string {
  return linesEditable
    ? ' · billed on a line of this invoice, remove the line in Edit to unlink it'
    : ' · billed on a line of this invoice, and its lines are locked';
}
/** #2091: the warning shown while a newly ticked visit is waiting to be saved. Same words on every client. */
export const LINK_ADDS_NO_PRICE_TITLE = 'Linking does not change the total';
export const LINK_ADDS_NO_PRICE_TEXT =
  "A visit you link here is marked as billed by this invoice and leaves the un-invoiced list, but its price is not added. To bill a visit's price, leave it unticked and put it on an invoice from New invoice.";

/** True when the visit's own back-link names an invoice other than this one. */
export function onOtherInvoice(session: Pick<SessionEntry, 'invoiceId'>, invoiceId: string): boolean {
  const claimed = typeof session.invoiceId === 'string' ? session.invoiceId.trim() : '';
  return claimed !== '' && claimed !== invoiceId;
}

function sameSet(a: ReadonlySet<string>, b: readonly string[]): boolean {
  if (a.size !== new Set(b).size) return false;
  return b.every((id) => a.has(id));
}

export function InvoiceLinkVisitsEditor({
  invoiceId,
  kinfolkId,
  linkedIds,
  billedIds = [],
  linesEditable = true,
  onCancel,
  onSaved,
  onBusyChange,
}: InvoiceLinkVisitsEditorProps) {
  // Seeded once, at open. The live invoice listener can re-render this with a
  // newer `linkedIds`; re-seeding would wipe the operator's picks mid-edit.
  const [initial] = useState<readonly string[]>(() => Array.from(new Set(linkedIds)));
  const [pending, setPending] = useState<Set<string>>(() => new Set(initial));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const billed = new Set(billedIds);
  function toggle(id: string) {
    if (saving) return;
    // A visit a line bills stays linked (the checkbox is disabled too). Only
    // one already in the stored set: a billed visit the set left out (an old
    // half link) can be ticked here, and unticked again before Save, which is
    // what the server allows (it refuses only unlinking a stored one).
    if (billed.has(id) && initial.includes(id) && pending.has(id)) return;
    setPending((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function save() {
    if (saving) return;
    setSaving(true);
    onBusyChange?.(true);
    setError(null);
    try {
      const result = await linkInvoiceSessions(invoiceId, Array.from(pending));
      setSaving(false);
      onBusyChange?.(false);
      onSaved(result);
    } catch (caught: unknown) {
      // Verbatim, and the editor stays open with every pick as it was, so the
      // operator can correct and press Save again.
      setSaving(false);
      onBusyChange?.(false);
      const message = caught instanceof Error && caught.message ? caught.message : 'Save failed';
      setError(`Could not save: ${message}`);
    }
  }

  const unchanged = sameSet(pending, initial);
  const hasHousehold = kinfolkId.trim() !== '';
  const addingAny = Array.from(pending).some((id) => !initial.includes(id));

  return (
    <section className="link-visits" aria-labelledby="link-visits-heading" aria-busy={saving}>
      <h3 className="link-visits__heading" id="link-visits-heading">
        Link visits
      </h3>

      {error !== null && (
        <Banner tone="error" title="Can't save">
          {error}
        </Banner>
      )}

      {addingAny && (
        <Banner tone="warning" title={LINK_ADDS_NO_PRICE_TITLE}>
          {LINK_ADDS_NO_PRICE_TEXT}
        </Banner>
      )}
      {hasHousehold ? (
        <HouseholdVisits
          invoiceId={invoiceId}
          kinfolkId={kinfolkId}
          initial={initial}
          billed={billed}
          linesEditable={linesEditable}
          pending={pending}
          disabled={saving}
          onToggle={toggle}
        />
      ) : (
        <>
          <p className="link-visits__empty">
            This invoice names no household, so the household's visits cannot be listed. Visits
            already linked are below and can be unlinked.
          </p>
          <UnlistedLinked ids={initial} billed={billed} linesEditable={linesEditable} pending={pending} disabled={saving} onToggle={toggle} />
        </>
      )}

      <div className="link-visits__actions">
        {/* Not while the call is in flight: its answer has to land somewhere. */}
        <GhostButton label="Cancel" onClick={onCancel} disabled={saving} />
        {/* A no-change save is not harmless: the server re-stamps the
            invoice's attribution as manual. So it is only offered once
            something changed. */}
        <PrimaryButton
          label={saving ? 'Saving…' : 'Save'}
          onClick={() => {
            void save();
          }}
          busy={saving}
          disabled={unchanged}
        />
      </div>
    </section>
  );
}

interface RowsProps {
  pending: ReadonlySet<string>;
  disabled: boolean;
  onToggle: (id: string) => void;
}

function HouseholdVisits({
  invoiceId,
  kinfolkId,
  initial,
  billed,
  linesEditable,
  pending,
  disabled,
  onToggle,
}: RowsProps & {
  invoiceId: string;
  kinfolkId: string;
  initial: readonly string[];
  billed: ReadonlySet<string>;
  linesEditable: boolean;
}) {
  const visits = useCollection<SessionEntry>(sessionsForKinfolkQuery(kinfolkId));
  // #1744: each row names the KinCare, never the stored `visit_60`.
  const catalog = useBookingCatalog();
  const zone = useBusinessZone();
  return (
    <AsyncRegion state={visits} what="the household's visits" isEmpty={() => false} empty={null}>
      {(rows) => {
        const loaded = new Set(rows.map((r) => r._id));
        const unlisted = initial.filter((id) => !loaded.has(id));
        return (
          <>
            {rows.length === 0 && unlisted.length === 0 ? (
              <p className="link-visits__empty">This household has no visits on record.</p>
            ) : (
              <ul className="link-visits__list">
                {rows.map((s) => (
                  <VisitRow
                    key={s._id}
                    session={s}
                    catalog={catalog}
                    zone={zone}
                    checked={pending.has(s._id)}
                    // Already in this invoice's set: always togglable, even when
                    // its back-link points elsewhere, so a half-link can be undone.
                    elsewhere={!initial.includes(s._id) && onOtherInvoice(s, invoiceId)}
                    // #1609: a cancelled visit is work that did not happen. It is
                    // shown, so the list matches the household's record, but it
                    // cannot be newly ticked (linkInvoiceSessions refuses it).
                    cancelled={!initial.includes(s._id) && sessionState(s.status ?? '') === 'cancelled'}
                    billedHere={billed.has(s._id) && initial.includes(s._id)}
                    linesEditable={linesEditable}
                    disabled={disabled}
                    onToggle={onToggle}
                  />
                ))}
              </ul>
            )}
            <UnlistedLinked ids={unlisted} billed={billed} linesEditable={linesEditable} pending={pending} disabled={disabled} onToggle={onToggle} />
          </>
        );
      }}
    </AsyncRegion>
  );
}

function VisitRow({
  session,
  catalog,
  zone,
  checked,
  elsewhere,
  cancelled,
  billedHere,
  linesEditable,
  disabled,
  onToggle,
}: {
  session: SessionEntry;
  catalog: BookingCatalog;
  /** #1968: the business's zone, for the visit's day. */
  zone: string;
  checked: boolean;
  elsewhere: boolean;
  cancelled: boolean;
  /** #2091: a line on this invoice bills it, so it stays linked. */
  billedHere: boolean;
  linesEditable: boolean;
  disabled: boolean;
  onToggle: (id: string) => void;
}) {
  const service = bookingServiceName(session.serviceType, catalog);
  // #1968: the business day, the one the invoice line names, never the UTC day.
  const startDay = visitBusinessDay(session.startTime, zone);
  const day = startDay === '' ? 'no date' : humanizeDate(startDay, businessTodayIso(zone));
  const status = sessionStateInfo(sessionState(session.status ?? '')).label;
  return (
    <li className={elsewhere || cancelled ? 'link-visits__row link-visits__row--elsewhere' : 'link-visits__row'}>
      <label className="link-visits__row-label">
        <input
          type="checkbox"
          checked={checked}
          onChange={() => onToggle(session._id)}
          disabled={disabled || elsewhere || cancelled || billedHere}
          aria-label={`Link ${service} on ${day}`}
        />
        <span className="link-visits__row-main">
          <span className="link-visits__row-service">{service}</span>
          <span className="link-visits__row-meta">
            {day} · {status}
            {elsewhere ? ' · on another invoice' : ''}
            {cancelled ? ' · cancelled, not billable' : ''}
            {billedHere ? billedHereNote(linesEditable) : ''}
          </span>
        </span>
      </label>
    </li>
  );
}

/** Linked ids the household list did not return. Kept, and sent, unless unticked. */
function UnlistedLinked({
  ids,
  billed,
  linesEditable,
  pending,
  disabled,
  onToggle,
}: RowsProps & { ids: readonly string[]; billed: ReadonlySet<string>; linesEditable: boolean }) {
  if (ids.length === 0) return null;
  return (
    <ul className="link-visits__list" aria-label="Linked visits not in the household list">
      {ids.map((id) => (
        <li key={id} className="link-visits__row">
          <label className="link-visits__row-label">
            <input
              type="checkbox"
              checked={pending.has(id)}
              onChange={() => onToggle(id)}
              disabled={disabled || billed.has(id)}
              aria-label={`Link visit ${id}`}
            />
            <span className="link-visits__row-main">
              <span className="link-visits__row-service">Visit {id}</span>
              <span className="link-visits__row-meta">
                linked, not in this household's visit list
                {billed.has(id) ? billedHereNote(linesEditable) : ''}
              </span>
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}
