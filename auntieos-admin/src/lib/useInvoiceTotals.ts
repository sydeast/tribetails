import { useEffect, useRef, useState } from 'react';
import { getInvoiceTotals } from '../api/invoiceTotals';
import type { GetInvoiceTotalsArgs, GetInvoiceTotalsResult } from '../contracts/invoiceContracts.generated';
import type { Async } from './async';

/**
 * The invoice totals for one question, kept true as invoices change.
 *
 * TWO KINDS OF RELOAD. A new question (another window, household or archive
 * choice) goes back to loading, because last question's figure under this
 * question's label is a wrong number. A new `revision` (an invoice changed)
 * keeps the figure on screen until the fresh one lands.
 */
export function useInvoiceTotals(args: GetInvoiceTotalsArgs, revision: string | number): Async<GetInvoiceTotalsResult> {
  const question = JSON.stringify(args);
  const [answer, setAnswer] = useState<{ question: string; state: Async<GetInvoiceTotalsResult> } | null>(null);
  const [retries, setRetries] = useState(0);
  const argsRef = useRef(args);
  argsRef.current = args;

  useEffect(() => {
    let live = true;
    void (async () => {
      let state: Async<GetInvoiceTotalsResult>;
      try {
        state = { status: 'ready', data: await getInvoiceTotals(argsRef.current) };
      } catch (err) {
        state = {
          status: 'error',
          message: `Could not load the totals: ${err instanceof Error ? err.message : 'Load failed'}`,
          retry: () => {
            setAnswer(null);
            setRetries((n) => n + 1);
          },
        };
      }
      if (live) setAnswer({ question, state });
    })();
    return () => {
      live = false;
    };
  }, [question, revision, retries]);

  return answer !== null && answer.question === question ? answer.state : { status: 'loading' };
}
