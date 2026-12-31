import { useEffect, useMemo, useState } from 'react';
import { KINTALES_QUERY, visitKinTalesQuery, type KinTaleEntry } from '../api/kinTales';
import { SESSIONS_QUERY, type SessionEntry } from '../api/sessions';
import {
  awaitKinTaleSendNotice,
  saveKinTaleDraft,
  sendKinTale,
  hasKinTaleContent,
  type KinTaleDraft,
} from '../api/kinTalesWrite';
import {
  KINTALE_TEMPLATES_QUERY,
  decodeCareTaskCopy,
  decodeKinTaleTemplate,
  pickTemplateForService,
  templateForKinTale,
  templateIdForWire,
} from '../api/kinTaleTemplates';
import { getMediaFilesByIds, type MediaFile } from '../api/gallery';
import { getKin, getKinByCardId, type KinDetail } from '../api/kinView';
import { decodePetMoodSelections } from '../lib/kinTaleMood';
import { getKinfolkProfile, type KinfolkProfile } from '../api/kinfolkProfile';
import type { KinTaleTemplate } from '../lib/kinTale/model';
import { isSavedVisitDraft } from '../lib/kinTaleDraftVisits';
import {
  decodeFieldResponses,
  perPetChecklistRows,
  perVisitChecklistRows,
  tickedCareTasks,
  setChecklistResponse,
  type ChecklistContext,
  type ChecklistRow,
} from '../lib/kinTaleChecklist';
import { kinTaleGpsBlock } from '../lib/kinTaleGps';
import { projectRoute } from '@tribetails/geo';
import { sessionState } from '../lib/sessionFormat';
import { useCollection } from '../lib/firestore';
import { DenScreenHeading, DenPanel, EmptyHint, InfoTip, ServicePill, StatusPill } from '../components/DenScreenKit';
import { kinTaleState, kinTaleWhen } from '../lib/kinTaleFormat';
import { AsyncRegion } from '../components/AsyncRegion';
import { PrimaryButton, GhostButton } from '../components/Buttons';
import { DeleteKinTaleDraftButton } from '../components/DeleteKinTaleDraftButton';
import { canDeleteKinTaleDraft } from '../api/kinTaleReportDraftDelete';
import { Dialog } from '../components/Dialog';
import { Banner } from '../components/Banner';
import { GenerateButton, type GeneratedDraft } from '../components/GenerateButton';
import { voiceName, type WritingVoice } from '../lib/voices';
import { MediaUploadDialog } from '../components/MediaUploadDialog';
import { mediaCaption, mediaPreviewUrl } from '../lib/mediaFormat';
import { validateKinTaleDraft, type KinTaleDraftErrors } from '../lib/kinTaleDraftSchema';
import { useToast } from '../components/Toast';
import { bookingServiceName } from '../lib/bookingFormat';
import { useBookingCatalog } from '../lib/useBookingCatalog';
import { useIsAuntie } from '../lib/useIsAuntie';
import { useAuth } from '../lib/auth';
import { canEditKinTale } from '../lib/kinTaleEditAccess';
import { useHouseholdNoticePreview } from '../lib/useHouseholdNoticePreview';
import {
  householdNoticeConfirmLine,
  householdNoticeResultLine,
  withHouseholdLine,
} from '../lib/householdNoticeWords';
import './KinTaleCompose.css';
import { VoiceChoice } from '../components/VoiceChoice';
import { DEFAULT_TRAINS_CHOICE, trainsVoicesOf, type TrainsChoice } from '../lib/voices';

/**
 * KinTale COMPOSE / EDIT, the create/edit surface `KinTales.tsx` deferred (its
 * own doc comment: "composing or editing a KinTale (KinTaleComposeScreen) ...
 * separate, not-yet-built surface"). Ports the wasm's `KinTaleComposeScreen.kt`
 * and Android's `KinTaleReportScreen.kt`: title, recap body, the
 * household/session it belongs to, the TEMPLATE the recap is captured under,
 * the PER-ITEM CHECKLIST that template defines, the PHOTO strip, the visit's
 * GPS route, save-draft and send-with-confirm.
 *
 * STILL OUT OF SCOPE HERE, and living on other surfaces rather than cut: the
 * comment thread and the share link (`KinTaleDetail.tsx`, the read view);
 * authoring a template (`KinTaleTemplates.tsx`, which the template block links
 * to). Per-pet mood chips and custom `form_schemas` answers are READ on the web
 * (`KinTaleDetail.tsx` renders both, issue #397 item 5) but are still AUTHORED
 * only on Android and the desktop console; `saveKinTaleDraft`'s `{ merge: true }`
 * preserves rather than erases them when another platform wrote them, which is
 * why this screen can leave them alone safely.
 *
 * TWO ENTRY MODES, mirroring how a real KinTale always starts:
 *  - EDIT: `kinTaleId` given. Loads the existing `kin_care_reports` row (off
 *    the same bounded `KINTALES_QUERY` stream `KinTales.tsx` already uses, so
 *    this screen opens no second listener class) and lets the auntie revise
 *    it.
 *  - NEW: `sessionId` given (or picked inline, see `SessionPicker` below).
 *    Scaffolds a blank draft off the parent `kin_care_sessions` row and the
 *    template that session's service type resolves to, mirroring the wasm's
 *    `scaffoldReport(session, template)`, UNLESS the visit already has a saved
 *    draft, which reopens instead (#2040, `savedDraftForVisit`). A template supplies the checklist, the
 *    section flags and, since #2050, the words the message OPENS with: its
 *    "Default message to kinfolk" (`defaultEmailMessage`) is put in the body
 *    once, when the new tale is started, and is the Auntie's to change from
 *    there. The headline still starts blank. A reopened draft is never refilled.
 *  - Neither prop given: the screen shows an inline picker over
 *    `SESSIONS_QUERY`, restricted to sessions that have actually happened
 *    (DEPARTED or COMPLETED, a positive membership test, never a negation of
 *    the four in-progress/cancelled states), matching the wasm's own entry
 *    point ("opens after a Kin Care is DEPARTED", `KinTaleComposeScreen.kt`'s
 *    doc comment). A SCHEDULED/ON_MY_WAY/ARRIVED visit has no recap to write
 *    yet.
 *
 * SEND is gated behind a confirm `Dialog`: sending is outward-facing (the
 * Kinfolk sees it), so it gets the same "are you sure" the delete-schema flow
 * in `FormSchemas.tsx` uses for its own irreversible action. Save Draft has no
 * such gate, it's the safe, reversible action.
 *
 * THE CHECKLIST AND THE SENT COPY. Operator ruling 2026-11-12 (#2058, "stamp
 * at send") reverses the 2026-08-23 ruling on issue #397: a sent tale keeps its
 * own copy of the care tasks, taken by the server in the write that sends it
 * (`sendKinTaleReport`), and editing or deleting the template never changes
 * it. So a DRAFT is composed against its template (by its stored
 * `templateId`), and a SENT tale against its own copy
 * (`api/kinTaleTemplates.ts#templateForKinTale`). Unticking still writes
 * `boolValue: false` rather than deleting the entry; a tick changed on a sent
 * tale is relabelled into the copy by the server (`onKinTaleUpdate`).
 */

export interface KinTaleComposeProps {
  /** Edit an existing report. */
  kinTaleId?: string;
  /** Start a brand-new draft scaffolded from this Kin Care session. */
  sessionId?: string;
  /**
   * NARROW THE SESSION PICKER TO ONE HOUSEHOLD.
   *
   * Meant for a caller that already knows whose KinTale it is but not which
   * visit it recaps, so the operator doesn't have to find theirs among every
   * household's eligible sessions. The household profile's hero used to be
   * that caller; #676 removed its "New KinTale" button, and nothing else
   * passes this prop today, so it is currently dead on every call site. Left
   * in place rather than pulled, since narrowing by household is still the
   * right shape for whatever the next entry point into this screen turns
   * out to be.
   */
  kinfolkId?: string;
  /**
   * An Auntie is signed in, from the access the admin layout resolved before
   * the screen drew. Two controls here end in a refusal for her, so neither is
   * drawn: "Ask Auntie" (`/api/generate` refuses a caretaker, because it reads
   * the household dossier) and Delete draft (`deleteKinTaleReportDraft` is
   * destructive, the owner's). Writing, photos, Save draft and Send are hers.
   */
  isAuntie?: boolean;
  onClose: () => void;
}

// ── pure helpers, unit-tested directly ──────────────────────────────────────

/**
 * Positive membership: only a session that has actually happened (DEPARTED or
 * COMPLETED) is eligible to start a new KinTale from, matching the wasm's own
 * entry point. A positive test against the two states that qualify, never a
 * negation of the other five (the AO-12 convention `lib/sessionFormat.ts`
 * already documents).
 */
export function isKinTaleEligibleSession(status: string): boolean {
  const state = sessionState(status);
  return state === 'departed' || state === 'completed';
}

/**
 * Send-button label bound to the REAL recipient household, ported verbatim
 * from the wasm's `kinTaleSendLabel` (`KinTaleComposeScreen.kt`): never a
 * hardcoded sample household, falls back to neutral copy when blank.
 */
export function kinTaleSendLabel(recipient: string): string {
  return recipient.trim() === '' ? 'Send KinTale' : `Send to ${recipient}`;
}

