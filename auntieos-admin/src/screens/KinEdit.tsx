import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { getKin, type KinDetail } from '../api/kinView';
import { updateKin, setKinArchived, NEW_KIN_SEX_OPTIONS, type KinEditPatch } from '../api/directoryWrite';
import { useBreedBanks } from '../api/breeds';
import { breedBankNote, breedCatalogForSpecies } from '../lib/breedSearch';
import { type Async } from '../lib/async';
import { DenScreenHeading, DenPanel } from '../components/DenScreenKit';
import { LoadingRow } from '../components/LoadingRow';
import { AsyncRegion } from '../components/AsyncRegion';
import { Banner } from '../components/Banner';
import { BreedField } from '../components/BreedField';
import { PrimaryButton, GhostButton } from '../components/Buttons';
import { Dialog } from '../components/Dialog';
import { useToast } from '../components/Toast';
import { useAdminAccess } from '../lib/access';
import { validateKinAge, validateKinWeight } from '../lib/kinMeasures';
import { KinVetField } from '../components/KinVetField';
import { Avatar } from '../components/Avatar';
import { initialsOf } from '../api/directory';
import { uploadMediaFile, type UploadStage } from '../api/mediaUpload';
import { setMediaProfilePhoto } from '../api/mediaWrite';
import { plainFailureText } from '../lib/callableErrorText';
import './KinEdit.css';
import { navKicker } from '../lib/nav';

interface KinEditProps {
  kinId: string;
  kinName: string;
  /** Called after a successful save/archive so the caller reloads the detail view. */
  onDone: () => void;
  onCancel: () => void;
  /**
   * #2016: a new photo landed. It is saved at once, apart from Save changes, so
   * the caller shows it even when the form is then left with Cancel.
   */
  onPhotoChanged?: (photoUrl: string) => void;
}

/**
 * The editable string fields rendered as plain inputs (booleans handled
 * separately).
 *
 * NO `breed` ENTRY HERE: breed is a type-to-search dropdown over the seeded
 * dog / cat bank, not a text box, so it renders as `<BreedField>` immediately
 * after Species below. Species is what selects its bank, which is also why the
 * two must stay adjacent in this list.
 */
const TEXT_FIELDS = [
  ['name', 'Name'],
  ['species', 'Species'],
  ['age', 'Age'],
  ['weight', 'Weight'],
  ['colorMarkings', 'Color / markings'],
] as const;
const CARE_FIELDS = [
  ['staysAs', 'Stays as'],
  ['routine', 'Routine'],
  ['trainingCommands', 'Training / commands'],
  ['feedingBrand', 'Food / brand'],
  // #1908 (owner ruling 2026-11-11): the household's care block gets a box
  // here too. Both sides edit the same values (kinMirror.ts field table).
  ['feedingInstructions', 'Feeding instructions'],
  ['walkingInstructions', 'Walking instructions'],
  // The household's own notes for whoever visits. Not "Auntie's notes"
  // (officeNotes) below, which the household never sees.
  ['sitterNotes', 'Notes for the Auntie'],
] as const;
/**
 * NO `vetInfo` ENTRY HERE, and this is a rule, not an oversight. #1908 kin-vet
 * (owner ruling 2026-11-12) made it so on both sides: the Kin's vet is the
 * household's, shown read-only by `KinVetField`, unless "Different vet for
 * this Kin" picks one from the area vet list (`ownVetClinicId`). Fix-backlog
 * item 5.4 (AuntieOS_Fix_Backlog_2026-06-02.md:90): "Remove vet info box from
 * the pet (Kin). Vets attach to the Kinfolk (owner), not the Kin. Stop adding
 * an add/edit vet info box to the pet profile. It may be shown READ-ONLY on the
 * Kin, but never as an entry box there."
 *
 * The canonical household vet is `household_data.primaryVetClinicId` and
 * `emergencyVetClinicId`: a `vet_clinics` id, chosen by search on the Household
 * Data screen, with the name, phone, address and hours resolved through the
 * clinic. It is DISPLAYED on the household profile and on the Kin, and authored
 * in neither.
 *
 * This comment used to name `kinfolk.vetClinicName` / `vetClinicPhone` /
 * `vetClinicAddress` as canonical. That was true of the code when it was
 * written and is false now: operator ruling 2026-08-01, "vet info lives on
 * household data, it can be seen on the kin profile", matching the canonical
 * decision in page-specs 04-kinfolk-profile.md item 3. Those eight kinfolk
 * fields are no longer written by any surface and are cleared by the A2
 * migration, because a second populated copy that merely looks authoritative is
 * the whole defect.
 *
 * The stored `kin.vetInfo` field is deliberately NOT deleted: `KinView.tsx` (its Medical panel)
 * renders it read-only and legacy docs still carry real data (HANDOFF_2026-05-28
 * :152). Dropping it from the write path is safe for that data because
 * `directoryWrite.ts#updateKin` sends its patch through `updateDoc`, a
 * field-level MERGE, so a key the patch omits is left untouched rather than
 * cleared. The whole-object hazard the 2026-07-20 audit describes is real but
 * belongs to the Kotlin trees (`.set(kin)` / `platformUpdateKin`), and both
 * carry `vetInfo` on their Kin model, so it round-trips there too.
 */
