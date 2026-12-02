import { onCall, CallableRequest, HttpsError } from 'firebase-functions/v2/https';
import { resolveKinfolkAccess } from '../lib/resolveKinfolkAccess';
import { db } from '../lib/firestoreAdmin';
import { logEvent } from '../lib/logger';
import { initSentry } from '../lib/sentry';
import { wrapCallable } from '../lib/wrapCallable';
import { householdStaffFlag } from '../lib/staffGate';
import { TRIBETAILS_CORS } from '../lib/cors';
import { FULL_CPU } from '../lib/runtimeOptions';
import { TaleThumb, MAX_THUMBS_PER_TALE, mediaDocToThumb } from '../lib/kinTaleThumbs';
import { isClientLocationSharingEnabled } from '../lib/locationSharing';
import { readSentKinTales } from '../lib/sentKinTales';

interface GetMyKinTalesRequest {
  kinfolkId?: string;
  /** Pagination cursor: `sentAtMs` of the last item from the previous page. Strictly older tales come back. */
  before?: number;
  /** Page size; default 20, max 50. */
  limit?: number;
}

interface RoutePointDto {
  lat: number;
  lng: number;
  /** Optional epoch millis. Absent means UI degrades to plain polyline. */
  t?: number;
}

interface GpsSummaryDto {
  distanceMeters?: number;
  durationSeconds?: number;
}

/** One care task the Auntie marked done during the visit. */
interface ChecklistItemDto {
  key: string;
  text: string;
  /**
   * #2056: the Kin this task was done for, by name, when it is a per-Kin task
   * ("Fed") and the names can be read. Omitted for a once-per-visit task
   * ("Lights turned off") and when no name resolves. Never an id.
   */
  kinNames?: string[];
}

interface KinTaleDto {
  id: string;
  /** Auntie-authored cover headline. Empty string when none was set. */
  title: string;
  body: string;
  authorDisplayName: string;
  mediaIds: string[];
  /** Parsed send instant (ISO or the migration's free text, read as America/Chicago). Null when no date can be read. */
  sentAtMs: number | null;
  /** The stored `sentAt` text, only when `sentAtMs` is null, so a client shows what was stored. Omitted otherwise. */
  sentAtText?: string;
  shared: boolean;
  gpsRoute?: RoutePointDto[];
  gpsSummary?: GpsSummaryDto;
  /** Per-kin mood selections (kinId -> moodKey). Omitted when none recorded. */
  petMoods?: Record<string, string>;
  /**
   * When the Auntie arrived / departed, resolved from the `kin_care_sessions`
   * row this report's `sessionId` points at (task-25, P4) — NEVER from the
   * report's own `arrivedAt` copy, which is a one-time snapshot taken when the
   * draft was scaffolded and is never updated with `departedAt` at all by the
   * live compose path. See task-25-report.md Step 0.
   *
   * `null` means "not recorded" (no session, no session doc, or an unparseable
   * stored value) — never zero, never "now". A tale can have `arrivedAtIso`
   * with `departedAtIso: null` (visit still in progress when this report was
   * sent, or the field app never stamped a departure).
   */
  arrivedAtIso: string | null;
  departedAtIso: string | null;
  /**
   * Care tasks the Auntie's checklist recorded as DONE for this visit
   * (task-25, P4). CHECKED ITEMS ONLY: an item the Auntie's Android checklist
   * screen never rendered because it isn't in the visit's template, or one she
   * simply never tapped, has no entry here — and it is NEVER rendered as "not
   * done", because the capture UI cannot distinguish "explicitly marked not
   * done" from "never looked at" (see task-25-report.md). Omitted (not `[]`)
   * when nothing resolves, so an empty section never stands in for "all
   * done".
   */
  checklist?: ChecklistItemDto[];
  /**
   * #2056: what the tale is about. Each is omitted when it cannot be read, so
   * a tale sent before these existed, or one with no visit behind it, renders
   * as it always did.
   *  - `serviceLabel`: the KinCare's name for the household, resolved the way
   *    the schedule resolves it (`lib/serviceDisplayName.ts`).
   *  - `visitDate`: the BUSINESS day of the visit, `YYYY-MM-DD`. A day only:
   *    in Time Blocks mode the household is never shown a booked clock time,
   *    and the arrival and departure above are the only times on a tale.
   *  - `kinNames`: the Kin on the visit, by name. Never ids.
   */
  serviceLabel?: string;
  visitDate?: string;
  kinNames?: string[];
  /**
   * #2051 ruling 2026-12-01 (option a): the mood the Auntie picked for each
   * Kin, as the household reads it: the Kin by name and the mood in the
   * template's own words (`"😊 Happy"`). A mood for a Kin no name can be read
   * for is left out, never shown by id. Omitted when there is none, or the
   * tale's template has the Kin mood section off.
   */
  kinMoods?: KinMoodDto[];
  /**
   * Preview media for the feed card's thumbnail strip: at most the first 8
   * of `mediaIds`, resolved and returned inline so the card doesn't need a
   * getMyKinTaleMedia round trip just to show a photo. Videos are included
   * (not filtered to images) — the client decides how to draw a tile from
   * `contentType`. A media doc that's missing or has no `storageUrl` is
   * simply absent here, never a placeholder. `mediaIds` stays the true
   * count; `thumbs` is only ever a preview of it.
   */
  thumbs: TaleThumb[];
}

