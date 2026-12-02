import { formatWhen } from '../../lib/time';
import { useCallback, useEffect, useState } from 'react';
import {
  getIntegrationsHealth,
  STATUS_LABEL,
  STATUS_TONE,
  type IntegrationHealth,
  type IntegrationSecret,
  type IntegrationsHealthResult,
} from '../../api/integrations';
import { type BusinessSettings } from '../../api/settings';
import { type Async } from '../../lib/async';
import { AsyncRegion } from '../../components/AsyncRegion';
import { DenPanel, TitleWithTip } from '../../components/DenScreenKit';
import { Banner } from '../../components/Banner';
import { GhostButton } from '../../components/Buttons';
import { IconTile } from '../../components/IconTile';
import { gradientForSeed } from '../../components/Avatar';
import { CalendarSection } from './CalendarSection';
import { LoadingRow } from '../../components/LoadingRow';
import './IntegrationsSection.css';
import { humanizeKey } from '../../lib/notificationsFeed';

/**
 * Settings > Integrations: whether the outside services this business runs on
 * are actually working.
 *
 * DRAWN AS THE MOCK'S CARD GRID (issue #755 pass, `ui-ideas/auntieos-settings-
 * 2026-05-27.html` `.intgrid` / `.int`): one card per service, a gradient
 * monogram tile, the name and purpose, the server's report, and the state as
 * an LED with its words on the card's last line. The mock's "Manage" and
 * "Connect" buttons are not drawn: nothing here connects anything (below),
 * and the one flow that exists, Google Calendar, keeps its own button.
 *
 * EVERY WORD OF THE VERDICT COMES FROM THE SERVER. A browser cannot see a Cloud
 * Functions secret, so a status decided here would be a guess dressed as a fact.
 * The status, the one-line summary and the remediation all arrive decided by
 * `getIntegrationsHealth`, and android renders the same answer, so the two
 * surfaces cannot tell an operator different things about the same key.
 *
 * THE REMEDIATION IS PRINTED VERBATIM, in a selectable monospace block, because
 * it is a command to paste. Summarising it as "check your Stripe settings" would
 * delete the only text on the page that says what to do next.
 *
 * A FAILED READ IS NEVER GREEN. `AsyncRegion` owns that: an error renders the
 * error and nothing else, so a page that could not load its answer cannot show a
 * row of reassuring pills. The partial case has its own banner: when the server
 * could not work out which secrets are declared anywhere, every "declared" fact
 * is withdrawn rather than shown as false, because "nothing declares it" and "we
 * could not find out" send an operator to different places.
 *
 * NOTHING HERE CONNECTS ANYTHING. Setting a secret is a CLI action and Stripe
 * Connect onboarding is a credential this repo does not hold, so those are named
 * as steps rather than staged behind a button that could not work. The one
 * exception is Google Calendar, whose OAuth flow already exists.
 *
 * ISSUE #715: CALENDAR LIVES HERE NOW, opened IN PLACE rather than by
 * switching to a tab that no longer exists. Operator: "And Calendar needs to
 * go under integrations." Any row whose `ownedBySection` is non-empty (today
 * only the Google Calendar row) gets a toggle that mounts `CalendarSection`
 * (both its free/busy and OAuth panels) directly below the report, still
 * inside this same Integrations tab. The check is deliberately generic:
 * `ownedBySection !== ''`, never compared against a specific string, because
 * the server can still send the retired `googleCalendar` id from an older
 * deploy alongside the current `calendar`, and this row does not need to
 * know which: it only asks "does something here open in place," never
 * "open WHAT." `settings` and `onSaveCalendar` exist on this component only
 * to hand to that inline `CalendarSection`; the health check above has
 * nothing to do with `business_settings`.
 */

interface Props {
  /** The loaded business settings, threaded through only so the Google
   *  Calendar row's inline panels (opened below) can read/save the free/busy
   *  calendar id. Unused by the integrations health check itself. */
  settings: Async<BusinessSettings>;
  /** Persists a patch through the shell's shared save, exactly like every
   *  other section's `onSave`. */
  onSaveCalendar: (patch: Partial<BusinessSettings>) => Promise<void>;
}

/** Local time, or an honest note when the stamp will not parse. */
function checkedLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Checked just now, at an unreadable time.';
  return `Checked ${formatWhen(d)}.`;
}

