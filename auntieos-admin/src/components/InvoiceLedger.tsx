import { useId } from 'react';
import { Link } from '@tanstack/react-router';
import type { GetInvoiceLedgerResult } from '../contracts/invoiceContracts.generated';
import { formatCentsUsd } from '../lib/invoiceReconcile';
import { humanizeDate } from '../lib/invoiceFormat';
import { useBookingCatalog } from '../lib/useBookingCatalog';
import { useBusinessZone } from '../lib/useBusinessZone';
import {
  BROUGHT_OVER_LINE,
  broughtOverCents,
  ledgerCoversBalance,
  ledgerRowAppliedLabel,
  ledgerRowBalanceCents,
  ledgerRowCaveat,
  paymentDayLabel,
  paymentMethodLabel,
  paymentsPanelIsEmpty,
  paymentsTotalCents,
  sessionDayLabel,
  sessionServiceLabel,
  sessionStatusLabel,
  sessionsWithBrokenBacklink,
} from '../lib/invoiceLedger';
import { Banner } from './Banner';
import { InfoTip } from './DenScreenKit';
import { GhostButton } from './Buttons';
import './InvoiceLedger.css';

/**
 * The two panels the invoice detail overlay was missing: what has been PAID
 * against this invoice, and which VISITS it bills.
 *
 * MIRRORS THE ANDROID DETAIL SCREEN'S INFORMATION ARCHITECTURE
 * (`ui/invoices/InvoiceDetailScreen.kt`), which shipped both panels in the same
 * batch: Payments first, Linked Sessions after it, each a titled panel with a
 * per-row summary and an explicit empty sentence. The operator mock under
 * `ui-ideas/` for this screen is stale and sits in the REJECTED directory, so
 * Android is the shape authority here, not it.
 *
 * TWO DIFFERENCES FROM ANDROID, both deliberate and both because Android is
 * missing something rather than because this is a redesign:
 *
 *  1. THE AUTHORITY LIST IS SHOWN. Android's payments panel reads the ROOT
 *     `payments` collection only; it never sees `invoices/{id}/payments`, which
 *     is the subcollection `markInvoicePaid` writes and the one the invoice's
 *     balance is actually derived from. `getInvoiceLedger` returns both, so this
 *     panel leads with the authority and reports the root ledger beneath it,
 *     labelled, rather than presenting a display record as the money.
 *  2. THE BROKEN LINK IS NAMED. `linkInvoiceSessions` keeps both directions in
 *     step now, but a half-written link from before it is a shape live data can
 *     carry, and a visit billed on an invoice that does not claim it is money
 *     attributed to the wrong bill.
 *
 * NOTHING HERE CLASSIFIES OR RECONCILES. Every cents figure arrives computed by
 * the server (ADR-0002); the panel adds up the rows it is showing so its own
 * footer cannot disagree with them, and does nothing else with money.
 */

interface InvoiceLedgerPanelsProps {
  ledger: GetInvoiceLedgerResult | null;
  loading: boolean;
  /** Verbatim server refusal, or a transport failure. Never reworded. */
  error: string | null;
  onRetry: () => void;
  /**
   * Whether the overlay is currently offering the Record payment action, which
   * the stored invoice state decides. Passed in rather than re-derived: the
   * empty payments state points at that control, and pointing at a button a
   * cancelled or already-paid invoice does not have is worse than saying
   * nothing. Same conditional Android puts on its own empty hint.
   */
  canRecordPayment: boolean;
}

export function InvoiceLedgerPanels({
  ledger,
  loading,
  error,
  onRetry,
  canRecordPayment,
}: InvoiceLedgerPanelsProps) {
  // FAIL LOUD, AND FAIL ONCE. Both panels come from one callable, so one
  // failure is one message: two identical banners would read as two faults.
  if (error !== null) {
    return (
      <Banner
        tone="error"
        title="Couldn't load this invoice's payments or visits"
        trailing={<GhostButton label="Try again" onClick={onRetry} />}
      >
        <p>{error}</p>
        <p>
          Nothing below is missing because there is nothing to show; it is missing because the read
          failed. The invoice's own figures above are unaffected.
        </p>
      </Banner>
    );
  }

  if (loading || ledger === null) {
    return (
      <p className="invoice-ledger__loading" role="status">
        Loading payments and linked visits…
      </p>
    );
  }

  return (
    <>
      <PaymentsPanel ledger={ledger} canRecordPayment={canRecordPayment} />
      <SessionsPanel ledger={ledger} />
    </>
  );
}