interface GetMyKinTalesResult {
  tales: KinTaleDto[];
  hasMore: boolean;
}

/**
 * Returns most-recent-first kinTales for the signed-in kinfolk.
 *
 * Source: `kin_care_reports` flat collection (AuntieOS writes directly).
 * Filter: kinfolkId == kinfolkId AND sentAt > '' (excludes DRAFTs).
 * Order: newest first by PARSED send date, ISO and migrated free-text rows
 * together (`lib/sentKinTales.ts`, #1775).
 * Pagination: `before` cursor = last sentAtMs epoch millis, strictly older.
 *
 * READ-ONLY. AuntieOS owns the writes.
 */
export async function getMyKinTalesHandler(
  req: CallableRequest<GetMyKinTalesRequest>,
): Promise<GetMyKinTalesResult> {
  initSentry();

  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError('unauthenticated', 'Sign-in required.');

  const firestore = db();
  const { kinfolkId } = await resolveKinfolkAccess(uid, req.data?.kinfolkId, householdStaffFlag(req.auth, 'getMyKinTales'), 'getMyKinTales');

  // Wasm/JS clients can serialize limit as a double (20.0); Firestore requires int.
  // ISSUE #519: the operator's "Let kinfolk see visit locations" switch, read
  // once per call so a `false` withholds the route from every tale in the page.
  // Absent reads as ON; see `lib/locationSharing.ts`.
  const shareLocations = await isClientLocationSharingEnabled(firestore);
  const limit = clamp(Math.trunc(Number(req.data?.limit ?? 20)) || 20, 1, 50);
  const before = req.data?.before;
  if (before !== undefined && (typeof before !== 'number' || !Number.isFinite(before) || Number.isNaN(new Date(before).getTime()))) {
    throw new HttpsError('invalid-argument', 'before must be a millisecond timestamp.');
  }
  const page = await readSentKinTales(firestore, kinfolkId, { limit, before, event: 'getMyKinTales' });
  const docs = page.tales.map((t) => t.doc);
  const sentAtMsByIndex = page.tales.map((t) => t.sentAtMs);
  const hasMore = page.hasMore;
  // Tales that predate task-24a's `thumbs` write-back have no stored field
  // yet; those (and only those) still need the old per-read media
  // resolution below. `Array.isArray` (not truthiness) is the "resolved"
  // test: a stored `thumbs: []` means "resolved, nothing renderable" and
  // must cost zero media reads, same as a fully-populated one.
  const fallbackIndices: number[] = [];

  // Parallel, per-tale-index side data for the batched lookups below
  // (sessions for visit times, templates for checklist labels) — gathered in
  // the same pass as `tales` so neither needs a second read of the report doc.
  const sessionIdByIndex: (string | null)[] = [];
  const templateIdByIndex: (string | null)[] = [];
  const checkedByIndex: CheckedAnswer[][] = [];
  // #2056: what each tale says about its visit, read off the report here and
  // completed from its session in `resolveVisitFacts`.
  const factsByIndex: ReportFacts[] = [];
  // #2058: the tale's own copy of its care tasks, when it carries one. A
  // stamped tale is never resolved against a template.
  const { readCareTaskStamp, checklistFromStamp, CARE_TASKS_FIELD } = await import('../lib/careTaskStamp.js');
  const stampedChecklistByIndex: (ResolvedChecklistItem[] | null)[] = [];

  const tales: KinTaleDto[] = docs.map((d, taleIndex) => {
    const data = d.data() as Record<string, unknown>;
    const storedThumbs = data['thumbs'];
    if (!Array.isArray(storedThumbs)) fallbackIndices.push(taleIndex);

    const sessionIdRaw = data['sessionId'];
    sessionIdByIndex.push(typeof sessionIdRaw === 'string' && sessionIdRaw.length > 0 ? sessionIdRaw : null);

    const templateIdRaw = data['templateId'];
    templateIdByIndex.push(typeof templateIdRaw === 'string' && templateIdRaw.length > 0 ? templateIdRaw : null);
    const stamp = readCareTaskStamp(data[CARE_TASKS_FIELD]);
    stampedChecklistByIndex.push(stamp ? checklistFromStamp(stamp) : null);

    // `fieldResponses`: a map keyed "kinId|fieldKey" -> { fieldKey, kinId,
    // boolValue, ... }, written by the live operator Android app's checklist
    // screen (`KinTaleReportScreen.kt#setChecklistResponse`). Only
    // `boolValue === true` counts as "checked" here; see the checklist
    // resolution pass below for why `false` is deliberately excluded, not
    // rendered as "not done".
    const checked: CheckedAnswer[] = [];
    const fieldResponses = data['fieldResponses'];
    if (fieldResponses && typeof fieldResponses === 'object' && !Array.isArray(fieldResponses)) {
      for (const resp of Object.values(fieldResponses as Record<string, unknown>)) {
        if (!resp || typeof resp !== 'object') continue;
        const r = resp as Record<string, unknown>;
        if (r['boolValue'] === true && typeof r['fieldKey'] === 'string' && r['fieldKey'].length > 0) {
          checked.push({ key: r['fieldKey'], kinId: typeof r['kinId'] === 'string' ? r['kinId'].trim() : '' });
        }
      }
    }
    checkedByIndex.push(checked);
    factsByIndex.push({
      kinIds: stringList(data['kinIds']),
      serviceType: typeof data['serviceType'] === 'string' ? data['serviceType'].trim() : '',
      visitDate: data['visitDate'],
      arrivedAt: data['arrivedAt'],
    });

    const sentAtMs = sentAtMsByIndex[taleIndex] ?? null;
    const sentAtRaw = data['sentAt'];

    const sharedIds = (data['sharedAsIds'] ?? []) as string[];
    const rawAuthor = data['authorDisplayName'];
    const authorDisplayName =
      typeof rawAuthor === 'string' && rawAuthor.length > 0 ? rawAuthor : 'Auntie';

    const dto: KinTaleDto = {
      id: d.id,
      title: typeof data['title'] === 'string' ? (data['title'] as string) : '',
      body: typeof data['bodyCopy'] === 'string' ? (data['bodyCopy'] as string) : '',
      authorDisplayName,
      mediaIds: Array.isArray(data['mediaFileIds']) ? (data['mediaFileIds'] as string[]) : [],
      sentAtMs,
      ...(sentAtMs === null && typeof sentAtRaw === 'string' && sentAtRaw.trim().length > 0
        ? { sentAtText: sentAtRaw.trim() }
        : {}),
      shared: Array.isArray(sharedIds) && sharedIds.length > 0,
      // Resolved fallback tales get [] here, filled in below.
      thumbs: Array.isArray(storedThumbs) ? (storedThumbs as TaleThumb[]) : [],
      // Filled in below by resolveVisitTimes, once sessions are batch-fetched.
      arrivedAtIso: null,
      departedAtIso: null,
    };

    // Pet mood: only surface a string->string map. Omit when absent or malformed,
    // never fabricate. Non-string values are dropped, not coerced.
    const rawMoods = data['petMoodSelections'];
    if (rawMoods && typeof rawMoods === 'object' && !Array.isArray(rawMoods)) {
      const moods: Record<string, string> = {};
      for (const [kinId, mood] of Object.entries(rawMoods as Record<string, unknown>)) {
        if (typeof mood === 'string' && mood.length > 0) moods[kinId] = mood;
      }
      if (Object.keys(moods).length > 0) dto.petMoods = moods;
    }

    // ISSUE #519: `gpsRoute` is the only coordinate-bearing field on a KinTale.
    // The `gpsSummary` below carries distance and duration only, so it is not
    // gated: the switch withholds WHERE a visit went, not that it happened.
    const route = data['gpsRoute'];
    if (shareLocations && Array.isArray(route)) {
      dto.gpsRoute = (route as Array<Record<string, unknown>>)
        .filter((p) => typeof p['lat'] === 'number' && typeof p['lng'] === 'number')
        .map((p) => {
          const out: RoutePointDto = { lat: p['lat'] as number, lng: p['lng'] as number };
          if (typeof p['t'] === 'number') out.t = p['t'] as number;
          return out;
        });
    }

    const summary = data['gpsSummary'];
    if (summary && typeof summary === 'object') {
      const s = summary as Record<string, unknown>;
      const out: GpsSummaryDto = {};
      if (typeof s['distanceMeters'] === 'number') out.distanceMeters = s['distanceMeters'] as number;
      if (typeof s['durationSeconds'] === 'number') out.durationSeconds = s['durationSeconds'] as number;
      if (out.distanceMeters !== undefined || out.durationSeconds !== undefined) dto.gpsSummary = out;
    }

    return dto;
  });

  await resolveFallbackThumbs(firestore, tales, fallbackIndices);
  const sessionDataById = await resolveVisitTimes(firestore, tales, sessionIdByIndex);
  const checklists = await resolveChecklists(firestore, checkedByIndex, templateIdByIndex, stampedChecklistByIndex);
  const moods = await resolveMoodLabels(firestore, tales, templateIdByIndex);
  await resolveVisitFacts(firestore, kinfolkId, tales, factsByIndex, sessionIdByIndex, sessionDataById, checklists, moods);

  logEvent({
    severity: 'info',
    function: 'getMyKinTales',
    event: 'portal.kintales.resolved',
    uid,
    extra: { kinfolkId, count: tales.length, hasMore, fallbackCount: fallbackIndices.length },
  });

  return { tales, hasMore };
}

