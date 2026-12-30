import { GhostButton } from './Buttons';
import type { HistoryBack } from '../lib/useHistoryBack';
import './BackButton.css';
export interface BackButtonProps {
  back: HistoryBack;
  /** The fallback destination without "Back to" ("Directory"), the same word given to `useHistoryBack`. */
  fallbackLabel: string;
}
/**
 * The Back control of a screen header (#2901).
 *
 * `useHistoryBack` names the button "Back" while the router has an entry behind
 * this one and "Back to {place}" when it does not, and that answer can change
 * between the first paint and the settled screen. A right-aligned header row
 * moves every button to its left when this one grows, which is how a click
 * aimed at "Household data" landed on "Members and invites".
 *
 * The slot is therefore always as wide as the longer label. The longer label is
 * drawn as a hidden twin out of a CSS `content`, so it is not text in the page:
 * the button's name, and a screen reader's reading of it, stay the one visible
 * label.
 */
export function BackButton({ back, fallbackLabel }: BackButtonProps) {
  return (
    <span className="back-slot">
      <span
        className="auntie-btn auntie-btn--ghost back-slot__twin"
        aria-hidden="true"
        data-twin={`Back to ${fallbackLabel}`}
      />
      <GhostButton label={back.label} onClick={back.goBack} className="back-slot__button" />
    </span>
  );
}
