// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { VoiceChoice } from './VoiceChoice';
import { trainsVoicesOf, voiceName, replyTrainsChoice, DEFAULT_TRAINS_CHOICE, OUTSIDE_TRAINS_CHOICE } from '../lib/voices';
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
    // #2913: "Teaches" said nothing about what learns from what.
    expect(screen.getByRole('radiogroup', { name: 'Which voice learns from this message' })).toBeInTheDocument();
    expect(screen.queryByText('Teaches')).not.toBeInTheDocument();
  });

  it('offers no None on a household send', () => {
    render(<VoiceChoice value="auntie" onChange={() => {}} />);
    expect(screen.queryByRole('radio', { name: 'None' })).not.toBeInTheDocument();
  });

  // Ruling 2026-12-03: a send outside the tribe can teach no voice.
  it('offers None first on a send outside the tribe, and it can stay picked', async () => {
    const onChange = vi.fn();
    render(<VoiceChoice value="none" onChange={onChange} withNone />);
    const radios = screen.getAllByRole('radio');
    expect(radios.map((r) => (r as HTMLInputElement).value)).toEqual(['none', 'auntie', 'laina', 'both']);
    expect(screen.getByRole('radio', { name: 'None' })).toBeChecked();
    await userEvent.click(screen.getByRole('radio', { name: 'Auntie' }));
    expect(onChange).toHaveBeenCalledWith('auntie');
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
    expect(OUTSIDE_TRAINS_CHOICE).toBe('none');
    expect(trainsVoicesOf('none')).toEqual([]);
    expect(trainsVoicesOf('auntie')).toEqual(['auntie']);
    expect(trainsVoicesOf('laina')).toEqual(['laina']);
    expect(trainsVoicesOf('both')).toEqual(['auntie', 'laina']);
    expect(voiceName('laina')).toBe('LAINA');
    expect(voiceName('auntie')).toBe('Auntie');
  });

  it('2026-12-03: an Inbox reply starts on Auntie with a household and on None without one', () => {
    expect(replyTrainsChoice('kf1')).toBe('auntie');
    expect(replyTrainsChoice('')).toBe('none');
    expect(replyTrainsChoice('  ')).toBe('none');
    expect(replyTrainsChoice(null)).toBe('none');
    expect(replyTrainsChoice(undefined)).toBe('none');
  });
});