/**
 * Task-24a: resolves `thumbs` the OLD way — up to `MAX_THUMBS_PER_TALE`
 * `media_files` docs per tale, one batched `getAll` across the whole page —
 * but ONLY for tales in `fallbackIndices`: the ones with no stored `thumbs`
 * field, i.e. written before the create/update triggers started denormalizing
 * it. A tale that already carries `thumbs` (including a stored `[]`) never
 * reaches this function; that's the entire read-cost fix, so a later
 * refactor that widens `fallbackIndices` back to "every tale" would silently
 * undo it — see `getMyKinTalesHandler thumbs` tests for the read-count guard.
 *
 * Self-healing: the next `onKinTaleUpdate` for a fallback tale stamps
 * `thumbs` for good (`maintainThumbs`, `../lib/kinTaleThumbs.ts`), so this
 * path only ever runs for the shrinking set of tales nothing has touched
 * since this shipped. There's no Firestore query for "how many still lack
 * `thumbs`" (Firestore can't index field-absence), but every fallback read
 * logs `portal.kintales.resolved` with `fallbackCount` on it, which is how an
 * operator can watch that population converge toward zero, and a one-off
 * admin script (paginated scan filtering `thumbs === undefined` client-side,
 * same page-and-cursor shape as `aiBackfillTaleTitles`) gives an exact count
 * on demand.
 */