export function IntegrationsSection({ settings, onSaveCalendar }: Props) {
  const [state, setState] = useState<Async<IntegrationsHealthResult>>({ status: 'loading' });
  // Whether the inline Calendar panels are open. Lives here, not per-row: only
  // one row ever owns this today, and the panels render once, below the list.
  const [calendarOpen, setCalendarOpen] = useState(false);

  // Hoisted so a failed load can hand AsyncRegion a real Retry, the
  // FeatureFlags.tsx / Settings.tsx convention.
  const load = useCallback(() => {
    let live = true;
    setState({ status: 'loading' });
    getIntegrationsHealth()
      .then((data) => live && setState({ status: 'ready', data }))
      .catch(
        (err: unknown) =>
          live &&
          setState({
            status: 'error',
            message: err instanceof Error ? err.message : 'The check did not come back.',
            retry: load,
          }),
      );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => load(), [load]);

  // The panel header carries the two things that are about the whole report:
  // WHEN it was made (a value, so `detail`) and the control that makes it
  // again (`trailing`). Both wait for an answer; a failed read offers Retry
  // through AsyncRegion instead, so there is never a second button beside it.
  const ready = state.status === 'ready';
  return (
    <>
      <DenPanel
        title="Integrations"
        subtitle="The outside services this business runs on, checked on the server. Nothing here is guessed from your browser."
        detail={ready ? checkedLabel(state.data.checkedAt) : undefined}
        trailing={ready ? <GhostButton label="Check again" onClick={load} /> : undefined}
      >
        <AsyncRegion
          state={state}
          what="integrations"
          isEmpty={(data) => data.integrations.length === 0}
          loading={<LoadingRow label="Checking integrations…" className="settingsEdit__hint" />}
          empty={<p className="settingsEdit__hint">The server reported no integrations to check.</p>}
        >
          {(data) => (
            <>
              {!data.declaredKnown ? (
                <Banner
                  tone="warning"
                  title="Part of this check could not run"
                  className="settingsEdit__sectionBanner"
                >
                  The server could not read which secrets the deployed functions declare, so the
                  &ldquo;declared&rdquo; line is left off every row below. Everything else on this page still
                  stands. {data.declaredError}
                </Banner>
              ) : null}

              <ul className="integrations__grid">
                {data.integrations.map((integration) => (
                  <IntegrationCard
                    key={integration.key}
                    integration={integration}
                    declaredKnown={data.declaredKnown}
                    calendarOpen={calendarOpen}
                    onToggleCalendar={() => setCalendarOpen((open) => !open)}
                  />
                ))}
              </ul>
            </>
          )}
        </AsyncRegion>

        {/* #1992: the three add-on rows Android and the desktop console carry.
            The owner's 2026-08-29 ruling (#397) keeps them visible as reminders
            of planned work and unbuilt: no connect control, no flag, never a
            status that could read as connected. They are not part of the
            server's report, so they show whether or not the check came back. */}
        <h4 className="integrations__groupLabel">Add-ons</h4>
        <ul className="integrations__grid integrations__addOns" aria-label="Add-ons">
          {ADD_ONS.map((addOn) => (
            <AddOnCard key={addOn.key} addOn={addOn} />
          ))}
        </ul>
      </DenPanel>
      {calendarOpen ? <CalendarSection settings={settings} onSave={onSaveCalendar} /> : null}
    </>
  );
}

/** The add-on rows, worded as on Android and the desktop console. */
export const ADD_ONS: ReadonlyArray<{ key: string; name: string; purpose: string }> = [
  { key: 'zapier', name: 'Zapier', purpose: 'Automate workflows across thousands of apps' },
  { key: 'make', name: 'Make', purpose: 'Visual multi-step automations' },
  { key: 'googleTasks', name: 'Google Tasks', purpose: 'Push KinCare to-dos to your task list' },
];

/** An unbuilt add-on: the integration card's tile, name and tip, and a muted
 *  "Coming soon" state. No control: there is nothing to connect yet. */
function AddOnCard({ addOn }: { addOn: (typeof ADD_ONS)[number] }) {
  return (
    <li className="integrations__card" data-status="comingSoon">
      <IconTile
        icon={<span className="integrations__monogram">{monogram(addOn.name)}</span>}
        background={gradientForSeed(addOn.key)}
        size={40}
      />
      <div className="integrations__body">
        <TitleWithTip as="h4" className="integrations__name" tip={addOn.purpose}>
          {addOn.name}
        </TitleWithTip>
        <div className="integrations__foot">
          <span className="integrations__conn" data-tone="muted">
            <i className="integrations__led" aria-hidden="true" />
            Coming soon
          </span>
        </div>
      </div>
    </li>
  );
}

interface CardProps {
  integration: IntegrationHealth;
  declaredKnown: boolean;
  calendarOpen: boolean;
  onToggleCalendar: () => void;
}

/** The mock's `.logo` letter: the first character of the service's name. */
function monogram(name: string): string {
  const first = name.trim().charAt(0);
  return first === '' ? '?' : first.toUpperCase();
}

/**
 * One outside service as the mock's `.int` card (issue #755 pass): a brand
 * gradient tile carrying the service's monogram, the name, what it is for,
 * then the server's report, and last the mock's `.foot`: the state as an LED
 * and its words, beside the one control a row can have.
 *
 * The report is the part the mock has no room for and the part that cannot
 * go: the summary, each credential's state, the remediation to paste and the
 * console step are the whole reason this panel exists. They sit between the
 * purpose line and the foot so the foot stays the bottom line of the card,
 * as it is in the mock.
 */
function IntegrationCard({ integration, declaredKnown, calendarOpen, onToggleCalendar }: CardProps) {
  const tone = STATUS_TONE[integration.status];
  return (
    <li className="integrations__card" data-status={integration.status}>
      <IconTile
        icon={<span className="integrations__monogram">{monogram(integration.name)}</span>}
        background={gradientForSeed(integration.key)}
        size={40}
      />
      <div className="integrations__body">
        {/* #1758: the purpose tip sits BESIDE the name, so the name's text and
            accessible name are the service's name alone. */}
        <TitleWithTip as="h4" className="integrations__name" tip={integration.purpose}>
          {integration.name}
        </TitleWithTip>

        <p className="integrations__summary">{integration.summary}</p>

        <ul className="integrations__secrets">
          {integration.secrets.map((secret) => (
            <SecretLine key={secret.name} secret={secret} declaredKnown={declaredKnown} />
          ))}
        </ul>

        {integration.remediation !== '' ? (
          <div className="integrations__remediation">
            <span className="integrations__remediationLabel">What to do</span>
            {/* Verbatim, selectable, and pre-wrapped: it is a command to paste. */}
            <pre className="integrations__command">{integration.remediation}</pre>
          </div>
        ) : null}

        {integration.externalStep !== '' ? (
          <p className="integrations__external">{integration.externalStep}</p>
        ) : null}

        <div className="integrations__foot">
          {/* The mock's `.conn`: an LED and the state in mono caps. The words
              come with the colour, never colour alone: this panel is read by
              whoever is on call, on whatever screen they have, and half of
              them will not see the tint. The words are the server's, through
              STATUS_LABEL, so Android and this card say the same thing. */}
          <span className="integrations__conn" data-tone={tone}>
            <i className="integrations__led" aria-hidden="true" />
            {STATUS_LABEL[integration.status]}
          </span>
          {integration.ownedBySection !== '' ? (
            <GhostButton
              label={calendarOpen ? 'Hide Google Calendar settings' : 'Open Google Calendar settings'}
              onClick={onToggleCalendar}
            />
          ) : null}
        </div>
      </div>
    </li>
  );
}

/**
 * One credential line. Never a value: the server sends booleans and a character
 * count, and the count is here because a half-pasted key resolves exactly like a
 * good one and fails every call.
 */
function SecretLine({ secret, declaredKnown }: { secret: IntegrationSecret; declaredKnown: boolean }) {
  return (
    <li className="integrations__secret">
      {/* #1887: the credential in words; its stored name is a developer detail. */}
      <span className="integrations__secretName">{humanizeKey(secret.name)}</span>
      <span className="integrations__secretState" data-set={secret.resolves ? 'yes' : 'no'}>
        {secret.resolves ? 'saved' : 'not set'}
      </span>
      {/* Withdrawn entirely when the server could not look, rather than shown as
          a false. "Nothing declares it" is a bug to fix; "we could not find out"
          is not, and they must not read alike. */}
      {declaredKnown && !secret.declared ? (
        <span className="integrations__secretWarn">nothing uses this yet</span>
      ) : null}
      {!secret.required ? <span className="integrations__secretOptional">optional</span> : null}
      <span className="integrations__secretPurpose">{secret.purpose}</span>
    </li>
  );
}