/**
 * Scaffold a blank new draft off the session it will belong to and the template
 * that session resolves to. Mirrors the wasm's `scaffoldReport(session,
 * template)`.
 *
 * Every read is defaulted because `SessionEntry` is a CAST over raw Firestore
 * data, not a validation of it: `serviceType` is absent on 76 of the 99 live
 * `kin_care_sessions`. An undefined leaking into `KinTaleDraft` here would not
 * just blank the compose screen, it would be WRITTEN BACK to the report doc by
 * `saveKinTaleDraft`, so the default has to happen at the read.
 *
 * The template contributes `templateId`, and only after `templateIdForWire`
 * strips the built-in sentinel to `''`, and, since #2050, the message the body
 * OPENS with ({@link templateDefaultMessage}). The template editor has always
 * promised "Anything typed here opens the recap's note; Auntie can still
 * change it for each visit", and no composer kept it: the note opened empty
 * and the sent tale never carried the message. It is put in ONCE, here, where
 * a new tale is started. Reopening a saved draft goes through
 * `draftFromKinTaleEntry`, so a body the Auntie changed or emptied is never
 * refilled. The headline is still hers alone.
 */
export function scaffoldKinTaleDraft(session: SessionEntry, template: KinTaleTemplate): KinTaleDraft {
  return {
    sessionId: session._id,
    kinfolkId: session.kinfolkId ?? '',
    kinfolkName: session.kinfolkName ?? '',
    kinIds: session.kinIds ?? [],
    serviceType: session.serviceType ?? '',
    visitDate: session.startTime ?? '',
    arrivedAt: session.arrivedAt ?? '',
    title: '',
    titleGeneratedByAi: false,
    bodyCopy: templateDefaultMessage(template),
    mediaFileIds: [],
    templateId: templateIdForWire(template),
    fieldResponses: {},
  };
}

/**
 * #2050: the message a template opens a new tale with, as typed. A message of
 * spaces alone is no message, so the note keeps its placeholder. A template
 * read before the field existed has none.
 */
export function templateDefaultMessage(template: Pick<KinTaleTemplate, 'defaultEmailMessage'>): string {
  const message = typeof template.defaultEmailMessage === 'string' ? template.defaultEmailMessage : '';
  return message.trim() === '' ? '' : message;
}

/**
 * #2052: the Auntie's own notes, kept from the moment she took a draft so
 * "Back to my notes" can put them back. `draftBody` is the draft as it went
 * in, which is how a later Ask Auntie tells her notes from Auntie's words.
 */
export interface KeptNotes {
  notes: string;
  draftBody: string;
  title: string;
  titleGeneratedByAi: boolean;
}
/**
 * #2052: put the draft Auntie offered into the tale. The note takes the draft;
 * the headline takes Auntie's only when the Auntie has not typed one, because
 * a headline she typed is hers.
 */
export function withAuntieDraft(draft: KinTaleDraft, offered: GeneratedDraft): KinTaleDraft {
  const takeTitle = draft.title.trim() === '' && offered.title.trim() !== '';
  return {
    ...draft,
    bodyCopy: offered.body,
    title: takeTitle ? offered.title : draft.title,
    titleGeneratedByAi: takeTitle ? true : draft.titleGeneratedByAi,
  };
}
/**
 * #2052: put the Auntie's notes back. The headline goes back too, but only
 * while it is still the one Auntie wrote: one typed since is left alone.
 */
export function withNotesRestored(draft: KinTaleDraft, kept: KeptNotes): KinTaleDraft {
  const headlineIsAunties = draft.titleGeneratedByAi && !kept.titleGeneratedByAi;
  return {
    ...draft,
    bodyCopy: kept.notes,
    title: headlineIsAunties ? kept.title : draft.title,
    titleGeneratedByAi: headlineIsAunties ? kept.titleGeneratedByAi : draft.titleGeneratedByAi,
  };
}
/**
 * #2052: what Ask Auntie works from. Her notes, always. While the note still
 * holds the draft exactly as Auntie wrote it, the notes are the ones kept from
 * before, so asking again never feeds a draft back in as though the Auntie had
 * said it. Once she has changed the note, the note is her words again.
 */
export function notesForAuntie(bodyCopy: string, kept: KeptNotes | null): string {
  return kept !== null && bodyCopy === kept.draftBody ? kept.notes : bodyCopy;
}
/**
 * #2052: the notes a SAVED draft still holds, for a composer that was closed
 * and reopened. Null when it holds none. The headline comes back as it stands
 * now, so "Back to my notes" after a reopen puts the note back and leaves the
 * headline alone: which of the two wrote it is no longer known for certain.
 */
export function keptNotesOnDraft(draft: KinTaleDraft): KeptNotes | null {
  const notes = draft.keptNotes ?? '';
  if (notes.trim() === '') return null;
  return {
    notes,
    draftBody: draft.keptNotesDraft ?? '',
    title: draft.title,
    titleGeneratedByAi: draft.titleGeneratedByAi,
  };
}
/**
 * Rehydrate an editable draft off an already-streamed `KinTaleEntry` row.
 * Defaulted for the same reason as `scaffoldKinTaleDraft` above.
 *
 * `templateId` is taken from the DOCUMENT, never re-resolved from the service
 * type, so reopening a draft rebuilds the checklist the operator actually
 * ticked; `api/kinTaleTemplates.ts#templateForDraft` spells out what
 * re-resolving would cost. `fieldResponses` goes through
 * `decodeFieldResponses` because it is a nested shape a cast would promise
 * without checking.
 */
export function draftFromKinTaleEntry(report: KinTaleEntry): KinTaleDraft {
  return {
    _id: report._id,
    sessionId: report.sessionId ?? '',
    kinfolkId: report.kinfolkId ?? '',
    kinfolkName: report.kinfolkName ?? '',
    kinIds: report.kinIds ?? [],
    serviceType: report.serviceType ?? '',
    visitDate: report.visitDate ?? '',
    arrivedAt: report.arrivedAt ?? '',
    title: report.title ?? '',
    titleGeneratedByAi: report.titleGeneratedByAi ?? false,
    bodyCopy: report.bodyCopy ?? '',
    mediaFileIds: report.mediaFileIds ?? [],
    templateId: report.templateId ?? '',
    fieldResponses: decodeFieldResponses(report.fieldResponses),
    petMoodSelections: decodePetMoodSelections(report.petMoodSelections),
    // #2052: a draft saved before these existed has neither, and loads as
    // "nothing to put back". Anything that is not text is read the same way.
    keptNotes: typeof report.keptNotes === 'string' ? report.keptNotes : '',
    keptNotesDraft: typeof report.keptNotesDraft === 'string' ? report.keptNotesDraft : '',
  };
}

/** Descending string order; a missing value sorts last. */
function newestFirst(a: string | undefined, b: string | undefined): number {
  const x = a ?? '';
  const y = b ?? '';
  return x === y ? 0 : x < y ? 1 : -1;
}

/**
 * #2040: the saved draft a visit's "Send the KinTale" reopens, or null when the
 * visit has none and the composer should start a new one.
 *
 * Only a row that is positively a DRAFT, was never sent, and belongs to this
 * visit counts. A visit is meant to hold one draft; if two were ever saved (two
 * tabs, or a phone and a desk), the NEWEST wins: latest `updatedAt`, then
 * `createdAt`, then id. That is the order the desktop console already opens a
 * visit's drafts in (`orderVisitReports`), and Android uses the same rule.
 */
export function savedDraftForVisit(reports: readonly KinTaleEntry[], sessionId: string): KinTaleEntry | null {
  if (sessionId.trim() === '') return null;
  // #2257: the same test the Auntie Time board marks a card by.
  const drafts = reports.filter((r) => (r.sessionId ?? '') === sessionId && isSavedVisitDraft(r));
  drafts.sort(
    (a, b) => newestFirst(a.updatedAt, b.updatedAt) || newestFirst(a.createdAt, b.createdAt) || newestFirst(a._id, b._id),
  );
  return drafts[0] ?? null;
}

/**
 * Load the kin and household a checklist condition evaluates against.
 *
 * ONE-SHOT reads, not listeners: the answer only changes when a pet's record is
 * edited elsewhere mid-compose, and a live listener per kin would open a
 * listener class this screen deliberately avoids opening.
 *
 * FAIL-SOFT per kin, unlike `getKin`'s own contract. `getKin` throws on a
 * missing doc because a kin is only ever opened from an existing Directory card;
 * here the ids come from a session's denormalized `kinIds`, where a pet that has
 * since been deleted is an ordinary state. One unreadable kin costs that kin's
 * rows, never the composer. The same goes for the household: without it the
 * KINFOLK_* condition sources read blank, which the engine already handles.
 */
function useChecklistContext(draft: KinTaleDraft | null): ChecklistContext {
  const kinIdsKey = draft ? draft.kinIds.join(',') : '';
  const kinfolkId = draft?.kinfolkId ?? '';
  const serviceType = draft?.serviceType ?? '';

  const [kinList, setKinList] = useState<KinDetail[]>([]);
  const [kinfolk, setKinfolk] = useState<KinfolkProfile | null>(null);

  useEffect(() => {
    let cancelled = false;
    const ids = kinIdsKey === '' ? [] : kinIdsKey.split(',');
    if (ids.length === 0) {
      setKinList([]);
      return;
    }
    void Promise.all(ids.map((id) => getKin(id).catch(() => null)))
      .then(async (loaded) => {
        // #2538: an id with no record of its own may be the Kin's card id. It is
        // found by that, unless its record is already on this visit (two ids
        // are never one Kin). The row keeps the stored id, so answers and moods
        // kept under it still attach.
        const named = new Set(loaded.filter((k): k is KinDetail => k !== null).map((k) => k._id));
        const byCard = await Promise.all(
          ids.map((id, i) =>
            loaded[i] !== null ? Promise.resolve(null) : getKinByCardId(kinfolkId, id).catch(() => null),
          ),
        );
        return loaded.map((k, i) => {
          if (k !== null) return k;
          const hit = byCard[i];
          if (hit == null || named.has(hit.recordId)) return null;
          named.add(hit.recordId);
          return hit.detail;
        });
      })
      .then((resolved) => {
        if (cancelled) return;
        setKinList(resolved.filter((k): k is KinDetail => k !== null));
      });
    return () => {
      cancelled = true;
    };
  }, [kinIdsKey, kinfolkId]);

  useEffect(() => {
    let cancelled = false;
    if (kinfolkId === '') {
      setKinfolk(null);
      return;
    }
    void getKinfolkProfile(kinfolkId)
      .catch(() => null)
      .then((p) => {
        if (!cancelled) setKinfolk(p);
      });
    return () => {
      cancelled = true;
    };
  }, [kinfolkId]);

  return useMemo(
    () => ({ session: { serviceType }, kinList, kinfolk }),
    [serviceType, kinList, kinfolk],
  );
}

