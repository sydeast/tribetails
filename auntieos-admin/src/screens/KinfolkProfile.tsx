import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, linkOptions, useRouteContext } from '@tanstack/react-router';
import { getKinfolkProfile, type KinfolkProfile as Profile } from '../api/kinfolkProfile';
import {
  ARCHIVED_ACTION_REASON,
  kinfolkDisplayName,
  initialsOf,
  isKinArchived,
  isKinfolkArchived,
  isKinInCare,
  kinCountLabel,
  type Kin,
} from '../api/directory';
import { getKin411 } from '../api/recipientContext';
import { isAuntieAccess } from '../lib/access';
import { type Async } from '../lib/async';
import { str } from '../lib/coerce';
import { directionsHref } from '../lib/directions';
import { profileJoinDate } from '../lib/joinDate';
import { tenureLabel } from '../lib/kinfolkProfileFeeds';
import { useHistoryBack } from '../lib/useHistoryBack';
import { useRecordTitle } from '../lib/pageTitle';
import { DenPanel, DenScreenHeading, EmptyHint, StatusPill } from '../components/DenScreenKit';
import { LoadingRow } from '../components/LoadingRow';
import { AsyncRegion } from '../components/AsyncRegion';
import { HouseholdVetPanels } from '../components/HouseholdVetPanels';
import { AuntieNotesPanel } from '../components/AuntieNotesPanel';
import { AccountCreditPanel } from '../components/AccountCreditPanel';
import {
  RecentKinTalesPanel,
  UpcomingVisitsPanel,
  HouseholdInvoicesPanel,
} from '../components/KinfolkProfileFeeds';
import { Avatar } from '../components/Avatar';
import { GhostButton } from '../components/Buttons';
import { BackButton } from '../components/BackButton';
import { PortalInviteButton } from '../components/PortalInviteButton';
import { MaskedValue } from '../components/MaskedValue';
import { NoEmergencyContactFlag } from '../components/NoEmergencyContactFlag';
import { EMERGENCY_CONTACTS_MAX, EMERGENCY_CONTACTS_OVER_LIMIT } from '../api/emergencyContacts';
import '../components/EmergencyContactsEditor.css';
import { KinfolkEdit } from './KinfolkEdit';
import type { DuplicateAddKinfolk } from '../lib/pendingAddKinfolk';
import { HouseholdData } from './HouseholdData';
import './KinfolkProfile.css';
import { Banner } from '../components/Banner';
import { formatDay } from '../lib/time';
import { formatPhone } from '../lib/phone';
import { TagChip } from '../components/TagChip';
import type { TagDef } from '../lib/tags/model';
import { getWorkSettingsFor } from '../api/workSettings';
import { currentSessionSeat } from '../lib/sessionSeat';

interface KinfolkProfileProps {
  kinfolkId: string;
  /** From the Directory row, so the header names the household before the doc loads. */
  kinfolkName: string;
  /** The household's active kin, already streamed by the Directory (no second read). */
  kin: Kin[];
  /**
   * True while that stream is still in flight.
   *
   * `kin` is `[]` both when the household has no pets and when the Directory has
   * not read them yet, and the two must not render the same: "No kin on file"
   * and a "0 kin" count are CLAIMS, and this app does not make a claim out of a
   * read that has not landed (the `StatCard` rule).
   */
  kinPending?: boolean;
  /**
   * Where Back goes on a COLD arrival only (#689). This screen is its own route
   * (`/directory/{kinfolkId}`), so an operator who walked here has an entry
   * behind them and Back returns to that instead, whatever it was. This runs
   * when there is none, which is why the Directory is still right for it.
   */
  onBack: () => void;
  /**
   * Open one kin's own detail view. The mock draws every kin row as a chevroned,
   * clickable row, and the Directory already owns a `KinView` swap for exactly
   * that; without a handler the rows render as plain rows rather than as buttons
   * that would do nothing.
   */
  onOpenKin?: (kin: Kin) => void;
  /**
   * #907 review item 1(b): what the operator typed into an Add the server
   * answered with `duplicateOf` for this household. The profile then opens
   * straight on its editor, which fills in the differing fields as unsaved changes.
   */
  duplicateAdd?: DuplicateAddKinfolk | null;
  /** The editor has filled the typing in, so the caller can let it go. */
  onDuplicateAddApplied?: (() => void) | undefined;
  /**
   * #1003: opened from the `invoice.payment.unapplied` notice. The Account
   * credit panel then shows "Payments needing a decision" even when empty, and
   * opens `unappliedPaymentId`'s Decide dialog if it is still waiting.
   */
  openUnappliedPayments?: boolean;
  unappliedPaymentId?: string;
  /**
   * The sub-view the URL names (#1594), `?view=household` or `?view=edit` on
   * `/directory/$kinfolkId`. With `onViewChange`, the profile reports every
   * switch so the route can write it, and a reload or a Back press lands on the
   * view the operator was on. Without it the sub-view is plain local state.
   */
  view?: ProfileSubView;
  onViewChange?: (view: ProfileView) => void;
}

