/**
 * #1960: one phone style everywhere the admin reads a number. A household's
 * own phone kept the dashes it was typed with, an emergency contact's came
 * back from the server as E.164, a vet's carried parentheses, and Directory
 * cards mixed all three. Every number shown now goes through `formatPhone`.
 *
 * The same shape as the MyTribe portal's `formatPhone` (#1306), so a household
 * and the admin read a number the same way. The Kotlin twins are
 * `ui/directory/PhoneFormat.kt` (admin Android) and
 * `screens/directory/PhoneFormat.kt` (desktop console).
 */

function digitsOf(raw: string): string {
  return raw.replace(/\D/g, '');
}

/** The ten US digits in `raw`, or null when it is not a US number. */
function usDigits(raw: string): string | null {
  const digits = digitsOf(raw);
  if (digits.length === 10 && !raw.startsWith('+')) return digits;
  if (digits.length === 11 && digits.startsWith('1')) return digits.slice(1);
  return null;
}

/**
 * `(512) 555-0142` for a US number in any common shape (`+15125550142`,
 * `5125550142`, `512-555-0142`). Anything else, international numbers
 * included, comes back as typed: guessing a grouping for a country we do not
 * know would be worse than leaving it alone.
 */
export function formatPhone(raw: string | null | undefined): string {
  if (raw == null) return '';
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  const us = usDigits(trimmed);
  if (us === null) return trimmed;
  return `(${us.slice(0, 3)}) ${us.slice(3, 6)}-${us.slice(6)}`;
}
