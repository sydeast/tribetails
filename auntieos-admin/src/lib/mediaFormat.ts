import type { Timestamp } from 'firebase/firestore';
import { dayKey, type FsTime } from './time';
import { str } from './coerce';
import type { MediaFile } from '../api/gallery';

/**
 * Pure Gallery classification + display + filter helpers, kept out of the screen
 * so the mapping logic has direct vitest coverage (the invoiceFormat.ts /
 * sessionFormat.ts convention). Ports `AuntieMediaCell.kt`'s `mediaKindOf` /
 * `mediaMetaLine` and `GalleryFilters.kt` in full: the wasm's Gallery-specific
 * pure logic, none of which touches Compose.
 */

// ── type classification (positive enumeration, no negation) ────────────────

/**
 * Every kind this module will ever return. Mirrors `AuntieMediaCell.kt`'s
 * private `MediaKind` enum: IMAGE / VIDEO get a thumbnail preview; DOCUMENT /
 * AUDIO get a tinted glyph + filename (no visual frame to preview); `other` is
 * the one kind no writer produces today, kept honest rather than silently
 * folded into `document` (the AO-12 lesson: a positive match against the
 * literal text, never "not one of the others, so must be Y").
 */
export type MediaKind = 'image' | 'video' | 'document' | 'audio' | 'other';

/** Classifies a `MediaFile.fileType` free-text field, case-insensitively (mirrors the wasm's own `.uppercase()` compare). */
export function mediaKindOf(fileType: string): MediaKind {
  // Guarded at the boundary: callers pass a RAW Firestore field, which the
  // `string` annotation cannot actually guarantee.
  switch (str(fileType).trim().toUpperCase()) {
    case 'IMAGE':
      return 'image';
    case 'VIDEO':
      return 'video';
    case 'DOCUMENT':
      return 'document';
    case 'AUDIO':
      return 'audio';
    default:
      return 'other';
  }
}

/** True for the two kinds a grid tile can show a visual preview for (image/video thumbnail). */
export function mediaKindHasPreview(kind: MediaKind): boolean {
  return kind === 'image' || kind === 'video';
}

// ── preview / caption / meta ────────────────────────────────────────────────

// ── viewable delivery (#2905) ───────────────────────────────────────────────
const CLOUDINARY_IMAGE_UPLOAD = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.*)$/;
/** One Cloudinary transformation component: `w_300,h_300,c_fill`, never a folder or a `v123` version. */
const TRANSFORM_COMPONENT = /^[a-z]{1,3}_[^/,]+(,[a-z]{1,3}_[^/,]+)*$/;
/**
 * The same Cloudinary image in a format every browser can draw. An upload keeps
 * the file's own format (HEIC from a phone, for one), and the original URL then
 * ends in a type Chrome and Firefox cannot decode, so the tile and the Media
 * dialog showed the broken-image icon. Cloudinary converts on delivery: adding
 * `f_auto,q_auto` serves JPEG, WebP or AVIF to the browser asking, from the
 * same stored file. A URL that is not a Cloudinary image, or that already names
 * a format (`f_...`), is returned as it was. The original stays reachable
 * through {@link mediaOriginalUrl}.
 */
