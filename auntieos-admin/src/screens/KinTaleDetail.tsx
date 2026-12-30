import { useCallback, useEffect, useMemo, useState } from 'react';
import { kinByEitherId, kinForDocument } from '../lib/kinCardId';
import { useCardLinks } from '../api/kinCardLinks';
import { useRecordTitle } from '../lib/pageTitle';
import { KINTALES_QUERY, type KinTaleEntry } from '../api/kinTales';
import { KIN_QUERY, type Kin } from '../api/directory';
import { KINTALE_TEMPLATES_QUERY, decodeKinTaleTemplate, templateForDraft } from '../api/kinTaleTemplates';
import { listFormSchemas } from '../api/formSchemas';
import { getFormSchema, type FormSchemaDetail } from '../api/formSchemasWrite';
import { petMoodRows } from '../lib/kinTaleMood';
import { doneTaskLabel, doneTasksOf, kinfolkVisitLine } from '../lib/kinTaleDoneTasks';
import type { SessionEntry } from '../api/sessions';
import { customFieldRows, decodeFormValues } from '../lib/kinTaleCustomFields';
import {
  kinTaleHousehold,
  kinTaleState,
  kinTaleStateInfo,
  kinTaleTimeOf,
  kinTaleWhen,
  sentViaLabel,
  type KinTaleState,
} from '../lib/kinTaleFormat';
import { formatWhenFull } from '../lib/time';
import { useAuth } from '../lib/auth';
import { canEditKinTale } from '../lib/kinTaleEditAccess';
import {
  getKinTaleComments,
  addKinTaleComment,
  getKinTaleReaction,
  toggleKinTaleLove,
  getMyKinTaleMedia,
  createShareLink,
  type KinTaleComment,
  type KinTaleReaction,
  type KinTaleMediaItem,
} from '../api/kinTaleDetail';
import {
  commentAuthorLabel,
  commentWhen,
  commentMachineTime,
  loveSummaryLabel,
  kinTaleMediaKindOf,
  buildCommentThread,
  shareLinkPreflightError,
  kinfolkPreviewHeadline,
  kinfolkPreviewBody,
} from '../lib/kinTaleDetailFormat';
import { useCollection, useDocById } from '../lib/firestore';
import { type Async } from '../lib/async';
import {
  DenScreenHeading,
  DenPanel,
  EmptyHint,
  ServicePill,
  StatusPill,
  type DenTone,
} from '../components/DenScreenKit';
import { AsyncRegion } from '../components/AsyncRegion';
import { LoadingRow } from '../components/LoadingRow';
import { PrimaryButton, GhostButton } from '../components/Buttons';
import { DeleteKinTaleDraftButton } from '../components/DeleteKinTaleDraftButton';
import { canDeleteKinTaleDraft } from '../api/kinTaleReportDraftDelete';
import { Banner } from '../components/Banner';
import { bookingServiceName } from '../lib/bookingFormat';
import { useBookingCatalog } from '../lib/useBookingCatalog';
import './KinTaleDetail.css';
import { VoiceChoice } from '../components/VoiceChoice';
import { DEFAULT_TRAINS_CHOICE, trainsVoicesOf, type TrainsChoice } from '../lib/voices';

/** What a kin with no name on file reads as (#1797): never its id. */
const NO_NAME_ON_FILE = 'Kin with no name on file';

/**
 * KinTale DETAIL: one report, its comment thread, and its love/react toggle.
 * The surface `KinTales.tsx` deferred (its own doc comment names
 * `KinTaleReportScreen.kt` as "the not-yet-built single-report detail"); this
 * is that screen.
 *
 * WHAT THIS SCREEN RENDERS, matching the Android
 * (`android/.../ui/kintales/KinTaleReportScreen.kt`) and wasm
 * (`web/composeApp/.../screens/kintales/KinTaleReportScreen.kt`) admins field
 * for field: the recap body (title/bodyCopy), the household/kin/session context
 * it belongs to, photo thumbnails (`getMyKinTaleMedia`), status/sent info, the
 * love/react toggle (`getKinTaleReaction`/`toggleKinTaleLove`), the threaded
 * comment thread with a per-comment Reply
 * (`getKinTaleComments`/`addKinTaleComment`), and the "Share with kinfolk"
 * panel: a read-only view-as-kinfolk preview plus a `createShareLink` action
 * (issue #397 items S4, S5 and S6, which closed the last three gaps between
 * this screen and the other two admins), the PER-PET MOOD pills, and the
 * answers to any admin-authored KinTale `form_schemas` (issue #397 item 5,
 * which made this the FIRST web surface to render either: the desktop console
 * draws mood pills but its wasm target was removed in #481, leaving it a JVM
 * app, and the kinfolk portal's `getMyKinTales` already sends `petMoods` that
 * no portal screen reads).
 *
 * THIS SCREEN WRITES NEITHER. Mood selections and custom answers are authored
 * on Android and the desktop console; `api/kinTalesWrite.ts#saveKinTaleDraft`
 * merges rather than replaces, so what those platforms recorded survives a web
 * edit. Rendering them here changes no save path.
 *
 * THE PREVIEW IS DELIBERATELY NARROW. It renders the headline, the narrative
 * and the photos, and nothing else, because that is the whole of what a kinfolk
 * can see. Dossiers and 411 notes are ADMIN-ONLY (standing ruling) and never
 * appear here; nor does this screen read them at all. The same three fields are
 * what `share/createShareLink.ts` puts in its own scrubbed share payload, so
 * the preview and the shared page agree by construction.
 *
 * READ PATH: the report itself is NOT re-fetched here. It reuses the same
 * bounded `KINTALES_QUERY` stream `KinTales.tsx`/`KinTaleCompose.tsx` already
 * open (find-by-id over the already-streamed rows), so this screen opens no
 * second listener class for data the app is already watching. Kin names are
 * resolved the same way, off the existing bounded `KIN_QUERY` mirror
 * (`api/directory.ts`), never a fabricated name for an id that doesn't
 * resolve (that id renders in `<code>` instead, an honest "record not found"
 * rather than a guess).
 */