/**
 * The `media_files` docs behind a draft's `mediaFileIds`, refreshed whenever
 * that list changes. Reading by id rather than by session is argued in
 * `api/gallery.ts#getMediaFilesByIds`.
 *
 * A failed read leaves the strip empty rather than raising a banner: the ids are
 * still on the draft and still send correctly, so a thumbnail that will not load
 * is not worth telling the operator their tale is broken. The upload path's own
 * failures DO surface, in the dialog that owns them.
 */
function useAttachedMedia(mediaFileIds: readonly string[]): MediaFile[] {
  const key = mediaFileIds.join(',');
  const [media, setMedia] = useState<MediaFile[]>([]);
  useEffect(() => {
    let cancelled = false;
    const ids = key === '' ? [] : key.split(',');
    if (ids.length === 0) {
      setMedia([]);
      return;
    }
    void getMediaFilesByIds(ids)
      .catch(() => [])
      .then((rows) => {
        if (!cancelled) setMedia(rows);
      });
    return () => {
      cancelled = true;
    };
  }, [key]);
  return media;
}

type Banner_ = { tone: 'error' | 'success' | 'info'; text: string };

/**
 * One sentence for "this draft has nothing in it yet", named once so the empty
 * banner, the save refusal and the send refusal cannot drift apart and list
 * different ways to fill it in. It enumerates every input `hasKinTaleContent`
 * actually counts, ticking a moment included.
 */
const NOTHING_YET_HINT = 'Nothing here yet. Add a headline, some notes, a photo, or tick a moment.';

