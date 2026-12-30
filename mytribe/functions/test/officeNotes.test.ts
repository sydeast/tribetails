import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { officeNotesIn, officeNotesRefusal } from '../src/lib/officeNotes';

/** #2911. The same cases run against the generator's copy in auntieos-admin/web/functions/test/officeNotes.test.js. */

const { cases } = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'officeNotesCases.json'), 'utf8')) as {
  cases: Array<{ name: string; type: string; text: string; found: string[] }>;
};

describe('officeNotesIn', () => {
  for (const c of cases) it(c.name, () => expect(officeNotesIn(c.text, c.type)).toEqual(c.found));
});

describe('officeNotesRefusal', () => {
  const NOTE = 'The Kin on file are Biscuit and Waffle.';
  const draft = { communication_type: 'email', generated_copy: `${NOTE}\n\nHi there,\nSee you Friday.` };
  it('refuses the draft as written, quotes the passage and says nothing went out', () => {
    const said = officeNotesRefusal(draft, draft.generated_copy);
    expect(said).toContain('Nothing was sent.');
    expect(said).toContain(NOTE);
  });
  it('lets it go once that part is deleted', () => {
    expect(officeNotesRefusal(draft, 'Hi there,\nSee you Friday.')).toBeNull();
  });
  it('never holds back words the sender wrote', () => {
    expect(officeNotesRefusal(draft, 'A quick one from the office.\n\nHi there,\nSee you Friday.')).toBeNull();
  });
  it('compares with what the generator wrote, not with a later edit of it', () => {
    expect(officeNotesRefusal({ ...draft, generatedCopy: 'Hi there,' }, draft.generated_copy)).toContain(NOTE);
  });
  it('reads the migrated spelling too', () => {
    const migrated = { communicationType: 'sms', generatedCopy: `${NOTE}\nHey Dana, see you Friday.` };
    expect(officeNotesRefusal(migrated, migrated.generatedCopy)).toContain(NOTE);
  });
  it('shortens a long passage', () => {
    const long = `${'Biscuit '.repeat(60).trim()}.`;
    const text = `${long}\nHi there,`;
    expect(officeNotesRefusal({ communication_type: 'email', generated_copy: text }, text)!.length).toBeLessThan(320);
  });
  it('has nothing to say about a draft with no copy or type', () => {
    expect(officeNotesRefusal({}, 'Hi there,')).toBeNull();
  });
});