async function resolveFallbackThumbs(
  firestore: FirebaseFirestore.Firestore,
  tales: KinTaleDto[],
  fallbackIndices: number[],
): Promise<void> {
  if (fallbackIndices.length === 0) return;

  const refs: { taleIndex: number; ref: FirebaseFirestore.DocumentReference }[] = [];
  fallbackIndices.forEach((taleIndex) => {
    tales[taleIndex]!.mediaIds.slice(0, MAX_THUMBS_PER_TALE).forEach((id) => {
      refs.push({ taleIndex, ref: firestore.doc(`media_files/${id}`) });
    });
  });
  if (refs.length === 0) return;

  const snaps = await firestore.getAll(...refs.map((r) => r.ref));
  snaps.forEach((snap, i) => {
    const thumb = mediaDocToThumb(snap.id, snap.exists ? (snap.data() as Record<string, unknown>) : undefined);
    if (thumb) tales[refs[i]!.taleIndex]!.thumbs.push(thumb);
  });
}

/**
 * Visit times (task-25, P4): `arrivedAt`/`departedAt` on the `kin_care_sessions`
 * row each report's `sessionId` points at, batch-fetched once per page and
 * never trusted unparsed — a stored value that fails `Date.parse` (a known
 * legacy shape: `bookingFormat.ts` documents bare `departedAt: "6pm"` rows)
 * degrades to `null`, same as "field absent". Missing `sessionId`, or a
 * `sessionId` whose session doc no longer exists, also leaves both fields
 * `null` — never a thrown error, never a fabricated time.
 */
async function resolveVisitTimes(
  firestore: FirebaseFirestore.Firestore,
  tales: KinTaleDto[],
  sessionIdByIndex: (string | null)[],
): Promise<Map<string, Record<string, unknown>>> {
  const sessionDataById = new Map<string, Record<string, unknown>>();
  const uniqueSessionIds = Array.from(
    new Set(sessionIdByIndex.filter((id): id is string => id !== null)),
  );
  if (uniqueSessionIds.length === 0) return sessionDataById;

  const snaps = await firestore.getAll(
    ...uniqueSessionIds.map((id) => firestore.doc(`kin_care_sessions/${id}`)),
  );
  snaps.forEach((snap, i) => {
    if (snap.exists) sessionDataById.set(uniqueSessionIds[i]!, snap.data() as Record<string, unknown>);
  });

  tales.forEach((tale, taleIndex) => {
    const sessionId = sessionIdByIndex[taleIndex];
    if (sessionId === null) return;
    const sessionData = sessionDataById.get(sessionId);
    if (!sessionData) return;
    tale.arrivedAtIso = parseStoredInstant(sessionData['arrivedAt']);
    tale.departedAtIso = parseStoredInstant(sessionData['departedAt']);
  });
  return sessionDataById;
}

/** One ticked answer off a tale's `fieldResponses`. `kinId` is '' for a once-per-visit task. */
interface CheckedAnswer {
  key: string;
  kinId: string;
}

/** A care task done, with the ids of the Kin it was done for. Ids never leave this file. */
interface ResolvedChecklistItem {
  key: string;
  text: string;
  kinIds: string[];
}

/** What a report says about its own visit. */
interface ReportFacts {
  kinIds: string[];
  serviceType: string;
  visitDate: unknown;
  arrivedAt: unknown;
}

function stringList(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return v.filter((x): x is string => typeof x === 'string' && x.trim() !== '').map((x) => x.trim());
}

/**
 * A stored start that opens with a real calendar date. `visitDate` on a
 * migrated report can be free text, and `Date.parse('March 3')` answers a day
 * in 2001, so anything that does not begin `YYYY-MM-DD` is not read at all.
 */
function datedText(v: unknown): string | null {
  return typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v.trim()) ? v.trim() : null;
}