export function KinTaleCompose({ kinTaleId, sessionId, kinfolkId, isAuntie = false, onClose }: KinTaleComposeProps) {
  const reports = useCollection<KinTaleEntry>(KINTALES_QUERY);
  const sessions = useCollection<SessionEntry>(SESSIONS_QUERY);
  /**
   * The Den's KinTale templates. Streamed rather than fetched because
   * `KinTaleTemplates.tsx` already subscribes to the same bounded query, so an
   * operator who edits a template in another tab sees this screen's checklist
   * follow, and because `useCollection` is where the sandbox scoping and the
   * bounded-listener discipline live.
   */
  const templateRows = useCollection<Record<string, unknown>>(KINTALE_TEMPLATES_QUERY);
  // #1592: the visit line names its KinCare, never the stored `visit_60`.
  const catalog = useBookingCatalog();
  const templates = useMemo(
    () => (templateRows.status === 'ready' ? templateRows.data.map(decodeKinTaleTemplate) : []),
    [templateRows],
  );
  /**
   * Templates are OPTIONAL to compose against, so a screen must not sit at
   * "Loading…" waiting for them: the built-in default is a complete answer, and
   * `pickTemplateForService` returns it when the list is empty. This flag only
   * gates the moment of SCAFFOLDING, where reading an empty list too early
   * would stamp `templateId: ''` on a draft that should have carried a real id.
   */
  const templatesSettled = templateRows.status === 'ready' || templateRows.status === 'error';

  const [pickedSessionId, setPickedSessionId] = useState<string | null>(null);
  const effectiveSessionId = sessionId ?? pickedSessionId;
  // #2267: the visit's own KinTales, from the server while online, read only
  // when composing for a visit. The decision between reopening its saved draft
  // and starting a new tale is made from this, never from the cached stream.
  const visitReports = useCollection<KinTaleEntry>(
    !kinTaleId && effectiveSessionId ? visitKinTalesQuery(effectiveSessionId) : null,
  );

  const [draft, setDraft] = useState<KinTaleDraft | null>(null);
  /**
   * #994: the draft as read from the stream, then as last saved. A save sends
   * only what differs from it. `null` for a scaffolded draft not yet created.
   */
  const [loadedDraft, setLoadedDraft] = useState<KinTaleDraft | null>(null);
  const [hydrated, setHydrated] = useState(false);
  /** #2040: the visit's saved draft was reopened rather than a new tale started. */
  const [resumedDraft, setResumedDraft] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [confirmSend, setConfirmSend] = useState(false);
  // #2932: which writing voice this KinTale teaches, asked where the send is confirmed.
  const [trains, setTrains] = useState<TrainsChoice>(DEFAULT_TRAINS_CHOICE);
  // #1816: the confirm asks the server who the send will reach, and how.
  // The route's answer is known on the first paint; the token read is the
  // fallback for a caller that does not pass one.
  const auntieRead = useIsAuntie();
  const auntie = isAuntie || auntieRead;
  const authState = useAuth();
  const signedInUid = authState.status === 'signedIn' ? authState.user.uid : null;
  const sendPreview = useHouseholdNoticePreview(
    confirmSend && draft !== null ? draft.kinfolkId : null,
    'kintale.published',
  );
  const [banner, setBanner] = useState<Banner_ | null>(null);
  /**
   * #2053: what Ask Auntie could not do, shown under the button that was
   * pressed. It went to the page banner, below the photos and the moments, so
   * pressing Ask Auntie on an empty tale seemed to do nothing at all.
   */
  const [askError, setAskError] = useState<string | null>(null);
  /** #2052: the draft Auntie offered, shown beside the note until it is used or set aside. */
  const [auntieDraft, setAuntieDraft] = useState<GeneratedDraft | null>(null);
  /** #2052: the Auntie's notes from before she took a draft, while they can still be put back. */
  const [keptNotes, setKeptNotes] = useState<KeptNotes | null>(null);
  /** The last draft Auntie wrote on this tale, so asking again opens differently. */
  const [lastAuntieDraftBody, setLastAuntieDraftBody] = useState('');
  const [uploadOpen, setUploadOpen] = useState(false);
  /** #2054: a picture dropped on the dashed tile, handed to the upload dialog. */
  const [droppedFile, setDroppedFile] = useState<File | null>(null);
  const { showToast } = useToast();

  /**
   * The template this draft is composed against. Resolved from the draft's own
   * stored `templateId` once a draft exists, which covers both modes: a
   * scaffolded draft already carries the id `pickTemplateForService` chose, and
   * a reopened one carries the id it was saved with. Deriving it in one place
   * means the block the operator reads and the checklist they tick can never
   * disagree.
   */
  // #1631: the stored row behind this draft, once it has been saved.
  const storedRow =
    draft?._id && reports.status === 'ready' ? reports.data.find((r) => r._id === draft._id) : undefined;
  /**
   * #2058: a sent tale's own copy of its care tasks, read off the stored row so
   * a tick saved here and relabelled by the server shows up as it lands. Only a
   * sent tale has one; a draft keeps following its template.
   */
  const sentCopy = useMemo(
    () =>
      storedRow !== undefined && kinTaleState(storedRow.status ?? '') === 'sent'
        ? decodeCareTaskCopy(storedRow.careTasks)
        : null,
    [storedRow],
  );
  const template = useMemo(
    () => (draft ? templateForKinTale(templates, draft.templateId, sentCopy) : null),
    [templates, draft, sentCopy],
  );
  const checklistCtx = useChecklistContext(draft);
  const attachedMedia = useAttachedMedia(draft?.mediaFileIds ?? []);
  /**
   * #1940: this tale has already gone home. Read off the STORED row's status,
   * never off how the screen was opened: KinTales' Edit opens drafts and sent
   * tales alike. A sent tale is edited in place: the household already has it
   * (the portal serves the live document), so there is nothing to send again
   * and nothing to delete, only changes to save.
   */
  const isSent = storedRow !== undefined && kinTaleState(storedRow.status ?? '') === 'sent';
  /**
   * A sent tale's text is changed by the owner or by whoever made it, as the
   * rules hold it. An Auntie on someone else's sent tale is offered no Save
   * changes and no line about saving.
   */
  const canSaveSent = storedRow === undefined || canEditKinTale(storedRow, { isAuntie: auntie, uid: signedInUid });
  /**
   * #2052: the notes that can be put back. The ones kept while this composer
   * has been open, else the ones the saved draft carries from an earlier
   * sitting, on this device or another.
   */
  // A tale already sent offers none from storage, whatever it carries: the
  // household is reading that note, and working notes never go over it.
  const kept = keptNotes ?? (draft !== null && !isSent ? keptNotesOnDraft(draft) : null);
  /**
   * #2052: hold what Auntie wrote BESIDE the note, never in it.
   *
   * This used to replace the note outright, and the notes the Auntie had typed
   * were gone with no way back. It also made the draft look like her own
   * words the moment it arrived, invented details and all. Now the note is not
   * touched: the draft sits in its own panel under her notes until she takes it
   * ("Use this draft") or sets it aside ("Keep my notes").
   */
  function applyGenerated(result: GeneratedDraft) {
    setAskError(null);
    setAuntieDraft(result);
    setLastAuntieDraftBody(result.body);
    // The copy is in hand either way; the draft ROW failing to persist is a
    // separate fact and it stays on a persistent surface, not a toast.
    if (result.draftWriteFailed) {
      setBanner({
        tone: 'error',
        text: 'Auntie wrote a draft, but it did not save to the drafts list. It is below; use it or copy it before you leave this page.',
      });
      return;
    }
    setBanner(null);
    showToast("Auntie's draft is ready. Your notes are untouched.");
  }
  /** #2052: take the offered draft, keeping the notes it replaces so they can come back. */
  function handleUseAuntieDraft() {
    if (draft === null || auntieDraft === null) return;
    // Notes already kept stay the notes: taking a second draft over the
    // first must not make the first draft "her notes".
    const notes = notesForAuntie(draft.bodyCopy, kept);
    setKeptNotes({
      notes,
      draftBody: auntieDraft.body,
      title: kept !== null && draft.titleGeneratedByAi ? kept.title : draft.title,
      titleGeneratedByAi: kept !== null && draft.titleGeneratedByAi ? kept.titleGeneratedByAi : draft.titleGeneratedByAi,
    });
    // The notes ride on the draft, so the next save keeps them with the body
    // that replaced them. A tale already sent keeps them on this screen only:
    // a sent tale never carries working notes.
    setDraft({
      ...withAuntieDraft(draft, auntieDraft),
      keptNotes: isSent ? '' : notes,
      keptNotesDraft: isSent ? '' : auntieDraft.body,
    });
    setAuntieDraft(null);
  }
  /** #2052: put the Auntie's own notes back where the draft is. */
  function handleRestoreNotes() {
    if (kept === null) return;
    const restoring = kept;
    setDraft((d) => (d ? { ...withNotesRestored(d, restoring), keptNotes: '', keptNotesDraft: '' } : d));
    setKeptNotes(null);
    showToast('Your notes are back.');
  }

  // Reset hydration whenever the identity of what we're composing changes
  // (a different kinTaleId/sessionId), so switching targets doesn't leave the
  // PREVIOUS target's draft on screen.
  useEffect(() => {
    setDraft(null);
    setLoadedDraft(null);
    setHydrated(false);
    setResumedDraft(false);
    setAuntieDraft(null);
    setKeptNotes(null);
    setLastAuntieDraftBody('');
    setBanner(null);
  }, [kinTaleId, effectiveSessionId]);

  // One-time hydration off whichever stream resolves the requested identity.
  // Deliberately does NOT re-run on every later snapshot once hydrated: the
  // draft afterwards is purely local edit state (mirrors the wasm's own
  // `remember(session._id, template._id) { mutableStateOf(scaffoldReport(...)) }`,
  // which also only recomputes when the identity changes, not on every stream tick).
  useEffect(() => {
    if (hydrated) return;
    if (kinTaleId) {
      if (reports.status !== 'ready') return;
      const found = reports.data.find((r) => r._id === kinTaleId);
      if (found) {
        const read = draftFromKinTaleEntry(found);
        setDraft(read);
        setLoadedDraft(read);
        setHydrated(true);
      }
      return;
    }
    if (effectiveSessionId) {
      if (sessions.status !== 'ready') return;
      // #2040: a visit that already has a saved draft reopens it. Waiting for
      // the reports read to ANSWER is the point: starting a blank tale before
      // it does, or after it fails, is how a second draft for one visit was
      // made. A failed read renders its error and Retry below, never a blank
      // composer. The read is the same bounded stream (newest 200 by
      // `createdAt`) the edit mode already holds, so a draft is found unless
      // 200 newer KinTales were written after it.
      if (visitReports.status !== 'ready') return;
      const saved = savedDraftForVisit(visitReports.data, effectiveSessionId);
      if (saved) {
        const read = draftFromKinTaleEntry(saved);
        setDraft(read);
        setLoadedDraft(read);
        setResumedDraft(true);
        setHydrated(true);
        return;
      }
      // Scaffolding waits for the template list to SETTLE, because the
      // `templateId` it stamps is written to Firestore on the first save and
      // never re-derived afterwards. Scaffolding against a still-loading list
      // would silently pin the draft to the built-in default forever. An ERROR
      // settles it too: the built-in default is then the honest answer, and
      // refusing to let the operator write a recap because a template listener
      // failed would be the worse trade.
      if (!templatesSettled) return;
      const found = sessions.data.find((s) => s._id === effectiveSessionId);
      if (found) {
        setDraft(scaffoldKinTaleDraft(found, pickTemplateForService(templates, found.serviceType ?? '')));
        setHydrated(true);
      }
    }
  }, [kinTaleId, effectiveSessionId, hydrated, reports, visitReports, sessions, templates, templatesSettled]);

  /** Tick or untick one checklist row. Persists immediately, mirroring the desktop's `setChecklistChecked`, which saves on every toggle rather than waiting for a debounce. */
  function handleChecklistToggle(fieldKey: string, kinId: string, checked: boolean) {
    setDraft((d) => (d ? { ...d, fieldResponses: setChecklistResponse(d.fieldResponses, fieldKey, kinId, checked) } : d));
  }

  /** #2051: picking a Kin's mood sets it; picking another replaces it. */
  function handleMoodPick(kinId: string, moodKey: string) {
    setDraft((d) => (d ? { ...d, petMoodSelections: { ...(d.petMoodSelections ?? {}), [kinId]: moodKey } } : d));
  }

  /**
   * Attach a freshly-uploaded photo. Appends, and de-duplicates defensively:
   * the id came straight from an `addDoc`, so a repeat is not expected, but a
   * duplicated id in `mediaFileIds` would render the same photo twice and count
   * twice against nothing.
   */
  function handleMediaUploaded(mediaFileId: string) {
    setUploadOpen(false);
    if (mediaFileId.trim() === '') return;
    setDraft((d) =>
      d && !d.mediaFileIds.includes(mediaFileId)
        ? { ...d, mediaFileIds: [...d.mediaFileIds, mediaFileId] }
        : d,
    );
    showToast(isSent ? 'Photo attached. Save your changes to keep it.' : 'Photo attached. Save the draft to keep it.');
  }

  /**
   * Detach a photo from this tale. Filters the id out of `mediaFileIds` and
   * deliberately does NOT delete the `media_files` doc, matching Android's
   * `removeMedia` (`KinTaleReportViewModel.kt:674-682`): the photo was uploaded
   * to the Den's gallery and removing it from one recap is not a request to
   * destroy it. Deleting a photo is the Gallery's own affordance.
   */
  function handleMediaRemove(mediaFileId: string) {
    setDraft((d) => (d ? { ...d, mediaFileIds: d.mediaFileIds.filter((id) => id !== mediaFileId) } : d));
  }

  async function handleSaveDraft() {
    if (!draft || isSaving || isSending || (isSent && !canSaveSent)) return;
    setIsSaving(true);
    setBanner(null);
    try {
      const id = await saveKinTaleDraft(draft, loadedDraft ?? undefined);
      setIsSaving(false);
      if (id === null) {
        setBanner({ tone: 'info', text: NOTHING_YET_HINT });
        return;
      }
      if (id !== draft._id) setDraft({ ...draft, _id: id });
      setLoadedDraft({ ...draft, _id: id });
      setBanner(null);
      showToast(isSent ? 'Changes saved.' : 'Draft saved.');
    } catch (err) {
      setIsSaving(false);
      const what = isSent ? 'your changes' : 'draft';
      setBanner({ tone: 'error', text: `Couldn't save ${what}: ${err instanceof Error ? err.message : 'unknown error'}` });
    }
  }

  async function handleConfirmSend() {
    // #1940: a sent tale is never sent again. A second send would restamp
    // `sentAt` and count the visit's KinTales twice; the screen offers no Send
    // on one, and this is the guard behind that.
    if (!draft || isSending || isSent) return;
    setIsSending(true);
    setBanner(null);
    let sentId = '';
    try {
      // Send always saves first, mirrors the wasm's own onSend(): a still-new
      // draft is created on the way to being sent, never sent unsaved.
      const id = await saveKinTaleDraft(draft, loadedDraft ?? undefined);
      if (id === null) {
        setIsSending(false);
        setConfirmSend(false);
        setBanner({ tone: 'error', text: NOTHING_YET_HINT });
        return;
      }
      if (id !== draft._id) setDraft({ ...draft, _id: id });
      setLoadedDraft({ ...draft, _id: id });
      await sendKinTale({ reportId: id, sessionId: draft.sessionId, trainsVoices: trainsVoicesOf(trains) });
      sentId = id;
    } catch (err) {
      setIsSending(false);
      setBanner({ tone: 'error', text: `Couldn't send: ${err instanceof Error ? err.message : 'unknown error'}` });
      return;
    }
    // #1816: the toast says what the server did, not a promise. The send is
    // committed; "Sending…" stays up while the trigger records who was told.
    const notice = await awaitKinTaleSendNotice(sentId);
    const household = draft.kinfolkName;

    // #2123: sending a KinTale never decides whether the visit is Completed.
    // Departure does, on the server (`triggers/onKinCareSessionDeparted.ts`),
    // so the #1793 completion that used to run here is gone.
    setIsSending(false);
    setConfirmSend(false);
    // #1013 sweep: this used to set the confirmation on `banner`, this
    // screen's own local state, in the same breath as `onClose()`, so it was
    // torn down before it ever painted a frame (the same race #854/#1007
    // fixed on desktop). `showToast` survives `onClose()` because
    // `ToastProvider` is mounted once above the router (main.tsx), the same
    // reason every other confirmation in this file already uses it.
    showToast(withHouseholdLine('KinTale sent.', kinTaleSentHouseholdLine(notice, household, auntie)));
    onClose();
  }

  /**
   * The composer mock's bar: the trail "KinTales / New tale", then the Draft
   * pill. A nested screen carries the trail in the kicker's place (the kit's
   * one-or-the-other rule), and the mock's cover eyebrow ("Visit · Tue May 27 ·
   * 9:00") is the band's detail line once a draft exists. The headline itself
   * is typed in the panel below: the kit band takes a string title, and the
   * mock's cover input is the one thing the band cannot be.
   */
  const page = kinTaleId || resumedDraft ? 'Edit tale' : 'New tale';
  const visitLine =
    draft !== null
      ? [
          'Visit',
          kinTaleWhen({ visitDate: draft.visitDate, arrivedAt: draft.arrivedAt, sentAt: '', createdAt: '' }),
          draft.serviceType.trim() !== '' ? bookingServiceName(draft.serviceType, catalog) : null,
        ]
          .filter((part): part is string => part !== null)
          .join(' · ')
      : undefined;
  const heading = (
    <DenScreenHeading
      crumbs={[{ label: 'KinTales', onSelect: onClose }, { label: page }]}
      title={page}
      detail={visitLine}
      subtitle="The recap that goes home after a visit."
      badges={
        draft !== null ? (
          isSent ? <StatusPill label="Sent" tone="success" /> : <StatusPill label="Draft" tone="orange" />
        ) : undefined
      }
      trailing={<GhostButton label="Close" onClick={onClose} />}
    />
  );

  /**
   * The parent visit, for the GPS block. Found on the sessions stream this
   * screen already holds rather than fetched, and looked up by the DRAFT's
   * `sessionId` so it resolves in edit mode too, where `effectiveSessionId` is
   * undefined. Absent when the visit predates the stream's cap or the draft has
   * no session, and the block simply does not render.
   */
  const parentSession =
    draft && sessions.status === 'ready'
      ? (sessions.data.find((s) => s._id === draft.sessionId) ?? null)
      : null;

  /**
   * Everything both entry modes hand `ComposeForm`, built once. The two modes
   * differ only in which stream they wait on, never in what the form does, and
   * spelling the props out twice is how the `kinfolkId` prop went missing until
   * #552.
   *
   * ALSO GATED ON `templatesSettled`, which matters most in EDIT mode. A
   * reopened draft hydrates off the reports stream alone, so without this gate
   * the form would render for the moment before the template list arrives, and
   * `templateForDraft` over an empty list returns the built-in. A tick landed in
   * that window would be keyed against the BUILT-IN's item list rather than the
   * draft's real template, and the portal drops a key the resolved template does
   * not contain. Scaffolding is gated for the same reason in the hydration
   * effect above; this closes the read side of it.
   */
  // #1631: Delete is offered only for a saved, unsent draft the server would let go.
  const deleteTarget =
    storedRow !== undefined && canDeleteKinTaleDraft(storedRow)
      ? { reportId: storedRow._id, household: storedRow.kinfolkName ?? draft?.kinfolkName ?? '' }
      : null;

  const formProps = draft && templatesSettled
    ? {
        draft,
        template,
        checklistCtx,
        attachedMedia,
        gps: kinTaleGpsBlock(parentSession?.gpsSummary),
        onTitleChange: (v: string) =>
          setDraft((d) => (d ? { ...d, title: v, titleGeneratedByAi: false } : d)),
        onBodyChange: (v: string) => {
          setAskError(null);
          setDraft((d) => (d ? { ...d, bodyCopy: v } : d));
        },
        onChecklistToggle: handleChecklistToggle,
        onMoodPick: handleMoodPick,
        onOpenUpload: () => setUploadOpen(true),
        onDropPhoto: (file: File) => {
          setDroppedFile(file);
          setUploadOpen(true);
        },
        onRemoveMedia: handleMediaRemove,
        onGenerated: applyGenerated,
        onGenerateError: (text: string) => setAskError(text),
        askError,
        auntieDraft,
        notesForAuntie: notesForAuntie(draft.bodyCopy, kept),
        lastAuntieDraftBody,
        canRestoreNotes: kept !== null,
        onUseAuntieDraft: handleUseAuntieDraft,
        onDismissAuntieDraft: () => setAuntieDraft(null),
        onRestoreNotes: handleRestoreNotes,
        isSaving,
        isSending,
        banner,
        confirmSend,
        trains,
        onTrainsChange: setTrains,
        sendNoticeLine: householdNoticeConfirmLine(sendPreview, draft?.kinfolkName ?? '', auntie),
        onSaveDraft: () => void handleSaveDraft(),
        onOpenSendConfirm: () => setConfirmSend(true),
        onCancelSendConfirm: () => setConfirmSend(false),
        onConfirmSend: () => void handleConfirmSend(),
        deleteTarget: auntie ? null : deleteTarget,
        canAskAuntie: !auntie,
        onDeleted: onClose,
        isSent,
        canSaveSent,
      }
    : null;

  /**
   * The photo picker, rendered once beside whichever branch is on screen. It is
   * `MediaUploadDialog` with a FIXED target rather than a second uploader: the
   * signing, the 50MB and mime-type refusals, the per-stage progress and, most
   * importantly, the signed `fl_force_strip` transformation from #583 all live
   * in that one pipeline, and a KinTale-only copy of it would be a second place
   * for the metadata strip to be forgotten.
   */
  const uploadDialog =
    uploadOpen && draft ? (
      <MediaUploadDialog
        fixedTarget={{ entityType: 'VISIT_LOG', entityId: draft.sessionId, label: 'this visit' }}
        initialFile={droppedFile}
        onClose={() => {
          setUploadOpen(false);
          setDroppedFile(null);
        }}
        onUploaded={(id) => {
          setDroppedFile(null);
          handleMediaUploaded(id);
        }}
      />
    ) : null;

  if (kinTaleId) {
    return (
      <div className="screen kintale-compose">
        {heading}
        <AsyncRegion state={reports} what="the KinTale" isEmpty={() => false} empty={null}>
          {(data) => {
            const found = data.find((r) => r._id === kinTaleId);
            if (!found) {
              return <EmptyHint>No KinTale found with id &ldquo;{kinTaleId}&rdquo;.</EmptyHint>;
            }
            return formProps ? (
              <>
                <ComposeForm {...formProps} />
                {uploadDialog}
              </>
            ) : (
              <p className="kintale-compose__hint">Loading…</p>
            );
          }}
        </AsyncRegion>
      </div>
    );
  }

  if (effectiveSessionId) {
    return (
      <div className="screen kintale-compose">
        {heading}
        <AsyncRegion state={sessions} what="the KinCare session" isEmpty={() => false} empty={null}>
          {(data) => {
            const found = data.find((s) => s._id === effectiveSessionId);
            if (!found) {
              return <EmptyHint>No KinCare session found with id &ldquo;{effectiveSessionId}&rdquo;.</EmptyHint>;
            }
            // #2040: the composer opens only once the visit's saved draft has
            // been looked for. A failed look shows its error and Retry here;
            // a blank tale in its place would become a second draft.
            return (
              <AsyncRegion state={visitReports} what="this visit's saved draft" isEmpty={() => false} empty={null}>
                {() =>
                  formProps ? (
                    <>
                      <ComposeForm {...formProps} />
                      {uploadDialog}
                    </>
                  ) : (
                    <p className="kintale-compose__hint">Loading…</p>
                  )
                }
              </AsyncRegion>
            );
          }}
        </AsyncRegion>
      </div>
    );
  }

  return (
    <div className="screen kintale-compose">
      {heading}
      <SessionPicker
        sessions={sessions}
        {...(kinfolkId !== undefined && kinfolkId !== '' ? { kinfolkId } : {})}
        onPick={setPickedSessionId}
      />
    </div>
  );
}

