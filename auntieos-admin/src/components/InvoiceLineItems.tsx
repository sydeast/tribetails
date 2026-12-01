import { useId, useMemo } from 'react';
import { Link } from '@tanstack/react-router';
import type { InvoiceLineItem } from '../api/invoices';
import {
  computeInvoiceTotals,
  lineAmountCents,
  validateInvoiceMoney,
  type InvoiceLineItemInput,
  type InvoiceTotals,
} from '../lib/invoiceMath';
import { formatCentsUsd } from '../lib/invoiceReconcile';
import {
  parseDollarsToCents,
  parseQty,
  centsToInputDollars,
  qtyToInput,
  MAX_QTY,
  MAX_UNIT_CENTS,
} from '../lib/invoiceMoneyInput';
import { GhostButton } from './Buttons';
import './InvoiceLineItems.css';

/**
 * The invoice itemization, read-only and editable.
 *
 * NO TOTAL IS EVER HAND-ENTERED, here or anywhere else in this feature. Every
 * figure below, per line and in aggregate, is derived through
 * `lib/invoiceMath.ts`, the same module the server recomputes from. An operator
 * cannot type a total that disagrees with the lines because there is nowhere to
 * type one.
 *
 * WHY THE DRAFT ROWS HOLD STRINGS AND NOT NUMBERS. A half-typed price is not a
 * number: "12." and "" and "1,2" are all states an input passes through on the
 * way to a real figure. Parsing on every keystroke and storing the result would
 * turn a blank field into a real 0, which is exactly the silent-zero failure
 * this feature is built to refuse. So the draft is text, the parse happens once
 * at the boundary, and an unparseable field is reported rather than coerced.
 */

/* ------------------------------------------------------------------ read-only */

interface InvoiceLineItemsTableProps {
  lines: readonly InvoiceLineItem[];
  /** Whole-invoice reduction in cents, rendered as its own row when non-zero. */
  invoiceDiscountCents?: number;
  /** #2092: the table's caption; a quote reads "What is quoted", since it bills nothing. */
  caption?: string;
}

/**
 * The billed detail as the operator reads it back.
 *
 * The caller decides whether to render this at all: an invoice that was NEVER
 * itemized must not reach here, because an empty items table reads as "nothing
 * was billed", which is a different and much worse claim than saying nothing.
 * `InvoiceDetail` makes that call explicitly.
 */
export function InvoiceLineItemsTable({
  lines,
  invoiceDiscountCents = 0,
  caption = 'What was billed',
}: InvoiceLineItemsTableProps) {
  const totals = computeInvoiceTotals(lines, invoiceDiscountCents, 0);

  return (
    <table className="invoice-lines">
      <caption className="invoice-lines__caption">{caption}</caption>
      <thead>
        <tr>
          <th scope="col">Description</th>
          <th scope="col" className="invoice-lines__num">Qty</th>
          <th scope="col" className="invoice-lines__num">Unit</th>
          <th scope="col" className="invoice-lines__num">Amount</th>
        </tr>
      </thead>
      <tbody>
        {lines.map((li, index) => (
          // Index key: line items have no id and are positional by nature. The
          // list is replaced wholesale on every save rather than reordered in
          // place here, so there is no identity for a stable key to preserve.
          <tr key={index}>
            <td>
              {li.description.trim() === '' ? (
                <span className="invoice-lines__missing">no description</span>
              ) : (
                li.description
              )}
              {/* The one affordance a bound line carries (#408): the way to the
                  work it bills for, and therefore to the money behind it. */}
              {li.sessionId && (
                <Link className="invoice-lines__visit-link" {...visitLinkProps(li.sessionId)}>
                  Open this visit
                </Link>
              )}
              {(li.discountCents ?? 0) > 0 && (
                <span className="invoice-lines__line-discount">
                  includes {formatCentsUsd(li.discountCents ?? 0)} off
                </span>
              )}
            </td>
            <td className="invoice-lines__num">{qtyToInput(li.qty)}</td>
            <td className="invoice-lines__num">{formatCentsUsd(li.unitCents)}</td>
            <td className="invoice-lines__num">{formatCentsUsd(lineAmountCents(li))}</td>
          </tr>
        ))}
      </tbody>
      <tfoot>
        <tr>
          <th scope="row" colSpan={3}>Subtotal</th>
          <td className="invoice-lines__num">{formatCentsUsd(totals.subtotalCents)}</td>
        </tr>
        {invoiceDiscountCents > 0 && (
          <tr>
            <th scope="row" colSpan={3}>Invoice discount</th>
            <td className="invoice-lines__num">-{formatCentsUsd(invoiceDiscountCents)}</td>
          </tr>
        )}
        <tr className="invoice-lines__total-row">
          <th scope="row" colSpan={3}>Total from these lines</th>
          <td className="invoice-lines__num">{formatCentsUsd(totals.totalCents)}</td>
        </tr>
      </tfoot>
    </table>
  );
}