/**
 * #2056: WHICH visit a tale is about, and WHICH Kin.
 *
 * The household read a title, a story and "FED" with four Kin on the visit, and
 * could not tell the day, the KinCare, or whose bowl. Everything here is read
 * off documents the tale already points at, so a tale sent before this existed
 * gets the same answers as a new one:
 *  - the KinCare and the day from the visit's session (already fetched for the
 *    arrival and departure times), falling back to the report's own copy;
 *  - Kin names from the household's Kin, one read for the page, with the
 *    session's `kinNames` as the fallback for a Kin since removed. That pairing
 *    is trusted only when it is as long as `kinIds`: the field can be shorter.
 *
 * FAIL-SOFT, every part. A settings or Kin read that fails leaves the fields
 * off and the tales still load. A name that cannot be read is left out; an id
 * is never sent in its place.
 *
 * The day is the BUSINESS's (`businessDayOfStoredStart`), and it is a day only.
 * In Time Blocks mode a household is never shown a booked clock time, and a
 * session does not say which block it was booked into, so there is no window
 * to print either.
 */
async function resolveVisitFacts(
  firestore: FirebaseFirestore.Firestore,
  kinfolkId: string,
  tales: KinTaleDto[],
  factsByIndex: ReportFacts[],
  sessionIdByIndex: (string | null)[],
  sessionDataById: Map<string, Record<string, unknown>>,
  checklists: (ResolvedChecklistItem[] | null)[],
  moods: (ResolvedMood[] | null)[] = [],
): Promise<void> {
  if (tales.length === 0) return;
  // A visit that says it is another household's is not read for these facts:
  // a tale linked to the wrong visit must not carry that visit's Kin, KinCare
  // or day to this household. The tale's own copies answer instead.
  const sessionOf = (i: number): Record<string, unknown> | null => {
    const id = sessionIdByIndex[i];
    const session = id ? (sessionDataById.get(id) ?? null) : null;
    const owner = session?.['kinfolkId'];
    return typeof owner === 'string' && owner.trim() !== '' && owner.trim() !== kinfolkId ? null : session;
  };
  const kinIdsOf = (i: number): string[] => {
    const own = factsByIndex[i]?.kinIds ?? [];
    return own.length > 0 ? own : stringList(sessionOf(i)?.['kinIds']);
  };

  const needsKin = tales.some(
    (_t, i) =>
      kinIdsOf(i).length > 0 ||
      (checklists[i] ?? []).some((c) => c.kinIds.length > 0) ||
      (moods[i] ?? []).length > 0,
  );
  const needsSettings = tales.some((_t, i) => {
    const f = factsByIndex[i];
    const s = sessionOf(i);
    return (
      (f?.serviceType ?? '') !== '' ||
      typeof s?.['serviceType'] === 'string' ||
      typeof s?.['serviceName'] === 'string' ||
      datedText(s?.['startTime']) !== null ||
      datedText(f?.visitDate) !== null ||
      datedText(s?.['arrivedAt']) !== null ||
      datedText(f?.arrivedAt) !== null
    );
  });

  const [kinSnap, settingsSnap] = await Promise.all([
    needsKin
      ? Promise.resolve()
          .then(() => firestore.collection(`families/${kinfolkId}/kin`).get())
          .catch(() => null)
      : Promise.resolve(null),
    needsSettings
      ? Promise.resolve()
          .then(() => firestore.collection('business_settings').doc('business_settings').get())
          .catch(() => null)
      : Promise.resolve(null),
  ]);

  const householdKinNames = new Map<string, string>();
  // A Kin the household added in MyTribe has two ids: its own, and the office
  // record's (`legacyKinId`, `lib/kinLink.ts`). A visit booked in the admin
  // app carries the office one, so each Kin is named under both. An office id
  // two Kin of different names both claim names nobody.
  const officeIdNames = new Map<string, string | null>();
  for (const d of kinSnap?.docs ?? []) {
    const data = d.data() as Record<string, unknown>;
    const name = data['name'];
    if (typeof name !== 'string' || name.trim() === '') continue;
    householdKinNames.set(d.id, name.trim());
    const officeId = typeof data['legacyKinId'] === 'string' ? data['legacyKinId'].trim() : '';
    if (officeId === '' || officeId === d.id) continue;
    const claimed = officeIdNames.get(officeId);
    officeIdNames.set(officeId, claimed === undefined || claimed === name.trim() ? name.trim() : null);
  }
  for (const [officeId, name] of officeIdNames) {
    if (name !== null && !householdKinNames.has(officeId)) householdKinNames.set(officeId, name);
  }

  const settings = settingsSnap && settingsSnap.exists ? (settingsSnap.data() as Record<string, unknown>) : undefined;
  const { serviceDisplayName, serviceNameCatalogFrom } = await import('../lib/serviceDisplayName.js');
  const { businessTimeZone, businessDayOfStoredStart } = await import('../lib/bookingTimeBlocks.js');
  const catalog = serviceNameCatalogFrom(settings);
  const zone = businessTimeZone(settings);

  tales.forEach((tale, i) => {
    const facts = factsByIndex[i];
    const session = sessionOf(i);

    // Names for this tale: the household's Kin, then the visit's own pairing.
    const names = new Map(householdKinNames);
    const sessionKinIds = stringList(session?.['kinIds']);
    const sessionKinNames = Array.isArray(session?.['kinNames']) ? (session!['kinNames'] as unknown[]) : [];
    if (sessionKinIds.length > 0 && sessionKinIds.length === sessionKinNames.length) {
      sessionKinIds.forEach((id, n) => {
        const name = sessionKinNames[n];
        if (!names.has(id) && typeof name === 'string' && name.trim() !== '') names.set(id, name.trim());
      });
    }
    const namesOf = (ids: string[]): string[] => {
      const out: string[] = [];
      for (const id of ids) {
        const name = names.get(id);
        if (name !== undefined && !out.includes(name)) out.push(name);
      }
      return out;
    };

    const kinNames = namesOf(kinIdsOf(i));
    if (kinNames.length > 0) tale.kinNames = kinNames;

    const kinMoods: KinMoodDto[] = [];
    for (const m of moods[i] ?? []) {
      const kinName = names.get(m.kinId);
      if (kinName !== undefined) kinMoods.push({ kinName, mood: m.mood });
    }
    if (kinMoods.length > 0) tale.kinMoods = kinMoods;
    const resolved = checklists[i];
    if (resolved && resolved.length > 0) {
      tale.checklist = resolved.map((c) => {
        const forKin = namesOf(c.kinIds);
        return forKin.length > 0 ? { key: c.key, text: c.text, kinNames: forKin } : { key: c.key, text: c.text };
      });
    }

    const label = serviceDisplayName(
      typeof session?.['serviceType'] === 'string' && session['serviceType'].trim() !== ''
        ? session['serviceType']
        : (facts?.serviceType ?? ''),
      catalog,
      session?.['serviceName'],
    );
    if (label !== null && label.trim() !== '') tale.serviceLabel = label.trim();

    const start =
      datedText(session?.['startTime']) ??
      datedText(facts?.visitDate) ??
      datedText(session?.['arrivedAt']) ??
      datedText(facts?.arrivedAt);
    // A bare `YYYY-MM-DD` already IS the day. Read as an instant it is UTC
    // midnight, which is the evening before in the business's zone.
    const day = start === null ? null : /^\d{4}-\d{2}-\d{2}$/.test(start) ? start : businessDayOfStoredStart(start, zone);
    if (day !== null) tale.visitDate = day;
  });
}

