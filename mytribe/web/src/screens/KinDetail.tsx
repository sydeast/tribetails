import { Link, useParams } from '@tanstack/react-router';
import { useRecordTitle } from '../lib/pageTitle';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { getMyKin } from '../api/portal';
import { noteKinOpened } from '../lib/openedKin';
import { useSignOut } from '../lib/auth';
import { getActiveKinfolkId } from '../lib/activeTribe';
import { PortalNav } from '../components/PortalNav';
import { FallbackImage } from '../components/FallbackImage';
import { LaunchError } from './LaunchError';
import { OfflineNotice } from '../components/OfflineNotice';
import { viewOfQuery } from '../lib/queryState';
import { speciesEmoji } from '../lib/portalFormat';
import { SettingsBusinessFootnote } from '../components/BusinessFootnote';
import { getMyTribeProfile, getVetClinics } from '../api/tribeApi';
import { tribeProfileKey, vetClinicsKey } from '../lib/portalQueryKeys';
import { kinVetNeedsLookup, resolveKinVet, vetLine } from '../lib/kinVet';
import { formatPhone } from '../lib/phone';

const FALLBACK = 'Not set';

/**
 * Kin detail, ported from ui-ideas/mytribe-kin-detail-2026-05-31.html.
 * There's no dedicated getKinById callable — getMyKin already returns every
 * detail field, so this screen reads the same ['myKin'] cache as Home/Kin
 * and finds the row by id. #1908 kin-vet: the Vet line is the clinic this Kin
 * goes to, its own or the household's (lib/kinVet.ts); the old free-text
 * `vetInfo` shows only when no clinic resolves. Edit (O-17) links to the KinEdit form at
 * /kin/$kinId/edit, mirroring Compose's AddEditKinDialog.
 *
 * #1311: this page reads only. The mockup's Memorial card (and its SUGGESTION
 * badge) is gone by ruling; "Mark No Longer With Us" and "Restore as Active"
 * live at the bottom of KinEdit behind a confirm step. The "In our hearts"
 * band in the hero stays.
 */
