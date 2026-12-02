import { describe, expect, it } from 'vitest';
import { formatPhone } from './phone';

describe('formatPhone (#1960: one phone style)', () => {
  it('writes every US shape the same way', () => {
    expect(formatPhone('512-555-0142')).toBe('(512) 555-0142');
    expect(formatPhone('+15125550142')).toBe('(512) 555-0142');
    expect(formatPhone('5125550142')).toBe('(512) 555-0142');
    expect(formatPhone('(512) 555-0142')).toBe('(512) 555-0142');
    expect(formatPhone('1 512 555 0142')).toBe('(512) 555-0142');
    expect(formatPhone('512.555.0142')).toBe('(512) 555-0142');
  });

  it('leaves a number it cannot read as US as typed', () => {
    expect(formatPhone('+44 20 7946 0958')).toBe('+44 20 7946 0958');
    expect(formatPhone('555-0142')).toBe('555-0142');
    expect(formatPhone(' ext 12 ')).toBe('ext 12');
  });

  it('is blank for nothing', () => {
    expect(formatPhone('')).toBe('');
    expect(formatPhone('   ')).toBe('');
    expect(formatPhone(null)).toBe('');
    expect(formatPhone(undefined)).toBe('');
  });
});