// ── session picker (NEW with no session yet) ────────────────────────────────

interface SessionPickerProps {
  sessions: ReturnType<typeof useCollection<SessionEntry>>;
  /**
   * Narrow to one household. Absent means every household, the KinTales list's
   * own "New".
   *
   * This is what `KinTaleComposeProps.kinfolkId` was added for, and until #552 it
   * did not reach here: the prop was declared on the parent and spread into this
   * component, which never took it. JSX spread is not excess-property checked, so
   * TypeScript said nothing and the profile's "New KinTale" landed the operator in
   * every household's visits. Threaded properly, with `pickableSessions` below as
   * the one place the two filters live.
   */
  kinfolkId?: string;
  onPick: (sessionId: string) => void;
}

/**
 * The sessions this picker may offer: the visits that have HAPPENED, narrowed to
 * one household when the caller named one.
 *
 * Exported so the narrowing is a testable fact rather than a prop that looks
 * plumbed. A session doc with no `status` at all classifies as 'unknown', which
 * is not DEPARTED/COMPLETED, so it stays out either way.
 */
export function pickableSessions(data: SessionEntry[], kinfolkId?: string): SessionEntry[] {
  const eligible = data.filter((s) => isKinTaleEligibleSession(s.status ?? ''));
  if (kinfolkId === undefined || kinfolkId === '') return eligible;
  return eligible.filter((s) => (s.kinfolkId ?? '') === kinfolkId);
}

