import { useId } from 'react';
import { TRAINS_CHOICES, type TrainsChoice } from '../lib/voices';
import { isAuntieAccess, useAdminAccess } from '../lib/access';
import './VoiceChoice.css';

export interface VoiceChoiceProps {
  value: TrainsChoice;
  onChange: (next: TrainsChoice) => void;
  disabled?: boolean;
}

/**
 * #2725: which writing voice a message the owner wrote teaches, Auntie, LAINA
 * or both. Auntie is preselected by the caller. LAINA is the owner's own pen
 * name, so an Auntie never sees the choice (the server keeps only the owner's
 * choice anyway, and her sends teach Auntie).
 */
export function VoiceChoice({ value, onChange, disabled = false }: VoiceChoiceProps) {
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
        {TRAINS_CHOICES.map((c) => (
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
