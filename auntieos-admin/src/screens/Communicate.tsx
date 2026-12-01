import { onRecentSend } from '../lib/recentSendsSignal';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { listRecentSends, type RecentSend } from '../api/communicate';
import {
  channelLabel,
  engagementSummary,
  groupSendsByDay,
  sendChannelOf,
  sendClock,
  sendCountsOf,
  sendDayLabel,
  sendMachineTime,
  sendRecipient,
  sendStateInfo,
  sendStateOf,
  sendSubject,
  localDateIso,
  type SendChannel,
} from '../lib/communicateFormat';
import { type Async } from '../lib/async';
import { useRovingTabs } from '../lib/useRovingTabs';
import { DenScreenHeading, DenPanel, EmptyHint } from '../components/DenScreenKit';
import { LoadingRow } from '../components/LoadingRow';
import { AsyncRegion } from '../components/AsyncRegion';
import { GhostButton } from '../components/Buttons';
import { ExternalSendPanel } from '../components/ExternalSendPanel';
import { CommunicateCompose } from './CommunicateCompose';
import { CommunicatePersonalize } from './CommunicatePersonalize';
import { CommunicateSavedDrafts } from './CommunicateSavedDrafts';
import { navKicker } from '../lib/nav';
import './Communicate.css';

/**
 * Communicate.
 *
 * ── WHAT THE DEFAULT VIEW IS, AND WHY ───────────────────────────────────────
 * Personalize, the Auntie voice generator. That is what the archived Compose
 * app opened on (`ComposeMode.Personalize`, the initial value of its `mode`
 * state), and it is what the screen is FOR: writing to kinfolk in Auntie's
 * voice. The React port had made Recent, a read-only sent-history list, the
 * landing view, with the two compose surfaces behind heading buttons. Opening a
 * writing tool on a list of things already written is backwards.
 *
 * ── TWO MODES AND A RIGHT COLUMN, THE MOCK'S SHAPE ──────────────────────────
 * The mock (`ui-ideas/auntieos-communicate-2026-05-27.html`) has one heading,
 * a two-segment Personalize / Broadcast switch beside it, the compose panel in
 * the left column and two panels in the right: the live preview of what is
 * being written, and Recent. Recent was a third mode here for a while (commit
 * 83413fa made it one on the grounds that it had grown a channel filter and
 * day grouping the archive's side panel never had). The #755 sweep put the mock
 * back in charge of layout, so Recent is the right-hand panel again, with the
 * filter and the grouping it grew intact. It is always mounted, so
 * `listRecentSends` now runs once per visit to this screen rather than once per
 * visit to a tab; one bounded callable, and the panel the mock shows on every
 * visit is shown on every visit.
 *
 * The compose surfaces return FRAGMENTS, and that is what places the preview.
 * `.communicate__cols` is the grid; a fragment's children become the grid's
 * own children, so Broadcast's `.communicate__preview` lands in the right
 * column above Recent without its form state being lifted out of the surface
 * that owns it. Personalize renders no preview (its draft is the editable
 * text itself), so the panels below move up to fill the column.
 *
 * ── SEND OUTSIDE THE TRIBE, BETWEEN PREVIEW AND RECENT (#1518) ──────────────
 * The Kotlin web and the Android admin both carry `ExternalSendPanel`, the
 * one-off email or text to someone who is not a kinfolk, on this screen. The
 * React port had the component and its tests but mounted it nowhere, so the
 * fallback console lacked a send the other two clients have. It sits where
 * the Kotlin web puts it: right column, under the live preview, above Recent,
 * collapsed until opened. The mock predates the panel and is not evidence
 * against it. Collapsed by default is the Kotlin web's #12 call: the preview
 * is the column's primary panel and stays open; the secondary panels open on
 * demand so the column does not run below the fold.
 *
 * Recent's own channel filter stays exactly as it was: a tablist over
 * `sendChannelOf`'s enumerated `SendChannel`, every predicate a POSITIVE
 * membership test rather than a negation of the others, so an `unknown` row
 * stays visible under All instead of being force-fit into a named tab.
 */

type Mode = 'personalize' | 'broadcast';

interface ModeDef {
  key: Mode;
  label: string;
  subtitle: string;
}

/**
 * The heading is the mock's, and it does not change with the mode: "Talk to
 * your kinfolk" over both surfaces. Only the explanation behind the info
 * button follows the switch.
 */