/* --------------------------------------------------------------------- editor */

/** One row mid-edit. Text, not numbers: see the module header. */
export interface DraftLine {
  description: string;
  qtyText: string;
  unitText: string;
  discountText: string;
  /**
   * The visit this line bills for, when it was drawn from one (#408).
   *
   * A BOUND ROW IS NOT EDITABLE HERE. Its money comes from the visit, so the
   * way to change it is to change the visit and let the invoice follow; the row
   * offers the route there instead of four inputs to type over it with. That
   * ruling is why this field exists on a DRAFT type at all: the editor has to
   * know which rows it may not open.
   */
  sessionId?: string;
}

/** An empty row, as the Add button produces it. */
export function blankDraftLine(): DraftLine {
  return { description: '', qtyText: '1', unitText: '', discountText: '' };
}

/** A stored line, opened for editing. Keeps its binding, or the edit would cut it. */
export function draftFromLineItem(li: InvoiceLineItem): DraftLine {
  return {
    description: li.description,
    qtyText: qtyToInput(li.qty),
    unitText: centsToInputDollars(li.unitCents),
    discountText: (li.discountCents ?? 0) > 0 ? centsToInputDollars(li.discountCents ?? 0) : '',
    ...(li.sessionId ? { sessionId: li.sessionId } : {}),
  };
}
/**
 * #2592: EVERY stored line, opened for editing, the unreadable ones included.
 *
 * `invoiceLineItems` drops a stored row whose quantity or price cannot be read,
 * which is right for showing an invoice and wrong for editing one: the edit
 * REPLACES the stored list, so a dropped row was deleted by a save nobody made
 * for that purpose, and the total fell by whatever it carried. Here such a row
 * opens with the boxes it could not read left empty, so Save refuses and names
 * it until it is fixed or removed on purpose. Null when the invoice was never
 * itemized, as `invoiceLineItems` says.
 */
export function draftsFromStoredLines(raw: unknown): DraftLine[] | null {
  if (!Array.isArray(raw)) return null;
  return (raw as unknown[]).map((entry) => {
    if (typeof entry !== 'object' || entry === null) return { ...blankDraftLine(), qtyText: '' };
    const li = entry as Record<string, unknown>;
    const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
    const qty = num(li['qty']);
    const unitCents = num(li['unitCents']);
    const discountCents = num(li['discountCents']) ?? 0;
    const sessionId = li['sessionId'];
    return {
      description: typeof li['description'] === 'string' ? li['description'] : '',
      qtyText: qty === null ? '' : qtyToInput(qty),
      unitText: unitCents === null ? '' : centsToInputDollars(unitCents),
      discountText: discountCents > 0 ? centsToInputDollars(discountCents) : '',
      ...(typeof sessionId === 'string' && sessionId !== '' ? { sessionId } : {}),
    };
  });
}
/**
 * The route to a bound line's visit, as the router takes it.
 *
 * A `<Link>` rather than a bare href everywhere it is used: this is an
 * in-app move between two admin screens, and an anchor would reload the whole
 * application to make it.
 *
 * The visit's own route since #753, `/sessions/{id}`, rather than the board
 * carrying the id in its search. The old `/sessions?sessionId=` shape still
 * forwards (the redirect on the list route), so stored links keep working; new
 * links are written in the shape the operator can refresh and share.
 */
export function visitLinkProps(
  sessionId: string,
): { to: '/sessions/$sessionId'; params: { sessionId: string } } {
  return { to: '/sessions/$sessionId', params: { sessionId } };
}

export interface DraftParseResult {
  /** The parsed lines, in order. Null when any row could not be read. */
  lines: InvoiceLineItem[] | null;
  /** Whole-invoice discount in cents. Null when the field could not be read. */
  invoiceDiscountCents: number | null;
  /** The first problem, as operator-facing text, or null when the set is sound. */
  error: string | null;
}

