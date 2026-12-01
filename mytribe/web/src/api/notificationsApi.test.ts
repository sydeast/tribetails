import { beforeEach, describe, expect, it, vi } from 'vitest';
import { call } from '../lib/fns';
import {
  categoryChannels,
  categoryMarketingCategories,
  categoryMasterState,
  keyDescription,
  keyTitle,
  categoryToggleableChannels,
  channelChecked,
  keyChannelChecked,
  keyChannelOverridden,
  keyLockedChannels,
  listMyNotifications,
  markNotificationRead,
  marketingMasterState,
  type CategoryDto,
  type NotificationKeyDto,
} from './notificationsApi';

// The single callables choke point, replaced so the wrapper specs below assert
// the exact payload each one builds without touching the network.
vi.mock('../lib/fns', () => ({ call: vi.fn() }));

function key(overrides: Partial<NotificationKeyDto>): NotificationKeyDto {
  return {
    key: 'test.key',
    title: 'Test',
    description: 'A test key.',
    allowedChannels: ['email', 'push'],
    required: [],
    lockedChannels: [],
    lockedChannelValues: {},
    marketingCategory: null,
    lockReason: null,
    ...overrides,
  };
}

function cat(id: string, keys: NotificationKeyDto[]): CategoryDto {
  return { id, title: id, description: '', keys };
}

describe('categoryChannels', () => {
  it('unions allowedChannels across keys in canonical push/email/sms order', () => {
    const c = cat('visit', [
      key({ allowedChannels: ['email', 'sms'] }),
      key({ allowedChannels: ['push'] }),
    ]);
    expect(categoryChannels(c)).toEqual(['push', 'email', 'sms']);
  });

  it('is empty for a category with no keys', () => {
    expect(categoryChannels(cat('empty', []))).toEqual([]);
  });
});

describe('categoryToggleableChannels', () => {
  it('includes a channel when at least one key leaves it unlocked', () => {
    const c = cat('visit', [
      key({ allowedChannels: ['email'], lockedChannels: ['email'] }), // locked here
      key({ allowedChannels: ['email'], lockedChannels: [] }), // free here
    ]);
    expect(categoryToggleableChannels(c)).toEqual(['email']);
  });

  it('excludes a channel every key locks', () => {
    const c = cat('visit', [
      key({ allowedChannels: ['email', 'sms'], lockedChannels: ['email'] }),
      key({ allowedChannels: ['email'], lockedChannels: ['email'] }),
    ]);
    // email locked everywhere it appears -> not toggleable; sms free -> toggleable.
    expect(categoryToggleableChannels(c)).toEqual(['sms']);
  });
});

describe('channelChecked', () => {
  it('reads the saved byCategory value when the channel is toggleable', () => {
    const c = cat('visit', [key({ allowedChannels: ['sms'] })]);
    expect(channelChecked(c, 'sms', { sms: false })).toBe(false);
    expect(channelChecked(c, 'sms', { sms: true })).toBe(true);
  });

  it('defaults email on and other channels off when unsaved', () => {
    const c = cat('visit', [key({ allowedChannels: ['email', 'push', 'sms'] })]);
    expect(channelChecked(c, 'email', undefined)).toBe(true);
    expect(channelChecked(c, 'push', undefined)).toBe(false);
    expect(channelChecked(c, 'sms', undefined)).toBe(false);
  });

  it('reads the catalog’s value for a channel locked across every key, ignoring saved prefs', () => {
    const c = cat('visit', [
      key({
        allowedChannels: ['email'],
        lockedChannels: ['email'],
        lockedChannelValues: { email: true },
      }),
    ]);
    expect(channelChecked(c, 'email', { email: false })).toBe(true);
  });
  // #491. A locked channel is not an ON channel: `lockedEnabled` with no value
  // set for sms resolves OFF in the dispatcher, and this row used to read on.
  it('reads OFF for a locked channel the dispatcher resolves off', () => {
    const c = cat('visit', [
      key({
        allowedChannels: ['sms'],
        lockedChannels: ['sms'],
        lockedChannelValues: { sms: false },
      }),
    ]);
    expect(channelChecked(c, 'sms', { sms: true })).toBe(false);
  });
  // The category row aggregates several keys, so "on" has to be true of all of
  // them; one key resolving off makes the row's promise false for that key.
  it('reads OFF when one of the keys locking the channel resolves off', () => {
    const c = cat('visit', [
      key({
        key: 'a',
        allowedChannels: ['sms'],
        lockedChannels: ['sms'],
        lockedChannelValues: { sms: true },
      }),
      key({
        key: 'b',
        allowedChannels: ['sms'],
        lockedChannels: ['sms'],
        lockedChannelValues: { sms: false },
      }),
    ]);
    expect(channelChecked(c, 'sms', undefined)).toBe(false);
  });
});

