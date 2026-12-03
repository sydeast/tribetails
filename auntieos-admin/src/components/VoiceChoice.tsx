import { useId } from 'react';
import { OUTSIDE_TRAINS_CHOICES, TRAINS_CHOICES, type TrainsChoice } from '../lib/voices';
import { isAuntieAccess, useAdminAccess } from '../lib/access';
import './VoiceChoice.css';

export interface VoiceChoiceProps {
  value: TrainsChoice;
  onChange: (next: TrainsChoice) => void;
  disabled?: boolean;
  /** Ruling 2026-12-03: a send outside the tribe also offers None. */
  withNone?: boolean;
}

/**
 * #2725: which writing voice a message the owner wrote teaches, Auntie, LAINA
 * or both, and on a send outside the tribe also None. The caller holds the
 * starting value (Auntie on a household send, None outside). LAINA is the
 * owner's own pen name, so an Auntie never sees the choice (the server keeps
 * only the owner's choice anyway).
 */
export function VoiceChoice({ value, onChange, disabled = false, withNone = false }: VoiceChoiceProps) {
  const access = useAdminAccess();
  const legendId = useId();
  const name = useId();
  if (isAuntieAccess(access)) return null;
  return (
    <fieldset
      className="voice-choice"
      aria-labelledby={legendId}
      title="The writing voice that learns from what you wrote"
    >
      <legend id={legendId} className="voice-choice__legend">
        Teaches
      </legend>
      <div className="voice-choice__row" role="radiogroup" aria-labelledby={legendId}>
        {(withNone ? OUTSIDE_TRAINS_CHOICES : TRAINS_CHOICES).map((c) => (
          <label key={c.key} className="voice-choice__radio">
            <input
              type="radio"
              name={name}
              value={c.key}
              checked={value === c.key}
              disabled={disabled}
              onChange={() => onChange(c.key)}
            />
            {c.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