/**
 * Turns the draft rows into the shape the callable takes, or explains why it
 * cannot. The single boundary between text and money in the editor.
 *
 * A ROW IS NEVER PARTIALLY SALVAGED. If a price will not parse, the whole parse
 * fails and names the row. Dropping the bad row and submitting the rest would
 * quietly bill less than the operator entered, and submitting it as 0 would bill
 * nothing for it; both are worse than refusing and saying which row is wrong.
 *
 * The bounds checked here (`MAX_QTY`, `MAX_UNIT_CENTS`) are the SERVER's, from
 * its zod schema. Checking them client-side is a courtesy that saves a round
 * trip; the server still checks, because a UI rule is not a rule.
 */
export function parseDraftLines(drafts: readonly DraftLine[], invoiceDiscountText: string): DraftParseResult {
  const lines: InvoiceLineItem[] = [];

  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i]!;
    const where = d.description.trim() === '' ? `Line ${String(i + 1)}` : `"${d.description.trim()}"`;

    if (d.description.trim() === '') {
      return { lines: null, invoiceDiscountCents: null, error: `Line ${String(i + 1)} needs a description.` };
    }

    // #2592: a line from a visit has no boxes to type a figure into. A stored
    // one whose quantity or price cannot be read is named, never dropped.
    if (d.sessionId && (parseQty(d.qtyText) === null || parseDollarsToCents(d.unitText) === null)) {
      return {
        lines: null,
        invoiceDiscountCents: null,
        error: `The line ${where} comes from a visit, and its quantity or price cannot be read. Remove it to save, or open the visit to fix it.`,
      };
    }
    const qty = parseQty(d.qtyText);
    if (qty === null) {
      return {
        lines: null,
        invoiceDiscountCents: null,
        error: `Quantity for ${where} must be a number greater than zero.`,
      };
    }
    if (qty > MAX_QTY) {
      return {
        lines: null,
        invoiceDiscountCents: null,
        error: `Quantity for ${where} cannot be more than ${String(MAX_QTY)}.`,
      };
    }

    const unitCents = parseDollarsToCents(d.unitText);
    if (unitCents === null) {
      // Named explicitly rather than defaulted, which is the same rule
      // `listUninvoicedSessions` applies to an unpriceable visit: never invent a
      // number for a reading that failed.
      return {
        lines: null,
        invoiceDiscountCents: null,
        error: `Unit price for ${where} needs a dollar amount, for example 25.00.`,
      };
    }
    if (unitCents > MAX_UNIT_CENTS) {
      return {
        lines: null,
        invoiceDiscountCents: null,
        error: `Unit price for ${where} cannot be more than ${formatCentsUsd(MAX_UNIT_CENTS)}.`,
      };
    }

    // A blank discount is genuinely "no discount", not an unreadable figure, so
    // it is the one field where absence maps to zero.
    let discountCents = 0;
    if (d.discountText.trim() !== '') {
      const parsed = parseDollarsToCents(d.discountText);
      if (parsed === null) {
        return {
          lines: null,
          invoiceDiscountCents: null,
          error: `Discount for ${where} needs a dollar amount, or leave it empty.`,
        };
      }
      discountCents = parsed;
    }

    lines.push({
      description: d.description.trim(),
      qty,
      unitCents,
      ...(discountCents > 0 ? { discountCents } : {}),
      // Carried through the parse, or an edit would quietly unbind every line
      // it touched: this list REPLACES the stored one wholesale.
      ...(d.sessionId ? { sessionId: d.sessionId } : {}),
    });
  }

  let invoiceDiscountCents = 0;
  if (invoiceDiscountText.trim() !== '') {
    const parsed = parseDollarsToCents(invoiceDiscountText);
    if (parsed === null) {
      return { lines: null, invoiceDiscountCents: null, error: 'Invoice discount needs a dollar amount, or leave it empty.' };
    }
    invoiceDiscountCents = parsed;
  }

  // The SAME validator the server runs, from the mirrored module, so the
  // operator hears about a discount larger than its line here rather than after
  // a round trip. The server runs it again regardless.
  const moneyError = validateInvoiceMoney(lines, invoiceDiscountCents);
  if (moneyError) return { lines: null, invoiceDiscountCents: null, error: moneyError };

  return { lines, invoiceDiscountCents, error: null };
}