describe('categoryMasterState', () => {
  const c = cat('invoice', [key({ allowedChannels: ['push', 'email', 'sms'] })]);
  it('is on only when every toggleable channel reads on', () => {
    expect(categoryMasterState(c, { push: true, email: true, sms: true })).toBe('on');
  });
  it('is off when every toggleable channel reads off', () => {
    expect(categoryMasterState(c, { push: false, email: false, sms: false })).toBe('off');
  });
  // #1317: it used to read off here, beside an Email row that was on.
  it('is mixed when Email is on and the others are off', () => {
    expect(categoryMasterState(c, { email: true })).toBe('mixed');
    expect(categoryMasterState(c, undefined)).toBe('mixed'); // email defaults on, sms/push off
  });
  it('reads on for a fully-locked category (nothing left to toggle)', () => {
    const locked = cat('visit', [
      key({ allowedChannels: ['email'], lockedChannels: ['email'], lockedChannelValues: { email: true } }),
    ]);
    expect(categoryMasterState(locked, undefined)).toBe('on');
  });
  // #1929: Account read plain off beside an Email row that was on and locked by the business.
  const account = cat('account', [
    key({ key: 'welcome', allowedChannels: ['email'], lockedChannels: ['email'], lockedChannelValues: { email: true } }),
    key({ key: 'signin', allowedChannels: ['sms', 'push'] }),
  ]);
  it('is mixed, not off, when every free channel is off but a locked channel is on', () => {
    expect(categoryMasterState(account, { sms: false, push: false })).toBe('mixed');
  });
  it('is on when the free channels and the locked one are all on', () => {
    expect(categoryMasterState(account, { sms: true, push: true })).toBe('on');
  });
  it('is on when the free channels are on, even beside a channel locked off, so a click can still turn it off', () => {
    const lockedOff = cat('account', [
      key({ key: 'welcome', allowedChannels: ['email'], lockedChannels: ['email'], lockedChannelValues: { email: false } }),
      key({ key: 'signin', allowedChannels: ['sms', 'push'] }),
    ]);
    expect(categoryMasterState(lockedOff, { sms: true, push: true })).toBe('on');
  });
  it('is off when the free channels are off and the locked one is locked off', () => {
    const lockedOff = cat('account', [
      key({ key: 'welcome', allowedChannels: ['email'], lockedChannels: ['email'], lockedChannelValues: { email: false } }),
      key({ key: 'signin', allowedChannels: ['sms', 'push'] }),
    ]);
    expect(categoryMasterState(lockedOff, { sms: false, push: false })).toBe('off');
  });
});
describe('categoryMarketingCategories', () => {
  it('collects distinct marketingCategory values across keys', () => {
    const c = cat('marketing', [
      key({ marketingCategory: 'newsletter' }),
      key({ marketingCategory: 'survey' }),
      key({ marketingCategory: 'newsletter' }),
    ]);
    expect(categoryMarketingCategories(c)).toEqual(['newsletter', 'survey']);
  });

  it('falls back to "marketing" when keys exist but none declare a marketingCategory', () => {
    const c = cat('marketing', [key({ marketingCategory: null })]);
    expect(categoryMarketingCategories(c)).toEqual(['marketing']);
  });

  it('is empty for a category with no keys', () => {
    expect(categoryMarketingCategories(cat('empty', []))).toEqual([]);
  });
});

