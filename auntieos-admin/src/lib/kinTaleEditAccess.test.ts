import { describe, expect, it } from 'vitest';
import { canEditKinTale } from './kinTaleEditAccess';
/** The same answer `mytribe/firestore.rules` gives on `kin_care_reports` text. */
describe('canEditKinTale', () => {
  const auntie = { isAuntie: true, uid: 'auntie-1' };
  const owner = { isAuntie: false, uid: 'owner-1' };
  it('a draft is open to every staff sign-in, whoever started it', () => {
    expect(canEditKinTale({ status: 'DRAFT', authorId: 'owner-1' }, auntie)).toBe(true);
    expect(canEditKinTale({ status: 'DRAFT', authorId: '' }, auntie)).toBe(true);
    expect(canEditKinTale({ status: 'DRAFT', authorId: 'auntie-1' }, owner)).toBe(true);
  });
  it('a sent tale is open to the owner and the test admin, whoever made it', () => {
    expect(canEditKinTale({ status: 'SENT', authorId: 'auntie-1' }, owner)).toBe(true);
    expect(canEditKinTale({ status: 'SENT', authorId: '' }, { isAuntie: false, uid: 'test-admin' })).toBe(true);
  });
  it('a sent tale is open to the Auntie who made it', () => {
    expect(canEditKinTale({ status: 'SENT', authorId: 'auntie-1' }, auntie)).toBe(true);
    expect(canEditKinTale({ status: 'sent', authorId: 'auntie-1' }, auntie)).toBe(true);
  });
  it("an Auntie does not change someone else's sent tale, or one with no author", () => {
    expect(canEditKinTale({ status: 'SENT', authorId: 'owner-1' }, auntie)).toBe(false);
    expect(canEditKinTale({ status: 'SENT', authorId: 'auntie-2' }, auntie)).toBe(false);
    expect(canEditKinTale({ status: 'SENT', authorId: '' }, auntie)).toBe(false);
    expect(canEditKinTale({ status: 'SENT' }, auntie)).toBe(false);
  });
  it('an Auntie whose uid is not known yet is offered nothing on a sent tale', () => {
    expect(canEditKinTale({ status: 'SENT', authorId: '' }, { isAuntie: true, uid: null })).toBe(false);
    expect(canEditKinTale({ status: 'SENT', authorId: 'auntie-1' }, { isAuntie: true, uid: undefined })).toBe(false);
  });
});
