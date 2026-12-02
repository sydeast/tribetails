import { useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { GhostButton, PrimaryButton } from './Buttons';
import { InfoTip } from './DenScreenKit';
import './Dialog.css';

interface DialogProps {
  title: string;
  onClose: () => void;
  children: ReactNode;
  /** Action row (e.g. Cancel / Confirm buttons). */
  footer?: ReactNode;
  /**
   * `'center'` (default) is the confirm/edit modal every screen already uses.
   * `'sheet'` is the full-height right-side panel the archive used for a
   * per-record detail view with several stacked sections
   * (`BookingDetailModal.kt`, 480dp). A modifier rather than a second
   * component, because the parts that are easy to get wrong (Escape, the Tab
   * focus trap, focus restore, backdrop dismissal, the labelled
   * `role="dialog"`) are identical and must not be re-implemented per shape.
   *
   * `'wizard'` is the wide, tall variant `WizardModal` needs: a step's worth of
   * form does not fit a 30rem confirm box, and a rail plus a body plus a
   * navigation footer needs the body — not the whole panel — to be the part
   * that scrolls, so the rail stays reachable at any scroll position.
   */
  variant?: 'center' | 'sheet' | 'wizard';
  /**
   * `'standard'` (default) is the 30rem column every confirm/edit modal has
   * always been. `'wide'` is for a modal that carries a second COLUMN rather
   * than more rows (BulkRescheduleDialog today; the template editor used it
   * until the #755 sweep made that editor a page of its own). A size modifier
   * on the shared shell, not a per-screen
   * override of `.dialog`, because a screen stylesheet reaching into another
   * component's class is how two rules end up fighting over the same width.
   *
   * `'full'` is the near-viewport panel a media viewer needs when the browser
   * will not hand it a real fullscreen element (#691). The Fullscreen API is
   * the first choice there; this is the fallback that still lets a 1080px photo
   * be looked at. It takes as much of the viewport as it can rather than a
   * fixed column, and its BODY is the part that scrolls, so a stage inside it
   * can grow to fill the height instead of pushing the footer off screen.
   *
   * Ignored by `variant="sheet"`, which is pinned to the trailing edge and
   * takes its width from that, and by `variant="wizard"`, whose width and
   * height are the shape of the step flow rather than a caller's choice.
   */
  size?: 'standard' | 'wide' | 'full';
  /**
   * A sentence about the dialog as a whole, shown as an info tip beside the
   * title (#1827). The ruling is no explanatory paragraph under a title, a tip
   * at most, so guidance that used to open a dialog's body goes here.
   */
  titleTip?: string;
  /**
   * #1993: Enter in a single-line field submits the form, the same in every
   * dialog that passes this. The caller decides whether the form is ready:
   * pass the same guard its primary button uses. Enter in a textarea, on a
   * button, or in a field that has already used the key (an open suggestion
   * list, a combobox) is left alone.
   */
  onSubmit?: () => void;
  /**
   * #1994: true while the form holds something typed that has not been saved.
   * Escape, a press on the backdrop and the close X then ask before closing
   * instead of dropping what was typed. The caller's own Cancel button is an
   * explicit choice and is not asked about.
   */
  confirmDiscard?: boolean;
}
/** Input types where Enter means "done with this form" (not a checkbox, radio or file). */
const SINGLE_LINE_TYPES = new Set([
  'text',
  'email',
  'tel',
  'url',
  'search',
  'number',
  'password',
  'date',
  'time',
  'datetime-local',
  'month',
  'week',
]);
function entersSubmit(e: ReactKeyboardEvent<HTMLElement>): boolean {
  if (e.key !== 'Enter' || e.defaultPrevented || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return false;
  if (e.nativeEvent.isComposing) return false;
  const t = e.target;
  if (!(t instanceof HTMLInputElement) || !SINGLE_LINE_TYPES.has(t.type)) return false;
  // A combobox (household picker, address search) owns Enter for choosing.
  if (t.getAttribute('role') === 'combobox' || t.hasAttribute('aria-autocomplete') || t.hasAttribute('list')) return false;
  // A field whose own suggestion list is open (the address search) owns Enter too.
  if (t.getAttribute('aria-expanded') === 'true') return false;
  return !t.disabled && !t.readOnly;
}

/**
 * The shared modal. Ports AuntieDialog: a real `role="dialog" aria-modal="true"`
 * with a labelled title, Escape-to-close, backdrop-click-to-close, a close-X,
 * AND the three things a hand-rolled modal always drops, initial focus, a Tab
 * focus-trap, and focus restore to the trigger on close. Built once here so the
 * ~28 screens that need a confirm/edit modal do not each re-implement (and each
 * omit) these.
 */
export function Dialog({
  title,
  onClose,
  children,
  footer,
  variant = 'center',
  size = 'standard',
  titleTip,
  onSubmit,
  confirmDiscard = false,
}: DialogProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const restoreRef = useRef<HTMLElement | null>(null);
  const titleId = useId();
  const tipId = useId();
  const discardId = useId();
  const hasTip = titleTip !== undefined && titleTip.trim() !== '';

  // onClose is read through a ref so this effect runs ONCE (mount), not on every
  // onClose identity change. A caller passing an inline arrow recreates onClose
  // each render; keying the effect on it re-ran it, and its panelRef.focus()
  // then stole focus back from any input on every keystroke. The ref keeps
  // Escape calling the current onClose while focus/listener setup stays mount-only.
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  // #1994: the discard question. Read through refs by the mount-only key
  // listener, like onClose.
  const [askDiscard, setAskDiscard] = useState(false);
  const askDiscardRef = useRef(false);
  askDiscardRef.current = askDiscard;
  const confirmDiscardRef = useRef(confirmDiscard);
  confirmDiscardRef.current = confirmDiscard;
  const focusBeforeAskRef = useRef<HTMLElement | null>(null);
  const requestCloseRef = useRef(() => {});
  requestCloseRef.current = () => {
    if (confirmDiscardRef.current) {
      if (!askDiscardRef.current) {
        focusBeforeAskRef.current = document.activeElement as HTMLElement | null;
        setAskDiscard(true);
      }
      return;
    }
    onCloseRef.current();
  };
  function keepEditing() {
    setAskDiscard(false);
    const back = focusBeforeAskRef.current;
    if (back && panelRef.current?.contains(back)) back.focus();
    else panelRef.current?.focus();
  }
  const keepEditingFnRef = useRef(keepEditing);
  keepEditingFnRef.current = keepEditing;
  // The question is asked where the eye is: focus goes to "Keep editing".
  useEffect(() => {
    if (askDiscard) panelRef.current?.querySelector<HTMLElement>('.dialog__keep')?.focus();
  }, [askDiscard]);
  // Once nothing is left unsaved (a save started, the form was cleared), there is nothing to ask.
  useEffect(() => {
    if (!confirmDiscard) setAskDiscard(false);
  }, [confirmDiscard]);

  // #1938: the page behind an open dialog does not scroll. The wheel over the
  // dialog used to run the Directory list behind the scrim to its end.
  useEffect(() => lockPageScroll(), []);

  useEffect(() => {
    restoreRef.current = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    if (panel) openPanels.push(panel);
    panelRef.current?.focus();

    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        // A second Escape answers the question with "keep editing".
        if (askDiscardRef.current) keepEditingFnRef.current();
        else requestCloseRef.current();
        return;
      }
      // Only the dialog on top keeps Tab: one opened over another (a confirm
      // over an editor) must not have the one under it pull focus back.
      if (e.key === 'Tab' && openPanels[openPanels.length - 1] === panelRef.current) trapFocus(e, panelRef.current);
    }
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      const at = panel ? openPanels.lastIndexOf(panel) : -1;
      if (at >= 0) openPanels.splice(at, 1);
      restoreRef.current?.focus?.();
    };
  }, []);

  return (
    <div
      className={variant === 'sheet' ? 'dialog__backdrop dialog__backdrop--sheet' : 'dialog__backdrop'}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) requestCloseRef.current();
      }}
    >
      <div
        ref={panelRef}
        className={
          variant === 'sheet'
            ? 'dialog dialog--sheet'
            : variant === 'wizard'
              ? 'dialog dialog--wizard'
              : size === 'wide'
                ? 'dialog dialog--wide'
                : size === 'full'
                  ? 'dialog dialog--full'
                  : 'dialog'
        }
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onKeyDown={
          onSubmit
            ? (e) => {
                if (!entersSubmit(e) || askDiscard) return;
                e.preventDefault();
                onSubmit();
              }
            : undefined
        }
      >
        <header className="dialog__head">
          <div className="dialog__titlerow">
            <h2 id={titleId} className="dialog__title" aria-describedby={hasTip ? tipId : undefined}>
              {title}
            </h2>
            {hasTip ? <InfoTip id={tipId} text={titleTip ?? ''} /> : null}
          </div>
          <button type="button" className="dialog__close" aria-label="Close" onClick={() => requestCloseRef.current()}>
            ×
          </button>
        </header>
        <div className="dialog__body">{children}</div>
        {askDiscard ? (
          <footer className="dialog__foot dialog__foot--discard" role="group" aria-labelledby={discardId}>
            <p id={discardId} className="dialog__discard-copy">
              Close and lose what you typed?
            </p>
            <GhostButton label="Keep editing" onClick={keepEditing} className="dialog__keep" />
            <PrimaryButton label="Close without saving" onClick={() => onCloseRef.current()} />
          </footer>
        ) : footer ? (
          <footer className="dialog__foot">{footer}</footer>
        ) : null}
      </div>
    </div>
  );
}

