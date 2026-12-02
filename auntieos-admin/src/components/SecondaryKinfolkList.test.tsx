// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

/** #1960: a secondary kinfolk's phone reads the same way as every other phone on the household. */

const { listSecondaryKinfolk } = vi.hoisted(() => ({ listSecondaryKinfolk: vi.fn() }));
vi.mock('../api/secondaryKinfolk', async (orig) => ({
  ...(await orig<typeof import('../api/secondaryKinfolk')>()),
  listSecondaryKinfolk,
  saveSecondaryKinfolk: vi.fn(),
  removeSecondaryKinfolk: vi.fn(),
}));

import { SecondaryKinfolkList } from './SecondaryKinfolkList';

describe('SecondaryKinfolkList phone (#1960)', () => {
  it('writes the stored E.164 number in the household phone style', async () => {
    listSecondaryKinfolk.mockResolvedValue([
      { personId: 'p1', name: 'Sam Lee', phone: '+15125550177', email: 'catch@hanasamku.com', access: 'NONE', memberUid: null, createdAt: null },
    ]);
    render(<SecondaryKinfolkList kinfolkId="kf1" />);
    expect(await screen.findByText('(512) 555-0177 · catch@hanasamku.com')).toBeInTheDocument();
    expect(screen.queryByText(/\+15125550177/)).toBeNull();
  });
});
