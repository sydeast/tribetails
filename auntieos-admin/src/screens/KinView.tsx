import { useCallback, useEffect, useState } from 'react';
import { useRecordTitle } from '../lib/pageTitle';
import { Link, linkOptions } from '@tanstack/react-router';
import { getKin, getKinCardId, type KinDetail } from '../api/kinView';
import { getKin411, type Kin411 } from '../api/recipientContext';
import { updateKinTags } from '../api/directoryWrite';
import { KinRemovalRequestBand } from '../components/KinRemovalRequests';
import { AddKinToUpcomingVisits } from '../components/AddKinToUpcomingVisits';
import { initialsOf } from '../api/directory';
import { type Async } from '../lib/async';
import {
  DenScreenHeading,
  DenPanel,
  EmptyHint,
  StatusPill,
  type Crumb,
} from '../components/DenScreenKit';
import { AsyncRegion } from '../components/AsyncRegion';
import { LoadingRow } from '../components/LoadingRow';
import { Avatar } from '../components/Avatar';
import { GhostButton } from '../components/Buttons';
import { RecentKinTalesPanel, UpcomingVisitsPanel } from '../components/KinfolkProfileFeeds';
import { ProfileTagsSection } from '../components/ProfileTagsSection';
import { TagChip } from '../components/TagChip';
import { useHouseholdVetRecord } from '../components/KinVetField';
import { getWorkSettingsFor } from '../api/workSettings';
import { currentSessionSeat } from '../lib/sessionSeat';
import { useVetClinics } from '../lib/useVetClinics';
import { resolveKinVet, showsVet, vetLine } from '../lib/kinVet';
import type { TagDef } from '../lib/tags/model';
import { KinEdit } from './KinEdit';
import './KinView.css';

interface KinViewProps {
  kinId: string;
  /** From the Directory row, so the header names the pet before the doc loads. */
  kinName: string;
  /**
   * The household this pet lives in, for the middle breadcrumb step and the
   * hero's "belongs to" line. Resolved by the Directory from the streams it
   * already holds, and OMITTED when it could not be resolved: the step is
   * dropped rather than filled with a guess.
   */
  household?: { id: string; name: string };
  /**
   * Which screen swapped this view in, which is the only thing that knows where
   * closing it lands (#689). This view is not a route: it opens without touching
   * the URL, from the Directory's Kin tab OR from a kin row on a household
   * profile, and `onBack` returns to whichever of the two it was. Naming the
   * opener is what lets the Back label and the trail tell the truth about that
   * instead of both saying "Directory" from inside a household.
   */
  openedFrom: 'directory' | 'profile';
  onBack: () => void;
  /** #1893: under a route, the address holds whether the edit form is open. */
  editing?: boolean;
  onEditingChange?: (editing: boolean) => void;
}

/**
 * The mock's hero line under the name: "Labrador Retriever · 5 yrs · neutered
 * male · 68 lbs". Breed leads, and species stands in only when no breed is on
 * file (operator ruling on #2014, 2026-12-01: keep the mock's breed-first line);
 * blanks drop out rather than leaving a dangling dot. Colour and
 * markings ride at the end, since the mock has no other home for them and
 * they are identity in the same way the breed is.
 */
export function kinHeroLine(k: KinDetail): string {
  const parts = [
    k.breed.trim() !== '' ? k.breed : k.species,
    k.age.trim() !== '' ? `${k.age} yrs` : '',
    sexLine(k.sex, k.spayedNeutered),
    k.weight,
    k.colorMarkings,
  ];
  return parts
    .map((s) => s.trim())
    .filter((s) => s !== '')
    .join(' · ');
}

/**
 * "neutered male" / "spayed female" the way the mock says it, from the free-text
 * `sex` and the `spayedNeutered` flag. A plain female or male reads in the same
 * lower case (#2014), so ticking the box does not change the word's case. A sex
 * the two words do not fit keeps its own wording and takes the flag after it.
 */
