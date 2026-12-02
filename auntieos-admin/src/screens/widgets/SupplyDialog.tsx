import { useState } from 'react';
import { upsertSupply, type SupplyRow } from '../../api/supplies';
import { Dialog } from '../../components/Dialog';
import { Banner } from '../../components/Banner';
import { GhostButton, PrimaryButton } from '../../components/Buttons';
import './widgetDialog.css';

interface SupplyDialogProps {
  /** The stored row to edit; absent to add a new supply. */
  editing?: SupplyRow;
  onClose: () => void;
  /** Fired once the save has landed, so the card can reload. */
  onSaved: () => void;
}

/** A whole count the server accepts: 0 to 1,000,000, digits only. */
function countOrNull(raw: string): number | null {
  const t = raw.trim();
  if (!/^\d{1,7}$/.test(t)) return null;
  const n = Number(t);
  return n <= 1_000_000 ? n : null;
}

/**
 * #2285: add or edit one supply from the Supplies card. Every stored field is
 * here: name, unit, on-hand count and reorder level. The owner and an Auntie
 * both use it (ruling 2026-11-14, #2208). A supply carries no money field.
 */
export function SupplyDialog({ editing, onClose, onSaved }: SupplyDialogProps) {
  const initial = {
    name: editing?.name ?? '',
    unit: editing?.unit ?? '',
    onHand: editing ? String(editing.onHand) : '',
    par: editing ? String(editing.par) : '',
  };
  const [name, setName] = useState(initial.name);
  const [unit, setUnit] = useState(initial.unit);
  const [onHand, setOnHand] = useState(initial.onHand);
  const [par, setPar] = useState(initial.par);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onHandN = countOrNull(onHand);
  const parN = countOrNull(par);
  const nameOk = name.trim() !== '' && name.trim().length <= 200;
  const unitOk = unit.trim() !== '' && unit.trim().length <= 40;
  const canSave = nameOk && unitOk && onHandN !== null && parN !== null && !saving;
  const dirty =
    name !== initial.name || unit !== initial.unit || onHand !== initial.onHand || par !== initial.par;

  async function save() {
    if (!canSave || onHandN === null || parN === null) return;
    setSaving(true);
    setError(null);
    try {
      await upsertSupply({
        ...(editing ? { supplyId: editing._id } : {}),
        name: name.trim(),
        unit: unit.trim(),
        onHand: onHandN,
        par: parN,
      });
      setSaving(false);
      onSaved();
    } catch (err) {
      setSaving(false);
      setError(err instanceof Error ? err.message : 'Could not save the supply.');
    }
  }

  return (
    <Dialog
      title={editing ? 'Edit supply' : 'Add supply'}
      onClose={() => {
        if (!saving) onClose();
      }}
      onSubmit={() => void save()}
      confirmDiscard={dirty && !saving}
      footer={
        <>
          <GhostButton label="Cancel" onClick={onClose} disabled={saving} />
          <PrimaryButton
            label={saving ? 'Saving…' : editing ? 'Save changes' : 'Add supply'}
            onClick={() => void save()}
            disabled={!canSave}
            busy={saving}
          />
        </>
      }
    >
      <fieldset className="widget-form__fields" disabled={saving}>
        <legend className="widget-form__legend">Supply</legend>
        <div className="widget-form__field">
          <label className="widget-form__label" htmlFor="supply-form-name">
            Name
          </label>
          <input
            id="supply-form-name"
            className="widget-form__input"
            type="text"
            maxLength={200}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <div className="widget-form__field">
          <label className="widget-form__label" htmlFor="supply-form-unit">
            Unit
          </label>
          <input
            id="supply-form-unit"
            className="widget-form__input"
            type="text"
            maxLength={40}
            placeholder="rolls, bags, boxes"
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
          />
        </div>
        <div className="widget-form__row">
          <div className="widget-form__field">
            <label className="widget-form__label" htmlFor="supply-form-onhand">
              On hand
            </label>
            <input
              id="supply-form-onhand"
              className="widget-form__input"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={onHand}
              onChange={(e) => setOnHand(e.target.value)}
              aria-invalid={onHand !== '' && onHandN === null}
            />
          </div>
          <div className="widget-form__field">
            <label className="widget-form__label" htmlFor="supply-form-par">
              Reorder level
            </label>
            <input
              id="supply-form-par"
              className="widget-form__input"
              type="number"
              inputMode="numeric"
              min={0}
              step={1}
              value={par}
              onChange={(e) => setPar(e.target.value)}
              aria-invalid={par !== '' && parN === null}
            />
          </div>
        </div>
        {((onHand !== '' && onHandN === null) || (par !== '' && parN === null)) && (
          <p className="widget-form__error" role="alert">
            Counts are whole numbers from 0 up.
          </p>
        )}
      </fieldset>
      {error !== null && (
        <Banner tone="error" title="Couldn’t save the supply">
          <p>{error}</p>
        </Banner>
      )}
    </Dialog>
  );
}