export interface KinTaleDetailProps {
  kinTaleId: string;
  /**
   * Opens the compose/edit surface for this report. Omit to render Edit as a
   * static, non-interactive control (the `Buttons.tsx` `ControlShell`
   * convention: no live no-op).
   */
  onEdit?: (kinTaleId: string) => void;
  /**
   * #1631: called once an unsent draft has been deleted. Omit to offer no
   * Delete at all (the same no-live-no-op rule as `onEdit`).
   */
  onDeleted?: () => void;
  /**
   * An Auntie is signed in, from the access the admin layout resolved before
   * the screen drew. Delete on an unsent draft (`deleteKinTaleReportDraft`,
   * destructive, the owner's) is not drawn for her. #2461 ruling, 2026-11-20:
   * she sees the full KinTale, so the Reaction panel shows her the loves
   * (`getKinTaleReaction`) without the Love button (`toggleKinTaleLove` is not
   * hers), and the Custom fields panel shows her the answers, labelled from
   * the KinTale form (`listFormSchemas` gives her that form only). The recap,
   * the photos and Replies are hers too.
   */
  isAuntie?: boolean;
  onClose: () => void;
}

/**
 * The pill tone per state, the same swatch the list's bucket tile takes:
 * sent success, failed error, draft neutral, unknown warning.
 */
export function kinTaleStateTone(state: KinTaleState): DenTone {
  switch (state) {
    case 'sent':
      return 'success';
    case 'failed':
    // #2452: a send that got no answer. Only a Communicate draft row takes it.
    case 'unconfirmed':
      return 'error';
    case 'draft':
    case 'sending':
      return 'neutral';
    // #2457: approved and saved, sent to nobody.
    case 'approved':
      return 'teal';
    case 'unknown':
      return 'warning';
  }
}

/** A visit or delivery instant as the rail draws it, or the honest blank. */
function railWhen(iso: string): string {
  return formatWhenFull(kinTaleTimeOf(iso)) ?? 'Not recorded';
}

export function KinTaleDetail({ kinTaleId, onEdit, onDeleted, isAuntie = false, onClose }: KinTaleDetailProps) {
  const reports = useCollection<KinTaleEntry>(KINTALES_QUERY);
  const kin = useCollection<Kin>(KIN_QUERY);
  // Third bounded stream, and the same one `KinTaleCompose.tsx` already opens
  // (no new listener CLASS, which is the rule this screen's doc comment states).
  // Needed to honour the report's own `petMoodEnabled`: the mood section belongs
  // to the template a recap was captured under, and a report carries only the
  // template's id.
  const templateRows = useCollection<Record<string, unknown>>(KINTALE_TEMPLATES_QUERY);

  // Resolved HERE rather than inside the region, because the hero is the
  // report: the mock's cover carries the headline, the author line and the
  // status pill, and a band that rendered before the read landed would have
  // to show a placeholder title for as long as the read takes. So the body
  // owns the band once there is a report, and the screen draws a bare one
  // (crumbs, "KinTale", Close) only while there is not.
  const streamed = reports.status === 'ready' ? reports.data.find((r) => r._id === kinTaleId) : undefined;
  // #1563: the stream is the 200 newest reports, so a KinTale written before
  // them (an old draft, a link from a notification) was "not found" while it
  // sat in Firestore. Read it by id whenever the stream has settled without it.
  const direct = useDocById<KinTaleEntry>(
    'kin_care_reports',
    reports.status === 'ready' && streamed === undefined ? kinTaleId : null,
  );
  const entry = streamed ?? (direct.status === 'ready' && direct.data !== null ? direct.data : undefined);
  // What the "not found" region waits on: the stream, then the by-id read.
  const lookup: Async<KinTaleEntry[]> =
    reports.status !== 'ready'
      ? reports
      : direct.status === 'ready'
        ? { status: 'ready', data: [] }
        : direct.status === 'error'
          ? direct
          : { status: 'loading' };

  if (entry !== undefined) {
    return (
      <div className="screen kintale-detail">
        <KinTaleDetailBody
          entry={entry}
          kin={kin}
          templateRows={templateRows}
          onClose={onClose}
          {...(onEdit ? { onEdit } : {})}
          {...(onDeleted && !isAuntie ? { onDeleted } : {})}
          isAuntie={isAuntie}
        />
      </div>
    );
  }

  return (
    <div className="screen kintale-detail">
      <DenScreenHeading
        // `onClose` already drops `?kinTaleId=` on the way out, which a route
        // link to /kintales would not.
        crumbs={[{ label: 'KinTales', onSelect: onClose }, { label: 'KinTale' }]}
        title="KinTale"
        subtitle="The recap, the comment thread, and the reaction, all in one place."
        trailing={<GhostButton label="Close" onClick={onClose} />}
      />
      <AsyncRegion state={lookup} what="the KinTale" isEmpty={() => false} empty={null}>
        {() => <EmptyHint>No KinTale found with id &ldquo;{kinTaleId}&rdquo;.</EmptyHint>}
      </AsyncRegion>
    </div>
  );
}