/** A stored free-text instant, canonicalized to ISO, or `null` when absent/unparseable. */
function parseStoredInstant(v: unknown): string | null {
  if (typeof v !== 'string' || v.length === 0) return null;
  const ms = new Date(v).getTime();
  return isNaN(ms) ? null : new Date(ms).toISOString();
}

/** One checklist item as stored on a `kintale_templates` doc (or the built-in default below). */
interface TemplateChecklistItem {
  key: string;
  text: string;
  order: number;
  /** True for a once-per-visit task, which is never named for one Kin. */
  perVisit?: boolean;
}

/**
 * The built-in default template's checklist items, mirroring
 * `auntieos-admin/android/.../ui/kintales/KinTaleTemplateEngine.kt`'s
 * `DefaultKinTaleTemplate.template.checklistItems` field-for-field (keys and
 * order included). This is the template a report uses when its `templateId`
 * is blank (`scaffoldReport` on the field app only stamps a real id for a
 * NON-default template). Deliberately NOT the same list as
 * `auntieos-admin/src/lib/kinTale/model.ts`'s `DEFAULT_KINTALE_TEMPLATE` —
 * that TS constant's keys (`water`, `meds`, `play`, ...) were confirmed to
 * NOT match the Android keys real fieldResponses are written with; using it
 * here would silently resolve zero items. See task-25-report.md Step 0.
 */
const DEFAULT_TEMPLATE_CHECKLIST_ITEMS: TemplateChecklistItem[] = [
  { key: 'peed', text: 'Peed', order: 0 },
  { key: 'pooed', text: 'Pooed', order: 1 },
  { key: 'fed', text: 'Fed', order: 2 },
  { key: 'fresh_water', text: 'Fresh water provided', order: 3 },
  { key: 'meds_given', text: 'Medications given', order: 4 },
  { key: 'played', text: 'Played', order: 5 },
  { key: 'litter_scooped', text: 'Litter box scooped', order: 6 },
  { key: 'walk_water_refill', text: 'Water refilled after walk', order: 7 },
  { key: 'trash_taken_out', text: 'Trash taken out', order: 8, perVisit: true },
  { key: 'lights_off', text: 'Lights turned off', order: 9, perVisit: true },
];