/** The sub-views the URL can name. The profile itself is the absent value. */
export type ProfileSubView = 'edit' | 'household';

/**
 * One label/value line; renders nothing when the value is blank (never "undefined").
 * `secret` routes the value through MaskedValue, so an access code is hidden until
 * the operator asks for it; the label doubles as the toggle's spoken field name.
 * `directions` renders the value as a link that opens it in Google Maps for
 * turn-by-turn directions (issue #685), the same way Call and Text in the hero
 * are real `tel:`/`sms:` anchors rather than plain text.
 */
function Fact({
  label,
  value,
  mono,
  secret,
  directions,
  testId,
}: {
  label: string;
  value: string;
  mono?: boolean;
  secret?: boolean;
  directions?: boolean;
  testId?: string;
}) {
  if (value.trim() === '') return null;
  return (
    <div className="kprofile__fact">
      <dt className="kprofile__fact-label">{label}</dt>
      <dd
        className={mono ? 'kprofile__fact-value kprofile__fact-value--mono' : 'kprofile__fact-value'}
        {...(testId !== undefined ? { 'data-testid': testId } : {})}
      >
        {directions === true ? (
          <a href={directionsHref(value)} target="_blank" rel="noopener">
            {value}
          </a>
        ) : secret === true ? (
          <MaskedValue value={value} field={label.toLowerCase()} />
        ) : (
          value
        )}
      </dd>
    </div>
  );
}

/** True when a section has at least one non-blank field. */
function any(...vals: string[]): boolean {
  return vals.some((v) => v.trim() !== '');
}

function firstNonBlank(...values: string[]): string {
  return values.find((v) => v.trim() !== '') ?? '';
}

/**
 * Household profile detail view: the read-only screen Directory's onSelectKinfolk
 * opens (Directory shipped list-only). Reads the FULL `kinfolk/{id}` doc via
 * `getKinfolkProfile` (a one-shot getDoc; the list stream only carries list
 * fields). The household's kin come from the Directory's own KIN_QUERY stream,
 * passed in, so this opens with no second read.
 *
 * LAID OUT AS AN OPERATOR WALK REORDERED IT (walk `admin-2026-09-10`, issues
 * #678/#682, superseding the mock's original left/right split): a breadcrumb
 * trail, a hero carrying the household's identity and the actions that act on
 * it, then two columns. The LEFT column is the household's own facts (Contact,
 * the access panel, Emergency Contacts, the vet panels, Auntie's notes). The RIGHT
 * column is who they have and what has happened or is coming: Kin, Upcoming
 * KinCare, Recent KinTales, Invoices, in that order. Below the mock's own
 * 860px breakpoint the two columns become one, which is also what the Android
 * profile is.
 *
 * WHERE THIS DELIBERATELY CARRIES MORE THAN THE MOCK: the mock's own header says
 * its content is illustrative placeholder, so its five-row "Household" panel is a
 * sketch of a facts panel, not a list of the only five facts a household has. The
 * fielded sections (Contact / the access panel / Emergency Contacts) stay, because every
 * field in them is persisted and an Auntie standing on a doorstep needs the gate
 * code. Same for the controls the mock does not draw (Edit, Household data,
 * Members and invites, the masked secrets, the vet panels): each is a standing
 * ruling or a route decision made after this mock was drawn. Household tags
 * moved the other way (#681): they now show as read-only pills in the hero,
 * and the tag editor itself lives on the Edit form rather than on this
 * read-only screen.
 *
 * Sub-views this profile can swap in: Directory owns the Directory/profile
 * switch the same way, so the editor and the household record stay local state
 * rather than routes, matching `KinView`'s precedent. The KinTale composer used
 * to be a third one, opened from a hero "New KinTale" primary; #676 removed
 * that entry point (a KinTale is only ever started from a KinCare session, not
 * a bare household), so this profile no longer opens a composer at all.
 */