// ── body ─────────────────────────────────────────────────────────────────

interface KinTaleDetailBodyProps {
  entry: KinTaleEntry;
  kin: Async<Kin[]>;
  /** Raw `kintale_templates` docs; decoded here, see `moods` below. */
  templateRows: Async<Record<string, unknown>[]>;
  onEdit?: (kinTaleId: string) => void;
  onDeleted?: () => void;
  isAuntie: boolean;
  onClose: () => void;
}

type DetailBanner = { tone: 'error' | 'success'; text: string };

function KinTaleDetailBody({ entry, kin, templateRows, onEdit, onDeleted, isAuntie, onClose }: KinTaleDetailBodyProps) {
  // Every read off `entry` is defaulted. KinTaleEntry is a CAST over raw
  // Firestore data, not a validation of it: `title` is absent on 89 of the 92
  // live kin_care_reports, and reading one blind throws through React's error
  // boundary and blanks the whole detail screen over a single legacy row
  // (2026-07-20). Same treatment KinTales.tsx already applies to its own rows.
  const state = kinTaleState(entry.status ?? '');
  // A sent tale's text is changed by the owner or by whoever made it, as the
  // rules hold it, so an Auntie is not offered Edit on someone else's.
  const auth = useAuth();
  const mayEdit = canEditKinTale(entry, { isAuntie, uid: auth.status === 'signedIn' ? auth.user.uid : null });
  // #2060: Reaction and Replies are the household's answer to a KinTale they
  // have, so they appear once it has gone out (or may have: an unconfirmed
  // send). A draft offered a live "Love this" and a comment box.
  const reachedHousehold = state === 'sent' || state === 'unconfirmed';
  const info = kinTaleStateInfo(state);
  const household = kinTaleHousehold(entry.kinfolkName ?? '');
  // kinTaleWhen takes all four date fields as required strings; hand it a
  // fully-defaulted view rather than the raw entry.
  const when = kinTaleWhen({
    visitDate: entry.visitDate ?? '',
    arrivedAt: entry.arrivedAt ?? '',
    sentAt: entry.sentAt ?? '',
    createdAt: entry.createdAt ?? '',
  });
  const serviceType = entry.serviceType ?? '';
  // #1592: the recap names its KinCare, never the stored `visit_60`.
  const catalog = useBookingCatalog();
  const serviceName = serviceType.trim() !== '' ? bookingServiceName(serviceType, catalog) : '';
  const authorDisplayName = entry.authorDisplayName ?? '';
  const title = entry.title ?? '';
  const bodyCopy = entry.bodyCopy ?? '';
  const kinIds = entry.kinIds ?? [];
  // #2538: the Kin each id on this tale names, found by its card id too. A card
  // id whose Kin the tale already names stays unresolved (never two ids as one Kin).
  const needsCards =
    kin.status === 'ready' && kinIds.some((id) => id.trim() !== '' && !kin.data.some((k) => k._id === id));
  const cardLinks = useCardLinks(needsCards ? [entry.kinfolkId ?? ''] : []);
  const kinOnTale = useMemo(() => {
    const data = kin.status === 'ready' ? kin.data : [];
    const lookup = kinByEitherId(data, (k) => k._id, cardLinks);
    const resolved = kinForDocument(kinIds, lookup, (k) => k._id);
    const byStoredId = new Map(kinIds.map((id, i) => [id, resolved[i]]));
    return (id: string): Kin | undefined => {
      if (byStoredId.has(id)) return byStoredId.get(id);
      const k = lookup.get(id);
      return k !== undefined && k._id === id ? k : undefined;
    };
  }, [kin, kinIds, cardLinks]);
  const sentVia = entry.sentVia ?? '';
  // Only a dispatched row carries a real channel; a draft's blank sentVia would
  // otherwise read as sentViaLabel's misleading "imported" default.
  const channel = sentVia.trim() !== '' ? sentViaLabel(sentVia) : null;

  // ── per-pet mood ─────────────────────────────────────────────────────
  //
  // The template is the authority on whether this recap HAS a mood section at
  // all, and a report carries only the template's id, so the section needs the
  // template joined back on. `templateForDraft` over an empty list returns the
  // built-in default, which is also what a blank `templateId` means, so a
  // still-loading stream and a report on the built-in template resolve to the
  // same thing rather than racing. All 92 live `kin_care_reports` carry a blank
  // `templateId`, i.e. the built-in, which ships `petMoodEnabled: true`.
  const templates = useMemo(
    () => (templateRows.status === 'ready' ? templateRows.data.map(decodeKinTaleTemplate) : []),
    [templateRows],
  );
  const template = templateForDraft(templates, entry.templateId ?? '');
  const moods = petMoodRows(entry.petMoodSelections, template);
  // #2057: what was ticked, off the tale's own copy of its care tasks when it
  // has one (what the household feed reads), else its ticks and the template.
  const doneTasks = doneTasksOf(entry, template);
  // #1896: by the same resolution as the rail, so a Kin stored under its card
  // id is named on its ticked Moments too.
  const kinNameOf = (kinId: string): string => (kinOnTale(kinId)?.name ?? '').trim();
  // #2057: the visit's arrival and departure, which the household feed reads
  // off the visit. The report's own `arrivedAt` is a snapshot taken when the
  // draft was started and never learns the departure.
  const visit = useDocById<SessionEntry>('kin_care_sessions', entry.sessionId ?? null);
  const visitData = visit.status === 'ready' ? visit.data : null;
  const kinfolkVisit = kinfolkVisitLine(
    entry.visitDate ?? '',
    visitData?.arrivedAt ?? '',
    visitData?.departedAt ?? '',
  );

  // ── custom fields (KINTALE-placed form_schemas) ──────────────────────
  //
  // Loaded only when the report actually stored answers. 91 of the 92 live
  // reports carry no `formValues` at all, and two callables per open for a
  // section that would render nothing is a round trip bought for no one. The
  // schemas are fetched in two hops because that is the API the backend
  // exposes: `listFormSchemas` returns summaries (which is where `appliesTo`
  // lives) and `getFormSchema` returns the sections and fields the labels come
  // from.
  const formValues = useMemo(() => decodeFormValues(entry.formValues), [entry.formValues]);
  // #2461: an Auntie reads these too. `listFormSchemas` gives her the KinTale
  // form only, which is the one this filter keeps.
  const hasFormValues = Object.keys(formValues).length > 0;
  const [schemas, setSchemas] = useState<Async<FormSchemaDetail[]>>({ status: 'loading' });

  const loadSchemas = useCallback(() => {
    let live = true;
    if (!hasFormValues) {
      setSchemas({ status: 'ready', data: [] });
      return () => {
        live = false;
      };
    }
    setSchemas({ status: 'loading' });
    listFormSchemas()
      .then((all) =>
        Promise.all(all.filter((s) => s.appliesTo === 'KINTALE').map((s) => getFormSchema(s.id))),
      )
      .then((full) => live && setSchemas({ status: 'ready', data: full }))
      .catch(
        (err: unknown) =>
          live &&
          setSchemas({
            status: 'error',
            message: `Custom fields failed to load: ${err instanceof Error ? err.message : 'Load failed'}`,
            retry: loadSchemas,
          }),
      );
    return () => {
      live = false;
    };
  }, [hasFormValues]);
  useEffect(() => loadSchemas(), [loadSchemas]);

  // ── comments ─────────────────────────────────────────────────────────
  const [comments, setComments] = useState<Async<KinTaleComment[]>>({ status: 'loading' });

  // Hoisted so a failed load AND a successful post can both re-run it, same
  // shape as Inbox.tsx's own load().
  const loadComments = useCallback(() => {
    let live = true;
    setComments({ status: 'loading' });
    getKinTaleComments(entry._id)
      .then((data) => live && setComments({ status: 'ready', data }))
      .catch(
        (err: unknown) =>
          live &&
          setComments({
            status: 'error',
            message: `Could not load: ${err instanceof Error ? err.message : 'Load failed'}`,
            retry: loadComments,
          }),
      );
    return () => {
      live = false;
    };
  }, [entry._id]);
  useEffect(() => loadComments(), [loadComments]);

  const [commentBody, setCommentBody] = useState('');
  // #2932: which writing voice this comment teaches. Each comment starts on Auntie.
  const [commentTrains, setCommentTrains] = useState<TrainsChoice>(DEFAULT_TRAINS_CHOICE);
  const [isPosting, setIsPosting] = useState(false);
  const [commentBanner, setCommentBanner] = useState<DetailBanner | null>(null);
  // Id of the comment this draft answers, or null for a root-level comment.
  // Same single piece of state Android (`replyTargetId`) and the wasm admin
  // (`KinTaleReportViewModel.replyTargetId`) each carry: one compose box that
  // changes what it is answering, not a second inline form per row.
  const [replyTargetId, setReplyTargetId] = useState<string | null>(null);

  async function handlePostComment() {
    const body = commentBody.trim();
    if (body === '' || isPosting) return;
    setIsPosting(true);
    setCommentBanner(null);
    try {
      await addKinTaleComment({
        taleId: entry._id,
        body,
        ...(replyTargetId !== null ? { parentCommentId: replyTargetId } : {}),
        trainsVoices: trainsVoicesOf(commentTrains),
      });
      setCommentBody('');
      setCommentTrains(DEFAULT_TRAINS_CHOICE);
      setReplyTargetId(null);
      setCommentBanner({ tone: 'success', text: replyTargetId !== null ? 'Reply posted.' : 'Comment posted.' });
      // Re-reads the thread for the authoritative new row (this callable's
      // own response carries only the new commentId, never a fabricated
      // local comment, see api/kinTaleDetail.ts#addKinTaleComment).
      loadComments();
    } catch (err) {
      setCommentBanner({
        tone: 'error',
        text: `Couldn't post comment: ${err instanceof Error ? err.message : 'unknown error'}`,
      });
    } finally {
      setIsPosting(false);
    }
  }

  // ── reaction ─────────────────────────────────────────────────────────
  const [reaction, setReaction] = useState<Async<KinTaleReaction>>({ status: 'loading' });

  const loadReaction = useCallback(() => {
    let live = true;
    setReaction({ status: 'loading' });
    getKinTaleReaction(entry._id)
      .then((data) => live && setReaction({ status: 'ready', data }))
      .catch(
        (err: unknown) =>
          live &&
          setReaction({
            status: 'error',
            message: `Could not load: ${err instanceof Error ? err.message : 'Load failed'}`,
            retry: loadReaction,
          }),
      );
    return () => {
      live = false;
    };
  }, [entry._id]);
  useEffect(() => loadReaction(), [loadReaction]);

  const [isToggling, setIsToggling] = useState(false);
  const [reactionError, setReactionError] = useState<string | null>(null);

  async function handleToggleLove() {
    if (isToggling) return;
    setIsToggling(true);
    setReactionError(null);
    try {
      // The authoritative post-toggle state, computed server-side; never
      // derived locally (api/kinTaleDetail.ts#toggleKinTaleLove's doc comment).
      const next = await toggleKinTaleLove(entry._id);
      setReaction({ status: 'ready', data: next });
    } catch (err) {
      setReactionError(`Couldn't update your reaction: ${err instanceof Error ? err.message : 'unknown error'}`);
    } finally {
      setIsToggling(false);
    }
  }

  // ── media ────────────────────────────────────────────────────────────
  const [media, setMedia] = useState<Async<KinTaleMediaItem[]>>({ status: 'loading' });
  const mediaCount = (entry.mediaFileIds ?? []).length;
  const kinfolkId = entry.kinfolkId ?? '';

  const loadMedia = useCallback(() => {
    // A report with no mediaFileIds genuinely has no photos, a known fact
    // straight off the already-streamed report doc, so this skips the network
    // round-trip entirely rather than calling out for an empty result.
    if (mediaCount === 0) {
      setMedia({ status: 'ready', data: [] });
      return undefined;
    }
    let live = true;
    setMedia({ status: 'loading' });
    getMyKinTaleMedia(entry._id, kinfolkId)
      .then((data) => live && setMedia({ status: 'ready', data }))
      .catch(
        (err: unknown) =>
          live &&
          setMedia({
            status: 'error',
            message: `Could not load: ${err instanceof Error ? err.message : 'Load failed'}`,
            retry: loadMedia,
          }),
      );
    return () => {
      live = false;
    };
  }, [entry._id, kinfolkId, mediaCount]);
  useEffect(() => loadMedia(), [loadMedia]);

  // ── share with kinfolk: preview + share link ─────────────────────────
  const [viewAsKinfolk, setViewAsKinfolk] = useState(false);
  const [shareUrl, setShareUrl] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [isSharing, setIsSharing] = useState(false);
  const [shareCopied, setShareCopied] = useState(false);

  async function handleShare() {
    if (isSharing) return;
    // The same three preflight refusals Android and the wasm admin each make
    // before calling out: a draft, an unsaved report, or a report with no
    // household to route the link to. Each maps to a real server-side refusal;
    // catching them here means a sentence instead of a callable error code.
    const problem = shareLinkPreflightError({ id: entry._id, status: entry.status ?? '', kinfolkId });
    if (problem !== null) {
      setShareError(problem);
      setShareUrl(null);
      return;
    }
    setIsSharing(true);
    setShareError(null);
    setShareUrl(null);
    setShareCopied(false);
    try {
      // includePhotos: the wasm admin and the kinfolk portal's own share dialog
      // both send true. Photos are the point of sharing a recap, and the server
      // resolves them into the scrubbed payload itself.
      const result = await createShareLink(entry._id, kinfolkId, true);
      setShareUrl(result.shareUrl);
    } catch (err) {
      setShareError(`Couldn't create a share link: ${err instanceof Error ? err.message : 'unknown error'}`);
    } finally {
      setIsSharing(false);
    }
  }

  // Who the open reply answers. Resolved off the loaded thread so the compose
  // box names a real author; an id that no longer resolves (the thread reloaded
  // without it) degrades to the neutral line rather than naming the wrong
  // person. Clearing the target is always one click away either way.
  const replyTarget =
    replyTargetId !== null && comments.status === 'ready'
      ? comments.data.find((c) => c.id === replyTargetId)
      : undefined;
  const replyTargetLine =
    replyTarget !== undefined ? `Replying to ${commentAuthorLabel(replyTarget)}.` : 'Replying to a comment.';

  async function handleCopyShareUrl() {
    if (shareUrl === null) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setShareCopied(true);
    } catch {
      // Clipboard access can be denied (permissions, an insecure context). The
      // url stays on screen and selectable, so this is a lost convenience, not
      // a failed action worth its own error banner. Same call the kinfolk
      // portal's ShareKinTaleDialog makes.
      setShareCopied(false);
    }
  }

  const headline = kinfolkPreviewHeadline({
    title,
    bodyCopy,
    authorDisplayName,
    kinfolkName: entry.kinfolkName ?? '',
  });
  const tone = kinTaleStateTone(state);
  // #2007: the tab names the KinTale by the headline its cover shows.
  useRecordTitle(headline);

  // The rail's kin list, the same resolution the mood pills use: an id that
  // does not resolve renders as the id, never as a fabricated name.
  const kinList = (
    <AsyncRegion
      state={kin}
      what="kin"
      isEmpty={() => false}
      empty={null}
      loading={<LoadingRow label="Loading kin&hellip;" className="kintale-detail__hint" />}
    >
      {() => (
        <ul className="kintale-detail__kin-list">
          {kinIds.map((kinId) => {
            const found = kinOnTale(kinId);
            // `Kin` is the same kind of cast over raw document data as
            // KinTaleEntry: a resolved kin doc can still be missing
            // name/species, which must degrade to the existing
            // 'Unnamed kin' / no-species rendering, never throw.
            const foundName = found?.name ?? '';
            const foundSpecies = found?.species ?? '';
            return (
              <li key={kinId} className="kintale-detail__kin-chip">
                {found ? (
                  <>
                    {foundName.trim() !== '' ? foundName : 'Unnamed kin'}
                    {foundSpecies.trim() !== '' ? ` (${foundSpecies})` : ''}
                  </>
                ) : (
                  NO_NAME_ON_FILE
                )}
              </li>
            );
          })}
        </ul>
      )}
    </AsyncRegion>
  );

  return (
    <>
      {/* The mock's cover, drawn by the kit band: the headline as the title,
          the visit's time as the detail, "From Auntie for the Wrens" under it,
          the status and service pills as the badges. The trail replaces the
          mock's "KinTale · Visit Recap" eyebrow (a heading carries one or the
          other, never both), and its last step is the headline so the crumb
          names the page. */}
      <DenScreenHeading
        crumbs={[{ label: 'KinTales', onSelect: onClose }, { label: headline }]}
        title={headline}
        detail={when}
        subtitle="The recap, the comment thread, and the reaction, all in one place."
        badges={
          <>
            <StatusPill label={info.chipLabel} tone={tone} />
            {serviceName !== '' ? <ServicePill serviceType={serviceType} label={serviceName} /> : null}
          </>
        }
        trailing={
          <div className="kintale-detail__actions">
            {onEdit && mayEdit ? <GhostButton label="Edit" onClick={() => onEdit(entry._id)} /> : null}
            {/* #1631: an unsent draft can be deleted. Only where the server
                would allow it, so the control is never a refusal. */}
            {onDeleted && canDeleteKinTaleDraft(entry) ? (
              <DeleteKinTaleDraftButton
                reportId={entry._id}
                household={entry.kinfolkName ?? ''}
                onDeleted={onDeleted}
              />
            ) : null}
            <GhostButton label="Close" onClick={onClose} />
          </div>
        }
      >
        <p className="kintale-detail__from">
          {authorDisplayName.trim() !== '' ? (
            <>
              From <b>{authorDisplayName}</b> for <b>{household}</b>
            </>
          ) : (
            <>
              For <b>{household}</b>
            </>
          )}
        </p>
      </DenScreenHeading>

      {/* The mock's `.sentbanner`, its words verbatim from the source screen. */}
      {state === 'sent' && <Banner tone="success">This KinTale has been sent.</Banner>}

      <div className="kintale-detail__cols">
        <div className="kintale-detail__col">
          <DenPanel title="The tale" detail={channel ? `Sent via ${channel}.` : undefined}>
            <p className="kintale-detail__body">{bodyCopy.trim() !== '' ? bodyCopy : '(empty body)'}</p>
          </DenPanel>

          {mediaCount > 0 && (
            <DenPanel title="Photos" meta={`${String(mediaCount)} attached`}>
              <AsyncRegion
                state={media}
                what="photos"
                isEmpty={(data) => data.length === 0}
                empty={<EmptyHint>No photos could be resolved for this recap.</EmptyHint>}
              >
                {(data) => (
                  <ul className="kintale-detail__media-grid">
                    {data.map((item) => (
                      <li key={item.id} className="kintale-detail__media-tile">
                        {kinTaleMediaKindOf(item.contentType) === 'image' ? (
                          <a href={item.url} target="_blank" rel="noreferrer">
                            <img
                              src={item.url}
                              alt="KinTale attachment"
                              loading="lazy"
                              className="kintale-detail__media-img"
                            />
                          </a>
                        ) : (
                          <a href={item.url} target="_blank" rel="noreferrer" className="kintale-detail__media-link">
                            View attachment
                          </a>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </AsyncRegion>
            </DenPanel>
          )}

          {/* #2057: the Moments ticked on this tale, one line per task with the
              Kin it was done for. Absent when nothing was ticked. */}
          {doneTasks.length > 0 && (
            <DenPanel title="Moments" meta={`${String(doneTasks.length)} ticked`}>
              <ul className="kintale-detail__moments" aria-label="Moments ticked">
                {doneTasks.map((task) => (
                  <li key={task.key} className="kintale-detail__moment">
                    {doneTaskLabel(task, kinNameOf)}
                  </li>
                ))}
              </ul>
            </DenPanel>
          )}
          {/* PET MOOD, drawn from the report mock's own "Pet mood" block: one
              pill per kin, `MoodOption.emoji + label`, with the kin's name
              trailing in the muted mono style. The flag defaults TRUE on all
              three clients (`lib/kinTale/model.ts` DEFAULT_KINTALE_TEMPLATE,
              desktop `KinTaleModels.kt:145`, android `KinTaleTemplate.kt:38`),
              and this is the live rendering.

              NO SECTION when the template has moods off, when nothing was
              recorded, or when every recorded entry was malformed. An empty
              "Kin mood" panel would read as "no pet had a mood", which is a
              claim the data does not make; the desktop read view refuses the
              same way ("Renders nothing when there are no selections (no faked
              pills)").

              The `petMoodEnabled` half is a DELIBERATE DIVERGENCE from that
              desktop read view, which checks only the flag and the selections.
              Both COMPOSERS check `petMoodEnabled` before offering the section
              at all (android `KinTaleReportScreen.kt:295`, desktop
              `KinTaleComposeScreen.kt`), so a template with moods off is one
              the auntie was never asked the question under. Stale selections
              a previous template left behind are not evidence the section
              belongs. */}
          {moods.length > 0 && (
            <DenPanel title="Kin mood" subtitle="How each Kin was on this visit.">
              <ul className="kintale-detail__moods">
                {moods.map((row) => {
                  // Same kin resolution the rail uses, and the same refusal:
                  // an id that does not resolve says no name is on file (#1797), never
                  // the id and never a fabricated name. The stream still loading is that case too.
                  const found = kinOnTale(row.kinId);
                  const foundName = found?.name ?? '';
                  return (
                    <li key={row.kinId} className="kintale-detail__mood" data-resolved={row.resolved ? 'true' : 'false'}>
                      <span className="kintale-detail__mood-label">{row.label}</span>
                      <span className="kintale-detail__mood-kin">
                        {found && foundName.trim() !== '' ? foundName : NO_NAME_ON_FILE}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </DenPanel>
          )}

          {/* CUSTOM FIELDS: answers to admin-authored `form_schemas` placed on
              KinTales. NO MOCK COVERS THIS BLOCK (the report mock draws mood
              pills but nothing for form_schemas answers), so it deliberately
              invents no new visual language: it borrows Android's section
              title verbatim ("Custom fields", `KinTaleReportScreen.kt:275`)
              and reuses the rail's definition-list markup.

              The panel exists only when the report stored answers, so a recap
              with none costs no callable and shows no empty shell. A schema
              that fails to load is surfaced, never swallowed, matching how the
              Android composer treats the same failure. */}
          {hasFormValues && (
            <DenPanel title="Custom fields" subtitle="Answers to the KinTale form this Den authored.">
              <AsyncRegion state={schemas} what="the custom fields" isEmpty={() => false} empty={null}>
                {(data) => {
                  const rows = customFieldRows(entry.formValues, data);
                  // Every stored key failed to resolve to a field that still
                  // exists. Say that, rather than printing raw keys beside the
                  // answers as though they were the questions.
                  if (rows.length === 0) {
                    return <EmptyHint>No custom field on this Den&rsquo;s KinTale form matches what this recap recorded.</EmptyHint>;
                  }
                  return (
                    <dl className="kintale-detail__who">
                      {rows.map((row) => (
                        <div key={row.key} className="kintale-detail__who-row">
                          <dt>{row.label}</dt>
                          <dd>{row.value}</dd>
                        </div>
                      ))}
                    </dl>
                  );
                }}
              </AsyncRegion>
            </DenPanel>
          )}

          {/* Only a SENT report has anything a kinfolk should read, so the
              whole panel is absent on a draft rather than offering a control
              whose only possible outcome is a refusal (the Buttons.tsx
              ControlShell rule this screen already applies to Edit: no live
              no-op). Both other admins gate the same way: Android's
              ShareSection call site and the wasm's ViewAsKinfolkBar each
              render only in the SENT view. */}
          {state === 'sent' && (
            <DenPanel
              title="Share with kinfolk"
              subtitle="Preview how the kinfolk reads this update, or create a link to share it."
            >
              <div className="kintale-detail__share-actions">
                <GhostButton
                  label={viewAsKinfolk ? 'Hide kinfolk view' : 'View as kinfolk'}
                  onClick={() => setViewAsKinfolk((on) => !on)}
                />
                <PrimaryButton
                  label={isSharing ? 'Creating…' : 'Share link'}
                  onClick={() => void handleShare()}
                  disabled={isSharing}
                  busy={isSharing}
                />
              </div>

              {shareError && <Banner tone="error">{shareError}</Banner>}

              {shareUrl !== null && (
                <div className="kintale-detail__share-result">
                  <span className="kintale-detail__label">Share link</span>
                  {/* Readonly rather than plain text: the url stays selectable and
                      copyable by hand when the clipboard API is unavailable. */}
                  <input
                    className="kintale-detail__share-url"
                    type="text"
                    readOnly
                    value={shareUrl}
                    aria-label="Share link"
                    onFocus={(e) => e.currentTarget.select()}
                  />
                  <div className="kintale-detail__share-copy">
                    <GhostButton label={shareCopied ? 'Copied' : 'Copy link'} onClick={() => void handleCopyShareUrl()} />
                  </div>
                </div>
              )}

              {viewAsKinfolk && (
                // The kinfolk-facing read of this recap: headline, narrative, photos.
                // No Edit, no Send, no reaction control, and no admin-only record of
                // any kind. Dossiers and 411 notes are admin-only, and are neither
                // read nor rendered anywhere on this screen.
                <section className="kintale-detail__preview" aria-label="Kinfolk view">
                  <p className="kintale-detail__preview-eyebrow">KINFOLK VIEW</p>
                  <h3 className="kintale-detail__preview-headline">{headline}</h3>
                  <p className="kintale-detail__preview-body">{kinfolkPreviewBody({ bodyCopy })}</p>
                  {/* #2057: the visit line and the care task chips, as the
                      household's feed draws them. */}
                  {kinfolkVisit !== '' && <p className="kintale-detail__preview-visit">{kinfolkVisit}</p>}
                  {doneTasks.length > 0 && (
                    <div className="kintale-detail__preview-tasks">
                      <p className="kintale-detail__preview-eyebrow">Care tasks done this visit</p>
                      <ul className="kintale-detail__preview-chips">
                        {doneTasks.map((task) => (
                          <li key={task.key} className="kintale-detail__preview-chip">
                            {doneTaskLabel(task, kinNameOf)}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {media.status === 'ready' && media.data.length > 0 && (
                    <ul className="kintale-detail__media-grid">
                      {media.data.map((item) => (
                        <li key={item.id} className="kintale-detail__media-tile">
                          {kinTaleMediaKindOf(item.contentType) === 'image' ? (
                            <img src={item.url} alt="KinTale attachment" loading="lazy" className="kintale-detail__media-img" />
                          ) : (
                            <a href={item.url} target="_blank" rel="noreferrer" className="kintale-detail__media-link">
                              View attachment
                            </a>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </DenPanel>
          )}

          {reachedHousehold && (
          <>
          {/* #2461: an Auntie reads the loves; the Love button is the owner's. */}
          <DenPanel title="Reaction">
            <AsyncRegion state={reaction} what="the reaction" isEmpty={() => false} empty={null}>
              {(data) => (
                <div className="kintale-detail__reaction-row">
                  {!isAuntie && (
                    <PrimaryButton
                      label={data.loved ? 'Loved' : 'Love this'}
                      onClick={() => void handleToggleLove()}
                      disabled={isToggling}
                      busy={isToggling}
                    />
                  )}
                  <span className="kintale-detail__reaction-summary">{loveSummaryLabel(data.loved, data.loveCount)}</span>
                </div>
              )}
            </AsyncRegion>
            {reactionError && <Banner tone="error">{reactionError}</Banner>}
          </DenPanel>

          {/* The mock's "Replies": the thread, then the reply composer under it. */}
          <DenPanel title="Replies">
            <AsyncRegion
              state={comments}
              what="comments"
              isEmpty={(data) => data.length === 0}
              empty={<EmptyHint>No comments yet.</EmptyHint>}
            >
              {(data) => (
                <ul className="kintale-detail__comment-list">
                  {/* One level of nesting, the depth both other admins render and
                      the only depth their Reply affordance can create. */}
                  {buildCommentThread(data).map(({ comment: c, isReply }) => (
                    <li
                      key={c.id}
                      className={`kintale-detail__comment-row${isReply ? ' kintale-detail__comment-row--reply' : ''}`}
                      data-reply={isReply ? 'true' : 'false'}
                      data-reply-target={replyTargetId === c.id ? 'true' : 'false'}
                    >
                      <span className="kintale-detail__comment-head">
                        <span className="kintale-detail__comment-author">{commentAuthorLabel(c)}</span>
                        <time className="kintale-detail__comment-when" dateTime={commentMachineTime(c.createdAtMs)}>
                          {commentWhen(c.createdAtMs)}
                        </time>
                        <span className="kintale-detail__comment-reply">
                          <GhostButton
                            label={replyTargetId === c.id ? 'Replying' : 'Reply'}
                            onClick={() => setReplyTargetId(c.id)}
                            disabled={isPosting}
                          />
                        </span>
                      </span>
                      <p className="kintale-detail__comment-body">{c.body}</p>
                    </li>
                  ))}
                </ul>
              )}
            </AsyncRegion>

            <div className="kintale-detail__add-comment" data-replying-to={replyTargetId ?? ''}>
              {replyTargetId !== null && (
                <div className="kintale-detail__reply-target">
                  <span>{replyTargetLine}</span>
                  <GhostButton label="Cancel reply" onClick={() => setReplyTargetId(null)} disabled={isPosting} />
                </div>
              )}
              <label className="kintale-detail__field">
                <span className="kintale-detail__label">{replyTargetId !== null ? 'Your reply' : 'Add a comment'}</span>
                <textarea
                  value={commentBody}
                  onChange={(e) => setCommentBody(e.target.value)}
                  placeholder="Say something back…"
                  className="kintale-detail__textarea"
                  rows={3}
                  disabled={isPosting}
                />
              </label>
              <VoiceChoice value={commentTrains} onChange={setCommentTrains} disabled={isPosting} />
              {commentBanner && <Banner tone={commentBanner.tone}>{commentBanner.text}</Banner>}
              <div className="kintale-detail__add-comment-actions">
                <PrimaryButton
                  label={isPosting ? 'Posting…' : replyTargetId !== null ? 'Post reply' : 'Post comment'}
                  onClick={() => void handlePostComment()}
                  disabled={commentBody.trim() === '' || isPosting}
                  busy={isPosting}
                />
              </div>
            </div>
          </DenPanel>
          </>
          )}
        </div>

        {/* The mock's right rail: who it goes to, the visit's own facts, then
            the delivery receipt on a SENT report. All three are read straight
            off the report doc, so a blank field says "Not recorded" rather
            than rendering an empty value that looks like a bug. */}
        <aside className="kintale-detail__col kintale-detail__rail" aria-label="Who and when">
          <DenPanel title="Goes to" subtitle="Household, kin, and author of this recap.">
            <dl className="kintale-detail__who">
              <div className="kintale-detail__who-row">
                <dt>Household</dt>
                <dd>{household}</dd>
              </div>
              {authorDisplayName.trim() !== '' && (
                <div className="kintale-detail__who-row">
                  <dt>Author</dt>
                  <dd>{authorDisplayName}</dd>
                </div>
              )}
            </dl>
            {kinIds.length > 0 ? kinList : <EmptyHint>No kin recorded on this recap.</EmptyHint>}
          </DenPanel>

          <DenPanel title="Visit" subtitle="The KinCare this recap belongs to.">
            <dl className="kintale-detail__who">
              <div className="kintale-detail__who-row">
                <dt>Service</dt>
                <dd>{serviceName !== '' ? serviceName : 'Not recorded'}</dd>
              </div>
              <div className="kintale-detail__who-row">
                <dt>Visit date</dt>
                <dd className="kintale-detail__mono">{railWhen(entry.visitDate ?? '')}</dd>
              </div>
              <div className="kintale-detail__who-row">
                <dt>Arrived</dt>
                <dd className="kintale-detail__mono">{railWhen(entry.arrivedAt ?? '')}</dd>
              </div>
            </dl>
          </DenPanel>

          {state === 'sent' && (
            <DenPanel title="Delivery" subtitle="When and how this recap went out.">
              <dl className="kintale-detail__who">
                <div className="kintale-detail__who-row">
                  <dt>Sent at</dt>
                  <dd className="kintale-detail__mono">{railWhen(entry.sentAt ?? '')}</dd>
                </div>
                <div className="kintale-detail__who-row">
                  <dt>Sent via</dt>
                  <dd className="kintale-detail__mono">{channel ?? 'Not recorded'}</dd>
                </div>
              </dl>
            </DenPanel>
          )}
        </aside>
      </div>
    </>
  );
}
