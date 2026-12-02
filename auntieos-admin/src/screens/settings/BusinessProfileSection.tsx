import { useState } from 'react';
import type { BusinessSettings } from '../../api/settings';
import { DenPanel } from '../../components/DenScreenKit';
import { Banner } from '../../components/Banner';
import { PrimaryButton, GhostButton } from '../../components/Buttons';
import {
  DEFAULT_BUSINESS_TIME_ZONE,
  deviceTimeZone,
  isUsableTimeZone,
  timeZoneOptions,
} from '../../lib/businessOperations';
import { splitSettingsRefusal } from '../../lib/settingsChecks';
import {
  BUSINESS_PROFILE_FIELDS,
  FieldError,
  FieldErrorNote,
  FieldNotice,
  blockingErrors,
  fieldErrorAttrs,
  textFieldErrors,
  type StringFieldKey,
} from './sections';
import '../SettingsEdit.css';
import { useReportUnsaved } from './unsavedSections';

/**
 * ISSUE #709: Business profile, now carrying the business's own contact
 * fields AND its time zone as fields of the SAME panel, saved by the SAME
 * Save button.
 *
 * Issue #519 gave the time zone its own panel (`TimeZoneSection`, now
 * deleted) on the reasoning that a validated picker with real consequences
 * (a wrong value silently makes the phone line answer as open around the
 * clock) deserved its own save gate before going out. Operator ruling,
 * 2026-09-10 walk mark 36: "Time Zone needs to be in the profile box; not
 * its own block." This panel is the fold: the picker keeps its own
 * validation (a zone this runtime cannot format still blocks the WHOLE
 * panel's Save, with the same warning banner `TimeZoneSection` showed), but
 * there is one panel, one Save, and one Cancel for the business's identity
 * now. `TimeZoneSection.tsx` is deleted; nothing else imported it.
 */

interface BusinessProfileSectionProps {
  data: BusinessSettings;
  onSave: (patch: Partial<BusinessSettings>) => Promise<void>;
}

interface Draft {
  values: Record<string, string>;
  timeZone: string;
}

function seed(data: BusinessSettings): Draft {
  const values: Record<string, string> = {};
  for (const f of BUSINESS_PROFILE_FIELDS) values[f.key] = data[f.key];
  return { values, timeZone: data.timeZone };
}