interface InvoiceLineItemsEditorProps {
  drafts: DraftLine[];
  onChange: (next: DraftLine[]) => void;
  invoiceDiscountText: string;
  onInvoiceDiscountChange: (next: string) => void;
  disabled?: boolean;
  /**
   * What an empty list says. The default speaks for an invoice made ONLY of
   * typed lines; the #408 composer, where these rows sit under a household's
   * selected visits, needs to say that they are the EXTRA charges, or an
   * operator reads "nothing was billed" over an invoice that bills for four
   * visits.
   */
  emptyHint?: string;
  /**
   * #1593: lines this invoice carries that are NOT edited here, counted into
   * the totals. The composer passes the ticked visits, which it lists above the
   * editor; without them the subtotal here left the visits out and a discount
   * read as larger than it.
   */
  fixedLines?: readonly InvoiceLineItemInput[];
}

/** #1593: what the live totals can say, and the refusal beside the field that broke them. */
export interface EditorPreview {
  totals: InvoiceTotals;
  unreadable: number;
  /** Per draft row, the refusal for its discount, or null. */
  lineProblems: (string | null)[];
  /**
   * #1967: per draft row, the refusal for a quantity that is typed but cannot be
   * read (-1, 0, abc), or null. A box left empty is not refused: the row is
   * still being typed, and the pending hint says so.
   */
  qtyProblems: (string | null)[];
  /** #1967: the same for the unit price (-5, abc, 12.345). */
  unitProblems: (string | null)[];
  /** The refusal for the whole-invoice discount, or null. */
  invoiceDiscountProblem: string | null;
}

/**
 * #1903: the sentences the editor is already showing beside its fields, so the
 * create button's reason is not printed a second time. Pure.
 */
export function editorProblemsShown(
  drafts: readonly DraftLine[],
  invoiceDiscountText: string,
  fixedLines: readonly InvoiceLineItemInput[] = [],
): string[] {
  const preview = editorPreviewOf(drafts, invoiceDiscountText, fixedLines);
  return [
    preview.invoiceDiscountProblem,
    ...preview.qtyProblems,
    ...preview.unitProblems,
    ...preview.lineProblems,
  ].filter((p): p is string => p !== null);
}

/**
 * The live totals under the editor, from whatever currently PARSES.
 *
 * #1593: WHEN THE MONEY IS INVALID THERE IS NO TOTAL. A discount larger than
 * the subtotal is refused on save, and the preview used to print the negative
 * figure it would have made (-$52.00). The refusal sentence now goes beside the
 * field that caused it, and the caller shows the total as not available.
 */
export function editorPreviewOf(
  drafts: readonly DraftLine[],
  invoiceDiscountText: string,
  fixedLines: readonly InvoiceLineItemInput[] = [],
): EditorPreview {
  const readable: InvoiceLineItemInput[] = [...fixedLines];
  const lineProblems: (string | null)[] = [];
  const qtyProblems: (string | null)[] = [];
  const unitProblems: (string | null)[] = [];
  let unreadable = 0;
  for (let i = 0; i < drafts.length; i++) {
    const d = drafts[i]!;
    const label = d.description.trim() === '' ? `Line ${String(i + 1)}` : d.description.trim();
    const qty = parseQty(d.qtyText);
    const unitCents = parseDollarsToCents(d.unitText);
    // #1967: a box that is filled and cannot be read is named beside itself, in
    // the words Create refuses with (`parseDraftLines`), so the create button's
    // reason is not printed a second time. Only an EMPTY box is "still needs".
    const where = d.description.trim() === '' ? `Line ${String(i + 1)}` : `"${d.description.trim()}"`;
    const qtyProblem =
      qty === null && d.qtyText.trim() !== '' ? `Quantity for ${where} must be a number greater than zero.` : null;
    const unitProblem =
      unitCents === null && d.unitText.trim() !== ''
        ? `Unit price for ${where} needs a dollar amount, for example 25.00.`
        : null;
    qtyProblems.push(qtyProblem);
    unitProblems.push(unitProblem);
    let discountCents = 0;
    let problem: string | null = null;
    if (d.discountText.trim() !== '') {
      const parsed = parseDollarsToCents(d.discountText);
      if (parsed === null) problem = `Discount for "${label}" needs a dollar amount, or leave it empty.`;
      else discountCents = parsed;
    }
    if (qty === null || unitCents === null) {
      // A refused box is said beside it; only a row with an empty box is
      // counted as one the total still waits for.
      if (qtyProblem === null && unitProblem === null) unreadable += 1;
      lineProblems.push(problem);
      continue;
    }
    const line = { description: label, qty, unitCents, discountCents };
    // #1975: the server's bounds, said beside the line as it is typed. A unit
    // price over the cap used to go into the subtotal ($10,000,049.00 for seven
    // 9s) and was only refused on Create.
    if (problem === null && qty > MAX_QTY) {
      problem = `Quantity for "${label}" cannot be more than ${String(MAX_QTY)}.`;
    }
    if (problem === null && unitCents > MAX_UNIT_CENTS) {
      problem = `Unit price for "${label}" cannot be more than ${formatCentsUsd(MAX_UNIT_CENTS)}.`;
    }
    // The line's own check, from the same validator the server runs.
    problem ??= validateInvoiceMoney([line], 0);
    lineProblems.push(problem);
    readable.push(line);
  }

  let invoiceDiscountCents = 0;
  let invoiceDiscountProblem: string | null = null;
  if (invoiceDiscountText.trim() !== '') {
    const parsed = parseDollarsToCents(invoiceDiscountText);
    if (parsed === null) invoiceDiscountProblem = 'Invoice discount needs a dollar amount, or leave it empty.';
    else invoiceDiscountCents = parsed;
  }
  if (invoiceDiscountProblem === null && lineProblems.every((p) => p === null)) {
    invoiceDiscountProblem = validateInvoiceMoney(readable, invoiceDiscountCents);
  }
  return {
    totals: computeInvoiceTotals(readable, invoiceDiscountCents, 0),
    unreadable,
    lineProblems,
    qtyProblems,
    unitProblems,
    invoiceDiscountProblem,
  };
}

