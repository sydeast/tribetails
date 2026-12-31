import { describe, it, expect } from 'vitest';
import {
  checkTemplateFields,
  fieldsUsedIn,
  fillableFields,
  sendersOf,
  unknownFieldWarning,
} from '../src/lib/templateFieldWarnings';
import { TEMPLATE_FIELDS } from '../src/notifications/enrichTemplateData';

const none = new Map<string, string>();

describe('templateFieldWarnings (#2081)', () => {
  it('HAPPY: a catalog template is sent by its own key, a direct-send template by its name', () => {
    expect(sendersOf('kincare.cancel.declined', none)).toEqual(['kincare.cancel.declined']);
    expect(sendersOf('invite.primary', none)).toEqual(['invite.primary']);
    expect(sendersOf('qa-r1.template', none)).toEqual([]);
  });

  it('HAPPY: a binding moves the sender to the bound template', () => {
    const bound = new Map([['kincare.cancel.declined', 'qa-r1.template']]);
    expect(sendersOf('qa-r1.template', bound)).toEqual(['kincare.cancel.declined']);
    expect(sendersOf('kincare.cancel.declined', bound)).toEqual([]);
  });

  it('fills the notification fields plus the business name on every send', () => {
    const f = fillableFields(['invite.primary']);
    for (const name of TEMPLATE_FIELDS['invite.primary']!) expect(f).toContain(name);
    expect(f).toContain('business');
    expect(f).not.toContain('kinName');
  });

  it('with no sender, any field some email fills in is accepted', () => {
    const f = fillableFields([]);
    expect(f).toContain('kinName');
    expect(f).toContain('claimUrl');
    expect(f).not.toContain('nopeVar');
  });

  it('reads fields from every part and leaves loop-local names out', () => {
    expect(
      fieldsUsedIn({
        subject: 'Hi {{kinName}}',
        content: '<p>{{#each visits}}{{this.date}} {{weekday}}{{/each}} {{nopeVar}}</p>',
        body: '{{kinName}} {{link}}',
      }),
    ).toEqual(['kinName', 'visits', 'nopeVar', 'link']);
  });

  it('NEGATIVE: a part that does not parse adds nothing rather than throwing', () => {
    expect(fieldsUsedIn({ subject: 'Hi {{kinName', body: '{{link}}' })).toEqual(['link']);
  });

  it('SAD: names one field, or several in one sentence', () => {
    expect(unknownFieldWarning([], true)).toBeNull();
    expect(unknownFieldWarning(['a'], false)).toBe(
      '{{a}} is not a field the app fills in, so it may be blank when it sends. Insert field lists the ones you can use.',
    );
    expect(unknownFieldWarning(['a', 'b', 'c'], true)).toBe(
      '{{a}}, {{b}} and {{c}} are not fields the app fills in for this email, so they may be blank when it sends. Insert field lists the ones you can use.',
    );
  });

  it('checks a template against its senders', () => {
    expect(checkTemplateFields('kincare.cancel.declined', { body: '{{kinName}} {{nopeVar}}' }, none)).toEqual({
      unknownFields: ['nopeVar'],
      warnings: [
        '{{nopeVar}} is not a field the app fills in for this email, so it may be blank when it sends. Insert field lists the ones you can use.',
      ],
    });
    expect(checkTemplateFields('kincare.cancel.declined', { body: '{{kinName}}' }, none).warnings).toEqual([]);
  });
  it('the daily error digest is checked against the fields its repo copy uses (#1859)', () => {
    expect(sendersOf('error.daily-digest', none)).toEqual(['error.daily-digest']);
    expect(checkTemplateFields('error.daily-digest', { body: '{{date}} {{sentryUrl}} {{total}} {{#each failures}}{{this}}{{/each}}' }, none).warnings).toEqual([]);
    expect(checkTemplateFields('error.daily-digest', { body: '{{date}} {{count}}' }, none).unknownFields).toEqual(['count']);
  });
});