function sexLine(sex: string, spayedNeutered: boolean): string {
  const s = sex.trim();
  const lower = s.toLowerCase();
  if (!spayedNeutered) {
    if (lower === 'f' || lower === 'female') return 'female';
    if (lower === 'm' || lower === 'male') return 'male';
    return s;
  }
  if (lower.startsWith('f')) return 'spayed female';
  if (lower.startsWith('m')) return 'neutered male';
  return s === '' ? 'spayed / neutered' : `${s} · spayed / neutered`;
}

/** The mock's `.field`: a dim key on the left, the value on the right. */
function Field({ label, value }: { label: string; value: string }) {
  if (value.trim() === '') return null;
  return (
    <div className="kview__field">
      <dt className="kview__field-k">{label}</dt>
      <dd className="kview__field-v">{value}</dd>
    </div>
  );
}

/** The mock's `.d11 .row`: a mono uppercase question over a prose answer. */
function Answer({ q, a }: { q: string; a: string }) {
  if (a.trim() === '') return null;
  return (
    <div className="kview__row">
      <dt className="kview__q">{q}</dt>
      <dd className="kview__a">{a}</dd>
    </div>
  );
}

function any(...vals: string[]): boolean {
  return vals.some((v) => v.trim() !== '');
}

/** The legacy free-text checklist, one row per line, blank lines dropped. */
function checklistLines(checklist: string): string[] {
  return checklist
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== '');
}

/**
 * Kin (pet) detail view, the screen `auntieos-kin-detail-2026-05-27.html`
 * draws: a hero band naming the pet, then two columns of panels in the mock's
 * own order. Left: Care checklist, Medical, Auntie's notes. Right: The 411, the
 * pet's KinTales, Upcoming KinCare. Every panel renders, with a quiet empty
 * line when there is nothing on file, so the page has the same shape for every
 * pet.
 *
 * Reads the FULL `kin/{id}` doc via `getKin` (a one-shot getDoc; the list
 * stream carries list fields only), the pet's 411 via `getKin411` (admin-only,
 * which this screen is), and the household's KinTale and session feeds narrowed
 * to this pet (`KinfolkProfileFeeds`).
 *
 * Rulings this screen carries: tags are pills next to the name (#686); no
 * subtitle under the name (#688); a REACTIVE pet gets a warning pill under the
 * identity block rather than a page banner (#690); there is no "New KinTale"
 * action, since a KinTale is only ever started from a KinCare (#676).
 */