/**
 * The task checklist (task-25, P4). CHECKED ITEMS ONLY, by operator ruling on
 * issue #397 (2026-08-26): accepted as the intended client-facing behavior,
 * not a gap to close. The reasoning still holds and is why it's the right
 * call, not just the ruled one: the live capture UI
 * (`KinTaleReportViewModel.setChecklistResponse`, Android) only writes a
 * `fieldResponses` entry when the Auntie taps an item, so an item with no
 * entry is indistinguishable between "explicitly left undone" and "never
 * shown to her because a condition didn't apply" (e.g. a diabetic-only
 * medication item on a non-diabetic pet). Resolving that ambiguity would
 * require porting the template CONDITION engine (`KinTaleConditionEngine.kt` /
 * `KinTaleTemplateEngine.kt`) — a separate, larger effort the ruling did not
 * ask for; see task-25-report.md. Only `boolValue === true` is a real claim,
 * matching the one existing sent-report renderer, `SentChecklistResolver.kt:46`
 * (`checked = report.fieldResponses.values.filter { it.boolValue == true }`).
 *
 * #2058 (operator ruling 2026-11-12, stamp at send): a tale carrying
 * `careTasks` is answered from that copy and nothing else. Only a tale sent
 * before the copy existed, and not yet backfilled
 * (`mytribe/scripts/backfillKinTaleCareTasks.ts`), still goes the old way
 * below.
 *
 * The old way: labels/order come from the report's own `templateId` (or the
 * built-in default when blank) — a checked key that isn't in THAT template
 * (wrong template, or the template/key has since changed) cannot be labeled,
 * so it is dropped rather than shown with a fabricated or blank label.
 */
async function resolveChecklists(
  firestore: FirebaseFirestore.Firestore,
  checkedByIndex: CheckedAnswer[][],
  templateIdByIndex: (string | null)[],
  stampedChecklistByIndex: (ResolvedChecklistItem[] | null)[],
): Promise<(ResolvedChecklistItem[] | null)[]> {
  // What each tale's checklist is, with the Kin each task was done for by id;
  // `resolveVisitFacts` turns the ids into names and writes the tale. Null (not
  // `[]`) when nothing resolves, so an empty section never stands in for "all done".
  const out: (ResolvedChecklistItem[] | null)[] = checkedByIndex.map(() => null);
  // #2058: a tale that carries its own copy is answered from it, and its
  // template is not even read, so editing or deleting that template cannot
  // reach it. An empty copy is still an answer: nothing was done that visit.
  stampedChecklistByIndex.forEach((stamped, taleIndex) => {
    if (stamped && stamped.length > 0) out[taleIndex] = stamped;
  });
  const unstamped = (taleIndex: number) => !stampedChecklistByIndex[taleIndex];
  const uniqueTemplateIds = Array.from(
    new Set(templateIdByIndex.filter((id, i): id is string => id !== null && unstamped(i))),
  );

  const itemsByTemplateId = new Map<string, TemplateChecklistItem[]>();
  if (uniqueTemplateIds.length > 0) {
    const snaps = await firestore.getAll(
      ...uniqueTemplateIds.map((id) => firestore.doc(`kintale_templates/${id}`)),
    );
    snaps.forEach((snap, i) => {
      if (snap.exists) {
        itemsByTemplateId.set(uniqueTemplateIds[i]!, parseTemplateChecklistItems(snap.data()));
      }
    });
  }

  checkedByIndex.forEach((checked, taleIndex) => {
    if (!unstamped(taleIndex)) return;
    if (checked.length === 0) return;

    const templateId = templateIdByIndex[taleIndex];
    const items = templateId === null
      ? DEFAULT_TEMPLATE_CHECKLIST_ITEMS
      : (itemsByTemplateId.get(templateId) ?? []);
    if (items.length === 0) return;

    const itemByKey = new Map(items.map((item) => [item.key, item]));
    const kinIdsByKey = new Map<string, string[]>();
    const resolved: TemplateChecklistItem[] = [];
    for (const { key, kinId } of checked) {
      const item = itemByKey.get(key);
      if (!item) continue;
      let kinIds = kinIdsByKey.get(key);
      if (!kinIds) {
        kinIds = [];
        kinIdsByKey.set(key, kinIds);
        resolved.push(item);
      }
      if (kinId !== '' && item.perVisit !== true && !kinIds.includes(kinId)) kinIds.push(kinId);
    }
    if (resolved.length === 0) return;

    resolved.sort((a, b) => a.order - b.order);
    out[taleIndex] = resolved.map((item) => ({
      key: item.key,
      text: item.text,
      kinIds: (kinIdsByKey.get(item.key) ?? []).slice().sort(),
    }));
  });
  return out;
}

/** #2051: one Kin's mood on a tale, as the household reads it. */
export interface KinMoodDto {
  kinName: string;
  /** The template's emoji and label (`"😊 Happy"`), whichever are set. */
  mood: string;
}

/** A mood resolved to its words, the Kin still by id until names are read. */
interface ResolvedMood {
  kinId: string;
  mood: string;
}

interface TemplateMoodOption {
  key: string;
  label: string;
  emoji: string;
}

/**
 * The built-in default template's mood options, mirroring
 * `auntieos-admin/android/.../ui/kintales/KinTaleTemplateEngine.kt`'s default
 * `moodOptions` (keys, labels and emoji). Used for a tale whose `templateId`
 * is blank, and for one whose template is no longer on file.
 */
const DEFAULT_TEMPLATE_MOOD_OPTIONS: TemplateMoodOption[] = [
  { key: 'happy', label: 'Happy', emoji: '😊' },
  { key: 'playful', label: 'Playful', emoji: '🐾' },
  { key: 'calm', label: 'Calm', emoji: '😌' },
  { key: 'cuddly', label: 'Cuddly', emoji: '🤗' },
  { key: 'anxious', label: 'Anxious', emoji: '😟' },
  { key: 'shy', label: 'Shy', emoji: '🙈' },
  { key: 'energetic', label: 'Energetic', emoji: '⚡' },
  { key: 'sleepy', label: 'Sleepy', emoji: '😴' },
];