/* ------------------------------------------------------------------ payments */

function PaymentsPanel({
  ledger,
  canRecordPayment,
}: {
  ledger: GetInvoiceLedgerResult;
  canRecordPayment: boolean;
}) {
  const { payments, ledgerPayments } = ledger;
  // #2470: what was paid before the invoice was brought over has no row, so it
  // is its own line in the table and counts in Collected.
  const broughtOver = broughtOverCents(ledger);
  const recorded = paymentsTotalCents(payments, broughtOver);
  const stripeGap = ledgerCoversBalance(ledger);
  const historyNameId = useId();
  const historyTipId = useId();
  // #1968: a payment's day on the business's clock, never its UTC day.
  const zone = useBusinessZone();

  return (
    <section className="invoice-ledger" aria-labelledby="invoice-ledger-payments">
      <h3 className="invoice-ledger__heading" id="invoice-ledger-payments">
        Payments
      </h3>

      {/* #1568: the empty sentence only when NEITHER list has a row. With
          history rows alone, the history table below is the truth and there is
          no settlement table to show. On a zero balance the "nothing has come
          off" clause is dropped: a settled bill with no rows anywhere is a
          migrated label, and the clause would contradict its $0.00 due. */}
      {paymentsPanelIsEmpty(ledger) ? (
        <p className="invoice-ledger__empty">
          {ledger.amountDueCents > 0
            ? 'No payment has been recorded against this invoice, so nothing has come off its balance.'
            : 'No payment has been recorded against this invoice.'}
          {canRecordPayment && ' Use Record payment below to log one.'}
        </p>
      ) : payments.length === 0 && broughtOver === 0 ? null : (
        <table className="invoice-ledger__table">
          <caption className="invoice-ledger__caption">
            What settled this invoice. Its balance is calculated from these and nothing else.
          </caption>
          <thead>
            <tr>
              <th scope="col">Method</th>
              <th scope="col">Date</th>
              <th scope="col">Reference</th>
              <th scope="col" className="invoice-ledger__num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {payments.map((p) => (
              <tr key={p.paymentId}>
                <td>{paymentMethodLabel(p.method, p.methodLabel)}</td>
                <td>{paymentDayLabel(p.paidAt, zone)}</td>
                <td>
                  {p.reference === null || p.reference.trim() === '' ? (
                    <span className="invoice-ledger__missing">none</span>
                  ) : (
                    p.reference
                  )}
                </td>
                <td className="invoice-ledger__num">{formatCentsUsd(p.amountCents)}</td>
              </tr>
            ))}
            {broughtOver > 0 && (
              <tr data-testid="invoice-ledger-brought-over">
                <td colSpan={3}>{BROUGHT_OVER_LINE}</td>
                <td className="invoice-ledger__num">{formatCentsUsd(broughtOver)}</td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr className="invoice-ledger__total-row">
              <th scope="row" colSpan={3}>Collected</th>
              <td className="invoice-ledger__num">{formatCentsUsd(recorded)}</td>
            </tr>
            <tr>
              <th scope="row" colSpan={3}>Still owed</th>
              <td className="invoice-ledger__num">{formatCentsUsd(ledger.amountDueCents)}</td>
            </tr>
          </tfoot>
        </table>
      )}

      {/* PAYMENT HISTORY: the transactions themselves, and the ONE table on this
          screen that can show a tip or a fee, because the root `payments`
          collection is the only place either is recorded.
          IT IS STILL SEPARATE FROM THE AUTHORITY ABOVE, and still says so. The
          settlement arithmetic never reads these rows, so folding the two
          together would either double a payment recorded through both paths or
          claim a balance had moved when it had not.
          THE COLUMNS ARE THE OPERATOR'S OWN, matched to her production screen:
          Transaction Date, Method, Reference #, Amount, Applied to #n, Tip, and
          Balance, plus Fee, which is the field whose absence made invoice
          (Applied to, Tip, Balance) were not missing from the SERVER: the
          callable has returned `tipCents` since this panel shipped and the panel
          simply never showed it. */}
      {/* THE SCROLL BOX, and the only one on this screen. This table alone
          carries eight columns, so it alone needs to scroll sideways at phone
          width. The box is a WRAPPER rather than the table itself because
          `overflow-x` on a `<table>` only bites once the table is also
          `display: block`, and a block table stops generating a table box: its
          rows fall into an anonymous shrink-to-fit table and the panel-wide
          table collapses to the width of its own text. `.invoice-ledger__scroll`
          carries the rest of that history. */}
      {ledgerPayments.length > 0 && (
        <div className="invoice-ledger__scroll">
          {/* #1609: the caption names the table. #1595: what the table covers
              is the caption's info tip, not a paragraph standing above it.
              #1758: a caption is the one title that must HOLD its tip (nothing
              else may sit first in a table), so the table takes its name from
              the words alone and its description from the tip, by id. Named
              by the whole caption it was "Payment history About this section". */}
          <table
            className="invoice-ledger__table"
            aria-labelledby={historyNameId}
            aria-describedby={historyTipId}
          >
            <caption className="invoice-ledger__caption">
              <span id={historyNameId}>Payment history</span>{' '}
              <InfoTip
                id={historyTipId}
                text="What the Kinfolk actually paid, recorded for the books, and NOT counted in the figures above. A row reads across as amount = applied + tip + balance; the fee is the processor's cut, taken off what reaches the business rather than off the bill."
              />
            </caption>
            <thead>
              <tr>
                {/* #1609: the money first. Amount, Applied to, Tip, Fee and Balance
                    sat past the right edge at phone width behind Method and
                    Reference #, which now come last. */}
                <th scope="col">Transaction date</th>
                <th scope="col" className="invoice-ledger__num">Amount</th>
                <th scope="col">Applied to</th>
                <th scope="col" className="invoice-ledger__num">Tip</th>
                <th scope="col" className="invoice-ledger__num">Fee</th>
                <th scope="col" className="invoice-ledger__num">Balance</th>
                <th scope="col">Method</th>
                <th scope="col">Reference #</th>
              </tr>
            </thead>
            <tbody>
              {ledgerPayments.map((row) => {
                const appliedTo = ledgerRowAppliedLabel(row);
                return (
                  <tr key={row.paymentId}>
                    <td>{row.date.trim() === '' ? 'no date recorded' : humanizeDate(row.date)}</td>
                    {/* THE WHOLE SUM COLLECTED, tip included. Not amount + tip:
                        on the operator's real data the tip is already inside this
                        figure, and adding them counts the gratuity twice.

                        A row the server could not read gets no dollar figure at
                        all. Its `amountCents` is 0 because that is the floor the
                        schema allows, not because nothing was collected, and
                        printing it made an unreadable row look like a payment of
                        nothing. Same treatment the Fee cell already gives an
                        unrecorded fee. */}
                    <td className="invoice-ledger__num">
                      {row.amountResolved ? (
                        formatCentsUsd(row.amountCents)
                      ) : (
                        <span className="invoice-ledger__missing">could not be read</span>
                      )}
                    </td>
                    <td>
                      {appliedTo === '' ? (
                        // Never "$0.00 applied". A payment that touched no balance
                        // is a different fact from one that applied nothing.
                        <span className="invoice-ledger__missing">not applied</span>
                      ) : (
                        <>
                          {appliedTo}
                          <span className="invoice-ledger__note">
                            {formatCentsUsd(row.appliedCents)}
                          </span>
                        </>
                      )}
                    </td>
                    <td className="invoice-ledger__num">
                      {formatCentsUsd(row.tipCents)}
                      {/* The tax-relevant fact, said once per row that has one:
                          the stored tip is the GROSS. The net is derived, never
                          stored, so nothing can lose the deductible half again. */}
                      {row.tipCents > 0 && row.tipBasis === 'gross' && (
                        <span className="invoice-ledger__note">gross</span>
                      )}
                    </td>
                    <td className="invoice-ledger__num">
                      {row.feeCents > 0 ? (
                        formatCentsUsd(row.feeCents)
                      ) : row.reconciles ? (
                        formatCentsUsd(0)
                      ) : (
                        // A zero here would be a claim. On a migrated row the fee
                        // is not zero, it is unrecorded, and those are different.
                        <span className="invoice-ledger__missing">not recorded</span>
                      )}
                    </td>
                    {/* NO BALANCE ON A ROW WHOSE AMOUNT COULD NOT BE READ. The
                        server works this out as amount - applied - tip, and on
                        such a row the amount it subtracted from was the schema's
                        floor of 0 rather than a reading, so what falls out is
                        arithmetic over a non-number. "-$127.50" printed here
                        reads as a real over-application against a real payment,
                        and it is neither. The caveat below names the row.

                        A GENUINELY NEGATIVE BALANCE IS STILL SHOWN, signed and
                        in full. An over-application on a row whose amount WAS
                        read is a real fact about real money, and hiding it would
                        trade one lie for another. Only the unreadable case
                        changes, and it is the same treatment Android's Balance
                        slot gives it (`ui/invoices/InvoiceDetailScreen.kt`). */}
                    <td className="invoice-ledger__num">
                      {row.amountResolved ? (
                        formatCentsUsd(ledgerRowBalanceCents(row))
                      ) : (
                        <span className="invoice-ledger__missing">could not be read</span>
                      )}
                      {/* Where the leftover went, said on the row. Auto-apply puts
                          it into the household's account credit for a future
                          invoice; without it the money is simply unapplied.
                          Not said at all on an unreadable row: that leftover came
                          out of the same arithmetic, so claiming it was held
                          re-asserts the figure the cell just declined to give. */}
                      {row.amountResolved && row.unappliedCents > 0 && row.autoApply && (
                        <span className="invoice-ledger__note">held as credit</span>
                      )}
                    </td>
                    <td>{paymentMethodLabel(row.method, row.methodLabel)}</td>
                    <td>
                      {row.reference.trim() === '' ? (
                        <span className="invoice-ledger__missing">none</span>
                      ) : (
                        row.reference
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {/* THE ROWS THAT CANNOT BE MADE TO ADD UP, named rather than left as
          arithmetic that silently fails. This is the defect itself: the
          migration kept the NET tip and dropped the fee, so on those rows the
          gross is unrecoverable and no amount of display can recover it. */}
      {ledgerPayments.some((row) => ledgerRowCaveat(row) !== '') && (
        <Banner tone="warning" title="Some of these rows cannot be reconciled">
          <p>
            {ledgerPayments
              .filter((row) => ledgerRowCaveat(row) !== '')
              .map((row) => ledgerRowCaveat(row))
              .filter((msg, i, all) => all.indexOf(msg) === i)
              .join(' ')}
          </p>
          <p>
            Nothing has been guessed to make them balance. Payments recorded from now on store the
            gross tip and the processor fee separately, so they reconcile on their own.
          </p>
        </Banner>
      )}

      {/* The Stripe case, named rather than left as a contradiction on screen.
          A card payment is written to the root ledger and never to the
          subcollection, so an invoice can show a balance owed directly beneath a
          ledger row that covers it. */}
      {stripeGap && (
        <Banner tone="warning" title="The ledger shows money this balance does not">
          <p>
            The rows in the payment ledger add up to at least what this invoice still says is owed,
            but none of them settled it. A card payment taken through Stripe is written to the ledger
            only, so this is what that looks like.
          </p>
          <p>
            Nothing has been changed either way. If the money really came in, recording it above is
            what moves the balance and takes the invoice out of Outstanding.
          </p>
        </Banner>
      )}
    </section>
  );
}

/* ------------------------------------------------------------------ sessions */

function SessionsPanel({ ledger }: { ledger: GetInvoiceLedgerResult }) {
  const { sessions, missingSessionIds, orphanSessionIds, truncated } = ledger;
  const brokenBacklink = sessionsWithBrokenBacklink(sessions);
  // #1744: a visit row names the KinCare, never the stored `visit_60`.
  const catalog = useBookingCatalog();
  // #1968: a visit's day on the business's clock, the day its invoice line names.
  const zone = useBusinessZone();

  return (
    <section className="invoice-ledger" aria-labelledby="invoice-ledger-sessions">
      {/* #1595: the explanation is the heading's info tip, beside it rather
          than inside it, so the heading's name stays "Linked visits". */}
      <div className="invoice-ledger__titlerow">
        <h3 className="invoice-ledger__heading" id="invoice-ledger-sessions">
          Linked visits
        </h3>
        <InfoTip text="The visits this invoice bills." />
      </div>

      {sessions.length === 0 ? (
        <p className="invoice-ledger__empty">
          No visit is linked to this invoice. Its total is not attributed to any recorded work.
          Use Link visits below to mark the work it covers. Linking does not change the total.
        </p>
      ) : (
        <table className="invoice-ledger__table">
          <thead>
            <tr>
              <th scope="col">Visit</th>
              <th scope="col">Date</th>
              <th scope="col">Length</th>
              <th scope="col">Status</th>
            </tr>
          </thead>
          <tbody>
            {sessions.map((s) => (
              <tr key={s.sessionId}>
                <td>
                  {/* The route to the work itself (#408). This invoice's money
                      for this visit comes FROM the visit, so a figure that looks
                      wrong is corrected there, not here. */}
                  <Link to="/sessions" search={{ sessionId: s.sessionId }}>
                    {sessionServiceLabel(s.serviceType, catalog)}
                  </Link>
                </td>
                <td>{sessionDayLabel(s, zone)}</td>
                <td>
                  {s.durationMinutes === null ? (
                    // Never "0 min". A visit with no recorded length is not a
                    // zero-length visit, and on a billing panel that is the
                    // difference between "not recorded" and "billed for nothing".
                    <span className="invoice-ledger__missing">not recorded</span>
                  ) : (
                    `${s.durationMinutes} min`
                  )}
                </td>
                <td>{sessionStatusLabel(s.status)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {truncated && (
        <p className="invoice-ledger__note-block">
          This invoice names more visits than one page shows. The list above is the first 200.
        </p>
      )}

      {missingSessionIds.length > 0 && (
        <Banner tone="error" title="This invoice claims a visit that does not exist">
          <p>
            This invoice bills for {missingSessionIds.length === 1 ? 'a visit' : 'visits'} with no
            record behind {missingSessionIds.length === 1 ? 'it' : 'them'}:{' '}
            {missingSessionIds.join(', ')}. The work is charged for and cannot be shown.
          </p>
        </Banner>
      )}

      {brokenBacklink.length > 0 && (
        <Banner tone="warning" title="A linked visit does not point back">
          <p>
            {brokenBacklink.length === 1
              ? 'One of the visits above is claimed by this invoice, but the visit itself is not marked as billed here, so it can still be picked up as uninvoiced work and billed a second time.'
              : `${brokenBacklink.length} of the visits above are claimed by this invoice, but those visits are not marked as billed here, so they can still be picked up as uninvoiced work and billed a second time.`}
          </p>
        </Banner>
      )}

      {orphanSessionIds.length > 0 && (
        <Banner tone="warning" title="A visit points at this invoice, which does not claim it">
          <p>
            {orphanSessionIds.join(', ')} {orphanSessionIds.length === 1 ? 'is' : 'are'} marked as
            billed on this invoice, but the invoice does not list{' '}
            {orphanSessionIds.length === 1 ? 'it' : 'them'}. That work is neither shown here nor
            available to bill elsewhere.
          </p>
        </Banner>
      )}
    </section>
  );
}
