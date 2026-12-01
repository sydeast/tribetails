import { describe, expect, it } from 'vitest';
import { doneTaskLabel, doneTasksOf, kinNameList, kinfolkVisitLine } from './kinTaleDoneTasks';
import { DEFAULT_KINTALE_TEMPLATE } from './kinTale/model';

const stamp = (done: unknown[]) => ({
  v: 1,
  items: [
    { key: 'fed', text: 'Fed', scope: 'PER_PET', order: 0 },
    { key: 'lights_off', text: 'Lights turned off', scope: 'PER_VISIT', order: 1 },
  ],
  done,
});

describe('doneTasksOf (#2057)', () => {
  it('reads the sent copy and groups one task done for two Kin into one row', () => {
    const rows = doneTasksOf(
      {
        careTasks: stamp([
          { key: 'fed', kinId: 'k1', text: 'Fed' },
          { key: 'fed', kinId: 'k2', text: 'Fed' },
          { key: 'lights_off', kinId: 'k1', text: 'Lights turned off' },
        ]),
      },
      null,
    );
    expect(rows).toEqual([
      { key: 'fed', text: 'Fed', kinIds: ['k1', 'k2'] },
      { key: 'lights_off', text: 'Lights turned off', kinIds: [] },
    ]);
  });

  it('trusts an empty sent copy over the ticks: nothing was ticked when it was sent', () => {
    const rows = doneTasksOf(
      { careTasks: stamp([]), fieldResponses: { 'k1|fed': { fieldKey: 'fed', kinId: 'k1', boolValue: true } } },
      DEFAULT_KINTALE_TEMPLATE,
    );
    expect(rows).toEqual([]);
  });

  it('falls back to ticked answers labelled off the template, leaving out unticked and unknown keys', () => {
    const rows = doneTasksOf(
      {
        fieldResponses: {
          'k1|fed': { fieldKey: 'fed', kinId: 'k1', boolValue: true },
          'k1|peed': { fieldKey: 'peed', kinId: 'k1', boolValue: false },
          'k1|gone': { fieldKey: 'gone_key', kinId: 'k1', boolValue: true },
          lights_off: { fieldKey: 'lights_off', kinId: '', boolValue: true },
        },
      },
      DEFAULT_KINTALE_TEMPLATE,
    );
    expect(rows).toEqual([
      { key: 'fed', text: 'Fed', kinIds: ['k1'] },
      { key: 'lights_off', text: 'Lights turned off', kinIds: [] },
    ]);
  });

  it('gives nothing for a malformed copy with no template, never a raw key', () => {
    expect(doneTasksOf({ careTasks: 'nope', fieldResponses: { fed: { fieldKey: 'fed', boolValue: true } } }, null)).toEqual([]);
  });
});

describe('doneTaskLabel and kinNameList (#2057)', () => {
  const names: Record<string, string> = { k1: 'Biscuit', k2: 'Mochi', k3: 'Pip' };
  it('names the Kin the way the household feed does', () => {
    expect(doneTaskLabel({ key: 'fed', text: 'Fed', kinIds: ['k1'] }, (id) => names[id] ?? '')).toBe('Fed for Biscuit');
    expect(doneTaskLabel({ key: 'fed', text: 'Fed', kinIds: ['k1', 'k2', 'k3'] }, (id) => names[id] ?? '')).toBe(
      'Fed for Biscuit, Mochi and Pip',
    );
  });
  it('drops a Kin with no name on file and never prints its id', () => {
    expect(doneTaskLabel({ key: 'fed', text: 'Fed', kinIds: ['kx'] }, () => '')).toBe('Fed');
    expect(kinNameList(['Biscuit', ' ', 'Mochi'])).toBe('Biscuit and Mochi');
  });
});

describe('kinfolkVisitLine (#2057)', () => {
  const now = new Date(2026, 6, 20);
  it('leads with the day, then the clock taps in the household 12-hour clock', () => {
    expect(kinfolkVisitLine('2026-07-16', '2026-07-16T09:02:00', '2026-07-16T13:45:00', now)).toBe(
      'Thu, Jul 16 · Arrived 9:02 AM · Departed 1:45 PM',
    );
  });
  it('leaves out a missing half and adds the year when it is not this one', () => {
    expect(kinfolkVisitLine('2025-12-31', '2025-12-31T00:05:00', '', now)).toBe('Wed, Dec 31, 2025 · Arrived 12:05 AM');
  });
  it('is empty when nothing is readable', () => {
    expect(kinfolkVisitLine('', 'garbage', '', now)).toBe('');
  });
});