export function KinView({
  kinId,
  kinName: rowName,
  household,
  openedFrom,
  onBack,
  editing: routedEditing,
  onEditingChange,
}: KinViewProps) {
  const [kin, setKin] = useState<Async<KinDetail>>({ status: 'loading' });
  // #1893: a reload arrives before the Directory's row does, so the doc names the Kin.
  const kinName = rowName || (kin.status === 'ready' ? kin.data.name : '');
  // #2007: the tab names the Kin, never the id the heading falls back to.
  useRecordTitle(kinName || null);
  // The pet's 411, read alongside the doc rather than joined into it: a 411 that
  // fails to load must say so on its own panel while the rest of the page
  // stands, and `null` is the ordinary case for a pet nobody has written up.
  const [the411, setThe411] = useState<Async<Kin411 | null>>({ status: 'loading' });
  // #2538: this Kin's MyTribe card id, so its visits and KinTales stored under
  // that id are listed here too. Blank until read, and on a failed read.
  const [cardId, setCardId] = useState('');
  useEffect(() => {
    let live = true;
    setCardId('');
    getKinCardId(kinId).then(
      (id) => {
        if (live) setCardId(id);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [kinId]);
  // The editor is a sub-view of this detail screen: Edit swaps to KinEdit, and a
  // save/archive returns here + reloads so the fresh doc renders.
  const [localEditing, setLocalEditing] = useState(false);
  const editing = routedEditing ?? localEditing;
  const setEditing = (next: boolean) => (onEditingChange ? onEditingChange(next) : setLocalEditing(next));
  // The tag editor (ProfileTagsSection) stays the same component, just no
  // longer permanently on screen as its own panel: the pills next to the name
  // are the default view, and this toggle is the smaller of the two ways to
  // keep editing reachable (the alternative, moving tag editing into KinEdit,
  // would break the kinfolk profile's own rule that tags are edited on the
  // profile screen, never the edit form; see KinfolkEdit.tsx's note on the
  // same point).
  const [tagsOpen, setTagsOpen] = useState(false);
  // #1271: a tag add or remove is a write the server has not acknowledged yet.
  // Done used to close the panel at once, the screen could then be left and
  // the page reloaded with the write still in flight, and a removal that never
  // reached the server came back as a pill. Done is held as "Saving…" until the
  // save settles, and a failure stays on screen in the panel's own banner.
  const [tagsSaving, setTagsSaving] = useState(false);
  // The pills are the loaded doc's. A save the server accepted repaints them,
  // so closing the editor shows the list that was saved, not the one first read.
  const applySavedTags = useCallback((saved: string[]) => {
    setKin((prev) => (prev.status === 'ready' ? { status: 'ready', data: { ...prev.data, tags: saved } } : prev));
    setVocabRead((n) => n + 1);
  }, []);
  // #2015: the pills under the name say what each tag is, the way the Tags
  // panel's chips do: the tag's icon and colour from the pet tag list, so an
  // allergy reads as an allergy and not as a food the Kin eats. Read again
  // after a save, which may have added a tag to the list. A list that will not
  // load leaves the plain pills, never no pills.
  const [petTagVocab, setPetTagVocab] = useState<TagDef[] | null>(null);
  const [vocabRead, setVocabRead] = useState(0);
  useEffect(() => {
    let live = true;
    currentSessionSeat()
      .then((seat) => getWorkSettingsFor(seat))
      .then((settings) => {
        if (live) setPetTagVocab(settings.petTags);
      })
      .catch(() => {
        if (live) setPetTagVocab(null);
      });
    return () => {
      live = false;
    };
  }, [vocabRead]);

  const load = useCallback(() => {
    let live = true;
    setKin({ status: 'loading' });
    setThe411({ status: 'loading' });
    void (async () => {
      try {
        const data = await getKin(kinId);
        if (live) setKin({ status: 'ready', data });
      } catch (err) {
        if (live) {
          setKin({
            status: 'error',
            message: `Could not load: ${err instanceof Error ? err.message : 'Load failed'}`,
            retry: load,
          });
        }
      }
    })();
    void (async () => {
      try {
        const data = await getKin411(kinId);
        if (live) setThe411({ status: 'ready', data });
      } catch (err) {
        if (live) {
          setThe411({
            status: 'error',
            message: err instanceof Error ? err.message : 'Load failed',
          });
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [kinId]);

  useEffect(() => load(), [load]);

  // #2012: the page scrolls, not a pane, so a Kin opened from a list scrolled
  // down, or this page coming back from the foot of Edit kin (Save changes,
  // Archive, Restore), kept that scroll and opened on the lower panels with the
  // name, household and Back out of view. Each opening starts at the top.
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0 });
  }, [kinId, editing]);

  // #1893: an edit form reloaded cold waits for the name, so its title is never an id.
  if (editing && kinName === '' && kin.status === 'loading') {
    return <LoadingRow label="Loading Kin…" />;
  }

  if (editing) {
    return (
      <KinEdit
        kinId={kinId}
        kinName={kinName}
        onDone={() => {
          setEditing(false);
          load();
        }}
        onCancel={() => setEditing(false)}
        // #2016: a photo saved on the form shows here, even after Cancel.
        onPhotoChanged={(photoUrl) =>
          setKin((prev) =>
            prev.status === 'ready' ? { status: 'ready', data: { ...prev.data, profilePictureUrl: photoUrl } } : prev,
          )
        }
      />
    );
  }

  // `auntieos-kin-detail-2026-05-27.html`: Directory / Lorna Wren / Biscuit.
  // WHICH STEP IS A LINK DEPENDS ON WHERE THIS VIEW OPENED, because a `<Link>`
  // to the address you are already standing on is a step that does nothing when
  // clicked (see `Crumb` in DenScreenKit). From the Kin tab the URL is
  // `/directory`, so the household profile is elsewhere and is the anchor;
  // from a household profile the URL is already `/directory/{id}`, so it is the
  // Directory that is elsewhere and the household step closes back down to the
  // profile underneath. The hero's "belongs to" line follows the same rule.
  const openedFromProfile = openedFrom === 'profile';
  const householdCrumb: Crumb[] = household
    ? [
        openedFromProfile
          ? { label: household.name, onSelect: onBack }
          : {
              label: household.name,
              link: linkOptions({
                to: '/directory/$kinfolkId',
                params: { kinfolkId: household.id },
              }),
            },
      ]
    : [];
  // Closing lands on the opener, so the button says the opener. "Back to
  // Directory" from inside a household was the complaint in #689: it named a
  // screen the click does not go to.
  const backLabel = openedFromProfile
    ? `Back to ${household ? household.name : 'the household'}`
    : 'Back to Directory';

  const loaded = kin.status === 'ready' ? kin.data : null;
  const heroLine = loaded !== null ? kinHeroLine(loaded) : '';

  // The mock's hero past the name: the photo, the "belongs to" line and the
  // tag row. They are the kit band's own slots since #780 (`leading`,
  // `children`, `badges`), which is why this screen no longer lays an
  // identity strip out under the band. Every one of them is the loaded doc's,
  // so each is `false` while the read is in flight and the band draws no
  // wrapper for it; the name, the trail and the actions stand without them.
  const loadedId = loaded !== null && loaded._id !== '' ? loaded._id : kinId;
  const homeId =
    loaded !== null && loaded.kinfolkId.trim() !== '' ? loaded.kinfolkId : (household?.id ?? '');
  const ownerLabel = household ? household.name : 'the household';
  const loadedStatus = loaded !== null ? loaded.status.trim().toLowerCase() : '';

  return (
    <div className="screen">
      <DenScreenHeading
        crumbs={[
          openedFromProfile
            ? { label: 'Directory', link: linkOptions({ to: '/directory' }) }
            : { label: 'Directory', onSelect: onBack },
          ...householdCrumb,
          { label: kinName || 'Kin' },
        ]}
        title={kinName || 'Kin'}
        {...(heroLine !== '' ? { detail: heroLine } : {})}
        leading={
          loaded !== null && (
            <Avatar
              label={loaded.name}
              imageUrl={loaded.profilePictureUrl}
              initials={initialsOf(loaded.name)}
              size={120}
              gradientSeed={loadedId}
            />
          )
        }
        badges={
          loaded !== null && (
            <>
              {/* The mock draws no status on a pet, because the pet it draws
                  is active. One that is not must still say so. */}
              {loadedStatus !== '' && loadedStatus !== 'active' && (
                <StatusPill label={loadedStatus} tone="neutral" />
              )}
              {loaded.tags.map((tag) =>
                petTagVocab !== null ? (
                  <TagChip key={tag} name={tag} vocab={petTagVocab} />
                ) : (
                  <StatusPill key={tag} label={tag} tone="muted" />
                ),
              )}
              <button
                type="button"
                className="kview__tags-edit"
                disabled={tagsSaving}
                aria-busy={tagsSaving}
                onClick={() => setTagsOpen((open) => !open)}
              >
                {tagsSaving ? 'Saving…' : tagsOpen ? 'Done' : 'Edit tags'}
              </button>
            </>
          )
        }
        trailing={
          <>
            <GhostButton label="Edit Kin" onClick={() => setEditing(true)} />
            <GhostButton label={backLabel} onClick={onBack} />
          </>
        }
      >
        {loaded !== null && homeId !== '' && (
          <p className="kview__owner">
            belongs to{' '}
            {openedFromProfile ? (
              <button type="button" className="kview__owner-step" onClick={onBack}>
                {ownerLabel}
              </button>
            ) : (
              <Link to="/directory/$kinfolkId" params={{ kinfolkId: homeId }} className="kview__owner-step">
                {ownerLabel}
              </Link>
            )}
          </p>
        )}
      </DenScreenHeading>

      <AsyncRegion
        state={kin}
        what="kin"
        isEmpty={() => false}
        loading={<LoadingRow label="Loading kin…" className="kview__hint" />}
        empty={<EmptyHint>Nothing to show.</EmptyHint>}
      >
        {(k) => {
          const petId = k._id !== '' ? k._id : kinId;
          const lines = checklistLines(k.checklist);
          const scope = { kinId: petId, kinName: k.name, cardId };
          const hasCare = any(
            k.staysAs,
            k.routine,
            k.trainingCommands,
            k.feedingBrand,
            k.feedingInstructions,
            k.walkingInstructions,
            k.sitterNotes,
          );
          return (
            <>
              {/* #690: a marker under the hero band, not a page banner and not
                  a pill in the band's tag row. The operator asked for it under
                  the box rather than among the tags, and the ruling outranks
                  the mock's `.tag.alert`, so it stays out of `badges`. */}
              {k.reactive && (
                <div className="kview__flags">
                  <StatusPill label="Reactive: handle with care" tone="warning" />
                </div>
              )}

              {/* #1408: the household asked to remove this Kin. Near the top,
                  because it is waiting on an answer; an answer reloads the
                  profile so an archive shows as the archived status. */}
              <KinRemovalRequestBand flatKinId={petId} onResolved={() => load()} />

              {tagsOpen && (
                <ProfileTagsSection
                  scope="pet"
                  initialTags={k.tags}
                  onSaveTags={(next) =>
                    updateKinTags(petId, next, { kinName: k.name, kinfolkId: k.kinfolkId, previous: k.tags })
                  }
                  onSavingChange={setTagsSaving}
                  onSaved={applySavedTags}
                />
              )}

              <div className="kview__cols">
                <div className="kview__col">
                  {/* The mock's checklist is the per-visit ChecklistItem template.
                      The pet doc holds the admin's own care instructions (stays
                      as, routine, training, food) and a legacy free-text
                      checklist that is read-only on both platforms, and those
                      are what a visit needs to know, so they live here. */}
                  <DenPanel title="Care checklist" meta="per visit" className="d1">
                    {hasCare && (
                      <dl className="kview__fields">
                        <Field label="Stays as" value={k.staysAs} />
                        <Field label="Routine" value={k.routine} />
                        <Field label="Training / commands" value={k.trainingCommands} />
                        <Field label="Food / brand" value={k.feedingBrand} />
                        <Field label="Feeding instructions" value={k.feedingInstructions} />
                        <Field label="Walking instructions" value={k.walkingInstructions} />
                        <Field label="Notes for the Auntie" value={k.sitterNotes} />
                      </dl>
                    )}
                    {lines.length > 0 && (
                      <ul className="kview__checklist">
                        {lines.map((line, i) => (
                          <li key={`${i}-${line}`} className="kview__ck">
                            {line}
                          </li>
                        ))}
                      </ul>
                    )}
                    {!hasCare && lines.length === 0 && (
                      <EmptyHint>No care notes for {k.name} yet.</EmptyHint>
                    )}
                  </DenPanel>

                  <KinMedicalPanel k={k} />
                  {/* Props one per line on purpose: the apostrophe in the title
                      throws off the class scan in styles/tokenUsage.test.ts
                      when it shares a line with `className`. */}
                  <DenPanel
                    title="Auntie's notes"
                    className="d3"
                  >
                    {k.officeNotes.trim() !== '' ? (
                      <p className="kview__notebox">{k.officeNotes}</p>
                    ) : (
                      <EmptyHint>No notes yet.</EmptyHint>
                    )}
                  </DenPanel>
                </div>

                <div className="kview__col">
                  <DenPanel title="The 411" meta="auto-generated" className="d4">
                    <AsyncRegion
                      state={the411}
                      what={`${k.name}'s 411`}
                      isEmpty={(f) =>
                        f === null ||
                        !any(
                          f.tldr,
                          f.personality,
                          f.quirksAndPreferences,
                          f.dietaryDetails,
                          f.medicalNotes,
                        )
                      }
                      empty={<EmptyHint>No 411 for {k.name} yet.</EmptyHint>}
                    >
                      {(f) =>
                        f === null ? null : (
                          <dl className="kview__rows">
                            <Answer q="In short" a={f.tldr} />
                            <Answer q="Personality" a={f.personality} />
                            <Answer q="Quirks and preferences" a={f.quirksAndPreferences} />
                            <Answer q="Diet" a={f.dietaryDetails} />
                            <Answer q="Medical notes" a={f.medicalNotes} />
                          </dl>
                        )
                      }
                    </AsyncRegion>
                  </DenPanel>

                  {homeId !== '' ? (
                    <>
                      {/* #1822: owner only; draws nothing when every upcoming visit has this Kin. */}
                      <AddKinToUpcomingVisits kinfolkId={homeId} kinId={petId} kinName={k.name} />
                      <RecentKinTalesPanel kinfolkId={homeId} kin={scope} />
                      <UpcomingVisitsPanel kinfolkId={homeId} kin={scope} />
                    </>
                  ) : (
                    // A pet with no household on file has no feed to narrow:
                    // KinTales and visits are booked against a household. Said,
                    // rather than two panels quietly reading as "none".
                    <DenPanel title={`${k.name}'s KinTales`}>
                      <EmptyHint>
                        No household on file for {k.name}, so no KinTales or visits can be
                        matched.
                      </EmptyHint>
                    </DenPanel>
                  )}
                </div>
              </div>
            </>
          );
        }}
      </AsyncRegion>
    </div>
  );
}
/**
 * The Medical panel. #1908: Medications / health notes is the one field the
 * household sees as Medications; allergies and emergency notes are the
 * household's care block, shown here too. The vet is the one the Kin goes to
 * (kin-vet ruling): its own, else the household's, resolved through the shared
 * clinic list. The old free-text vet note shows only when no clinic does.
 */
function KinMedicalPanel({ k }: { k: KinDetail }) {
  const household = useHouseholdVetRecord(k.kinfolkId);
  const clinics = useVetClinics();
  const resolved =
    household.status === 'ready' && clinics.status === 'ready'
      ? resolveKinVet(k.ownVetClinicId, household.data, clinics.data)
      : null;
  const vetValue =
    resolved !== null && showsVet(resolved.vet)
      ? `${vetLine(resolved.vet)}${resolved.fromHousehold ? " (the household's vet)" : ''}`
      : '';
  const legacyNote = resolved !== null && vetValue === '' ? k.vetInfo : '';
  const vetLoading = household.status === 'loading' || clinics.status === 'loading';
  // A vet that cannot be read is said, never left to look like "no vet".
  const vetShown =
    household.status === 'error' || clinics.status === 'error' ? 'Could not load the vet. Reload to try again.' : vetValue;
  return (
    <DenPanel title="Medical" meta={`${k.name} only`} className="d2">
      {any(k.vaccinations, k.medicationHealthNotes, k.allergies, k.emergencyNotes, vetShown, legacyNote) || vetLoading ? (
        <dl className="kview__fields">
          <Field label="Vaccinations" value={k.vaccinations} />
          <Field label="Medications / health notes" value={k.medicationHealthNotes} />
          <Field label="Allergies" value={k.allergies} />
          <Field label="Emergency notes" value={k.emergencyNotes} />
          {vetLoading ? <LoadingRow label="Loading the vet…" className="kview__hint" /> : <Field label="Vet" value={vetShown} />}
          <Field label="Vet notes on file" value={legacyNote} />
        </dl>
      ) : (
        <EmptyHint>No medical notes for {k.name} yet.</EmptyHint>
      )}
    </DenPanel>
  );
}