function SessionPicker({ sessions, kinfolkId, onPick }: SessionPickerProps) {
  const scoped = kinfolkId !== undefined && kinfolkId !== '';
  // #1592: one shared read with the screen's own (`useBookingCatalog`).
  const catalog = useBookingCatalog();
  return (
    <DenPanel
      title="Pick a KinCare session"
      subtitle={
        scoped
          ? "This household's visits that have already happened."
          : "A KinTale always starts from a visit that's already happened."
      }
    >
      <AsyncRegion
        state={sessions}
        what="KinCare sessions"
        isEmpty={(data) => pickableSessions(data, kinfolkId).length === 0}
        empty={
          <EmptyHint>
            {scoped
              ? 'No departed or completed visits for this household yet.'
              : 'No departed or completed sessions yet.'}
          </EmptyHint>
        }
      >
        {(data) => {
          const eligible = pickableSessions(data, kinfolkId);
          return (
            <ul className="kintale-compose__picker-list">
              {eligible.map((s) => (
                <li key={s._id} className="kintale-compose__picker-row">
                  <button type="button" className="kintale-compose__picker-button" onClick={() => onPick(s._id)}>
                    <span className="kintale-compose__picker-name">{s.kinfolkName || 'Unnamed Kinfolk'}</span>
                    <ServicePill serviceType={s.serviceType ?? ''} label={bookingServiceName(s.serviceType, catalog)} />
                  </button>
                </li>
              ))}
            </ul>
          );
        }}
      </AsyncRegion>
    </DenPanel>
  );
}

// ── the compose form itself ─────────────────────────────────────────────────

interface ComposeFormProps {
  draft: KinTaleDraft;
  /** The resolved template, or null while the draft has not hydrated. */
  template: KinTaleTemplate | null;
  checklistCtx: ChecklistContext;
  attachedMedia: MediaFile[];
  gps: ReturnType<typeof kinTaleGpsBlock>;
  onTitleChange: (v: string) => void;
  onBodyChange: (v: string) => void;
  onChecklistToggle: (fieldKey: string, kinId: string, checked: boolean) => void;
  onMoodPick: (kinId: string, moodKey: string) => void;
  onOpenUpload: () => void;
  /** #2054: a picture dropped on the dashed tile. */
  onDropPhoto: (file: File) => void;
  onRemoveMedia: (mediaFileId: string) => void;
  onGenerated: (result: GeneratedDraft) => void;
  onGenerateError: (message: string) => void;
  /** #2053: why the last Ask Auntie gave no draft, shown under the button. */
  askError: string | null;
  /** #2052: the draft Auntie offered and the Auntie has not yet taken or set aside. */
  auntieDraft: GeneratedDraft | null;
  /** #2052: what Ask Auntie works from. Her notes, never a draft still as Auntie wrote it. */
  notesForAuntie: string;
  /** The last draft Auntie wrote here, so asking again opens differently. */
  lastAuntieDraftBody: string;
  /** #2052: a draft is in the note and the notes it replaced can still be put back. */
  canRestoreNotes: boolean;
  onUseAuntieDraft: () => void;
  onDismissAuntieDraft: () => void;
  onRestoreNotes: () => void;
  isSaving: boolean;
  isSending: boolean;
  banner: Banner_ | null;
  confirmSend: boolean;
  trains: TrainsChoice;
  onTrainsChange: (next: TrainsChoice) => void;
  /** #1816: the server's answer to who the send will reach, or null to say nothing. */
  sendNoticeLine: string | null;
  onSaveDraft: () => void;
  onOpenSendConfirm: () => void;
  onCancelSendConfirm: () => void;
  onConfirmSend: () => void;
  /** #1631: the saved, unsent draft Delete removes, or null when there is none to offer. */
  deleteTarget: { reportId: string; household: string } | null;
  /** False for an Auntie: the generator refuses her, so the button is not drawn. */
  canAskAuntie: boolean;
  onDeleted: () => void;
  /** #1940: the tale has been sent; the form saves changes to it and offers no Send. */
  isSent: boolean;
  /** False when this sign-in may not change this sent tale: Save changes is not drawn. */
  canSaveSent: boolean;
}

/**
 * #1940: what saving an edit to a SENT tale does, in the household's terms.
 * Matches the server, not a hope: the portal serves the live KinTale, so every
 * saved change shows, and `onKinTaleUpdate` sends the household its "Your
 * Auntie added to a KinTale" notice only when the words change or a photo is
 * added. A new headline, a ticked moment or a removed photo shows without one.
 */
/**
 * #1816: the toast's line about the household after a send, from the record
 * the server wrote. No record in time says it is still checking (the owner can
 * read the answer in the Activity Log; an Auntie has none).
 */
export function kinTaleSentHouseholdLine(
  notice: Parameters<typeof householdNoticeResultLine>[0],
  household: string,
  auntie: boolean,
): string {
  if (notice === null || notice === undefined) {
    const who = household.trim() === '' ? 'the household' : household.trim();
    return `Still checking whether ${who} was told.${auntie ? '' : ' The Activity Log will show it.'}`;
  }
  return householdNoticeResultLine(notice, household, auntie);
}
export function sentKinTaleEditNote(household: string): string {
  const who = household.trim() === '' ? 'The household' : household.trim();
  return `This KinTale has been sent. ${who} will see your changes once you save them. New words or a new photo also send them a notice that you added to it, at most one a minute.`;
}