/**
 * A stored mood key no option names, as a word: `very_happy` reads "Very
 * happy". The key is the word the Auntie picked, so it is shown rather than
 * dropped (the admin read views do the same), but never with its underscores.
 */
export function moodKeyAsWords(key: string): string {
  const words = key.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  return words === '' ? '' : words.charAt(0).toUpperCase() + words.slice(1);
}

/** Null when the template turns the Kin mood section off, else its options. */
function parseTemplateMoodOptions(data: unknown): TemplateMoodOption[] | null {
  if (!data || typeof data !== 'object') return DEFAULT_TEMPLATE_MOOD_OPTIONS;
  const d = data as Record<string, unknown>;
  if (d['petMoodEnabled'] === false) return null;
  const raw = d['moodOptions'];
  if (!Array.isArray(raw)) return DEFAULT_TEMPLATE_MOOD_OPTIONS;
  const out: TemplateMoodOption[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const e = entry as Record<string, unknown>;
    const key = typeof e['key'] === 'string' ? e['key'] : '';
    if (key === '') continue;
    out.push({
      key,
      label: typeof e['label'] === 'string' ? e['label'] : '',
      emoji: typeof e['emoji'] === 'string' ? e['emoji'] : '',
    });
  }
  return out;
}

/**
 * #2051: each tale's moods in words, read against the tale's own template
 * (one batched read for the page, and only when a tale has a mood). A
 * template with the section off shows none, as the admin read views do.
 */
async function resolveMoodLabels(
  firestore: FirebaseFirestore.Firestore,
  tales: KinTaleDto[],
  templateIdByIndex: (string | null)[],
): Promise<(ResolvedMood[] | null)[]> {
  const out: (ResolvedMood[] | null)[] = tales.map(() => null);
  const withMoods = (i: number) => Object.keys(tales[i]?.petMoods ?? {}).length > 0;
  const ids = Array.from(
    new Set(templateIdByIndex.filter((id, i): id is string => id !== null && withMoods(i))),
  );
  const optionsById = new Map<string, TemplateMoodOption[] | null>();
  if (ids.length > 0) {
    try {
      const snaps = await firestore.getAll(...ids.map((id) => firestore.doc(`kintale_templates/${id}`)));
      snaps.forEach((snap, i) => {
        optionsById.set(ids[i]!, snap.exists ? parseTemplateMoodOptions(snap.data()) : DEFAULT_TEMPLATE_MOOD_OPTIONS);
      });
    } catch {
      // A failed read shows the moods in the default words, never fails the feed.
    }
  }
  tales.forEach((tale, i) => {
    if (!withMoods(i)) return;
    const templateId = templateIdByIndex[i];
    const options = templateId === null || templateId === undefined
      ? DEFAULT_TEMPLATE_MOOD_OPTIONS
      : optionsById.has(templateId) ? optionsById.get(templateId)! : DEFAULT_TEMPLATE_MOOD_OPTIONS;
    if (options === null) return;
    const byKey = new Map(options.map((o) => [o.key, o]));
    const rows: ResolvedMood[] = [];
    for (const [kinId, key] of Object.entries(tale.petMoods ?? {})) {
      const option = byKey.get(key);
      const joined = option ? `${option.emoji} ${option.label}`.trim() : '';
      const mood = joined !== '' ? joined : moodKeyAsWords(key);
      if (mood !== '') rows.push({ kinId, mood });
    }
    if (rows.length > 0) out[i] = rows;
  });
  return out;
}

function parseTemplateChecklistItems(data: unknown): TemplateChecklistItem[] {
  if (!data || typeof data !== 'object') return [];
  const raw = (data as Record<string, unknown>)['checklistItems'];
  if (!Array.isArray(raw)) return [];
  const items: TemplateChecklistItem[] = [];
  raw.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object') return;
    const e = entry as Record<string, unknown>;
    const key = typeof e['key'] === 'string' ? e['key'] : '';
    const text = typeof e['text'] === 'string' ? e['text'] : '';
    if (key.length === 0 || text.length === 0) return;
    const order = typeof e['order'] === 'number' ? e['order'] : index;
    items.push({ key, text, order, ...(e['scope'] === 'PER_VISIT' ? { perVisit: true } : {}) });
  });
  return items;
}

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export const getMyKinTales = onCall(
  // Portal feed read.
  // Kept at a full vCPU so the warm instance minInstances buys keeps 80-way
  // concurrency; below 1 vCPU Cloud Run pins concurrency to 1.
  {
    region: 'us-central1',
    cors: TRIBETAILS_CORS,
    secrets: ['SENTRY_DSN', 'AUNTIE_OPERATOR_UIDS'],
    minInstances: 1,
    ...FULL_CPU,
  },
  wrapCallable('getMyKinTales', getMyKinTalesHandler),
);