export function viewableImageUrl(url: string): string {
  const m = CLOUDINARY_IMAGE_UPLOAD.exec(url.trim());
  if (m === null) return url;
  const [, head, rest] = m as unknown as [string, string, string];
  const first = rest.split('/')[0] ?? '';
  if (TRANSFORM_COMPONENT.test(first)) {
    // Already transformed (a thumbnail, a resize): name the format in that component.
    if (/(^|,)f_/.test(first)) return url;
    return `${head}f_auto,${rest}`;
  }
  return `${head}f_auto,q_auto/${rest}`;
}
/** The stored original, as uploaded: what "Open original" and a download hand over. */
export function mediaOriginalUrl(media: Pick<MediaFile, 'storageUrl'>): string | undefined {
  const storage = str(media.storageUrl).trim();
  return storage !== '' ? storage : undefined;
}
/** File types a browser cannot draw in an `<img>`, named so the dialog can say so. */
const BROWSER_CANNOT_SHOW = new Set(['HEIC', 'HEIF', 'TIF', 'TIFF', 'RAW', 'DNG', 'CR2', 'NEF', 'ARW', 'PSD', 'BMP']);
/** The file's type as the operator knows it ("HEIC"), from its name, else its URL. '' when neither says. */
export function mediaFileTypeLabel(media: Pick<MediaFile, 'originalFileName' | 'storageUrl'>): string {
  const fromName = /\.([A-Za-z0-9]{2,5})$/.exec(str(media.originalFileName).trim());
  if (fromName?.[1] !== undefined) return fromName[1].toUpperCase();
  const path = str(media.storageUrl).trim().split(/[?#]/)[0] ?? '';
  const fromUrl = /\.([A-Za-z0-9]{2,5})$/.exec(path);
  return fromUrl?.[1] !== undefined ? fromUrl[1].toUpperCase() : '';
}
export type PreviewProblem =
  | { kind: 'none' }
  | { kind: 'no-file'; typeLabel: string; message: string }
  | { kind: 'unsupported'; typeLabel: string; message: string }
  | { kind: 'missing'; typeLabel: string; message: string }
  | { kind: 'failed'; typeLabel: string; message: string };
/** What the file probe found: still asking, there, gone, or no answer. */
export type FileProbe = 'checking' | 'exists' | 'missing' | 'unknown';
/**
 * Why a preview is not showing, and the one sentence to say about it. The
 * three causes read differently: this browser cannot draw the type (the file is
 * fine, open or download it), the file is gone (nothing to open), or nothing is
 * known yet (still checking). `loadFailed` is the `<img>` error; before it, the
 * image is simply loading and there is no problem to report.
 */
export function previewProblem(
  media: Pick<MediaFile, 'originalFileName' | 'storageUrl' | 'thumbnailUrl'>,
  loadFailed: boolean,
  probe: FileProbe,
): PreviewProblem {
  const typeLabel = mediaFileTypeLabel(media);
  const typeName = typeLabel !== '' ? typeLabel : 'This';
  if (mediaOriginalUrl(media) === undefined && str(media.thumbnailUrl).trim() === '') {
    return { kind: 'no-file', typeLabel, message: 'No file is stored for this item.' };
  }
  if (!loadFailed) return { kind: 'none' };
  if (probe === 'missing') {
    return { kind: 'missing', typeLabel, message: 'This file is no longer stored, so there is nothing to show or open.' };
  }
  if (BROWSER_CANNOT_SHOW.has(typeLabel)) {
    return {
      kind: 'unsupported',
      typeLabel,
      message: `This browser cannot show ${typeName} files. Open the original to view it.`,
    };
  }
  if (probe === 'checking') {
    return { kind: 'failed', typeLabel, message: 'Checking the file.' };
  }
  return {
    kind: 'failed',
    typeLabel,
    message: probe === 'exists'
      ? `${typeName === 'This' ? 'This file' : `This ${typeName} file`} is stored but could not be shown here. Open the original to view it.`
      : `${typeName === 'This' ? 'This file' : `This ${typeName} file`} could not be loaded. Try again, or open the original.`,
  };
}
/**
 * The URL a tile should try first: `thumbnailUrl`, falling back to `storageUrl`
 * (the full asset) when no thumbnail was generated, or `undefined` when neither
 * is set. Ports the wasm's `media.thumbnailUrl.ifBlank { media.storageUrl }
 * .takeIf { it.isNotBlank() }` exactly. A caller passes this into `Avatar`'s
 * `imageUrl`, which already owns the "track the failed url, fall back rather
 * than leaving a blank hole" behavior: this function does not re-solve that.
 */
export function mediaPreviewUrl(media: Pick<MediaFile, 'thumbnailUrl' | 'storageUrl'>): string | undefined {
  // str(): a real media_files doc can lack these entirely. MediaFile is a cast
  // over raw Firestore data, and reading one blind blanked the whole Gallery
  // page through the error boundary (2026-07-20).
  const thumb = str(media.thumbnailUrl).trim();
  if (thumb !== '') return viewableImageUrl(thumb);
  const storage = str(media.storageUrl).trim();
  return storage !== '' ? viewableImageUrl(storage) : undefined;
}

/**
 * The URL the fullscreen viewer should try first: the reverse preference from
 * {@link mediaPreviewUrl}. A grid tile wants the small, fast `thumbnailUrl`;
 * the viewer a tap on that tile opens wants the full-resolution original, so it
 * tries `storageUrl` first and falls back to `thumbnailUrl` only when no
 * original was ever recorded. Ports Android's `FullscreenMediaViewer`
 * (`MediaGalleryScreen.kt`) and `GalleryScreen.kt`'s `MediaViewerDialog`, both
 * of which read `media.storageUrl.ifBlank { media.thumbnailUrl }`.
 */
export function mediaViewerUrl(media: Pick<MediaFile, 'thumbnailUrl' | 'storageUrl'>): string | undefined {
  const storage = str(media.storageUrl).trim();
  if (storage !== '') return viewableImageUrl(storage);
  const thumb = str(media.thumbnailUrl).trim();
  return thumb !== '' ? viewableImageUrl(thumb) : undefined;
}

/** Read-only display caption: `description`, falling back to `originalFileName`. Ports the wasm's `media.description.ifBlank { media.originalFileName }`. Caption EDITING is a separate, not-yet-built surface: this only reads what's stored. */
export function mediaCaption(media: Pick<MediaFile, 'description' | 'originalFileName'>): string {
  const d = str(media.description).trim();
  if (d !== '') return d;
  return str(media.originalFileName).trim();
}

/**
 * "{uploadedAt date} · {uploadedBy}", dropping any part that is blank or
 * fabricated. Ports `AuntieMediaCell.kt`'s internal `mediaMetaLine` exactly: the
 * ISO `uploadedAt` is reduced to its `YYYY-MM-DD` prefix (never fabricated when
 * unparseable: reuses `isoDatePrefixOrNull`, the same guard InvoiceEntry's free-
 * text date fields use), and a blank or placeholder "auntie" `uploadedBy` is
 * omitted rather than shown as a real author. Returns `''` when nothing real
 * remains: the caller must not print an empty meta line.
 */
/**
 * Wraps the free-text ISO `uploadedAt` instant as a Timestamp so it flows through
 * lib/time's LOCAL day/month keys: the AO-18 fix. `uploadedAt` is a full UTC
 * instant (see api/gallery.ts), so a raw `.slice(0, 10)` / `.slice(0, 7)` would
 * bucket a 7pm-CDT upload under TOMORROW's date and next month. Mirrors
 * sessionFormat.sessionTimeOf / kinTaleFormat.kinTaleTimeOf.
 */
function mediaTimeOf(uploadedAt: string): FsTime {
  const trimmed = str(uploadedAt).trim();
  if (trimmed === '') return null;
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return null;
  return { toDate: () => d } as unknown as Timestamp;
}

/** LOCAL `YYYY-MM-DD` for an upload instant, or '' when blank/unparseable (AO-18). */
export function mediaLocalDay(uploadedAt: string): string {
  const key = dayKey(mediaTimeOf(uploadedAt));
  return key === 'Undated' ? '' : key;
}

/** LOCAL `YYYY-MM` for an upload instant, or null when blank/unparseable (AO-18). */
export function mediaLocalMonth(uploadedAt: string): string | null {
  const day = mediaLocalDay(uploadedAt);
  return day === '' ? null : day.slice(0, 7);
}

/**
 * A stored author that is an identifier rather than a name (#1882): an email
 * address, or a long opaque uid.
 */
export function isStoredIdentifier(value: string): boolean {
  return value.includes('@') || /^[A-Za-z0-9_-]{20,}$/.test(value);
}

export function mediaMetaLine(
  uploadedAt: string,
  uploadedBy: string,
  /**
   * #1564: `uploadedBy` is the uploader's uid. A uid the staff list knows is
   * shown as that person's name; anything else is shown as stored.
   */
  staffNames: ReadonlyMap<string, string> = new Map(),
): string {
  const date = mediaLocalDay(uploadedAt);
  const stored = str(uploadedBy).trim();
  // #1882: a uid the staff list does not know, or an email, is not a name. The
  // line keeps the date rather than print either.
  const author = staffNames.get(stored) ?? (isStoredIdentifier(stored) ? '' : stored);
  const realAuthor = author !== '' && author.toLowerCase() !== 'auntie' ? author : '';
  return [date, realAuthor].filter((s) => s !== '').join(' · ');
}

/**
 * "m:ss" / "h:mm:ss" for a video duration, or `undefined` for anything <= 0 or
 * non-finite: never fabricates "0:00" for a photo or an unset duration. Ports
 * `AuntieMediaCell.kt`'s private `formatDuration`.
 */
export function mediaDurationLabel(totalSeconds: number): string | undefined {
  if (!Number.isFinite(totalSeconds) || totalSeconds <= 0) return undefined;
  const total = Math.floor(totalSeconds);
  const s = total % 60;
  const m = Math.floor(total / 60) % 60;
  const h = Math.floor(total / 3600);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

// ── filtering (household / type / month) ────────────────────────────────────

/**
 * The Gallery filter state. Ports `GalleryFilters.kt`'s `GalleryFilter` data
 * class verbatim: `null` means "all" on every axis, matching the wasm's own
 * three independent chip rows (Household / Type / Month).
 */
export interface GalleryFilter {
  kinfolkId: string | null;
  fileType: string | null;
  /** "YYYY-MM"; null = all months. */
  monthPrefix: string | null;
}

export const GALLERY_FILTER_DEFAULT: GalleryFilter = {
  kinfolkId: null,
  fileType: null,
  monthPrefix: null,
};

/** A subset of MediaFile these pure helpers actually read: a `Pick`, not a re-import of the full shape, so a test can pass a minimal fixture. */
export type GalleryRow = Pick<MediaFile, 'kinfolkId' | 'fileType' | 'uploadedAt'>;

/**
 * Applies the active filters. Does NOT re-sort: `GALLERY_QUERY` already streams
 * rows `uploadedAt` descending, so filtering here preserves that order rather
 * than re-deriving it (the wasm's `filterGalleryMedia` re-sorts because its
 * source stream is unbounded/unordered: see GALLERY_QUERY's header for why
 * that gap doesn't exist here).
 */
export function filterGalleryMedia<T extends GalleryRow>(all: T[], filter: GalleryFilter): T[] {
  return all.filter(
    (m) =>
      (filter.kinfolkId === null || str(m.kinfolkId).trim() === filter.kinfolkId.trim()) &&
      (filter.fileType === null ||
        str(m.fileType).trim().toUpperCase() === filter.fileType.trim().toUpperCase()) &&
      // str(): `uploadedAt` is optional on MediaFile because a real doc can omit
      // it (see api/gallery.ts). An absent instant reads as blank, which
      // `mediaLocalMonth` already maps to null, so the row simply matches no
      // month bucket rather than throwing partway through the filter.
      (filter.monthPrefix === null || mediaLocalMonth(str(m.uploadedAt)) === filter.monthPrefix),
  );
}

/** Plain code-unit comparison (not `localeCompare`), matching the directory.ts/invoiceFormat.ts convention. */
function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Distinct `YYYY-MM` buckets present, newest first. Ports `galleryMonths`. */
export function galleryMonths(all: GalleryRow[]): string[] {
  const set = new Set<string>();
  for (const m of all) {
    const prefix = mediaLocalMonth(str(m.uploadedAt));
    if (prefix) set.add(prefix);
  }
  return [...set].sort((a, b) => cmp(b, a));
}

/** Distinct kinfolkIds present (blank dropped), in first-seen order. Ports `galleryKinfolkIds`. */
export function galleryKinfolkIds(all: GalleryRow[]): string[] {
  const seen = new Set<string>();
  for (const m of all) {
    const id = str(m.kinfolkId).trim();
    if (id !== '') seen.add(id);
  }
  return [...seen];
}

/**
 * The `GalleryFilter.kinfolkId` value for the "Company / no household" facet:
 * media genuinely unrelated to any kinfolk (operator ruling 2026-07-31).
 * Deliberately NOT a new sentinel: `''` is already the value `str()` reduces
 * both a missing `kinfolkId` field and an explicitly blank one to (see
 * `api/gallery.ts`'s `MediaFile` comment), so filtering on it is exact, not an
 * approximation. Distinguishable from "All" (`null`) by TYPE alone.
 */
export const UNATTACHED_KINFOLK_ID = '';

/**
 * True when at least one row has no resolvable kinfolkId. Gates the "Company /
 * no household" chip in `Gallery.tsx`: it should appear exactly when it would
 * match something, the same "only offer a facet with real rows behind it"
 * discipline `galleryKinfolkIds`/`galleryFileTypes` already apply to their own
 * chips.
 */
export function galleryHasUnattachedMedia(all: GalleryRow[]): boolean {
  return all.some((m) => str(m.kinfolkId).trim() === '');
}

/** Distinct fileTypes present, alphabetical. Ports `galleryFileTypes`. */
export function galleryFileTypes(all: GalleryRow[]): string[] {
  const set = new Set<string>();
  for (const m of all) {
    const t = str(m.fileType).trim();
    if (t !== '') set.add(t);
  }
  return [...set].sort(cmp);
}

// ── kin tagging (#447) ─────────────────────────────────────────────────────

/**
 * The subset of `Kin` (api/directory.ts) the tagging helpers read. A `Pick`-shaped
 * structural type rather than an import of the full interface, matching
 * `GalleryRow` above: a test fixture should not have to invent an `updatedAt`
 * Timestamp to exercise a name lookup.
 */
export interface TaggableKin {
  _id: string;
  kinfolkId?: string | undefined;
  name?: string | undefined;
  status?: string | undefined;
}

/**
 * The normalisation point for `MediaFile.taggedKinIds`.
 *
 * The field is ABSENT on every doc written before #447 and on every doc the
 * upload pipeline creates, and `useCollection` casts raw Firestore data without
 * validating it, so the declared `string[] | undefined` is a promise TypeScript
 * cannot keep. A stray non-array (or an array carrying a number, which nothing
 * writes today but nothing prevents either) must read as "no tags", never throw
 * inside a `.map` and take the whole grid down with it. Same discipline as
 * `str()`/`arr()` in lib/coerce.ts, plus the blank/dupe squeeze the callable
 * applies server-side, so what the screen shows and what the server stored are
 * the same list.
 */
export function mediaTaggedKinIds(media: Pick<MediaFile, 'taggedKinIds'>): string[] {
  const raw: unknown = media.taggedKinIds;
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of raw) {
    const id = str(v).trim();
    if (id === '' || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

/**
 * #593. What the asynchronous video location strip has managed so far.
 *
 *   'pending'  queued, not processed yet. The stored original still holds
 *              whatever coordinates the camera wrote. This is the exposure
 *              window the operator ruling accepted, normally seconds.
 *   'stripped' verified clean: the bytes Cloudinary serves were read back and
 *              checked, not merely assumed.
 *   'failed'   tried and did not succeed. The video still carries its
 *              coordinates and needs a human. THIS is the state the UI has to
 *              show; the other two are ordinary progress.
 *   'unknown'  no state on the doc. Every image (stripped before storage, so
 *              there is no async step to report), and every video that
 *              predates #593. Deliberately NOT reported as clean: we do not
 *              know, and a badge claiming otherwise would be a lie.
 *
 * Mirrors Android's `mediaGpsStripState` in MediaFormat.kt. Coerces an absent
 * field, a null, or an unrecognized string rather than throwing: this runs per
 * tile in the gallery grid.
 */
export type MediaGpsStripState = 'pending' | 'stripped' | 'failed' | 'unknown';

export function mediaGpsStripState(media: Pick<MediaFile, 'gpsStripStatus'>): MediaGpsStripState {
  switch (str(media.gpsStripStatus).trim().toUpperCase()) {
    case 'PENDING':
      return 'pending';
    case 'STRIPPED':
      return 'stripped';
    case 'FAILED':
      return 'failed';
    default:
      return 'unknown';
  }
}

/**
 * Resolves a file's tagged kin ids to display names. Ports Android's
 * `taggedKinNames` (domain/GalleryFilters.kt) verbatim, including the part that
 * looks like a bug and is not: an id with no matching kin, or a kin with a blank
 * name, is DROPPED rather than rendered as "Unknown". A tag chip exists to say
 * who is in the photo; a chip that says "Unknown" answers nothing and takes up
 * the space that a real name would.
 */
export function taggedKinNames(
  media: Pick<MediaFile, 'taggedKinIds'>,
  kinById: Map<string, TaggableKin>,
): string[] {
  return mediaTaggedKinIds(media)
    .map((id) => str(kinById.get(id)?.name).trim())
    .filter((name) => name !== '');
}

/**
 * Which kin the tag picker may offer for one file. Ports Android's `taggableKin`
 * (domain/GalleryFilters.kt): scoped to the file's own household when it has
 * one, otherwise the whole roster, because media genuinely unrelated to any
 * household (company uploads, operator ruling 2026-07-31) still shows animals.
 *
 * The SERVER enforces this same rule in `saveMediaTags`, which is what makes it
 * a rule rather than a picker convenience: narrowing the list here only means
 * the operator is never offered a choice the callable would reject.
 */
export function taggableKin<T extends TaggableKin>(
  media: Pick<MediaFile, 'kinfolkId'>,
  allKin: T[],
): T[] {
  const kinfolkId = str(media.kinfolkId).trim();
  if (kinfolkId === '') return allKin;
  return allKin.filter((k) => str(k.kinfolkId).trim() === kinfolkId);
}
/** Label for kin whose household is blank or no longer resolves (#1604). */
export const UNKNOWN_HOUSEHOLD_LABEL = 'Household unavailable';
export interface KinHouseholdGroup<T> {
  /** The household's id, or '' for kin with no household on the document. */
  kinfolkId: string;
  label: string;
  kin: T[];
}
/**
 * Groups a kin roster under the household each belongs to (#1604).
 *
 * The tag dialog offers the WHOLE roster for a file with no household (company
 * media, operator ruling 2026-07-31), and a flat list of first names across
 * every family invited tagging the wrong family's pet: two households each have
 * a "Biscuit" and nothing on screen told them apart. Grouping puts the family
 * name above its pets.
 *
 * Households sort by label, kin by name, both case-insensitively. Kin with no
 * household sort last under {@link UNKNOWN_HOUSEHOLD_LABEL}, so an orphaned row
 * is visible rather than attached to an arbitrary family. A household id the
 * label map cannot resolve gets the same word, never a raw database id.
 */
export function groupKinByHousehold<T extends TaggableKin>(
  kin: T[],
  labelFor: (kinfolkId: string) => string | undefined,
): KinHouseholdGroup<T>[] {
  const byHousehold = new Map<string, T[]>();
  for (const k of kin) {
    const id = str(k.kinfolkId).trim();
    const rows = byHousehold.get(id);
    if (rows) rows.push(k);
    else byHousehold.set(id, [k]);
  }
  const byName = (a: T, b: T) => str(a.name).trim().toLowerCase().localeCompare(str(b.name).trim().toLowerCase());
  const groups: KinHouseholdGroup<T>[] = [...byHousehold.entries()].map(([kinfolkId, rows]) => {
    const label = kinfolkId === '' ? UNKNOWN_HOUSEHOLD_LABEL : (labelFor(kinfolkId)?.trim() || UNKNOWN_HOUSEHOLD_LABEL);
    return { kinfolkId, label, kin: [...rows].sort(byName) };
  });
  return groups.sort((a, b) => {
    const aUnknown = a.label === UNKNOWN_HOUSEHOLD_LABEL;
    const bUnknown = b.label === UNKNOWN_HOUSEHOLD_LABEL;
    if (aUnknown !== bUnknown) return aUnknown ? 1 : -1;
    return a.label.toLowerCase().localeCompare(b.label.toLowerCase());
  });
}
