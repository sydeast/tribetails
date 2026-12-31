import * as crypto from 'crypto';

/** The Firebase project id the real-services Cypress run (#1089) starts the
 *  emulators under. A `demo-` id names no real project. */
export const E2E_PROJECT_ID = 'demo-auntieos-e2e';
/** #1202. Folder prefix every signed upload gets under the e2e project, so the
 *  cleanup (#1196) that empties `e2e/` on exit sees everything a spec uploaded. */
export const E2E_FOLDER_PREFIX = 'e2e/';
/** The project id this process runs under, or '' when it cannot be told.
 *  `GCLOUD_PROJECT` is set by the emulator and by Cloud Functions;
 *  `FIREBASE_CONFIG` is the fallback the Admin SDK itself reads. */
function runningProjectId(env: NodeJS.ProcessEnv): string {
  const direct = env['GCLOUD_PROJECT'] || env['GOOGLE_CLOUD_PROJECT'];
  if (direct) return direct;
  try {
    const cfg = JSON.parse(env['FIREBASE_CONFIG'] ?? '') as { projectId?: unknown };
    return typeof cfg.projectId === 'string' ? cfg.projectId : '';
  } catch {
    return '';
  }
}
/**
 * Under the e2e-real project id, prefix a Cloudinary folder with `e2e/`;
 * anywhere else, return it unchanged. Idempotent, so a folder already scoped is
 * never prefixed twice. EVERY signer must pass its folder through this, and
 * every `assertCloudinaryUrlInFolder` caller must check the same scoped value
 * the signer signed, or a confirm would reject its own upload.
 */
export function scopeCloudinaryFolder(folder: string, env: NodeJS.ProcessEnv = process.env): string {
  if (runningProjectId(env) !== E2E_PROJECT_ID) return folder;
  const bare = folder.replace(/^\/+/, '');
  return bare.startsWith(E2E_FOLDER_PREFIX) ? bare : `${E2E_FOLDER_PREFIX}${bare}`;
}
export interface CloudinarySignedUpload {
  cloudName: string;
  apiKey: string;
  timestamp: number;
  signature: string;
  folder: string;
  allowedFormats: string;
  /**
   * #583. The incoming transformation the server signed. Always
   * `fl_force_strip` here: every folder this signer scopes is a photo folder
   * (kin photos, kinfolk avatars), so there is no non-image case. Part of the
   * signature base, so a client MUST echo it verbatim in the upload POST.
   */
  transformation: string;
}

/** Image formats every signed upload is constrained to, both at Cloudinary
 *  (via the signed `allowed_formats` param) and at our own confirm-side
 *  validation. Cloudinary's classic multi-param signature only covers body
 *  params, not the `resource_type` segment of the upload URL — a client
 *  holding a valid `folder`+`timestamp` signature could otherwise POST it to
 *  `/raw/upload` or `/video/upload` and store arbitrary non-image content.
 *  Signing `allowed_formats` closes that at the source. */
const ALLOWED_IMAGE_FORMATS = 'jpg,png,webp,gif';

/** #593 note, for anyone extending video handling: THIS signer cannot produce a
 *  video upload, so the asynchronous video location strip does not apply to
 *  anything it grants. Two independent gates say so — `allowed_formats` above
 *  is folded into the signature base, so Cloudinary itself refuses a non-image
 *  file, and `assertCloudinaryUrlInFolder` below refuses to persist any URL
 *  that is not `/image/upload/`. Every folder this signer scopes (kin photos,
 *  kinfolk avatars) is a photo folder, and both portal clients constrain their
 *  file pickers to jpeg/png/webp/gif on top of that. If a video path is ever
 *  wanted here, all three have to change deliberately — and note the strip job
 *  in `stripVideoLocationJob.ts` finds its work through `media_files`, a
 *  collection these portal callables do not write to at all. */

/** #583: photo location metadata does not survive an upload.
 *
 *  A photo taken with the phone's location services on carries the coordinates
 *  inside the file, in its EXIF block, before the portal ever sees it. The
 *  bytes go straight from the client to api.cloudinary.com — nothing of ours
 *  touches them in flight — so the only lever is the signature. A param we
 *  sign is a param the client is forced to send verbatim; a param we do not
 *  sign it cannot add. So the strip instruction is signed.
 *
 *  `fl_force_strip` is Cloudinary's own flag for this: "Instructs Cloudinary to
 *  clear all image metadata (IPTC, Exif and XMP) while applying an incoming
 *  transformation". Passed as the `transformation` upload param it IS that
 *  incoming transformation, and incoming transformations are applied before
 *  the asset is stored, so the STORED ORIGINAL is the stripped file rather
 *  than a stripped copy of a coordinate-bearing original.
 *
 *  IT IS ALL-OR-NOTHING: the Upload API has no GPS-only option, so capture
 *  time, camera/lens, IPTC and XMP go with the coordinates, and the image is
 *  re-encoded to do it. Cloudinary auto-rotates from the EXIF orientation tag
 *  before stripping (its documented default), so a phone photo does not come
 *  back sideways. */