const MODES: readonly ModeDef[] = [
  {
    key: 'personalize',
    label: 'Personalize',
    subtitle:
      'Give Auntie the notes, pick a tone and a length, then read the draft and approve it before it goes home.',
  },
  {
    key: 'broadcast',
    label: 'Broadcast',
    subtitle: 'Send to a saved audience or one you build here, across in-app, email, text, and push.',
  },
];

type FilterKey = 'all' | 'email' | 'sms' | 'push' | 'broadcast' | 'message';

interface FilterDef {
  key: FilterKey;
  label: string;
  test: (channel: SendChannel) => boolean;
}

const FILTERS: readonly FilterDef[] = [
  { key: 'all', label: 'All', test: () => true },
  { key: 'email', label: 'Email', test: (c) => c === 'email' },
  { key: 'sms', label: 'Text', test: (c) => c === 'sms' },
  { key: 'push', label: 'Push', test: (c) => c === 'push' },
  { key: 'broadcast', label: 'Broadcasts', test: (c) => c === 'broadcast' },
  { key: 'message', label: 'Inbox replies', test: (c) => c === 'message' },
];

export interface CommunicateProps {
  /** #1563: a `generated_drafts` id to open in Personalize for review, from KinTales or Home. */
  draftId?: string | undefined;
  /** Opens a sent KinTale; passed through to Personalize's success banner. */
  onOpenKinTale?: ((reportId: string) => void) | undefined;
  /**
   * #2444: an Auntie is signed in, from the access the admin layout resolved
   * before the screen drew. See `AUNTIE_SUBTITLE` for what she is left with.
   */
  isAuntie?: boolean;
  /** Opens the KinTales list, where her drafts are. Her empty state's way forward. */
  onOpenKinTales?: (() => void) | undefined;
  /**
   * #1999: opens a saved Email, Text or Push draft (any Communicate draft)
   * from Saved drafts in Personalize. The route sets `?draftId=`.
   */
  onOpenDraft?: ((draftId: string) => void) | undefined;
}

/**
 * #2444. What an Auntie can finish on this screen is one thing: open a stored
 * KinTale draft (`?draftId=`, from KinTales > Drafts or Home), edit it and send
 * it through `publishGeneratedDraft`, the one draft callable on her list.
 * Everything else here is the owner's, and each was a step she could start and
 * never finish:
 *
 *   Generate            `/api/generate` refuses a caretaker: it reads the
 *                       household dossier, which is owner-only.
 *   Approve (any type   Email and Text go out through `sendGeneratedDraft` and
 *   but a KinTale)      Push through `sendHouseholdPush`, neither on her list.
 *                       Social, Blog and General are a client write to
 *                       `generated_drafts`, which the rules give the owner.
 *   Delete draft        `deleteGeneratedDraft`, destructive, the owner's.
 *   Broadcast           `broadcastMessage` and the audience callables.
 *   Send outside the    `sendExternalMessage`, the business phone and email.
 *   tribe
 *   Recent              `listRecentSends`, which failed to load for her.
 *
 * HIDDEN, NOT DISABLED. The one disabled-visible ruling is Complete on a visit
 * (#2199, 2026-11-14). The rulings about what she does not do at all took the
 * control away: New booking (#2187) is hidden, and Templates for email, text
 * and push (#2163, 2026-11-13) are never seen. Email, Text and Push here are
 * the same three channels, so they follow that ruling.
 */
const AUNTIE_SUBTITLE = 'Read a KinTale draft, make your edits, and send it to the household.';

