import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAccessState } from '../lib/activeTribe';
import { SIGN_OUT_EVERYWHERE_TITLE, registerSignOutConfirm, signOutEverywhereBody } from '../lib/signOutConfirm';
import '../styles/signOutConfirm.css';

/** #2909: the one sign-out question for the whole portal. Mounted by the root layout; see lib/signOutConfirm.ts. */
export function SignOutConfirmHost() {
  const [proceed, setProceed] = useState<(() => void) | null>(null);
  const isOperator = useAccessState()?.isOperator ?? false;
  const cancelRef = useRef<HTMLButtonElement>(null);
  const open = proceed !== null;

  // The extra arrow: a function handed to a state setter is called, not stored.
  useEffect(() => registerSignOutConfirm((go) => setProceed(() => go)), []);

  useEffect(() => {
    if (!open) return undefined;
    const opener = document.activeElement;
    cancelRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProceed(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [open]);

  if (proceed === null) return null;

  // Portalled to <body> for the reason ShareKinTaleDialog gives: `.wrap` is a
  // stacking context, and an overlay inside it cannot rise above the sticky nav.
  return createPortal(
    <div className="soc-overlay" role="presentation" onClick={() => setProceed(null)}>
      <div
        className="soc-card glass card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="soc-title"
        aria-describedby="soc-body"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="soc-title" className="soc-title">
          {SIGN_OUT_EVERYWHERE_TITLE}
        </h2>
        <p id="soc-body" className="soc-body">
          {signOutEverywhereBody(isOperator)}
        </p>
        <div className="soc-actions">
          <button ref={cancelRef} type="button" className="btn ghost" onClick={() => setProceed(null)}>
            Cancel
          </button>
          <button
            type="button"
            className="btn grad"
            onClick={() => {
              setProceed(null);
              proceed();
            }}
          >
            Yes, sign out
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
