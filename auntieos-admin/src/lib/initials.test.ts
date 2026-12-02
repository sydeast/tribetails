import { describe, expect, it } from 'vitest';
import { drawableInitials, initialWords, leadingLetters, monogramLetters } from './initials';
import { initialsOf } from '../api/directory';
import { initialsFor } from './bookingFormat';
import { profileInitials } from './accountFormat';
import { normalizeInitials } from '../components/Avatar';

/** True when the string holds half of a surrogate pair: the broken-character diamond. */
function hasLoneSurrogate(s: string): boolean {
  return Array.from(s).some((ch) => ch.length === 1 && /[\uD800-\uDFFF]/.test(ch));
}

const DOG = '\u{1F436}';
const FAMILY = '\u{1F468}‍\u{1F469}‍\u{1F467}';

describe('#1956 initials never draw half an emoji', () => {
  it('a name that ends in an emoji gives two clean initials', () => {
    expect(initialsOf(`Biscuit Boy ${DOG}`)).toBe('BB');
    expect(initialsFor(`Biscuit Boy ${DOG}`)).toBe('BB');
    expect(profileInitials(`Biscuit Boy ${DOG}`)).toBe('BB');
  });

  it('an emoji stuck to a word is dropped from it', () => {
    expect(initialsOf(`${DOG}Rex Mercer`)).toBe('RM');
    expect(initialsOf(`Rex${DOG}`)).toBe('RE');
  });

  it('a name that is only emoji falls back to "?"', () => {
    expect(initialsOf(`${DOG} ${FAMILY}`)).toBe('?');
    expect(initialsFor(DOG)).toBe('?');
    expect(profileInitials(DOG)).toBe('?');
  });

  it('plain names keep their old monograms', () => {
    expect(initialsOf('John Smith')).toBe('JS');
    expect(initialsOf('Cher')).toBe('CH');
    expect(initialsOf('   ')).toBe('?');
    expect(initialsFor('Auntie Nora Beasley')).toBe('AB');
    expect(profileInitials('auntie')).toBe('A');
    expect(initialsOf('Zoë Ünal')).toBe('ZÜ');
  });

  it('the avatar drops a broken surrogate half and emoji but keeps "?" and "+2"', () => {
    expect(normalizeInitials('B\uD83D')).toBe('B');
    expect(normalizeInitials(`B${DOG}`)).toBe('B');
    expect(normalizeInitials('?')).toBe('?');
    expect(normalizeInitials('+2')).toBe('+2');
    expect(normalizeInitials(' j s ')).toBe('JS');
    expect(hasLoneSurrogate(normalizeInitials('\uDE36\uD83D'))).toBe(false);
  });

  it('the helpers walk code points', () => {
    expect(monogramLetters(`Rex${DOG}!`)).toBe('Rex');
    expect(initialWords(`  Biscuit   Boy ${DOG} `)).toEqual(['Biscuit', 'Boy']);
    expect(leadingLetters('\u{1D400}bc', 1)).toBe('\u{1D400}');
    expect(drawableInitials(`${FAMILY}AB`)).toBe('AB');
  });
});
