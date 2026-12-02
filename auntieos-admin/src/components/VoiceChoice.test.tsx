// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VoiceChoice } from './VoiceChoice';
import { trainsVoicesOf, voiceName, DEFAULT_TRAINS_CHOICE } from '../lib/voices';
import type { AdminAccess } from '../lib/access';

const access = vi.hoisted(() => ({ current: null as AdminAccess | null }));
vi.mock('../lib/access', async (importActual) => {
  const actual = await importActual<typeof import('../lib/access')>();
  return { ...actual, useAdminAccess: () => access.current };
});

beforeEach(() => {
  access.current = { status: 'admin' };
});

// #2725 ruling 2026-12-01: each message the owner writes and sends teaches
// Auntie, LAINA or both, and Auntie is the default.
describe('VoiceChoice', () => {
  it('offers Auntie, LAINA and Both, with the value the caller holds checked', () => {
    render(<VoiceChoice value="auntie" onChange={() => {}} />);
    expect(screen.getByRole('radio', { name: 'Auntie' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'LAINA' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'Both' })).not.toBeChecked();
    expect(screen.getByText('Teaches')).toBeInTheDocument();
  });

  it('hands the pick back to the caller', async () => {
    const onChange = vi.fn();
    render(<VoiceChoice value="auntie" onChange={onChange} />);
    await userEvent.click(screen.getByRole('radio', { name: 'Both' }));
    expect(onChange).toHaveBeenCalledWith('both');
  });

  it('is off while a send is running', () => {
    render(<VoiceChoice value="auntie" onChange={() => {}} disabled />);
    for (const name of ['Auntie', 'LAINA', 'Both']) expect(screen.getByRole('radio', { name })).toBeDisabled();
  });

  it('is never shown to an Auntie: LAINA is the owner\'s own name', () => {
    access.current = { status: 'caretaker' };
    const { container } = render(<VoiceChoice value="auntie" onChange={() => {}} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('the voices on the wire', () => {
  it('Auntie is the default, and each pick sends the server its voices', () => {
    expect(DEFAULT_TRAINS_CHOICE).toBe('auntie');
    expect(trainsVoicesOf('auntie')).toEqual(['auntie']);
    expect(trainsVoicesOf('laina')).toEqual(['laina']);
    expect(trainsVoicesOf('both')).toEqual(['auntie', 'laina']);
    expect(voiceName('laina')).toBe('LAINA');
    expect(voiceName('auntie')).toBe('Auntie');
  });
});