const HEALTH_FIELDS = [
  ['vaccinations', 'Vaccinations'],
  // #1908 kin-meds: ONE field with the household's Medications, both sides see it.
  ['medicationHealthNotes', 'Medications / health notes'],
  ['allergies', 'Allergies'],
  ['emergencyNotes', 'Emergency notes'],
] as const;

type FormState = Pick<
  KinDetail,
  | 'name' | 'species' | 'breed' | 'age' | 'sex' | 'weight' | 'colorMarkings'
  | 'spayedNeutered' | 'reactive' | 'staysAs' | 'routine' | 'trainingCommands'
  | 'feedingBrand' | 'vaccinations' | 'medicationHealthNotes'
  | 'feedingInstructions' | 'walkingInstructions' | 'allergies' | 'emergencyNotes' | 'sitterNotes'
  | 'ownVetClinicId' | 'officeNotes' | 'status'
>;

/**
 * `vetInfo` is dropped alongside the never-edited identity fields so it cannot
 * reach the form state at all, which is what makes the HEALTH_FIELDS rule above
 * enforceable by the compiler rather than by memory: there is no `form.vetInfo`
 * for a future field row or patch key to reference.
 */
function toForm(k: KinDetail): FormState {
  const { _id, kinfolkId, profilePictureUrl, vetInfo, ...rest } = k;
  void _id;
  void kinfolkId;
  void profilePictureUrl;
  void vetInfo;
  return rest;
}

/**
 * #895: the keys of [edited] whose value differs from [base], the form as it was
 * loaded. A save sends only these, so a field the operator did not touch is never
 * rewritten with the value read at load time.
 */
function changedKinFields(edited: KinEditPatch, base: FormState): KinEditPatch {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(edited)) {
    if (value !== (base as Record<string, unknown>)[key]) out[key] = value;
  }
  return out as KinEditPatch;
}

/**
 * Kin (pet) editor: the WRITE surface KinView's Edit action opens. Loads the
 * flat `kin/{id}` doc (getKin), edits the rich flat fields, and saves via
 * `updateKin` (a direct rules-backed merge on the flat collection, NOT the
 * portal `updateKin` callable, which edits a different model; see
 * api/directoryWrite.ts). Archive/restore is the separate status control
 * (`setKinArchived`), matching the wasm KinEditScreen. Fail-loud, disabled
 * while a write is in flight.
 */
