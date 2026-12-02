/**
 * #1956: the pieces a monogram is built from. A name like "Biscuit Boy 🐶"
 * once gave "B" plus half of the emoji's surrogate pair, which draws as the
 * broken-character diamond. Everything here walks code points, never UTF-16
 * units, and keeps only letters and digits.
 */

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** A word's letters and digits, by code point. Emoji, symbols and marks are dropped. */
export function monogramLetters(word: string): string {
  return Array.from(word)
    .filter((ch) => LETTER_OR_DIGIT.test(ch))
    .join('');
}

/** The words of a name that carry a letter or digit, each reduced to those. */
export function initialWords(name: string): string[] {
  return (name ?? '')
    .trim()
    .split(/\s+/)
    .map(monogramLetters)
    .filter((w) => w !== '');
}

/** The first `count` code points of a word. */
export function leadingLetters(word: string, count: number): string {
  return Array.from(word).slice(0, count).join('');
}

/**
 * A ready-made monogram, made safe to draw: whitespace, emoji and any lone
 * half of a surrogate pair are dropped, then the first two code points are
 * kept. "?" and "+2" survive, since a caller may pass those on purpose.
 */
export function drawableInitials(raw: string): string {
  return Array.from(raw)
    .filter((ch) => !/\s/u.test(ch) && !/[\uD800-\uDFFF]/u.test(ch) && !/\p{Extended_Pictographic}|\p{M}|\u200D/u.test(ch))
    .filter((ch) => (ch.codePointAt(0) ?? 0) <= 0xffff || LETTER_OR_DIGIT.test(ch))
    .slice(0, 2)
    .join('');
}