describe('marketingMasterState', () => {
  const c = cat('marketing', [key({ marketingCategory: 'newsletter' }), key({ marketingCategory: 'survey' })]);
  it('is on only when every referenced marketingCategory is opted in', () => {
    expect(marketingMasterState(c, { newsletter: true, survey: true })).toBe('on');
  });
  it('is mixed when only some are', () => {
    expect(marketingMasterState(c, { newsletter: true, survey: false })).toBe('mixed');
  });
  it('is off when none are, or nothing is stored', () => {
    expect(marketingMasterState(c, { newsletter: false })).toBe('off');
    expect(marketingMasterState(c, undefined)).toBe('off');
  });
  it('is off for a category with no keys', () => {
    expect(marketingMasterState(cat('empty', []), { marketing: true })).toBe('off');
  });
});
describe('keyDescription', () => {
  it('drops a description that only repeats the title', () => {
    expect(keyDescription({ title: 'KinCare booking confirmed', description: 'KinCare booking confirmed.' })).toBe('');
    expect(keyDescription({ title: 'Invoice overdue', description: ' invoice overdue! ' })).toBe('');
  });
  it('prefers the household wording over the operator text (#1359)', () => {
    expect(
      keyDescription({ title: 'Changed', description: 'Kinfolk requested a KinCare visit.', householdDescription: 'When you request a visit.' }),
    ).toBe('When you request a visit.');
  });
  it('falls back to the description when householdDescription is missing or blank', () => {
    expect(keyDescription({ title: 'Receipt', description: 'Receipt issued for an invoice.' })).toBe('Receipt issued for an invoice.');
    expect(keyDescription({ title: 'Receipt', description: 'Receipt issued.', householdDescription: '  ' })).toBe('Receipt issued.');
  });
  it('keeps a description that says something', () => {
    expect(keyDescription({ title: 'Receipt', description: 'Receipt issued for an invoice.' })).toBe('Receipt issued for an invoice.');
  });
});

// P7: per-key notification toggles. These back the expanded-card rows in
// NotificationSettings.tsx; see that file's tests for the rendering side.
describe('keyLockedChannels', () => {
  it('is the key’s own lockedChannels, unaffected by other keys in the category', () => {
    const k = key({ allowedChannels: ['email', 'sms'], lockedChannels: ['sms'] });
    expect(keyLockedChannels(k)).toEqual(['sms']);
  });

  it('is empty when the key locks nothing', () => {
    expect(keyLockedChannels(key({ lockedChannels: [] }))).toEqual([]);
  });
});

describe('keyChannelChecked', () => {
  it('reads the catalog’s value for a channel in the key’s own lockedChannels, ignoring saved prefs', () => {
    const k = key({
      allowedChannels: ['sms'],
      lockedChannels: ['sms'],
      lockedChannelValues: { sms: true },
    });
    expect(keyChannelChecked(k, 'sms', { sms: false }, { sms: false })).toBe(true);
  });
  /**
   * The deploy skew window. This app ships on its own schedule; the callable
   * ships in the operator's batched functions release. A browser running this
   * code against a callable that predates `lockedChannelValues` must render the
   * old way, not throw on `undefined[ch]` and take the settings screen down.
   */
  it('renders a locked channel as on when the server has not shipped the values yet', () => {
    const stale = { ...key({ allowedChannels: ['sms'], lockedChannels: ['sms'] }) } as Record<
      string,
      unknown
    >;
    delete stale.lockedChannelValues;
    const k = stale as unknown as NotificationKeyDto;
    expect(keyChannelChecked(k, 'sms', { sms: false }, undefined)).toBe(true);
    expect(channelChecked(cat('visit', [k]), 'sms', { sms: false })).toBe(true);
  });
  // #491: the case every client got wrong. Locked says the household does not
  // decide it; what was decided here is off, and the row has to say so.
  it('reads OFF for a locked channel the dispatcher resolves off, whatever the household saved', () => {
    const k = key({
      allowedChannels: ['sms'],
      lockedChannels: ['sms'],
      lockedChannelValues: { sms: false },
    });
    expect(keyChannelChecked(k, 'sms', { sms: true }, { sms: true })).toBe(false);
  });

  it('prefers the key’s own byKey override over the category default', () => {
    const k = key({ allowedChannels: ['sms'], lockedChannels: [] });
    expect(keyChannelChecked(k, 'sms', { sms: true }, { sms: false })).toBe(true);
    expect(keyChannelChecked(k, 'sms', { sms: false }, { sms: true })).toBe(false);
  });

  it('inherits the category default when the key has no byKey entry', () => {
    const k = key({ allowedChannels: ['sms'], lockedChannels: [] });
    expect(keyChannelChecked(k, 'sms', undefined, { sms: true })).toBe(true);
    expect(keyChannelChecked(k, 'sms', undefined, { sms: false })).toBe(false);
  });

  it('defaults email on and other channels off when neither byKey nor byCategory says anything', () => {
    const k = key({ allowedChannels: ['email', 'push'], lockedChannels: [] });
    expect(keyChannelChecked(k, 'email', undefined, undefined)).toBe(true);
    expect(keyChannelChecked(k, 'push', undefined, undefined)).toBe(false);
  });
});