/**
 * #1938: holds the page still while any dialog is open. Counted, because a
 * dialog can open over another (a confirm over an editor), and the page may
 * scroll again only when the last one closes. The page's own overflow is put
 * back as it was, so the phone nav drawer's lock (AppShell) is left alone.
 * Returns the release.
 */
/** Open dialog panels, oldest first. The last is the one on top. */
const openPanels: HTMLElement[] = [];

let pageScrollLocks = 0;
let pageOverflowBefore = '';
export function lockPageScroll(): () => void {
  if (pageScrollLocks === 0) {
    pageOverflowBefore = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
  }
  pageScrollLocks += 1;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    pageScrollLocks -= 1;
    if (pageScrollLocks === 0) document.body.style.overflow = pageOverflowBefore;
  };
}

/** Cycle Tab focus within the panel so it can't escape to the background. */
function trapFocus(e: KeyboardEvent, panel: HTMLElement | null) {
  if (!panel) return;
  const focusables = Array.from(
    panel.querySelectorAll<HTMLElement>(
      'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])',
    ),
  // `:disabled` also covers a control inside a disabled fieldset, which has no
  // `disabled` attribute of its own: a form greyed out for a save (#1996).
  ).filter((el) => !el.matches(':disabled') && el.tabIndex !== -1 && el.closest('[inert]') === null);
  if (focusables.length === 0) {
    e.preventDefault();
    panel.focus();
    return;
  }
  const first = focusables[0]!;
  const last = focusables[focusables.length - 1]!;
  const active = document.activeElement;
  // #1996: when the focused button is disabled for a save, focus drops to the
  // page body, outside the panel, and the next Tab went on to the sidebar
  // behind the scrim. Bring it back into the dialog instead.
  if (active === null || !panel.contains(active)) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
    return;
  }
  if (e.shiftKey && (active === first || active === panel)) {
    e.preventDefault();
    last.focus();
  } else if (!e.shiftKey && active === last) {
    e.preventDefault();
    first.focus();
  }
}