function ComposeForm({
  draft,
  template,
  checklistCtx,
  attachedMedia,
  gps,
  onTitleChange,
  onBodyChange,
  onChecklistToggle,
  onMoodPick,
  onOpenUpload,
  onDropPhoto,
  onRemoveMedia,
  onGenerated,
  onGenerateError,
  askError,
  auntieDraft,
  notesForAuntie: askNotes,
  lastAuntieDraftBody,
  canRestoreNotes,
  onUseAuntieDraft,
  onDismissAuntieDraft,
  onRestoreNotes,
  isSaving,
  isSending,
  banner,
  confirmSend,
  trains,
  onTrainsChange,
  sendNoticeLine,
  onSaveDraft,
  onOpenSendConfirm,
  onCancelSendConfirm,
  onConfirmSend,
  deleteTarget,
  canAskAuntie,
  onDeleted,
  isSent,
  canSaveSent,
}: ComposeFormProps) {
  // #2725: the Ask that is writing, so the other one waits until it is done.
  const [asking, setAsking] = useState<WritingVoice | null>(null);
  const contentReady = hasKinTaleContent(draft);
  const sendLabel = kinTaleSendLabel(draft.kinfolkName);
  // Validated on every render rather than on submit: the dash rule is about
  // something the operator is typing right now, and telling them after they hit
  // Send means retyping a paragraph they already finished.
  const errors: KinTaleDraftErrors = validateKinTaleDraft({
    title: draft.title,
    bodyCopy: draft.bodyCopy,
    sessionId: draft.sessionId,
  });
  const hasErrors = Object.keys(errors).length > 0;

  const kinCount = draft.kinIds.length;
  // #1592: the KinCare's name, never the stored `visit_60`; blank reads "Visit".
  const catalog = useBookingCatalog();
  const serviceName = bookingServiceName(draft.serviceType, catalog);

  // The mock's right rail: the "Goes to" card, sticky beside the editor. The
  // template row is not in the mock and stays: it decides which moments the
  // operator is offered below, so a checklist that looks wrong for the visit is
  // explained by this row rather than being a mystery. It is shown, not chosen:
  // both Kotlin composers resolve the template from the service type and offer
  // no override, and the way to change what a Dog Walk asks for is to edit the
  // Dog Walk template, which is a durable fix rather than a per-tale one.
  const goesTo = (
    <DenPanel title="Goes to" subtitle="Read-only: the household and visit this recap belongs to.">
      <dl className="kintale-compose__meta">
        <div className="kintale-compose__meta-row">
          <dt>Household</dt>
          <dd>{draft.kinfolkName || 'Unnamed Kinfolk'}</dd>
        </div>
        {kinCount > 0 && (
          <div className="kintale-compose__meta-row">
            <dt>Kin</dt>
            <dd>{`${String(kinCount)} Kin on this visit`}</dd>
          </div>
        )}
        <div className="kintale-compose__meta-row">
          <dt>Service</dt>
          <dd>{serviceName}</dd>
        </div>
        {/* #1744: the visit by its day, never its session id. */}
        <div className="kintale-compose__meta-row">
          <dt>Visit</dt>
          <dd>{kinTaleWhen({ visitDate: draft.visitDate, arrivedAt: draft.arrivedAt, sentAt: '', createdAt: '' })}</dd>
        </div>
        <div className="kintale-compose__meta-row">
          <dt>Template</dt>
          <dd>
            {template === null ? (
              'Resolving…'
            ) : (
              <>
                {template.name || 'Untitled template'}
                {/* #1827: where a built-in template comes from is guidance,
                    an info tip beside its name rather than a line under it. */}
                {draft.templateId === '' && (
                  <>
                    {' '}
                    <InfoTip
                      text={`Built in. Nothing in the Template Bank matches${
                        draft.serviceType ? ` ${serviceName}` : ' this visit'
                      } yet.`}
                    />
                  </>
                )}
              </>
            )}
          </dd>
        </div>
      </dl>
    </DenPanel>
  );

  return (
    <div className="kintale-compose__cols">
      {/* The mock's editor column, in its order: the tale, the photos, the
          route, the moments, then the actions. */}
      <div className="kintale-compose__col">
        {isSent && canSaveSent && <Banner tone="success">{sentKinTaleEditNote(draft.kinfolkName)}</Banner>}
        <DenPanel title="The tale">
          <label className="kintale-compose__field">
            <span className="kintale-compose__label">Headline</span>
            <input
              type="text"
              value={draft.title}
              onChange={(e) => onTitleChange(e.target.value)}
              placeholder={`Checking on ${draft.kinfolkName || 'Kinfolk'}`}
              className="kintale-compose__input kintale-compose__input--headline"
              aria-invalid={errors.title !== undefined}
              aria-describedby={errors.title !== undefined ? 'kintale-title-error' : undefined}
            />
            {errors.title !== undefined && (
              <span id="kintale-title-error" className="kintale-compose__error" role="alert">
                {errors.title}
              </span>
            )}
            {draft.titleGeneratedByAi && errors.title === undefined && (
              <span className="kintale-compose__provenance">
                Auntie wrote this headline. Type over it to make it yours.
              </span>
            )}
          </label>
          <label className="kintale-compose__field">
            <span className="kintale-compose__label">What you&rsquo;d like the Kinfolk to know</span>
            <textarea
              value={draft.bodyCopy}
              onChange={(e) => onBodyChange(e.target.value)}
              placeholder="Tell the tale. How was the visit?"
              className="kintale-compose__textarea"
              rows={8}
              aria-invalid={errors.bodyCopy !== undefined}
              aria-describedby={errors.bodyCopy !== undefined ? 'kintale-body-error' : undefined}
            />
            {errors.bodyCopy !== undefined && (
              <span id="kintale-body-error" className="kintale-compose__error" role="alert">
                {errors.bodyCopy}
              </span>
            )}
          </label>
          {(canRestoreNotes || canAskAuntie) && (
            <div className="kintale-compose__ask">
              {canRestoreNotes && (
                <GhostButton label="Back to my notes" onClick={onRestoreNotes} disabled={isSaving || isSending} />
              )}
              {canAskAuntie && (
                <GenerateButton
                  // #2725: held off while LAINA is writing, and the other way round.
                  onBusyChange={(busy) => setAsking(busy ? 'auntie' : null)}
                  communicationType="visit_report"
                  recipient={draft.kinfolkName}
                  kinfolkId={draft.kinfolkId}
                  sessionId={draft.sessionId}
                  careTasks={tickedCareTasks(template, checklistCtx, draft.fieldResponses)}
                  rawNotes={askNotes}
                  wantTitle
                  // #2067: the tale is its own draft, kept only by Save draft.
                  keepInDrafts={false}
                  currentBody={lastAuntieDraftBody}
                  onGenerated={onGenerated}
                  onError={onGenerateError}
                  disabled={isSaving || isSending || asking === 'laina'}
                />
              )}
              {/* #2725: the owner may ask LAINA, her own pen name, instead. */}
              {canAskAuntie && (
                <GenerateButton
                  voice="laina"
                  onBusyChange={(busy) => setAsking(busy ? 'laina' : null)}
                  communicationType="visit_report"
                  recipient={draft.kinfolkName}
                  kinfolkId={draft.kinfolkId}
                  sessionId={draft.sessionId}
                  careTasks={tickedCareTasks(template, checklistCtx, draft.fieldResponses)}
                  rawNotes={askNotes}
                  wantTitle
                  keepInDrafts={false}
                  currentBody={lastAuntieDraftBody}
                  onGenerated={onGenerated}
                  onError={onGenerateError}
                  disabled={isSaving || isSending || asking === 'auntie'}
                />
              )}
            </div>
          )}
          {canAskAuntie && askError !== null && (
            <p className="kintale-compose__ask-error" role="alert">
              {askError}
            </p>
          )}
          {/* #2052: Auntie's draft sits beside the notes, never in them. It is
              hers until the Auntie takes it. */}
          {auntieDraft !== null && (
            <section
              className="kintale-compose__auntie-draft"
              aria-label={`${voiceName(auntieDraft.voice ?? 'auntie')}'s draft`}
            >
              <span className="kintale-compose__label">{voiceName(auntieDraft.voice ?? 'auntie')}&rsquo;s draft</span>
              {draft.title.trim() === '' && auntieDraft.title.trim() !== '' && (
                <p className="kintale-compose__auntie-headline">{auntieDraft.title}</p>
              )}
              <p className="kintale-compose__auntie-body">{auntieDraft.body}</p>
              <div className="kintale-compose__auntie-actions">
                <GhostButton label="Keep my notes" onClick={onDismissAuntieDraft} disabled={isSaving || isSending} />
                <PrimaryButton label="Use this draft" onClick={onUseAuntieDraft} disabled={isSaving || isSending} />
              </div>
            </section>
          )}
        </DenPanel>

        {template && template.photoShowcaseEnabled && (
          <PhotoBlock
            draft={draft}
            attached={attachedMedia}
            onOpenUpload={onOpenUpload}
            onDropPhoto={onDropPhoto}
            onRemove={onRemoveMedia}
            disabled={isSaving || isSending}
          />
        )}

        <GpsBlock gps={gps} />

        {template && (
          <ChecklistBlock
            template={template}
            ctx={checklistCtx}
            draft={draft}
            onToggle={onChecklistToggle}
            disabled={isSending}
          />
        )}

        {template && (
          <KinMoodBlock
            template={template}
            kinList={checklistCtx.kinList}
            selections={draft.petMoodSelections ?? {}}
            onPick={onMoodPick}
            disabled={isSending}
          />
        )}

        {!contentReady && !banner && <Banner tone="info">{NOTHING_YET_HINT}</Banner>}
        {banner && <Banner tone={banner.tone}>{banner.text}</Banner>}

        <div className="kintale-compose__actions">
          {/* #2055: Delete draft takes the far (left) end of the row, apart
              from the rest. It arrives with the first save, and placed between
              Save draft and Send it pushed Save draft left and landed under
              the pointer that had just pressed it. */}
          {!isSent && deleteTarget !== null && (
            <span className="kintale-compose__actions-lead">
              <DeleteKinTaleDraftButton
                reportId={deleteTarget.reportId}
                household={deleteTarget.household}
                onDeleted={onDeleted}
                disabled={isSaving || isSending}
              />
            </span>
          )}
          {/* #1940: Save changes is the one action a sent tale has. Primary,
              because it is the outward-facing one here, and off while the tale
              is emptied out: the household's copy cannot be blanked from this
              screen. Not drawn for a sign-in that may not change this tale. */}
          {isSent ? (
            canSaveSent && (
              <PrimaryButton
                label={isSaving ? 'Saving…' : 'Save changes'}
                onClick={onSaveDraft}
                disabled={!contentReady || hasErrors || isSaving}
                busy={isSaving}
              />
            )
          ) : (
            <GhostButton label={isSaving ? 'Saving…' : 'Save draft'} onClick={onSaveDraft} disabled={isSaving || isSending} />
          )}
          {!isSent && (
            <PrimaryButton
              label={isSending ? 'Sending…' : sendLabel}
              onClick={onOpenSendConfirm}
              disabled={!contentReady || hasErrors || isSaving || isSending}
              busy={isSending}
            />
          )}
        </div>
      </div>

      <aside className="kintale-compose__col kintale-compose__rail" aria-label="Goes to">
        {goesTo}
      </aside>

      {confirmSend && !isSent && (
        <Dialog
          title="Send this KinTale?"
          onClose={() => {
            if (!isSending) onCancelSendConfirm();
          }}
          footer={
            <>
              <GhostButton label="Cancel" onClick={onCancelSendConfirm} disabled={isSending} />
              <PrimaryButton
                label={isSending ? 'Sending…' : 'Send KinTale'}
                onClick={onConfirmSend}
                disabled={isSending}
                busy={isSending}
              />
            </>
          }
        >
          <p className="kintale-compose__dialog-hint">
            {sendLabel}. {sendNoticeLine === null ? '' : `${sendNoticeLine} `}This cannot be undone.
          </p>
          <VoiceChoice value={trains} onChange={onTrainsChange} disabled={isSending} />
        </Dialog>
      )}
    </div>
  );
}
// ── moments: the per-item checklist ─────────────────────────────────────────
interface ChecklistBlockProps {
  template: KinTaleTemplate;
  ctx: ChecklistContext;
  draft: KinTaleDraft;
  onToggle: (fieldKey: string, kinId: string, checked: boolean) => void;
  disabled: boolean;
}
/**
 * "Moments": the template's checklist, rendered per kin and once for the visit,
 * as tap-to-toggle chips. Ports the Kotlin composers' `MomentsBlock` /
 * `ChecklistCheckPill` sections.
 *
 * WHICH ITEMS APPEAR is the condition engine's answer, not this component's:
 * a per-pet item only appears on the kin it applies to, so the cat's litter box
 * is never asked about on the dog's row. `lib/kinTaleChecklist.ts` holds that
 * logic and is tested directly.
 *
 * `required` is rendered as a mark and enforces NOTHING, matching both
 * platforms exactly (the desktop appends " *", `KinTaleComposeScreen.kt:890`;
 * neither `send()` path consults the flag). Blocking a send on an unticked
 * "required" moment would be a new rule invented on one platform, and the
 * operator has never been asked for it.
 *
 * The block renders nothing at all when the template has the checklist off, or
 * when no item survives its conditions. An empty panel headed "Moments" tells
 * the operator a feature is broken when it is in fact working.
 */
