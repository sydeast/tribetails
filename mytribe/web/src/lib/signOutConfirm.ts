/**
 * #2909: signing out of the portal revokes every session the account holds, on
 * every device, because Firebase has no per-device revoke (see api/authApi.ts).
 * The owner signed out here and lost the AuntieOS tab next to it with no
 * warning. So every Sign out in the portal says that first.
 *
 * The question is asked by ONE dialog, mounted at the root layout
 * (`SignOutConfirmHost`), and `useSignOut` hands it the sign-out to run. About
 * twenty-five screens call `useSignOut`; none of them has to remember to ask.
 */
export const SIGN_OUT_EVERYWHERE_TITLE = 'Sign out everywhere?';

/** What signing out does, said before it is done. An operator is told about AuntieOS by name. */
export function signOutEverywhereBody(isOperator: boolean): string {
  const everywhere =
    'This signs you out on this device and on every other phone, tablet and computer where your account is signed in.';
  return isOperator ? `${everywhere} That includes AuntieOS. Save anything you have open there first.` : everywhere;
}

type Ask = (proceed: () => void) => void;
let host: Ask | null = null;

/** The dialog host registers itself here. Returns its own unregister. */
export function registerSignOutConfirm(ask: Ask): () => void {
  host = ask;
  return () => {
    if (host === ask) host = null;
  };
}

/**
 * Ask, then run `proceed` on yes. With no host mounted it runs straight away: a
 * missing dialog must never leave someone unable to leave their account.
 */
export function confirmSignOut(proceed: () => void): void {
  if (host === null) proceed();
  else host(proceed);
}
