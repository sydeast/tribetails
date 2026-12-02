import { useMemo, useState } from 'react';
import {
  EXPIRATION_KINDS,
  expirationKindLabel,
  upsertExpiration,
  type ExpirationKind,
  type ExpirationRow,
} from '../../api/expirations';
import {
  KINFOLK_QUERY,
  isKinfolkArchived,
  kinfolkDisplayName,
  sortKinfolkRoster,
  type Kinfolk,
} from '../../api/directory';
import { useCollection } from '../../lib/firestore';
import { Dialog } from '../../components/Dialog';
import { Banner } from '../../components/Banner';
import { GhostButton, PrimaryButton } from '../../components/Buttons';
import './widgetDialog.css';

interface ExpirationDialogProps {
  /** The stored row to edit; absent to add a new expiration. */
  editing?: ExpirationRow;
  onClose: () => void;
  /** Fired once the save has landed, so the card can reload. */
  onSaved: () => void;
}

function asKind(raw: string | undefined): ExpirationKind {
  return (EXPIRATION_KINDS as readonly string[]).includes(raw ?? '') ? (raw as ExpirationKind) : 'other';
}

/**
 * #2285: add or edit one expiration from the Expiration card. Every stored
 * field is here: label, kind, date and household. The household can be taken
 * off again ("No household"): the save always sends it, `''` for none, and the
 * server stores what it is given. The owner and an Auntie both use it (ruling
 * 2026-11-14, #2208). The household list is read only while the form is open.
 */
export function ExpirationDialog({ editing, onClose, onSaved }: ExpirationDialogProps) {
  const initial = {
    label: editing?.label ?? '',
    kind: asKind(editing?.kind),
    dateIso: /^\d{4}-\d{2}-\d{2}$/.test(editing?.dateIso ?? '') ? (editing?.dateIso ?? '') : '',
    kinfolkId: editing?.kinfolkId ?? '',
  };
  const [label, setLabel] = useState(initial.label);
  const [kind, setKind] = useState<ExpirationKind>(initial.kind);
  const [dateIso, setDateIso] = useState(initial.dateIso);
  const [kinfolkId, setKinfolkId] = useState(initial.kinfolkId);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const households = useCollection<Kinfolk>(KINFOLK_QUERY);
  const options = useMemo(() => {
    if (households.status !== 'ready') return [];
    // Archived households are not offered, but the one the row already
    // belongs to stays selectable so an edit never drops it silently.
    const rows = households.data.filter((kf) => !isKinfolkArchived(kf) || kf._id === initial.kinfolkId);
    return sortKinfolkRoster(rows).map((kf) => ({ id: kf._id, label: kinfolkDisplayName(kf) }));
  }, [households, initial.kinfolkId]);
  // The row's own household keeps an option of its own until the list can name
  // it, so the select never shows "No household" for a row that has one.
  const storedPlaceholder: string | null =
    initial.kinfolkId === ''
      ? null
      : households.status === 'loading'
        ? 'Loading households…'
        : households.status === 'error'
          ? 'Current household'
          : options.some((o) => o.id === initial.kinfolkId)
            ? null
            : 'A household no longer listed';

  const labelOk = label.trim() !== '' && label.trim().length <= 200;
  const dateOk = /^\d{4}-\d{2}-\d{2}$/.test(dateIso);
  const canSave = labelOk && dateOk && !saving;
  const dirty =
    label !== initial.label || kind !== initial.kind || dateIso !== initial.dateIso || kinfolkId !== initial.kinfolkId;

  async function save() {
    if (!canSave) return;
    setSaving(true);
    setError(null);
    try {
      await upsertExpiration({
        ...(editing ? { expirationId: editing._id } : {}),
        label: label.trim(),
        dateIso,
        kind,
        kinfolkId,
      });
      setSaving(false);
      onSaved();
    } catch (err) {
      setSaving(false);
      setError(err instanceof Error ? err.message : 'Could not save the expiration.');
    }
  }

  return (
    <Dialog
      title={editing ? 'Edit expiration' : 'Add expiration'}
      onClose={() => {
        if (!saving) onClose();
      }}
      onSubmit={() => void save()}
      confirmDiscard={dirty && !saving}
      footer={
        <>
          <GhostButton label="Cancel" onClick={onClose} disabled={saving} />
          <PrimaryButton
            label={saving ? 'Saving…' : editing ? 'Save changes' : 'Add expiration'}
            onClick={() => void save()}
            disabled={!canSave}
            busy={saving}
          />
        </>
      }
    >
      <fieldset className="widget-form__fields" disabled={saving}>
        <legend className="widget-form__legend">Expiration</legend>
        <div className="widget-form__field">
          <label className="widget-form__label" htmlFor="expiration-form-label">
            What expires
          </label>
          <input
            id="expiration-form-label"
            className="widget-form__input"
            type="text"
            maxLength={200}
            placeholder="Side gate code"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
          />
        </div>
        <div className="widget-form__row">
          <div className="widget-form__field">
            <label className="widget-form__label" htmlFor="expiration-form-kind">
              Kind
            </label>
            <select
              id="expiration-form-kind"
              className="widget-form__input"
              value={kind}
              onChange={(e) => setKind(asKind(e.target.value))}
            >
              {EXPIRATION_KINDS.map((k) => (
                <option key={k} value={k}>
                  {expirationKindLabel(k)}
                </option>
              ))}
            </select>
          </div>
          <div className="widget-form__field">
            <label className="widget-form__label" htmlFor="expiration-form-date">
              Expires on
            </label>
            <input
              id="expiration-form-date"
              className="widget-form__input"
              type="date"
              value={dateIso}
              onChange={(e) => setDateIso(e.target.value)}
            />
          </div>
        </div>
        <div className="widget-form__field">
          <label className="widget-form__label" htmlFor="expiration-form-household">
            Household
          </label>
          <select
            id="expiration-form-household"
            className="widget-form__input"
            value={kinfolkId}
            onChange={(e) => setKinfolkId(e.target.value)}
            aria-busy={households.status === 'loading'}
          >
            <option value="">No household</option>
            {storedPlaceholder !== null && <option value={initial.kinfolkId}>{storedPlaceholder}</option>}
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.label}
              </option>
            ))}
          </select>
          {households.status === 'loading' && <span className="widget-form__label">Loading households…</span>}
          {households.status === 'error' && (
            <p className="widget-form__error" role="alert">
              Could not load the households. The household stays as it is.
            </p>
          )}
        </div>
      </fieldset>
      {error !== null && (
        <Banner tone="error" title="Couldn’t save the expiration">
          <p>{error}</p>
        </Banner>
      )}
    </Dialog>
  );
}