export function Communicate({ draftId, onOpenKinTale, isAuntie = false, onOpenKinTales, onOpenDraft }: CommunicateProps = {}) {
  const [mode, setMode] = useState<Mode>('personalize');

  const { getTabProps } = useRovingTabs({
    count: MODES.length,
    activeIndex: MODES.findIndex((m) => m.key === mode),
  });

  // Non-null: MODES lists every Mode member and `mode` only ever holds a key
  // set from that same array.
  const active = MODES.find((m) => m.key === mode)!;

  if (isAuntie) {
    return (
      <div className="screen">
        <DenScreenHeading
          kicker={navKicker('communicate')}
          title="Talk to your"
          accentTail="kinfolk"
          subtitle={AUNTIE_SUBTITLE}
        />
        <div className="communicate__cols">
          <CommunicatePersonalize
            draftId={draftId}
            onOpenKinTale={onOpenKinTale}
            isAuntie
            onOpenKinTales={onOpenKinTales}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="screen">
      <DenScreenHeading
        kicker={navKicker('communicate')}
        title="Talk to your"
        accentTail="kinfolk"
        subtitle={active.subtitle}
        trailing={
          <div className="communicate__modes" role="tablist" aria-label="Communicate mode">
            {MODES.map((m, index) => (
              <button
                key={m.key}
                type="button"
                role="tab"
                aria-selected={mode === m.key}
                className={mode === m.key ? 'communicate__mode communicate__mode--active' : 'communicate__mode'}
                onClick={() => setMode(m.key)}
                {...getTabProps(index)}
              >
                {m.label}
              </button>
            ))}
          </div>
        }
      />

      <div className="communicate__cols">
        {/* The compose surfaces mount per mode rather than hide with CSS, so a
            surface's in-flight state (a draft, a confirm) belongs to the visit
            that started it. */}
        {/* Keyed on the draft so opening another saved draft starts clean
            rather than carrying the last one's approve or push state. */}
        {mode === 'personalize' && (
          <CommunicatePersonalize key={draftId ?? ''} draftId={draftId} onOpenKinTale={onOpenKinTale} />
        )}
        {mode === 'broadcast' && <CommunicateCompose />}
        {/* #1999: Email, Text and Push drafts (and Social, Blog, General) are
            listed here, not under KinTales > Drafts. The owner's only: an
            Auntie reads KinTale drafts alone (#2443). */}
        <CommunicateSavedDrafts
          openDraftId={draftId}
          onOpen={(id) => {
            setMode('personalize');
            onOpenDraft?.(id);
          }}
        />
        {/* Mounted once, outside the mode switch, so a half-written external
            message survives flipping Personalize to Broadcast; it belongs to
            neither surface. The DenPanel section is the grid cell. */}
        <ExternalSendPanel collapsible initiallyExpanded={false} className="communicate__external" />
        <RecentSends />
      </div>
    </div>
  );
}

/**
 * The sent-message history. Loads once via the one-shot `listRecentSends`
 * callable (see `api/communicate.ts` for why this is a callable and not a
 * `useCollection` stream: `external_messages` has no client Firestore read rule
 * at all). Groups the FILTERED rows by LOCAL calendar day, newest day and
 * newest send first.
 */
function RecentSends() {
  const [sends, setSends] = useState<Async<RecentSend[]>>({ status: 'loading' });
  const [filter, setFilter] = useState<FilterKey>('all');

  // Roving-tabindex keyboard nav for the filter tablist below. Called
  // unconditionally at the top level per the Rules of Hooks, since the tabs
  // themselves render inside AsyncRegion's conditionally-invoked render prop.
  const { getTabProps } = useRovingTabs({
    count: FILTERS.length,
    activeIndex: FILTERS.findIndex((f) => f.key === filter),
  });

  // Computed once per render pass, not per keystroke/tick, same rationale as
  // Inbox.tsx's / Sessions.tsx's todayIso.
  const todayIso = useMemo(() => localDateIso(new Date()), []);

  // Hoisted so a failed load can hand AsyncRegion a real retry, same shape as
  // Inbox.tsx's / FormSchemas.tsx's load().
  const load = useCallback(() => {
    let live = true;
    setSends({ status: 'loading' });
    listRecentSends()
      .then((data) => live && setSends({ status: 'ready', data }))
      .catch(
        (err: unknown) =>
          live &&
          setSends({
            status: 'error',
            message: `Could not load: ${err instanceof Error ? err.message : 'Load failed'}`,
            retry: load,
          }),
      );
    return () => {
      live = false;
    };
  }, []);

  useEffect(() => load(), [load]);
  // #2066: a send from this screen reloads the list, so the new row shows without Reload.
  useEffect(() => {
    let stop: (() => void) | undefined;
    const off = onRecentSend(() => {
      stop?.();
      stop = load();
    });
    return () => {
      off();
      stop?.();
    };
  }, [load]);

  // Only claimed once the load has actually resolved, never a fabricated 0
  // while loading/erroring (the StatCard / AsyncRegion / Inbox.tsx policy this
  // app follows throughout; see lib/async.ts).
  const failedCount =
    sends.status === 'ready'
      ? sends.data.filter((s) => sendStateOf(sendCountsOf(s.counts), s.channel) === 'failed').length
      : 0;

  return (
    <DenPanel
      title="Recent"
      subtitle="Every email, text, broadcast and Inbox reply sent from here, newest first, with delivery and open counts."
      className="communicate__recent"
    >
      {failedCount > 0 ? <span className="communicate__badge">{failedCount} failed</span> : null}

      <AsyncRegion
        state={sends}
        what="recent sends"
        isEmpty={(data) => data.length === 0}
        loading={<LoadingRow label="Loading recent sends…" className="communicate__hint" />}
        empty={
          <EmptyHint>
            Nothing sent yet. Emails, texts, broadcasts and Inbox replies show here, newest first.
          </EmptyHint>
        }
      >
        {(data) => {
          // Non-null: FILTERS lists all four FilterKey members above, and
          // `filter` only ever holds a key set via setFilter(f.key) from that
          // same array (the Inbox.tsx/Sessions.tsx .find()! comment).
          const activeFilter = FILTERS.find((f) => f.key === filter)!;
          const visible = data.filter((row) => activeFilter.test(sendChannelOf(row.channel)));
          const groups = groupSendsByDay(visible);

          return (
            <>
              <div className="communicate__tabs" role="tablist" aria-label="Filter recent sends by channel">
                {FILTERS.map((f, index) => (
                  <button
                    key={f.key}
                    type="button"
                    role="tab"
                    aria-selected={filter === f.key}
                    className={filter === f.key ? 'communicate__tab communicate__tab--active' : 'communicate__tab'}
                    onClick={() => setFilter(f.key)}
                    {...getTabProps(index)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {groups.length === 0 ? (
                <EmptyHint>Nothing matches this filter.</EmptyHint>
              ) : (
                <ul className="communicate__list">
                  {groups.map((g) => (
                    <li key={g.dayKeyValue} className="communicate__day-group">
                      <h3 className="communicate__day-header">{sendDayLabel(g.dayKeyValue, todayIso)}</h3>
                      <ul className="communicate__day-rows">
                        {g.rows.map((row) => (
                          <SendRow key={row.id} row={row} />
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              )}

              <GhostButton label="Reload" onClick={load} className="communicate__reload" />
            </>
          );
        }}
      </AsyncRegion>
    </DenPanel>
  );
}

interface SendRowProps {
  row: RecentSend;
}

/** "12 kinfolk · Email, Text" for a broadcast row (#1610). Pure. */
export function broadcastSummaryLine(row: RecentSend): string {
  const who = `${String(row.recipientCount ?? 0)} kinfolk`;
  const via = (row.channels ?? []).map((c) => channelLabel(c)).join(', ');
  return via !== '' ? `${who} · ${via}` : who;
}

function SendRow({ row }: SendRowProps) {
  const counts = sendCountsOf(row.counts);
  const state = sendStateOf(counts, row.channel);
  const info = sendStateInfo(state);
  const subject = sendSubject(row.subject);
  const recipient = sendRecipient(row.recipientRedacted);

  return (
    <li className="communicate__row">
      {/* The mock's `.br .ic`: a 9px dot in the channel's tone, leading the row. */}
      <span className="communicate__row-dot" data-channel={sendChannelOf(row.channel)} aria-hidden="true" />
      <span className="communicate__row-who">
        <span className="communicate__row-name">
          {channelLabel(row.channel)} · {recipient}
        </span>
        {subject !== '' ? <span className="communicate__row-subject">{subject}</span> : null}
        {row.kind === 'reply' && row.preview ? <span className="communicate__row-subject">{row.preview}</span> : null}
        <span className="communicate__row-summary">
          {row.kind === 'broadcast'
            ? broadcastSummaryLine(row)
            : engagementSummary(row.channel, counts)}
        </span>
      </span>
      <span className="communicate__row-side">
        <time className="communicate__row-time" dateTime={sendMachineTime(row.sentAtMs)}>
          {sendClock(row.sentAtMs)}
        </time>
        {/* data-tone, not an invented class: resolved by DenScreenKit.css's
            shared [data-tone] table (see sendStateInfo's doc). */}
        <span className="communicate__state" data-tone={info.tone}>
          {info.label}
        </span>
      </span>
    </li>
  );
}