export function KinDetail() {
  const { kinId } = useParams({ from: '/kin/$kinId' });

  const kinfolkId = getActiveKinfolkId();
  const kin = useQuery({ queryKey: ['myKin', kinfolkId], queryFn: () => getMyKin(kinfolkId) });

  const { signOut, signingOut, error: signOutError } = useSignOut();
  // #2007: the tab names the Kin once it has loaded, never the id in the URL.
  // Above the early returns below, because a hook cannot sit behind one.
  useRecordTitle(kin.data?.kin.find((k) => k.id === kinId)?.name);
  // #2446: once this Kin's page shows it, an add of the same name from here is
  // a second Kin, never this one (lib/openedKin.ts).
  const shown = kin.data?.kin.some((k) => k.id === kinId) === true;
  useEffect(() => {
    if (shown) noteKinOpened(kinId);
  }, [shown, kinId]);
  // #1908 kin-vet: a roster read straight from Firestore carries no resolved
  // vet, so the vet list and the Tribe Profile vet are read to resolve it.
  // getMyKin's roster resolves it on the server and needs neither.
  const needsVetLookup = kinVetNeedsLookup(kin.data?.kin.find((k) => k.id === kinId));
  const tribeProfile = useQuery({ queryKey: tribeProfileKey(kinfolkId), queryFn: () => getMyTribeProfile(kinfolkId), enabled: needsVetLookup });
  const vetClinics = useQuery({ queryKey: vetClinicsKey(), queryFn: () => getVetClinics(), enabled: needsVetLookup });

  if (kin.isError) {
    return <LaunchError onRetry={() => void kin.refetch()} retrying={kin.isRefetching} onSignOut={signOut} signingOut={signingOut} signOutError={signOutError} />;
  }

  // Paused, this gate used to be false and the screen fell through to the
  // `!found` card below: "we couldn't find that Kin", about a roster nobody
  // ever read.
  const kinView = viewOfQuery(kin);
  if (kinView.kind === 'offline') {
    return (
      <>
        <PortalNav active="tribe" />
        <div className="wrap">
          <section className="glass card">
            <OfflineNotice what="this profile" />
          </section>
        </div>
      </>
    );
  }
  if (kinView.kind !== 'data') {
    return (
      <>
        <PortalNav active="tribe" />
        <div className="wrap">
          <p className="sub">Loading profile…</p>
        </div>
      </>
    );
  }

  const found = kin.data?.kin.find((k) => k.id === kinId) ?? null;

  if (!found) {
    return (
      <>
        <PortalNav active="tribe" />
        <div className="wrap">
          <div className="crumbrow">
            <Link className="backlink" to="/kin">
              {'←'} Back to Kin
            </Link>
          </div>
          <section className="glass card">
            <h3 className="title">We couldn&rsquo;t find that profile.</h3>
            <p className="sub">It may have been removed. Head back to The Kin to see the current roster.</p>
          </section>
        </div>
      </>
    );
  }

  const memorial = found.status === 'noLongerWithUs';
  const vet = resolveKinVet(found, tribeProfile.data?.vetClinic ?? null, vetClinics.data?.clinics ?? []);
  const vetLookupPending = needsVetLookup && (tribeProfile.isLoading || vetClinics.isLoading);
  const vetText = vet
    ? `${vetLine(vet.clinic, formatPhone)}${vet.fromHousehold ? ' (your Tribe Profile vet)' : ''}`
    : vetLookupPending
      ? 'Loading…'
      : found.vetInfo
        ? found.vetInfo
        : FALLBACK;
  // #2291: the old free-text note reads under one label on every app.
  const vetKey = !vet && !vetLookupPending && found.vetInfo ? 'Vet notes on file' : 'Vet';

  return (
    <>
      <PortalNav active="tribe" />

      <div className="wrap">
        <div className="crumbrow">
          <Link className="backlink" to="/kin">
            {'←'} Back to Kin
          </Link>
          <div className="seg">
            <span className="page">Profile</span>
            <Link className="btn grad" to="/kin/$kinId/edit" params={{ kinId }}>
              {'✎'} Edit
            </Link>
          </div>
        </div>

        <section className="glass kinhero">
          <div className="bigpic">
            <FallbackImage
              src={found.photoUrl}
              alt=""
              style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              fallback={speciesEmoji(found.species)}
            />
          </div>
          <div className="htext">
            <h1>{found.name ?? 'Unnamed Kin'}</h1>
            <div className="hmeta">
              <span className="speciechip">
                {speciesEmoji(found.species)} {found.species ?? 'Kin'}
              </span>
              {memorial && <span className="memband">{'\u{1F494}'} In our hearts</span>}
            </div>
          </div>
        </section>

        <div className="cols">
          <div className="stack">
            <section className="glass card d1">
              <div className="sectlabel">About</div>
              <h3 className="title">The basics</h3>
              <div className="facts">
                <div className="fact">
                  <div className="k">Species</div>
                  <div className="v">{found.species ?? FALLBACK}</div>
                </div>
                <div className="fact">
                  <div className="k">Breed</div>
                  <div className="v">{found.breed ?? FALLBACK}</div>
                </div>
                <div className="fact">
                  <div className="k">Age</div>
                  <div className="v">{found.ageYears !== null ? `${found.ageYears} yrs` : FALLBACK}</div>
                </div>
                <div className="fact">
                  <div className="k">Gender</div>
                  <div className="v">{found.sex ?? FALLBACK}</div>
                </div>
                <div className="fact">
                  <div className="k">Weight</div>
                  <div className="v">{found.weight ?? FALLBACK}</div>
                </div>
                <div className="fact">
                  <div className="k">Color / markings</div>
                  <div className="v">{found.colorMarkings ?? FALLBACK}</div>
                </div>
                <div className="fact">
                  <div className="k">Spayed / neutered</div>
                  <div className="v">{found.spayedNeutered ? 'Yes' : 'No'}</div>
                </div>
              </div>
            </section>

            <section className="glass card d2">
              <div className="sectlabel">Care</div>
              <h3 className="title">Daily routine and needs</h3>
              <div className="facts">
                <div className="fact">
                  <div className="k">Feeding</div>
                  <div className="v">{found.feedingInstructions ?? FALLBACK}</div>
                </div>
                <div className="fact">
                  <div className="k">Walking</div>
                  <div className="v">{found.walkingInstructions ?? FALLBACK}</div>
                </div>
                <div className="fact">
                  <div className="k">Medications / health notes</div>
                  <div className="v">{found.medications ?? 'None'}</div>
                </div>
                <div className="fact">
                  <div className="k">Allergies</div>
                  <div className="v">{found.allergies ?? 'None'}</div>
                </div>
                <div className="fact">
                  <div className="k">Stays as</div>
                  <div className="v">{found.staysAs ?? FALLBACK}</div>
                </div>
                <div className="fact">
                  <div className="k">Routine</div>
                  <div className="v">{found.routine ?? FALLBACK}</div>
                </div>
                <div className="fact">
                  <div className="k">Training / commands</div>
                  <div className="v">{found.trainingCommands ?? FALLBACK}</div>
                </div>
                <div className="fact">
                  <div className="k">Food / brand</div>
                  <div className="v">{found.feedingBrand ?? FALLBACK}</div>
                </div>
                <div className="fact">
                  <div className="k">Vaccinations</div>
                  <div className="v">{found.vaccinations ?? FALLBACK}</div>
                </div>
                <div className="fact">
                  <div className="k" data-testid="kin-vet-label">{vetKey}</div>
                  <div className="v" data-testid="kin-vet">{vetText}</div>
                </div>
              </div>
            </section>
          </div>

          <div className="stack">
            <section className="glass card d3">
              <div className="sectlabel">Notes for your Auntie</div>
              <h3 className="title">Good to know</h3>
              <p className="note">{found.sitterNotes ?? 'No notes yet.'}</p>
            </section>

            <section className="glass card emergency d4">
              <div className="sectlabel">Emergency Notes</div>
              <h3 className="title">{'⚠'} In case of emergency</h3>
              <p className="note">{found.emergencyNotes ?? 'No emergency notes on file.'}</p>
            </section>
          </div>
        </div>

        <SettingsBusinessFootnote />
      </div>
    </>
  );
}