const STRIP_METADATA_TRANSFORMATION = 'fl_force_strip';

/**
 * Classic Cloudinary signed-upload recipe: sha1(sorted params + api_secret).
 * Every param that should be enforced by Cloudinary itself (not just trusted
 * client-side) MUST be included in the signature base, in alphabetical
 * order, or Cloudinary rejects the request as a signature mismatch.
 */
export function signCloudinaryFolderUpload(params: {
  cloudName: string;
  apiKey: string;
  apiSecret: string;
  folder: string;
}): CloudinarySignedUpload {
  const timestamp = Math.floor(Date.now() / 1000);
  const folder = scopeCloudinaryFolder(params.folder);
  // Alphabetical by param name, per Cloudinary's signature recipe:
  // allowed_formats < folder < timestamp < transformation.
  const signatureBase =
    `allowed_formats=${ALLOWED_IMAGE_FORMATS}&folder=${folder}&timestamp=${timestamp}` +
    `&transformation=${STRIP_METADATA_TRANSFORMATION}${params.apiSecret}`;
  const signature = crypto.createHash('sha1').update(signatureBase).digest('hex');
  return {
    cloudName: params.cloudName,
    apiKey: params.apiKey,
    timestamp,
    signature,
    folder,
    allowedFormats: ALLOWED_IMAGE_FORMATS,
    transformation: STRIP_METADATA_TRANSFORMATION,
  };
}

/**
 * Validates that a client-reported Cloudinary `secure_url` really is: (a) our
 * Cloudinary account, (b) served over https, and (c) inside the exact folder
 * that was signed for this upload. Never persist a client-supplied upload URL
 * without this check — without it, a "confirm my upload" callable degrades to
 * "set my photo to any URL I want," including a URL that never touched our
 * Cloudinary account at all. Throws a plain Error; callers wrap in HttpsError.
 */
export function assertCloudinaryUrlInFolder(secureUrl: string, cloudName: string, folder: string): void {
  let parsed: URL;
  try {
    parsed = new URL(secureUrl);
  } catch {
    throw new Error('Malformed secureUrl.');
  }
  // Exact match, not endsWith — a suffix match would also accept a
  // subdomain like "xres.cloudinary.com" (unregistrable by an attacker
  // since it's still under cloudinary.com, but there's no reason to accept
  // anything but the literal asset host).
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'res.cloudinary.com') {
    throw new Error('That file was not stored by the upload service. Upload it again.');
  }
  if (!parsed.pathname.startsWith(`/${cloudName}/`)) {
    throw new Error('That file belongs to a different upload account. Upload it again.');
  }
  // Cloudinary's signature only covers body params, not the resource_type
  // segment of the upload URL — signing allowed_formats stops Cloudinary
  // accepting a non-image upload, but this is the belt to that suspenders:
  // even if something upstream slipped through, we refuse to persist a
  // photoUrl that isn't an /image/upload/ asset.
  if (!parsed.pathname.startsWith(`/${cloudName}/image/upload/`)) {
    throw new Error('secureUrl is not an image asset.');
  }
  const folderMarker = `/${scopeCloudinaryFolder(folder).replace(/^\/+|\/+$/g, '')}/`;
  if (!parsed.pathname.includes(folderMarker)) {
    throw new Error('secureUrl is outside the signed folder.');
  }
}
const CLOUDINARY_IMAGE_UPLOAD = /^(https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\/)(.*)$/;
const TRANSFORM_COMPONENT = /^[a-z]{1,3}_[^/,]+(,[a-z]{1,3}_[^/,]+)*$/;
/**
 * #2905. The same Cloudinary image in a format every browser can draw.
 *
 * An upload keeps the file's own format (HEIC from a phone, for one), so the
 * stored `storageUrl` can end in a type Chrome and Firefox cannot decode and the
 * Gallery, the KinTale photos and the portal show a broken-image icon.
 * Cloudinary converts on delivery: `f_auto,q_auto` serves JPEG, WebP or AVIF to
 * whichever browser asks, from the one stored original. A URL that is not a
 * Cloudinary image, or that already names a format (`f_...`), comes back as it
 * was. Videos (`/video/upload/`) are untouched. Mirrors `viewableImageUrl` in
 * the admin web app, and the Kotlin clients' copies.
 */
export function viewableImageUrl(url: string): string {
  const m = CLOUDINARY_IMAGE_UPLOAD.exec(url.trim());
  if (m === null) return url;
  const head = m[1] as string;
  const rest = m[2] as string;
  const first = rest.split('/')[0] ?? '';
  if (TRANSFORM_COMPONENT.test(first)) {
    // Already transformed (a thumbnail, a resize): name the format in that component.
    if (/(^|,)f_/.test(first)) return url;
    return `${head}f_auto,${rest}`;
  }
  return `${head}f_auto,q_auto/${rest}`;
}