export type ProfileView = 'profile' | ProfileSubView;

export function KinfolkProfile({
  kinfolkId,
  kinfolkName,
  kin,
  kinPending = false,
  onBack,
  onOpenKin,
  duplicateAdd = null,
  onDuplicateAddApplied,
  openUnappliedPayments = false,
  unappliedPaymentId = '',
  view: urlView,
  onViewChange,
}: KinfolkProfileProps) {
  // #2200 / #2201: an Auntie never sees money, and Invoices sends her Home, so
  // the household's Invoices card (every row a link into Invoices) is not
  // drawn for her and its read is never opened. Read off the access the admin
  // layout already resolved, so it is known on the first paint.
  const { access } = useRouteContext({ from: '/admin' });
  const isAuntie = isAuntieAccess(access);
  const urlDriven = onViewChange !== undefined;
  const [view, setLocalView] = useState<ProfileView>(() =>
    duplicateAdd !== null ? 'edit' : urlDriven && urlView !== undefined ? urlView : 'profile',
  );
  // The last view this profile wrote to (or read from) the URL, so a change
  // that came FROM here is not read back as a navigation.
  const lastUrlView = useRef<ProfileSubView | undefined>(urlView);
  const setView = useCallback(
    (next: ProfileView) => {
      setLocalView(next);
      if (onViewChange === undefined) return;
      lastUrlView.current = next === 'profile' ? undefined : next;
      onViewChange(next);
    },
    [onViewChange],
  );
  // #2274: the household tag vocabulary, so a tag in the hero carries its icon
  // and colour as the Tags panel chip does (the Kin page's #2015). A list that
  // will not load leaves the plain pills, never no pills.
  const [householdTagVocab, setHouseholdTagVocab] = useState<TagDef[] | null>(null);
  useEffect(() => {
    let live = true;
    currentSessionSeat()
      .then((seat) => getWorkSettingsFor(seat))
      .then((settings) => {
        if (live) setHouseholdTagVocab(settings.householdTags);
      })
      .catch(() => {
        if (live) setHouseholdTagVocab(null);
      });
    return () => {
      live = false;
    };
  }, [kinfolkId]);
  // The URL moved under the profile (Back, Forward, a pasted link): follow it.
  useEffect(() => {
    if (!urlDriven || lastUrlView.current === urlView) return;
    lastUrlView.current = urlView;
    setLocalView(urlView ?? 'profile');
  }, [urlDriven, urlView]);
  // #2676: the page scrolls, not a pane (as on the Kin page, #2012), so a
  // household opened from a Directory list scrolled down, or this screen
  // swapping to or from Edit, kept that scroll and opened with the name and
  // Back out of view. Each opening starts at the top. The "Unapplied payments"
  // jump from a notice still lands: it scrolls itself into view once its list
  // has loaded, after this.
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0 });
  }, [kinfolkId, view]);
  // #907 review item 1(b): held here and let go once the editor has used it, so
  // Cancel then Edit never lays the dropped typing over the form a second time.
  const [pendingDuplicate, setPendingDuplicate] = useState<DuplicateAddKinfolk | null>(duplicateAdd);
  const [profile, setProfile] = useState<Async<Profile>>({ status: 'loading' });

  const load = useCallback(() => {
    let live = true;
    setProfile({ status: 'loading' });
    void (async () => {
      try {
        const data = await getKinfolkProfile(kinfolkId);
        if (live) setProfile({ status: 'ready', data });
      } catch (err) {
        if (live) {
          setProfile({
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
  }, [kinfolkId]);

  useEffect(() => load(), [load]);

  // The mock's kin rows carry a line of personality ("loves sticks, hates the
  // mailman"). No field on the flat `kin` doc holds that: it lives in the pet's
  // 411, which is ADMIN-ONLY and therefore readable on this screen and on no
  // kinfolk-facing surface. One point read per kin, exactly as the Android
  // profile already does, and a read that fails is SAID rather than dropped.
  const [kinNotes, setKinNotes] = useState<Record<string, string>>({});
  const [kinNotesFailed, setKinNotesFailed] = useState(false);
  // Keyed by the ids, not the array: `kin` is a fresh array on every Directory
  // render, and depending on it directly would re-read the 411s forever.
  const kinKey = kin.map((k) => k._id).join(',');
  useEffect(() => {
    let live = true;
    setKinNotes({});
    setKinNotesFailed(false);
    const ids = kinKey === '' ? [] : kinKey.split(',');
    void (async () => {
      const results = await Promise.all(
        ids.map(async (id) => {
          try {
            const f = await getKin411(id);
            const note = f === null ? '' : firstNonBlank(f.tldr, f.personality, f.quirksAndPreferences);
            return [id, note] as const;
          } catch {
            return [id, null] as const;
          }
        }),
      );
      if (!live) return;
      const next: Record<string, string> = {};
      let failed = false;
      for (const [id, note] of results) {
        if (note === null) failed = true;
        else if (note !== '') next[id] = note;
      }
      setKinNotes(next);
      setKinNotesFailed(failed);
    })();
    return () => {
      live = false;
    };
  }, [kinKey]);

  // #2007: the tab names the household. The name the hero shows, never the
  // id it falls back to; the edit and household sub-views keep it too.
  useRecordTitle(profile.status === 'ready' ? kinfolkDisplayName(profile.data) : kinfolkName || null);

  // #689. Above the sub-view returns because a hook cannot sit behind one.
  const back = useHistoryBack({ fallbackLabel: 'Directory', onFallback: onBack });

  if (view === 'edit') {
    return (
      <KinfolkEdit
        kinfolkId={kinfolkId}
        kinfolkName={kinfolkName}
        duplicateAdd={pendingDuplicate}
        onDuplicateAddApplied={() => {
          setPendingDuplicate(null);
          onDuplicateAddApplied?.();
        }}
        onDone={() => {
          setView('profile');
          // Re-read so the profile shows what was just saved, not the values it
          // loaded before the edit.
          load();
        }}
        onCancel={() => {
          setView('profile');
          // The Edit form's tag panel saves each add/remove the moment it
          // happens (ProfileTagsSection's own optimistic save), not on this
          // screen's Save button. Cancelling out still leaves those tag writes
          // in place, so this re-reads too: otherwise the hero's tag pills would
          // keep showing what was loaded before the edit, not what is now
          // actually on the household.
          load();
        }}
      />
    );
  }
  if (view === 'household') {
    return (
      <HouseholdData
        kinfolkId={kinfolkId}
        kinfolkName={kinfolkName}
        isAuntie={isAuntie}
        onBack={() => setView('profile')}
        // The trail's Kinfolk step is this profile's own Back: the list's
        // kinfolk tab.
        onKinfolkList={onBack}
      />
    );
  }
  // B1, members and invites, used to be a fourth sub-view here. It is now
  // reached only through its own route (`/household-members/{kinfolkId}`), so
  // there is exactly one way to open it and the URL always says it is open.

  const loaded = profile.status === 'ready' ? profile.data : null;
  const heroName = loaded !== null ? kinfolkDisplayName(loaded) : kinfolkName || kinfolkId;
  const phone = loaded !== null ? loaded.phoneNumber.trim() : '';
  const archived = loaded !== null && isKinfolkArchived(loaded);
  // #1602: one shape for every household. Only a readable day from 2025
  // through today is formatted and earns the tenure badge.
  const join = loaded !== null ? profileJoinDate(loaded.joinDate) : ({ kind: 'none' } as const);
  const tenure = loaded !== null && join.kind === 'joined' ? tenureLabel(loaded.joinDate, new Date()) : null;

  return (
    <div className="screen">
      {/*
        The mock's hero, and the reason the old "Household" panel is gone: this
        screen used to print the household's name in the page heading and then
        print it again, with the avatar, in the first panel below it. One
        identity block now: avatar, name, where they stand in the relationship,
        and the actions that act on them.

        It sits OUTSIDE the AsyncRegion on purpose. The Directory hands the name
        down, so the hero can name the household before the doc lands, and Back
        stays reachable while the read is in flight or failing.

        It IS the kit's `DenScreenHeading` (#780): the band, the trail, the
        title, and since #780 the avatar (`leading`), the joined line
        (`detail`) and the row of pills (`badges`) are all the band's own
        slots, so this screen composes nothing of its own around it. The trail
        rides inside the band, where the kin detail's already does.

        Directory is a real anchor: this profile only ever mounts under
        `/directory/{id}`, so `/directory` is somewhere else and the step can be
        middle-clicked and copied like any link. "Kinfolk" is the LIST'S OWN
        kinfolk tab, a sibling view rather than a second route, so it is the
        button `DenBreadcrumbs` renders for exactly that case. The mock's trail
        is these three steps.
      */}
      <DenScreenHeading
        className="kprofile__hero"
        crumbs={[
          { label: 'Directory', link: linkOptions({ to: '/directory' }) },
          { label: 'Kinfolk', onSelect: onBack },
          { label: heroName },
        ]}
        title={heroName}
        /*
          Read in the operator's locale, not in storage's. A legacy value
          `formatJoinDate` cannot read prints exactly as stored, which is
          honest, and is why this never renders "Invalid Date".
        */
        {...(join.kind !== 'none' ? { detail: join.label } : {})}
        leading={
          <Avatar
            label={heroName}
            {...(loaded !== null ? { imageUrl: loaded.profilePictureUrl } : {})}
            initials={initialsOf(heroName)}
            size={84}
            shape="rounded"
            gradientSeed={kinfolkId}
          />
        }
        /* The mock's `.tags` row, every entry the kit's status pill: the
           mock's `.tag` IS that capsule (teal, mono, uppercase, a hairline
           of its own hue), and `.tag.loyal` is the same capsule in purple.
           Teal is the mock's colour for a household in good standing, so it
           is reserved for an active status; any other status word wears
           the neutral tone rather than a colour the mock never drew. */
        badges={
          loaded !== null && (
            <>
              <StatusPill
                label={loaded.status.trim() === '' ? 'no status' : loaded.status.toLowerCase()}
                tone={loaded.status.trim().toLowerCase() === 'active' ? 'teal' : 'neutral'}
              />
              {/* Tenure, from the join date. Absent when the stored date is one
                  nobody can read, rather than a fabricated "0 months". */}
              {tenure !== null && <StatusPill label={tenure} tone="purple" />}
              {/* Household tags, read-only pills next to the name and status
                  (#681). The mock's hero draws its `.tags` row this way; editing
                  them is a Kinfolk edit rather than a hero action, so it lives on
                  the Edit form (`KinfolkEdit`'s own Tags panel), not here. */}
              {loaded.tags.map((tag) =>
                householdTagVocab !== null ? (
                  <TagChip key={tag} name={tag} vocab={householdTagVocab} />
                ) : (
                  <StatusPill key={tag} label={tag} tone="teal" />
                ),
              )}
            </>
          )
        }
        trailing={
          <div className="kinfolk-profile__actions">
            {/* Call and Text: `tel:` and `sms:` anchors, the same two quick actions
                the Android profile has had in its QuickContactBar. Rendered only
                once a real number has been read. */}
            {/* #1957 (ruling 2026-12-01): an archived household keeps Call and
                Text in place but off, with the reason beside them. A disabled
                anchor still dials, so they become disabled buttons. */}
            {/* #2901: Call and Text hold their place from the first paint. They
                were absent until the record landed, which moved the row on a
                phone-width header, and the archived reason sat in the row and
                pushed the buttons after it. The reason now hangs under them. */}
            <span className="kinfolk-profile__contact">
              {phone !== '' && !archived ? (
                <>
                  <a href={`tel:${phone}`} className="auntie-btn auntie-btn--ghost">
                    <span className="auntie-btn__label">Call</span>
                  </a>
                  <a href={`sms:${phone}`} className="auntie-btn auntie-btn--ghost">
                    <span className="auntie-btn__label">Text</span>
                  </a>
                </>
              ) : (
                <>
                  {/* A real disabled <button>: with no onClick the kit draws a static span. */}
                  <GhostButton label="Call" onClick={() => undefined} disabled />
                  <GhostButton label="Text" onClick={() => undefined} disabled />
                </>
              )}
              {archived && (
                <span
                  className="kinfolk-profile__action-note kinfolk-profile__contact-note"
                  data-testid="contact-archived"
                >
                  {ARCHIVED_ACTION_REASON}
                </span>
              )}
              {/* A record that has landed with no number: off, and says why. */}
              {!archived && loaded !== null && phone === '' && (
                <span
                  className="kinfolk-profile__action-note kinfolk-profile__contact-note"
                  data-testid="contact-no-phone"
                >
                  No phone number on file.
                </span>
              )}
            </span>
            <GhostButton label="Household data" onClick={() => setView('household')} />
            {/* B1 has its own route, so it gets a real anchor rather than a state
                swap: the operator can link it, bookmark it, and open it in a new
                tab, and browser Back returns here. It borrows GhostButton's
                classes so the row still reads as one control group. */}
            <Link
              to="/household-members/$kinfolkId"
              params={{ kinfolkId }}
              className="auntie-btn auntie-btn--ghost"
            >
              <span className="auntie-btn__label">Members and invites</span>
            </Link>
            {/* #1603: the admin's portal invite lives here, on the profile
                (operator ruling: no button on the Invites screen). */}
            {/* An invite grants a person portal access, which is the owner's
                to give: `inviteKinfolkToPortal` refuses an Auntie, so the
                button is not drawn for her. */}
            {/* #2901: drawn, off, while the record is read, so it does not
                arrive between Members and invites and Edit and push them left. */}
            {(loaded !== null || profile.status === 'loading') && !isAuntie && (
              <PortalInviteButton
                kinfolkId={kinfolkId}
                householdName={heroName}
                email={loaded?.email ?? ''}
                archived={archived}
                pending={loaded === null}
              />
            )}
            <GhostButton label="Edit" onClick={() => setView('edit')} />
            <BackButton back={back} fallbackLabel="Directory" />
            {/* The hero used to end with a "New KinTale" primary. Operator ruling
                (#676, walk admin-2026-09-10): a KinTale is only ever started from
                a KinCare session, so a standalone entry point on the household
                profile is gone. The KinTales list screen keeps its own "New
                KinTale" button under the same ruling; that button is unaffected
                by this change. */}
          </div>
        }
      />

      {/* #1957: an archived household says so, with the reason the Archive
          dialog took, above everything else on the profile. */}
      {loaded !== null && archived && (
        <Banner tone="warning" title={archivedTitle(loaded.archivedAt)} className="kprofile__archived">
          {archivedReasonLine(loaded.archivedReason)}
        </Banner>
      )}
      <div className="kprofile__cols">
        <div className="kprofile__col">
          <AsyncRegion
            state={profile}
            what="household"
            isEmpty={() => false}
            loading={<LoadingRow label="Loading household…" className="kprofile__hint" />}
            empty={<EmptyHint>Nothing to show.</EmptyHint>}
          >
            {(p) => (
              <>
                {/* CONTACT FIRST under the hero (#679, holds once Kin has moved
                    to the right column, #678): the household's own facts, not
                    who lives there. The service address folded in here from its
                    own "Home & access" panel: an address is a way to reach the
                    household same as a phone number is. Gate code, parking,
                    entry notes and Wi-Fi stay in the access panel below, since
                    the issue that asked for this only named the home address.
                    The address itself opens Google Maps directions (#685), the
                    way Call and Text in the hero are real tel:/sms: anchors. */}
                <DenPanel title="Contact">
                  <dl className="kprofile__facts">
                    <Fact label="Phone" value={formatPhone(p.phoneNumber)} mono />
                    <Fact label="Email" value={p.email} />
                    <Fact label="Secondary phone" value={formatPhone(p.secondaryPhone)} mono />
                    <Fact label="Secondary email" value={p.secondaryEmail} />
                    {/* #1602: Preferred contact and Best time to reach are gone
                        from the profile (Fix Backlog 4.8/4.9, punchlist K2).
                        The fields stay on the record; nothing shows them. */}
                    <Fact label="Service address" value={p.serviceAddress} directions />
                    {!any(
                      p.phoneNumber,
                      p.email,
                      p.secondaryPhone,
                      p.secondaryEmail,
                      p.serviceAddress,
                    ) && <EmptyHint>No contact details on file.</EmptyHint>}
                  </dl>
                </DenPanel>

                {/*
                  ALWAYS RENDERED, empty or not (#407): a household with no gate
                  code and no parking note still needs to see this panel as a
                  thing it could fill in, not have it vanish. Only the address
                  moved out, into Contact above (#679); gate code, parking, entry
                  notes and Wi-Fi stay here, because they are about getting into
                  the home once an Auntie has already found it, which the
                  address answers on its own.
                */}
                <DenPanel title="Home & access">
                  <dl className="kprofile__facts">
                    <Fact label="Gate code" value={p.gateCode} mono secret />
                    <Fact label="Parking" value={p.parkingInstructions} />
                    <Fact label="Entry notes" value={p.entryNotes} />
                    {/*
                      The network name and the password are two rows now. They used to
                      be one string ending in "password on file", which hid the value
                      but still announced that a password existed; the row now carries
                      the real thing behind a toggle, and a household with no password
                      simply has no password row.
                    */}
                    <Fact label="Wi-Fi network" value={p.wifiName} />
                    <Fact label="Wi-Fi password" value={p.wifiPassword} mono secret />
                    {!any(p.gateCode, p.parkingInstructions, p.entryNotes, p.wifiName, p.wifiPassword) && (
                      <EmptyHint>No entry details on file.</EmptyHint>
                    )}
                  </dl>
                </DenPanel>

                {/*
                  ALWAYS RENDERED (#829), a household with none still needs the
                  panel: it is where the flag saying so lives, not a gap in the
                  layout. `p.emergencyContacts` is array-first with the old flat
                  triple as a fallback (`emergencyContactsOf`), so a legacy
                  household's single contact still shows here.
                */}
                <DenPanel title="Emergency Contacts">
                  {p.emergencyContacts.length === 0 ? (
                    <NoEmergencyContactFlag />
                  ) : (
                    <>
                    {/* 2026-09-27 Q2: one per household. Two on file from the
                        earlier rule both show, with the notice, until one is
                        removed on Edit. */}
                    {p.emergencyContacts.length > EMERGENCY_CONTACTS_MAX && (
                      <p className="ec-editor__notice" role="note">
                        {EMERGENCY_CONTACTS_OVER_LIMIT}
                      </p>
                    )}
                    <ol className="kprofile__ec-list">
                      {p.emergencyContacts.map((c, i) => (
                        <li key={`${c.phone}-${i}`}>
                          <dl className="kprofile__facts">
                            <Fact label="Name" value={c.name} testId="ec-name" />
                            <Fact label="Phone" value={formatPhone(c.phone)} mono />
                            <Fact label="Relationship" value={c.relationship ?? ''} />
                          </dl>
                        </li>
                      ))}
                    </ol>
                    </>
                  )}
                </DenPanel>

                {/* THE VET IS READ, NOT OWNED. Operator ruling 2026-08-01:
                    "vet info lives on household data, it can be seen on the kin
                    profile". These panels used to read `p.vetClinicName` and
                    friends off the kinfolk doc, which is the copy that made the
                    vet authored in two places at once. They now resolve through
                    `household_data`'s clinic id, so what is shown here is the
                    same single record the Household Data screen edits and the
                    vet clinics manager corrects. The clinic address is a
                    directions link too (#685), for the same reason the service
                    address above is one. */}
                <HouseholdVetPanels kinfolkId={kinfolkId} />

                {/* The mock's "Auntie's notes · admin only", last in this
                    column now that household tags moved to the hero (#681).
                    Admin-only, and only ever on an admin surface: see the
                    panel's own note. */}
                {/* The dossier is the owner's alone: the rules refuse an
                    Auntie the read, so the panel drew her a failed load with a
                    Retry that could not work. Not mounted for her, so the read
                    is never started. */}
                {!isAuntie && <AuntieNotesPanel kinfolkId={kinfolkId} />}
              </>
            )}
          </AsyncRegion>
        </div>

        {/* The right column: who they have and what has happened or is coming.
            Kin leads it now that it has moved out of the left column (#678),
            followed by the three feed cards in the order the operator asked
            for (#682). Each card owns its own household-scoped read, so one
            failing does not take the profile down with it. */}
        <div className="kprofile__col">
          <DenPanel
            title="Kin"
            {...(kinPending ? {} : { meta: kinCountLabel(kin) })}
            subtitle="Kin in this household."
          >
            {kinPending ? (
              <div role="status" aria-live="polite">
                <p className="kprofile__hint">Loading kin…</p>
              </div>
            ) : kin.length === 0 ? (
              <EmptyHint>No kin on file for this household.</EmptyHint>
            ) : (
              <ul className="kprofile__kin">
                {kin.map((k) => {
                  // These rows render `api/directory.ts#Kin`, which is a CAST over the
                  // streamed `kin` docs, not a validated merge like the `p` profile
                  // below (`mergeKinfolkProfile`). A legacy mirror doc genuinely lacks
                  // `species`/`age`/`name`, and an unguarded read would throw mid-render
                  // and blank the whole profile over one pet. Coerced to '' here, which
                  // is the same blank the filters and `initialsOf` already expect.
                  const name = str(k.name);
                  const age = str(k.age);
                  const detail = [str(k.species), str(k.breed), age !== '' ? `${age} yrs` : '']
                    .filter((s) => s !== '')
                    .join(' · ');
                  const note = kinNotes[k._id] ?? '';
                  // ONE line under the name, the way the mock's `small` runs
                  // "Labrador · 5 yrs · loves sticks, hates the mailman": the
                  // facts and the pet's own line dotted together, not stacked.
                  const body = (
                    <>
                      <Avatar
                        label={name}
                        imageUrl={k.profilePictureUrl}
                        initials={initialsOf(name)}
                        size={52}
                        shape="circle"
                        gradientSeed={k._id !== '' ? k._id : name}
                      />
                      <span className="kprofile__kin-text">
                        <span className="kprofile__kin-name">
                          {name}
                          {/* #2903: the chip Recipient context gives the same Kin. */}
                          {!isKinInCare(k) && (
                            <StatusPill label={isKinArchived(k) ? 'Archived' : 'Inactive'} tone="muted" size="compact" />
                          )}
                        </span>
                        {(detail !== '' || note !== '') && (
                          <span className="kprofile__kin-detail">
                            {detail}
                            {detail !== '' && note !== '' && ' · '}
                            {note !== '' && <span className="kprofile__kin-note">{note}</span>}
                          </span>
                        )}
                      </span>
                    </>
                  );
                  return (
                    <li key={k._id}>
                      {onOpenKin ? (
                        <button
                          type="button"
                          className="kprofile__kin-row kprofile__kin-row--open"
                          onClick={() => onOpenKin(k)}
                        >
                          {body}
                          <span className="kprofile__kin-chev" aria-hidden="true">
                            ›
                          </span>
                        </button>
                      ) : (
                        <span className="kprofile__kin-row">{body}</span>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            {/* Fail loud, quietly: the row is still right, one line of it is
                missing, and the operator is told which half is unknown. */}
            {kinNotesFailed && (
              <p className="kprofile__hint" role="status">
                Some kin notes couldn&rsquo;t be read, so a row may be missing its
                line about the Kin.
              </p>
            )}
          </DenPanel>

          <UpcomingVisitsPanel kinfolkId={kinfolkId} />
          <RecentKinTalesPanel kinfolkId={kinfolkId} />
          {!isAuntie && <HouseholdInvoicesPanel kinfolkId={kinfolkId} />}
          {/* #2208: Account credit is money, and the server refuses an Auntie
              its history, so the panel (and its reads) is not mounted for her.
              That includes the "Payments needing a decision" section a payment
              notice opens; her notice offers no Open into it. */}
          {!isAuntie && (
            <AccountCreditPanel
              kinfolkId={kinfolkId}
              openUnappliedPayments={openUnappliedPayments}
              unappliedPaymentId={unappliedPaymentId}
              archived={archived}
            />
          )}
        </div>
      </div>
    </div>
  );
}
/** #1957: "Archived Nov 10, 2026", or "Archived" when the date cannot be read. */
export function archivedTitle(archivedAt: string): string {
  const day = archivedAt.trim() === '' ? null : formatDay(archivedAt);
  return day !== null ? `Archived ${day}` : 'Archived';
}
/** #1957: the reason the Archive dialog took, in a sentence. */
export function archivedReasonLine(reason: string): string {
  const r = reason.trim();
  return r !== '' ? `Reason: ${r}` : 'No reason was given.';
}