describe('keyChannelOverridden', () => {
  it('is true only when the key’s own byKey map has an explicit value for that channel', () => {
    expect(keyChannelOverridden({ sms: false }, 'sms')).toBe(true);
    expect(keyChannelOverridden({ email: true }, 'sms')).toBe(false);
    expect(keyChannelOverridden(undefined, 'sms')).toBe(false);
  });
});

describe('keyTitle (#1372)', () => {
  it('prefers the household title and falls back to the operator title', () => {
    expect(keyTitle({ title: 'Kinfolk accepted a quote', householdTitle: 'You accepted a quote' })).toBe('You accepted a quote');
    expect(keyTitle({ title: 'Kinfolk accepted a quote' })).toBe('Kinfolk accepted a quote');
    expect(keyTitle({ title: 'Kinfolk accepted a quote', householdTitle: '  ' })).toBe('Kinfolk accepted a quote');
  });
  it('keyDescription dedupes against the household title', () => {
    expect(
      keyDescription({ title: 'Op', householdTitle: 'You accepted a quote', description: 'x', householdDescription: 'You accepted a quote.' }),
    ).toBe('');
  });
});

/** #1316: the list behind the bell, and the read stamp a tap sends. */
describe('listMyNotifications / markNotificationRead wrappers (#1316)', () => {
  beforeEach(() => {
    vi.mocked(call).mockReset();
    vi.mocked(call).mockResolvedValue({ items: [], unreadCount: 0, hasMore: false, nextBefore: null } as never);
  });

  it('sends only what was given: the tribe, the page size and the cursor', async () => {
    await listMyNotifications('fam1', { limit: 20, before: 1_700_000_000_000 });
    expect(call).toHaveBeenCalledWith('listMyNotifications', { kinfolkId: 'fam1', limit: 20, before: 1_700_000_000_000 }, undefined);
    await listMyNotifications();
    expect(call).toHaveBeenLastCalledWith('listMyNotifications', {}, undefined);
    await listMyNotifications('fam1');
    expect(call).toHaveBeenLastCalledWith('listMyNotifications', { kinfolkId: 'fam1' }, undefined);
  });

  it('passes call options through like every other fetcher (#1282)', async () => {
    await listMyNotifications('fam1', { limit: 10 }, { background: true });
    expect(call).toHaveBeenLastCalledWith('listMyNotifications', { kinfolkId: 'fam1', limit: 10 }, { background: true });
  });

  it('returns the callable result unchanged and does not swallow a rejection', async () => {
    await expect(listMyNotifications('fam1')).resolves.toEqual({ items: [], unreadCount: 0, hasMore: false, nextBefore: null });
    vi.mocked(call).mockRejectedValueOnce(new Error('permission-denied'));
    await expect(listMyNotifications('fam1')).rejects.toThrow('permission-denied');
  });

  it('markNotificationRead names the row by notificationId, the key markNotificationRead parses', async () => {
    vi.mocked(call).mockResolvedValue({ ok: true } as never);
    await expect(markNotificationRead('n-1')).resolves.toEqual({ ok: true });
    expect(call).toHaveBeenCalledWith('markNotificationRead', { notificationId: 'n-1' });
  });
});