function ChecklistBlock({ template, ctx, draft, onToggle, disabled }: ChecklistBlockProps) {
  if (!template.checklistEnabled) return null;
  const perVisit = perVisitChecklistRows(template, ctx, draft.fieldResponses);
  const perKin = ctx.kinList.map((kin) => ({
    kin,
    rows: perPetChecklistRows(template, kin, ctx, draft.fieldResponses),
  }));
  const anyRows = perVisit.length > 0 || perKin.some((g) => g.rows.length > 0);
  if (!anyRows) return null;
  return (
    <DenPanel title="Moments" subtitle="Tick what happened. Only what you tick is a claim.">
      {perKin.map(
        ({ kin, rows }) =>
          rows.length > 0 && (
            <fieldset key={kin._id} className="kintale-compose__moments" disabled={disabled}>
              <legend className="kintale-compose__moments-legend">{kin.name || 'This Kin'}</legend>
              <ChecklistChips rows={rows} onToggle={onToggle} />
            </fieldset>
          ),
      )}
      {perVisit.length > 0 && (
        <fieldset className="kintale-compose__moments" disabled={disabled}>
          <legend className="kintale-compose__moments-legend">The visit</legend>
          <ChecklistChips rows={perVisit} onToggle={onToggle} />
        </fieldset>
      )}
    </DenPanel>
  );
}
/**
 * The chips themselves. Real `<input type="checkbox">` elements rather than
 * styled buttons: a checkbox carries its own checked state to a screen reader
 * and to a test, where `aria-pressed` on a button has to be maintained by hand
 * and silently rots.
 */
function ChecklistChips({
  rows,
  onToggle,
}: {
  rows: ChecklistRow[];
  onToggle: (fieldKey: string, kinId: string, checked: boolean) => void;
}) {
  return (
    <ul className="kintale-compose__chips">
      {rows.map((row) => (
        <li key={row.key}>
          <label className="kintale-compose__chip">
            <input
              type="checkbox"
              checked={row.checked}
              onChange={(e) => onToggle(row.item.key, row.kinId, e.target.checked)}
            />
            <span>
              {row.item.text || row.item.key}
              {row.item.required && <span aria-hidden="true"> *</span>}
            </span>
          </label>
        </li>
      ))}
    </ul>
  );
}
// ── Kin mood ────────────────────────────────────────────────────────────────
/**
 * #2051: "Kin mood", one row of the template's mood palette per Kin, when the
 * template has the section on and a palette to pick from. Ports Android's
 * `PetMoodSection`: one mood per Kin, picking another replaces it. Radio
 * inputs, so each Kin's pick reads as one choice to a screen reader and a
 * test. Nothing is drawn when the section is off, the palette is empty, or the
 * visit's Kin have not loaded.
 */
function KinMoodBlock({
  template,
  kinList,
  selections,
  onPick,
  disabled,
}: {
  template: KinTaleTemplate;
  kinList: readonly KinDetail[];
  selections: Readonly<Record<string, string>>;
  onPick: (kinId: string, moodKey: string) => void;
  disabled: boolean;
}) {
  // An option with neither an emoji nor a label has nothing to show but its
  // stored key, so it is not offered.
  const options = [...template.moodOptions]
    .filter((o) => o.key !== '' && `${o.emoji} ${o.label}`.trim() !== '')
    .sort((a, b) => a.order - b.order);
  if (!template.petMoodEnabled || options.length === 0 || kinList.length === 0) return null;
  return (
    <DenPanel title="Kin mood">
      {kinList.map((kin) => (
        <fieldset key={kin._id} className="kintale-compose__moments" disabled={disabled}>
          <legend className="kintale-compose__moments-legend">{kin.name || 'This Kin'}</legend>
          <ul className="kintale-compose__chips">
            {options.map((o) => (
              <li key={o.key}>
                <label className="kintale-compose__chip">
                  <input
                    type="radio"
                    name={`kin-mood-${kin._id}`}
                    checked={selections[kin._id] === o.key}
                    onChange={() => onPick(kin._id, o.key)}
                  />
                  <span>{`${o.emoji} ${o.label}`.trim()}</span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      ))}
    </DenPanel>
  );
}
// ── photos ──────────────────────────────────────────────────────────────────
interface PhotoBlockProps {
  draft: KinTaleDraft;
  attached: MediaFile[];
  onOpenUpload: () => void;
  /** #2054: a picture dropped on the dashed tile. */
  onDropPhoto: (file: File) => void;
  onRemove: (mediaFileId: string) => void;
  disabled: boolean;
}
/**
 * The photo strip. Adding goes through `MediaUploadDialog` (opened by the
 * parent), so this component only shows what is attached and offers to detach
 * it.
 *
 * REMOVE means detach, never delete, and the copy says so. Android behaves the
 * same way (`removeMedia` filters `mediaFileIds` and leaves the `media_files`
 * doc alone); the desktop soft-deletes the doc as well, which quietly destroys
 * a gallery photo because someone changed their mind about one recap.
 *
 * A thumbnail that will not resolve renders its caption alone rather than a
 * broken-image glyph, the pattern `BrandLogo.tsx` established.
 */
function PhotoBlock({ draft, attached, onOpenUpload, onDropPhoto, onRemove, disabled }: PhotoBlockProps) {
  const [dragOver, setDragOver] = useState(false);
  /** #2054: a drop that carried no file (a link, some text) says what works. */
  const [dropHint, setDropHint] = useState<string | null>(null);
  // `attached` is loaded asynchronously from the ids, so during that window the
  // draft holds more ids than there are rows. Counting the IDS keeps the header
  // honest about what will actually be sent.
  const count = draft.mediaFileIds.length;
  return (
    // The mock's "Photos · 3 attached": the count is the panel's mono note.
    // "Nothing attached yet." stays as the detail line when there is nothing
    // to count, so an empty strip never reads as a strip still loading.
    <DenPanel
      title="Photos"
      {...(count === 0 ? { detail: 'Nothing attached yet.' } : { meta: `${String(count)} attached` })}
    >
      {/* The mock's `.photos`: a four-up grid of square tiles, and the dashed
          "+" tile at the end is the add control. */}
      <ul className="kintale-compose__photos">
        {attached.map((media) => {
          const preview = mediaPreviewUrl(media);
          return (
            <li key={media._id} className="kintale-compose__photo">
              <span className="kintale-compose__photo-tile">
                {preview !== undefined && (
                  <img src={preview} alt={mediaCaption(media)} className="kintale-compose__photo-img" />
                )}
              </span>
              <span className="kintale-compose__photo-caption">{mediaCaption(media)}</span>
              <GhostButton
                label="Remove from tale"
                onClick={() => onRemove(media._id)}
                disabled={disabled}
              />
            </li>
          );
        })}
        <li className="kintale-compose__photo">
          <button
            type="button"
            className={`kintale-compose__photo-add${dragOver ? ' kintale-compose__photo-add--over' : ''}`}
            onClick={onOpenUpload}
            disabled={disabled}
            aria-label="Add a photo"
            // #2054: the dashed tile looks like a drop zone, so it is one. A
            // dropped picture opens the upload dialog with it chosen.
            onDragOver={(e) => {
              if (disabled) return;
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              if (disabled) return;
              const file = e.dataTransfer.files[0];
              if (file === undefined) {
                setDropHint('Drop a picture file here, or press + to choose one.');
                return;
              }
              setDropHint(null);
              onDropPhoto(file);
            }}
          >
            <span aria-hidden="true">+</span>
          </button>
        </li>
      </ul>
      {dropHint !== null && (
        <p className="kintale-compose__error" role="alert">
          {dropHint}
        </p>
      )}
    </DenPanel>
  );
}
// ── GPS ─────────────────────────────────────────────────────────────────────
const GPS_WIDTH = 400;
const GPS_HEIGHT = 160;
/**
 * The visit's GPS route, read off the parent session and drawn as a plain SVG
 * polyline through `@tribetails/geo`'s `projectRoute`, the same shared math the
 * portal's own map falls back to. No map SDK: `mapbox-gl` is a portal
 * dependency, and pulling a tile renderer into the admin bundle to show a
 * captured trail the operator was present for would be a poor trade.
 *
 * READ-ONLY, matching both Kotlin composers. `lib/kinTaleGps.ts` documents what
 * that means for the household, and why writing coordinates onto the report is
 * an operator decision rather than a parity gap to close quietly.
 *
 * Renders nothing when there is no usable route, exactly as the desktop's
 * `GpsRouteBlock` returns early on empty breadcrumbs. Most visits have no GPS.
 */
function GpsBlock({ gps }: { gps: ReturnType<typeof kinTaleGpsBlock> }) {
  if (gps === null) return null;
  const points = projectRoute(gps.route, GPS_WIDTH, GPS_HEIGHT);
  const path = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
  const last = points[points.length - 1];
  return (
    <DenPanel title="Visit route" subtitle="Captured by the phone while the visit was happening.">
      {/* The mock's `.route`: the trail in a framed box with the stat line
          sitting inside its bottom-left corner. */}
      <div className="kintale-compose__route-box">
        <svg
          className="kintale-compose__route"
          viewBox={`0 0 ${GPS_WIDTH} ${GPS_HEIGHT}`}
          role="img"
          aria-label={`Route of ${gps.distanceLabel} over ${gps.durationLabel}`}
        >
          <polyline points={path} fill="none" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
          {points[0] && <circle cx={points[0].x} cy={points[0].y} r={5} className="kintale-compose__route-start" />}
          {last && <circle cx={last.x} cy={last.y} r={5} className="kintale-compose__route-end" />}
        </svg>
        <dl className="kintale-compose__route-stat">
          <div>
            <dt>dist</dt>
            <dd>{gps.distanceLabel}</dd>
          </div>
          <div>
            <dt>time</dt>
            <dd>{gps.durationLabel}</dd>
          </div>
        </dl>
      </div>
    </DenPanel>
  );
}