export function BusinessProfileSection({ data, onSave }: BusinessProfileSectionProps) {
  // Seeded ONCE at mount, the `TextFieldsSection` non-clobbering convention: a
  // sibling section's save round-trips through the same `data` prop.
  const [draft, setDraft] = useState<Draft>(() => seed(data));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [justSaved, setJustSaved] = useState(false);
  // #1593: a server refusal for a field of this panel, beside that field
  // until it is edited again.
  const [serverErrors, setServerErrors] = useState<Partial<Record<string, string>>>({});

  const zoneOptions = timeZoneOptions(data.timeZone);
  const device = deviceTimeZone();
  // #1109: a document with no zone is not an unusable one. Nothing is assumed:
  // the server and both apps read America/Chicago until the operator picks, and
  // this panel says so rather than showing a zone nobody chose.
  const unset = draft.timeZone.trim() === '';
  const usable = unset || isUsableTimeZone(draft.timeZone);

  const editedKeys = BUSINESS_PROFILE_FIELDS.filter((f) => (draft.values[f.key] ?? '') !== data[f.key]).map(
    (f) => f.key,
  );
  const fieldsDirty = editedKeys.length > 0;
  const zoneDirty = draft.timeZone !== data.timeZone;
  const dirty = fieldsDirty || zoneDirty;
  useReportUnsaved(dirty);
  // #1410: a field whose value the rules would refuse (the privacy policy link)
  // blocks the whole panel's Save the way an unusable zone does, with the
  // reason beside the field. #1409: the same gate carries the required business
  // name, so a stored blank shows its message the moment the panel opens.
  const fieldErrors = textFieldErrors(BUSINESS_PROFILE_FIELDS, draft.values);
  // #1783: only an edited field blocks Save; a stored bad one just shows.
  const fieldsValid = Object.keys(blockingErrors(fieldErrors, editedKeys)).length === 0;

  function updateField(key: StringFieldKey, next: string) {
    setDraft((d) => ({ ...d, values: { ...d.values, [key]: next } }));
    setServerErrors((e) => ({ ...e, [key]: undefined }));
    setJustSaved(false);
  }

  function updateZone(next: string) {
    setDraft((d) => ({ ...d, timeZone: next }));
    setServerErrors((e) => ({ ...e, timeZone: undefined }));
    setJustSaved(false);
  }

  async function handleSave() {
    if (!dirty || busy || (zoneDirty && !usable) || !fieldsValid) return;
    setBusy(true);
    setError(null);
    setServerErrors({});
    const textPatch: Partial<Pick<BusinessSettings, StringFieldKey>> = {};
    for (const key of editedKeys) textPatch[key] = (draft.values[key] ?? '').trim();
    // #1783: the zone travels only when it was changed, so a stored zone this
    // computer cannot read never blocks, or rides along with, a different edit.
    const patch: Partial<BusinessSettings> = unset || !zoneDirty ? textPatch : { ...textPatch, timeZone: draft.timeZone };
    try {
      await onSave(patch);
      setJustSaved(true);
    } catch (err) {
      const split = splitSettingsRefusal(err, [...BUSINESS_PROFILE_FIELDS.map((f) => f.key), 'timeZone']);
      setServerErrors(split.byField);
      setError(split.banner);
    } finally {
      setBusy(false);
    }
  }

  function handleCancel() {
    setDraft(seed(data));
    setServerErrors({});
    setError(null);
    setJustSaved(false);
  }

  return (
    <DenPanel
      title="Business profile"
      subtitle="Who kinfolk and invoices contact, the area the Home weather widgets cover, and the clock the business runs on."
    >
      {error ? (
        <Banner tone="error" title="Save failed" className="settingsEdit__sectionBanner">
          {error}
        </Banner>
      ) : null}

      <div className="settingsEdit__fields">
        {BUSINESS_PROFILE_FIELDS.map((f) => (
          <div key={f.key} className="settingsEdit__fieldGroup">
            <label className="settingsEdit__field">
              <span className={f.required ? 'settingsEdit__fieldLabel settingsEdit__fieldLabel--required' : 'settingsEdit__fieldLabel'}>
                {f.label}
              </span>
              <input
                type={f.type ?? 'text'}
                className="settingsEdit__input"
                value={draft.values[f.key] ?? ''}
                {...(f.placeholder !== undefined ? { placeholder: f.placeholder } : {})}
                disabled={busy}
                onChange={(e) => updateField(f.key, e.target.value)}
                {...(f.required ? { 'aria-required': true } : {})}
                {...fieldErrorAttrs(
                  f.key,
                  fieldErrors[f.key] ?? serverErrors[f.key],
                  f.hint ? `${f.key}-hint` : undefined,
                )}
              />
            </label>
            {f.hint ? (
              <span id={`${f.key}-hint`} className="settingsEdit__hint">
                {f.hint}
              </span>
            ) : null}
            <FieldErrorNote fieldKey={f.key} message={fieldErrors[f.key] ?? serverErrors[f.key]} />
            <FieldNotice spec={f} value={draft.values[f.key] ?? ''} />
          </div>
        ))}
      </div>

      <div className="settingsEdit__subsection">
        <span className="settingsEdit__groupHeading">Time zone</span>
        <label className="settingsEdit__field">
          <span className="settingsEdit__fieldLabel">Business time zone</span>
          <select
            className="settingsEdit__input"
            value={draft.timeZone}
            disabled={busy}
            onChange={(e) => updateZone(e.target.value)}
            {...fieldErrorAttrs('timeZone', serverErrors['timeZone'], 'timeZone-hint')}
          >
            {unset ? <option value="">Choose a time zone</option> : null}
            {zoneOptions.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
        <span id="timeZone-hint" className="settingsEdit__hint">
          {device && device !== draft.timeZone
            ? `This computer is on ${device}. Times you type into the booking dialog stay on this computer's clock; the zone above is what the phone line and outgoing messages read.`
            : 'Times you type into the booking dialog use this computer’s clock. The zone above is what the phone line and outgoing messages read.'}
        </span>
        <FieldError id="timeZone" message={serverErrors['timeZone']} />
        {unset ? (
          <Banner tone="warning" title="Set your business time zone" className="settingsEdit__sectionBanner">
            No zone is saved, so the phone line, quote expiry and visit dates are read in {DEFAULT_BUSINESS_TIME_ZONE}{' '}
            until you pick one.
          </Banner>
        ) : null}
        {!usable ? (
          <Banner tone="warning" title="This zone will not work" className="settingsEdit__sectionBanner">
            Nothing on this computer can read a time in &ldquo;{draft.timeZone}&rdquo;. Saved as it is,
            the phone line answers as open around the clock. Pick a zone from the list.
          </Banner>
        ) : null}
      </div>

      <div className="settingsEdit__saveRow">
        <GhostButton label="Cancel" onClick={handleCancel} disabled={!dirty || busy} />
        <PrimaryButton
          label={busy ? 'Saving…' : 'Save'}
          onClick={() => void handleSave()}
          disabled={!dirty || busy || (zoneDirty && !usable) || !fieldsValid}
          busy={busy}
        />
        {justSaved && !dirty ? <span className="settingsEdit__savedNote">Saved</span> : null}
      </div>
    </DenPanel>
  );
}
