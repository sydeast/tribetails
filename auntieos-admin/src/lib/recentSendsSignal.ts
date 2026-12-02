/**
 * #2066: says a send just went out, so Communicate's Recent list reloads
 * instead of waiting for a press on Reload. The send wrappers (a draft send, a
 * broadcast, a one-off email or text) announce after the server has answered;
 * the Recent panel listens while it is on screen.
 */
const listeners = new Set<() => void>();

/** Calls `fn` after every send; returns the unsubscribe. */
export function onRecentSend(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/** Tells every listener a send went out. A listener that throws never stops the others. */
export function announceRecentSend(): void {
  for (const fn of [...listeners]) {
    try {
      fn();
    } catch {
      // The send itself succeeded; a list that fails to reload keeps its Reload button.
    }
  }
}
