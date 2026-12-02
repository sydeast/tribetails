import { createPortal } from 'react-dom';
import { Dialog } from './Dialog';
import { GhostButton, PrimaryButton } from './Buttons';

export const SIGN_OUT_CONFIRM_TITLE = 'Sign out of AuntieOS?';
export const SIGN_OUT_CONFIRM_LABEL = 'Yes, sign out';

/**
 * #2132: asked before a press of Sign out ends the session. A stray click, or
 * the second click of a double click on a panel's close X, used to sign the
 * operator out at once and lose whatever was unsaved. The portal has always
 * asked first ("Sign out of MyTribe?"); this is the same question. Cancel,
 * Escape and the backdrop all keep the session.
 *
 * Rendered into `document.body`: both callers sit inside chrome (the top bar,
 * a glass panel) where a `backdrop-filter` or `transform` ancestor would trap
 * the dialog's fixed backdrop inside that box instead of the window.
 */
export function SignOutConfirm({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => void }) {
  return createPortal(
    <Dialog
      title={SIGN_OUT_CONFIRM_TITLE}
      onClose={onCancel}
      footer={
        <>
          <GhostButton label="Cancel" onClick={onCancel} />
          <PrimaryButton label={SIGN_OUT_CONFIRM_LABEL} onClick={onConfirm} />
        </>
      }
    >
      {null}
    </Dialog>,
    document.body,
  );
}
