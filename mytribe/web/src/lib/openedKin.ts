/**
 * #2446: the Kin whose page this household has opened in this app.
 *
 * When the office and the household add the same Kin within a minute, the
 * household's add becomes the office's Kin (`addKin`, functions/src/portal/
 * kinWrites.ts), unless the household has already opened that Kin's page: a
 * household that has seen it and adds the name again means a second Kin. The
 * server cannot see a page open (the roster is read straight from Firestore,
 * lib/kinDirectRead.ts), so the app says which ones it opened when it adds.
 *
 * Kept for the life of the page. The window is one minute, so nothing older
 * than this session can matter.
 */
const opened = new Set<string>();

export function noteKinOpened(kinId: string): void {
  if (kinId !== '') opened.add(kinId);
}

export function openedKinIds(): string[] {
  return [...opened];
}

/** Tests only. */
export function forgetOpenedKin(): void {
  opened.clear();
}