export function KinEdit({ kinId, kinName, onDone, onCancel, onPhotoChanged }: KinEditProps) {
  const [loaded, setLoaded] = useState<Async<KinDetail>>({ status: 'loading' });
  const [form, setForm] = useState<FormState | null>(null);
  const [saving, setSaving] = useState(false);
  const [archiving, setArchiving] = useState(false);
  // #2017: Archive asks first, naming the Kin. Restore acts at once: it puts
  // the Kin back, and Archive is there to undo it.
  const [askArchive, setAskArchive] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // #1908 kin-vet: "Different vet for this Kin", unticked unless the Kin
  // already has a vet of its own. Unticked, a save sends it back to the
  // household's vet.
  const [differentVet, setDifferentVet] = useState(false);
  // The seeded dog / cat breed bank behind the Breed dropdown. A failure here is
  // NOT fatal and NOT silent: banks come back empty, breed degrades to the free
  // text it already was, and BreedField's note says so.
  const { banks: breedBanks, failed: breedBanksFailed } = useBreedBanks();
  const { showToast } = useToast();
  // #2016: the Kin's photo, which Android and the desktop console already change
  // from this form. Written at once, apart from Save changes: the file goes up
  // through the Gallery's own pipeline as a KIN media file, then
  // `setMediaProfilePhoto` makes it the Kin's photo on the server. `photoUrl`
  // is null until a change lands, then the URL the server stamped.
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [photoStage, setPhotoStage] = useState<UploadStage | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);

  // The name as it should be SPOKEN, for the toasts: prefer what the form now
  // holds (so a rename shows its new name, not the stale one the caller opened
  // with), matching KinfolkEdit's own `displayName`.
  const displayName =
    form && form.name.trim() !== '' ? form.name.trim() : kinName.trim() !== '' ? kinName.trim() : 'Unnamed Kin';

  const load = useCallback(() => {
    let live = true;
    setLoaded({ status: 'loading' });
    void (async () => {
      try {
        const data = await getKin(kinId);
        if (live) {
          setLoaded({ status: 'ready', data });
          setForm(toForm(data));
          setDifferentVet(data.ownVetClinicId.trim() !== '');
        }
      } catch (err) {
        if (live) {
          setLoaded({
            status: 'error',
            message: `Could not load: ${err instanceof Error ? err.message : 'Load failed'}`,
            retry: load,
          });
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [kinId]);

  useEffect(() => load(), [load]);

  function set<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  async function handleSave() {
    if (!form || saving) return;
    if (form.name.trim() === '') {
      setError('A kin name is required.');
      return;
    }
    // #1583: age and weight are numbers. A value left as it loaded passes even
    // if it is old free text, so a record with a bad legacy value stays editable.
    const base = loaded.status === 'ready' ? toForm(loaded.data) : null;
    // #1851: every refused value is named, not only the first, and the first
    // field that needs fixing takes focus, which scrolls it into view.
    const problems = [
      validateKinAge(form.age, base?.age),
      validateKinWeight(form.weight, base?.weight),
    ].filter((p): p is string => p !== null);
    if (problems.length > 0) {
      setError(problems.join(' '));
      requestAnimationFrame(() => {
        document.querySelector<HTMLElement>('[data-screen="kin-edit"] [aria-invalid="true"]')?.focus();
      });
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // Every editable field as the form now holds it (status stays owned by archive).
      const edited: KinEditPatch = {
        name: form.name.trim(),
        species: form.species,
        breed: form.breed,
        age: form.age,
        sex: form.sex,
        weight: form.weight,
        colorMarkings: form.colorMarkings,
        spayedNeutered: form.spayedNeutered,
        reactive: form.reactive,
        staysAs: form.staysAs,
        routine: form.routine,
        trainingCommands: form.trainingCommands,
        feedingBrand: form.feedingBrand,
        vaccinations: form.vaccinations,
        medicationHealthNotes: form.medicationHealthNotes,
        feedingInstructions: form.feedingInstructions,
        walkingInstructions: form.walkingInstructions,
        allergies: form.allergies,
        emergencyNotes: form.emergencyNotes,
        sitterNotes: form.sitterNotes,
        // #1908 kin-vet: unticked is the household's vet ('').
        ownVetClinicId: differentVet ? form.ownVetClinicId : '',
        // No `vetInfo`: see the HEALTH_FIELDS note. `updateKin` patches through
        // `updateDoc`, a merge, so omitting the key preserves the stored value
        // for KinView's read-only row instead of blanking it.
        officeNotes: form.officeNotes,
      };
      // #895: send only what the operator changed since the load. `updateDoc`
      // merges, but a field sent unchanged still writes the value read at load
      // time, which would undo a household's portal edit made in the meantime.
      const patch =
        loaded.status === 'ready' ? changedKinFields(edited, toForm(loaded.data)) : edited;
      if (Object.keys(patch).length > 0) {
        await updateKin(kinId, patch, {
          kinName: loaded.status === 'ready' ? loaded.data.name : kinName,
          kinfolkId: loaded.status === 'ready' ? loaded.data.kinfolkId : '',
        });
      }
      setSaving(false);
      // #895 review: a save with nothing changed still confirms, matching
      // KinfolkEdit (a no-op write and a real one are the same outcome to the
      // operator, who pressed Save either way).
      showToast(`Saved ${displayName}.`);
      onDone();
    } catch (err) {
      setSaving(false);
      setError(`Could not save: ${err instanceof Error ? err.message : 'Save failed'}`);
    }
  }

  async function handleArchiveToggle() {
    if (!form || archiving) return;
    const archived = form.status !== 'archived';
    setArchiving(true);
    setError(null);
    try {
      await setKinArchived(kinId, archived);
      setArchiving(false);
      setAskArchive(false);
      showToast(archived ? `${displayName} is archived.` : `${displayName} is active again.`);
      onDone();
    } catch (err) {
      setArchiving(false);
      setAskArchive(false);
      setError(`Could not save: ${err instanceof Error ? err.message : 'Update failed'}`);
    }
  }

  /** #2017: Archive opens the confirm; Restore runs straight away. */
  function handleArchiveButton() {
    if (!form || archiving) return;
    if (form.status === 'archived') void handleArchiveToggle();
    else setAskArchive(true);
  }

  /** #2016: upload the picked image and make it this Kin's photo. */
  async function handlePhotoFile(file: File | null) {
    if (file === null || photoStage !== null || loaded.status !== 'ready') return;
    setPhotoError(null);
    setPhotoStage('signing');
    try {
      const mediaFileId = await uploadMediaFile({
        file,
        entityType: 'KIN',
        entityId: kinId,
        kinfolkId: loaded.data.kinfolkId,
        onStage: setPhotoStage,
      });
      setPhotoStage('saving');
      const res = await setMediaProfilePhoto(mediaFileId, 'KIN', kinId);
      setPhotoUrl(res.photoUrl);
      onPhotoChanged?.(res.photoUrl);
      showToast(`Photo saved for ${displayName}.`);
    } catch (err) {
      setPhotoError(plainFailureText(err, 'Upload failed.'));
    } finally {
      setPhotoStage(null);
      // The same file picked again must fire a change.
      if (photoInputRef.current) photoInputRef.current.value = '';
    }
  }

  const busy = saving || archiving;
  // #1583: shown beside the field as soon as it is edited into an invalid value.
  const measureErrors: Partial<Record<(typeof TEXT_FIELDS)[number][0], string | null>> =
    form === null || loaded.status !== 'ready'
      ? {}
      : {
          age: validateKinAge(form.age, toForm(loaded.data).age),
          weight: validateKinWeight(form.weight, toForm(loaded.data).weight),
        };
  const access = useAdminAccess();
  const isOwner = access?.status === 'admin';

  return (
    <div className="screen" data-screen="kin-edit">
      <DenScreenHeading
        kicker={navKicker('directory')}
        title={`Edit ${kinName || 'Unnamed Kin'}`}
        subtitle="Kin profile editor."
        trailing={<GhostButton label="Cancel" onClick={onCancel} disabled={busy} />}
      />

      <AsyncRegion
        state={loaded}
        what="kin"
        isEmpty={() => false}
        loading={<LoadingRow label="Loading kin…" className="kedit__hint" />}
        empty={<p className="kedit__hint">Nothing to edit.</p>}
      >
        {() =>
          form === null ? (
            <p className="kedit__hint">Loading kin…</p>
          ) : (
            <>
              {/* #2016: the Kin's photo, the control Android's Edit kin and the
                  console's put first on this form. The input carries the
                  accessible name and the file; the button opens the same picker. */}
              <DenPanel title="Photo">
                <div className="kedit__photo">
                  <Avatar
                    label={displayName}
                    imageUrl={photoUrl ?? (loaded.status === 'ready' ? loaded.data.profilePictureUrl : '')}
                    initials={initialsOf(displayName)}
                    size={88}
                    gradientSeed={kinId}
                  />
                  <input
                    ref={photoInputRef}
                    type="file"
                    accept="image/*"
                    aria-label="Change photo"
                    className="kedit__photo-input"
                    disabled={busy || photoStage !== null}
                    onChange={(e) => void handlePhotoFile(e.target.files?.[0] ?? null)}
                  />
                  <GhostButton
                    label="Change photo"
                    onClick={() => photoInputRef.current?.click()}
                    disabled={busy || photoStage !== null}
                  />
                  {photoStage !== null && (
                    <span className="kedit__photo-stage" role="status">
                      {photoStageLabel(photoStage)}
                    </span>
                  )}
                </div>
                {photoError !== null && (
                  <Banner tone="error" title="Couldn't change the photo">
                    {photoError}
                  </Banner>
                )}
              </DenPanel>

              <DenPanel title="Basics">
                <fieldset className="kedit__grid" disabled={busy}>
                  {TEXT_FIELDS.map(([key, label]) => (
                    <Fragment key={key}>
                      <label className="kedit__field">
                        <span className="kedit__label">{label}</span>
                        <input
                          className="kedit__input"
                          value={form[key]}
                          onChange={(e) => set(key, e.target.value)}
                          inputMode={key === 'age' || key === 'weight' ? 'decimal' : undefined}
                          aria-invalid={measureErrors[key] != null}
                        />
                        {measureErrors[key] != null && (
                          <span className="kedit__error" role="alert">
                            {measureErrors[key]}
                          </span>
                        )}
                      </label>
                      {key === 'age' && (
                        // #1852: the same "Gender" list Add kin offers. A stored
                        // value outside the list ("M", "male") stays as its own
                        // choice, so opening and saving never rewrites it.
                        <label className="kedit__field">
                          <span className="kedit__label">Gender</span>
                          <select
                            className="kedit__input"
                            value={form.sex}
                            onChange={(e) => set('sex', e.target.value)}
                          >
                            <option value="">Not set</option>
                            {NEW_KIN_SEX_OPTIONS.map((o) => (
                              <option key={o} value={o}>
                                {o}
                              </option>
                            ))}
                            {form.sex !== '' && !NEW_KIN_SEX_OPTIONS.includes(form.sex) && (
                              <option value={form.sex}>{form.sex}</option>
                            )}
                          </select>
                        </label>
                      )}
                      {key === 'species' && (
                        // Rendered here rather than appended so Breed keeps its
                        // place beside the Species that chooses its bank.
                        <BreedField
                          name="kin-edit"
                          value={form.breed}
                          onChange={(next) => set('breed', next)}
                          catalog={breedCatalogForSpecies(
                            form.species,
                            breedBanks.dogBreeds,
                            breedBanks.catBreeds,
                          )}
                          disabled={busy}
                          // breedBankNote covers BOTH silent-empty causes: a
                          // rejected getBreeds call (breedBanksFailed) AND a call
                          // that resolved but came back empty because dog_breeds /
                          // cat_breeds are not seeded. Gating on breedBanksFailed
                          // alone left the second case looking like an ordinary,
                          // unremarked-on blank field.
                          note={breedBankNote(
                            form.species,
                            breedCatalogForSpecies(
                              form.species,
                              breedBanks.dogBreeds,
                              breedBanks.catBreeds,
                            ),
                            breedBanksFailed,
                          )}
                        />
                      )}
                    </Fragment>
                  ))}
                  <label className="kedit__check">
                    <input
                      type="checkbox"
                      checked={form.spayedNeutered}
                      onChange={(e) => set('spayedNeutered', e.target.checked)}
                    />
                    <span>Spayed / neutered</span>
                  </label>
                  <label className="kedit__check">
                    <input
                      type="checkbox"
                      checked={form.reactive}
                      onChange={(e) => set('reactive', e.target.checked)}
                    />
                    <span>Reactive (handle with care)</span>
                  </label>
                </fieldset>
              </DenPanel>

              <DenPanel title="Behavior & care">
                <fieldset className="kedit__grid" disabled={busy}>
                  {CARE_FIELDS.map(([key, label]) => (
                    <label key={key} className="kedit__field kedit__field--wide">
                      <span className="kedit__label">{label}</span>
                      <textarea
                        className="kedit__input kedit__textarea"
                        value={form[key]}
                        onChange={(e) => set(key, e.target.value)}
                        rows={2}
                      />
                    </label>
                  ))}
                </fieldset>
              </DenPanel>

              <DenPanel title="Health">
                <fieldset className="kedit__grid" disabled={busy}>
                  {HEALTH_FIELDS.map(([key, label]) => (
                    <label key={key} className="kedit__field kedit__field--wide">
                      <span className="kedit__label">{label}</span>
                      <textarea
                        className="kedit__input kedit__textarea"
                        value={form[key]}
                        onChange={(e) => set(key, e.target.value)}
                        rows={2}
                      />
                    </label>
                  ))}
                  {loaded.status === 'ready' && (
                    <KinVetField
                      kinfolkId={loaded.data.kinfolkId}
                      value={form.ownVetClinicId}
                      different={differentVet}
                      onDifferentChange={setDifferentVet}
                      onChange={(id) => set('ownVetClinicId', id)}
                      disabled={busy}
                    />
                  )}
                </fieldset>
              </DenPanel>

              <DenPanel title="Auntie's notes" subtitle="Staff-only.">
                {/* #1602: classed like the other fieldsets, so it draws no
                    browser-default border around the box. */}
                <fieldset className="kedit__fieldset" disabled={busy}>
                  <textarea
                    className="kedit__input kedit__textarea"
                    value={form.officeNotes}
                    onChange={(e) => set('officeNotes', e.target.value)}
                    rows={3}
                    aria-label="Auntie's notes"
                  />
                </fieldset>
              </DenPanel>

              <div className="kedit__actions">
                {/* #1492: owner-only on the server (archiving is destructive),
                    so an Auntie is not offered a control that would refuse her. */}
                {isOwner && (
                  <GhostButton
                    label={
                      archiving
                        ? 'Updating…'
                        : form.status === 'archived'
                          ? 'Restore'
                          : 'Archive'
                    }
                    onClick={handleArchiveButton}
                    disabled={busy}
                  />
                )}
                <div className="kedit__actions-right">
                  <GhostButton label="Cancel" onClick={onCancel} disabled={busy} />
                  <PrimaryButton
                    label={saving ? 'Saving…' : 'Save changes'}
                    onClick={() => void handleSave()}
                    disabled={busy || form.name.trim() === ''}
                    busy={saving}
                  />
                </div>
              </div>
              {/* #1851: what stopped the save or the archive, beside the button
                  that was pressed. At the top of the page it was off screen,
                  and its arrival pushed the button out of view. */}
              {error !== null && (
                <Banner
                  tone="error"
                  title="That didn't save"
                  onDismiss={() => setError(null)}
                  className="kedit__save-error"
                >
                  {error}
                </Banner>
              )}
            </>
          )
        }
      </AsyncRegion>

      {askArchive && isOwner && (
        <Dialog
          title="Archive this Kin"
          onClose={() => {
            if (!archiving) setAskArchive(false);
          }}
          footer={
            <>
              <GhostButton label="Cancel" onClick={() => setAskArchive(false)} disabled={archiving} />
              <PrimaryButton
                label={archiving ? 'Archiving…' : 'Archive'}
                onClick={() => void handleArchiveToggle()}
                disabled={archiving}
                busy={archiving}
              />
            </>
          }
        >
          {/* #2017: names the Kin, says what archiving does and where to find it again. */}
          <p className="kedit__confirm">
            Archive <strong>{displayName}</strong>? {displayName} leaves the Kin list and the household&apos;s
            roster. To bring {displayName} back, choose Archived under Show on the Directory&apos;s Kin tab, open{' '}
            {displayName}, and press Restore.
          </p>
        </Dialog>
      )}
    </div>
  );
}

/** #2016: what the photo control says while a change is in flight. */
function photoStageLabel(stage: UploadStage): string {
  switch (stage) {
    case 'signing':
      return 'Preparing photo…';
    case 'uploading':
      return 'Uploading photo…';
    case 'saving':
      return 'Saving photo…';
  }
}