/**
 * What a figure shows while the money it would be worked out from is refused:
 * a hyphen, not a zero, the same unknown-figure mark as DenScreenKit's StatCard.
 */
const NO_FIGURE = '-';

/**
 * The editable itemization: add, edit, remove, reorder, with a live derived
 * total the operator can watch while typing.
 *
 * The live total is computed from whatever currently PARSES. A row mid-typing
 * contributes nothing to it rather than contributing a zero, and the panel says
 * how many rows are not yet readable instead of showing a confident total that
 * silently excludes them. A total that quietly means less than it appears to is
 * the failure this whole feature is arranged against.
 */
export function InvoiceLineItemsEditor({
  drafts,
  onChange,
  invoiceDiscountText,
  onInvoiceDiscountChange,
  disabled = false,
  emptyHint = 'No line items yet. Add one to itemize this invoice, or leave it empty to bill nothing.',
  fixedLines,
}: InvoiceLineItemsEditorProps) {
  const preview = useMemo(
    () => editorPreviewOf(drafts, invoiceDiscountText, fixedLines),
    [drafts, invoiceDiscountText, fixedLines],
  );
  const lineProblem = [...preview.lineProblems, ...preview.qtyProblems, ...preview.unitProblems].some(
    (p) => p !== null,
  );
  const moneyRefused = lineProblem || preview.invoiceDiscountProblem !== null;
  const idBase = useId();
  const invoiceDiscountErrorId = `${idBase}-invoice-discount-error`;

  function patch(index: number, field: keyof DraftLine, value: string) {
    onChange(drafts.map((d, i) => (i === index ? { ...d, [field]: value } : d)));
  }

  function remove(index: number) {
    onChange(drafts.filter((_, i) => i !== index));
  }

  function move(index: number, delta: number) {
    const target = index + delta;
    if (target < 0 || target >= drafts.length) return;
    const next = [...drafts];
    const moved = next[index]!;
    next[index] = next[target]!;
    next[target] = moved;
    onChange(next);
  }

  return (
    <div className="invoice-lines-editor">
      {drafts.length === 0 ? (
        <p className="invoice-lines-editor__empty">{emptyHint}</p>
      ) : (
        <ul className="invoice-lines-editor__list">
          {drafts.map((d, index) => {
            const qty = parseQty(d.qtyText);
            const unitCents = parseDollarsToCents(d.unitText);
            const discountCents = d.discountText.trim() === '' ? 0 : parseDollarsToCents(d.discountText);
            const qtyProblem = preview.qtyProblems[index] ?? null;
            const unitProblem = preview.unitProblems[index] ?? null;
            const amount =
              qtyProblem !== null || unitProblem !== null
                ? NO_FIGURE
                : qty !== null && unitCents !== null
                ? preview.lineProblems[index] != null
                  ? NO_FIGURE
                  : formatCentsUsd(lineAmountCents({ description: d.description, qty, unitCents, discountCents: discountCents ?? 0 }))
                : null;

            // A LINE DRAWN FROM A VISIT IS BOUND TO IT (#408). Its money is
            // the visit's, so this row shows what is billed and routes to the
            // visit rather than offering four fields to type over it with.
            // Removing it is still allowed: taking work OFF an invoice is a
            // different decision from rewriting what that work cost.
            if (d.sessionId) {
              return (
                <li className="invoice-lines-editor__row invoice-lines-editor__row--bound" key={index}>
                  <div className="invoice-lines-editor__bound">
                    <span className="invoice-lines-editor__bound-desc">{d.description}</span>
                    <span className="invoice-lines-editor__bound-meta">
                      {qty === null || unitCents === null
                        ? 'from a visit'
                        : `${qtyToInput(qty)} x ${formatCentsUsd(unitCents)}, from a visit`}
                    </span>
                  </div>
                  <div className="invoice-lines-editor__row-foot">
                    <span className="invoice-lines-editor__amount">
                      {amount ?? (
                        <span className="invoice-lines-editor__amount-pending">
                          amount needs a qty and a unit price
                        </span>
                      )}
                    </span>
                    <div className="invoice-lines-editor__row-actions">
                      <Link className="invoice-lines-editor__visit-link" {...visitLinkProps(d.sessionId)}>
                        Open this visit
                      </Link>
                      <button
                        type="button"
                        className="invoice-lines-editor__icon invoice-lines-editor__icon--remove"
                        onClick={() => remove(index)}
                        disabled={disabled}
                        aria-label={`Remove line ${String(index + 1)}`}
                      >
                        Remove
                      </button>
                    </div>
                  </div>
                  <p className="invoice-lines-editor__bound-note">
                    This line comes from a visit, so its price is the visit's. Change it on the visit
                    and this invoice follows.
                  </p>
                </li>
              );
            }
            return (
              <li className="invoice-lines-editor__row" key={index}>
                <div className="invoice-lines-editor__fields">
                  <label className="invoice-lines-editor__field invoice-lines-editor__field--desc">
                    <span className="invoice-lines-editor__label">Description</span>
                    <input
                      className="invoice-lines-editor__input"
                      value={d.description}
                      onChange={(e) => patch(index, 'description', e.target.value)}
                      disabled={disabled}
                      maxLength={200}
                      aria-label={`Line ${String(index + 1)} description`}
                    />
                  </label>
                  <label className="invoice-lines-editor__field invoice-lines-editor__field--qty">
                    <span className="invoice-lines-editor__label">Qty</span>
                    <input
                      className="invoice-lines-editor__input"
                      inputMode="decimal"
                      value={d.qtyText}
                      onChange={(e) => patch(index, 'qtyText', e.target.value)}
                      disabled={disabled}
                      aria-label={`Line ${String(index + 1)} quantity`}
                      aria-invalid={qtyProblem !== null}
                      aria-describedby={qtyProblem !== null ? `${idBase}-line-${String(index)}-qty-error` : undefined}
                    />
                    {qtyProblem !== null && (
                      <span id={`${idBase}-line-${String(index)}-qty-error`} className="invoice-lines-editor__field-error">
                        {qtyProblem}
                      </span>
                    )}
                  </label>
                  <label className="invoice-lines-editor__field invoice-lines-editor__field--unit">
                    <span className="invoice-lines-editor__label">Unit ($)</span>
                    <input
                      className="invoice-lines-editor__input"
                      inputMode="decimal"
                      value={d.unitText}
                      onChange={(e) => patch(index, 'unitText', e.target.value)}
                      disabled={disabled}
                      placeholder="25.00"
                      aria-label={`Line ${String(index + 1)} unit price in dollars`}
                      aria-invalid={unitProblem !== null}
                      aria-describedby={unitProblem !== null ? `${idBase}-line-${String(index)}-unit-error` : undefined}
                    />
                    {unitProblem !== null && (
                      <span id={`${idBase}-line-${String(index)}-unit-error`} className="invoice-lines-editor__field-error">
                        {unitProblem}
                      </span>
                    )}
                  </label>
                  <label className="invoice-lines-editor__field invoice-lines-editor__field--discount">
                    <span className="invoice-lines-editor__label">Off ($), optional</span>
                    <input
                      className="invoice-lines-editor__input"
                      inputMode="decimal"
                      value={d.discountText}
                      onChange={(e) => patch(index, 'discountText', e.target.value)}
                      disabled={disabled}
                      aria-label={`Line ${String(index + 1)} discount in dollars`}
                      aria-invalid={preview.lineProblems[index] != null}
                      aria-describedby={
                        preview.lineProblems[index] != null ? `${idBase}-line-${String(index)}-discount-error` : undefined
                      }
                    />
                    {preview.lineProblems[index] != null && (
                      <span
                        id={`${idBase}-line-${String(index)}-discount-error`}
                        className="invoice-lines-editor__field-error"
                      >
                        {preview.lineProblems[index]}
                      </span>
                    )}
                  </label>
                </div>
                <div className="invoice-lines-editor__row-foot">
                  {/* Derived, never typed. A row that cannot be read says so
                      rather than showing $0.00, which would be indistinguishable
                      from a line the operator meant to bill nothing for. */}
                  <span className="invoice-lines-editor__amount">
                    {amount ?? <span className="invoice-lines-editor__amount-pending">amount needs a qty and a unit price</span>}
                  </span>
                  <div className="invoice-lines-editor__row-actions">
                    <button
                      type="button"
                      className="invoice-lines-editor__icon"
                      onClick={() => move(index, -1)}
                      disabled={disabled || index === 0}
                      aria-label={`Move line ${String(index + 1)} up`}
                    >
                      Up
                    </button>
                    <button
                      type="button"
                      className="invoice-lines-editor__icon"
                      onClick={() => move(index, 1)}
                      disabled={disabled || index === drafts.length - 1}
                      aria-label={`Move line ${String(index + 1)} down`}
                    >
                      Down
                    </button>
                    <button
                      type="button"
                      className="invoice-lines-editor__icon invoice-lines-editor__icon--remove"
                      onClick={() => remove(index)}
                      disabled={disabled}
                      aria-label={`Remove line ${String(index + 1)}`}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="invoice-lines-editor__foot">
        <GhostButton
          label="Add line"
          onClick={() => onChange([...drafts, blankDraftLine()])}
          disabled={disabled}
        />
        <label className="invoice-lines-editor__field invoice-lines-editor__field--invoice-discount">
          <span className="invoice-lines-editor__label">Invoice discount ($), optional</span>
          <input
            className="invoice-lines-editor__input"
            inputMode="decimal"
            value={invoiceDiscountText}
            onChange={(e) => onInvoiceDiscountChange(e.target.value)}
            disabled={disabled}
            aria-label="Whole invoice discount in dollars"
            aria-invalid={preview.invoiceDiscountProblem !== null}
            aria-describedby={preview.invoiceDiscountProblem !== null ? invoiceDiscountErrorId : undefined}
          />
          {preview.invoiceDiscountProblem !== null && (
            <span id={invoiceDiscountErrorId} className="invoice-lines-editor__field-error">
              {preview.invoiceDiscountProblem}
            </span>
          )}
        </label>
      </div>

      {/* #1593: no figure while the money is refused. A negative total is a
          number nothing will ever bill, and the sentence beside the field
          says what to change. */}
      <dl className="invoice-lines-editor__totals">
        <div>
          <dt>Subtotal</dt>
          <dd>{lineProblem ? NO_FIGURE : formatCentsUsd(preview.totals.subtotalCents)}</dd>
        </div>
        <div className="invoice-lines-editor__totals-total">
          <dt>Total</dt>
          <dd>{moneyRefused ? NO_FIGURE : formatCentsUsd(preview.totals.totalCents)}</dd>
        </div>
      </dl>

      {/* Says what the running total does NOT yet include, rather than showing a
          confident figure that quietly leaves rows out. */}
      {preview.unreadable > 0 && (
        <p className="invoice-lines-editor__pending" role="status">
          {preview.unreadable === 1
            ? 'This total leaves out 1 line that still needs a quantity and a unit price.'
            : `This total leaves out ${String(preview.unreadable)} lines that still need a quantity and a unit price.`}
        </p>
      )}
      <p className="invoice-lines-editor__note">
        Totals are worked out from the lines. There is nowhere to type one, so the invoice can never
        say a different number from the work it lists.
      </p>
    </div>
  );
}
