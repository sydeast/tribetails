package com.tribetails.auntieos.web.data

import com.tribetails.auntieos.web.observability.runCatchingCancellable
import io.ktor.client.HttpClient
import io.ktor.client.engine.java.Java
import io.ktor.client.request.forms.MultiPartFormDataContent
import io.ktor.client.request.forms.formData
import io.ktor.client.request.header
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentDisposition
import io.ktor.http.ContentType
import io.ktor.http.Headers
import io.ktor.http.HttpHeaders
import io.ktor.http.content.PartData
import io.ktor.http.contentType
import io.ktor.http.isSuccess
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import java.io.File
import java.time.Instant
import javax.swing.JFileChooser
import javax.swing.SwingUtilities
import javax.swing.filechooser.FileNameExtensionFilter

/**
 * Desktop (JVM) media upload. Mirrors the proven wasm + Android pipeline:
 *   pick a file -> POST /api/cloudinary/sign-upload (Bearer id token) ->
 *   multipart upload to Cloudinary -> write a `media_files` doc via REST.
 *
 * The web KinfolkEditScreen/KinEditScreen call uploadMedia with an empty ByteArray
 * (the platform owns the picker), so JVM opens a Swing JFileChooser. If real bytes
 * are ever passed they are used directly instead of prompting.
 *
 * Fail-loud: every failure returns a WriteResult.Err with the underlying message;
 * nothing is faked or silently swallowed.
 */
internal object JvmMediaUpload {
    private const val SIGN_URL = "https://auntieos-ttpc.web.app/api/cloudinary/sign-upload"
    private val codec = Json { ignoreUnknownKeys = true; isLenient = true; encodeDefaults = true }
    // #867: timeouts and the test network guard come from the shared factory. A
    // 50MB upload on a slow line needs longer than the default request limit.
    private val http = auntieHttpClient(requestTimeoutMs = 300_000L)

    // Also doubles as the file-type gate for the picker branch below: the dialog
    // itself only lets the user select one of these extensions
    // (isAcceptAllFileFilterUsed = false), so [guessMime] can never resolve to
    // anything outside this set for a picker-driven upload.
    private val IMAGE_EXTENSIONS = arrayOf("jpg", "jpeg", "png", "gif", "webp", "bmp", "heic")

    /** Parity with Android's `CloudinaryConfig.MAX_FILE_SIZE`. */
    const val MAX_FILE_SIZE_BYTES: Long = 50L * 1024 * 1024

    /**
     * The Cloudinary folder an upload is signed for.
     *
     * #1593: a logo (entityType BUSINESS) goes to `tribetails/business/<id>`,
     * the folder the admin web and Android sign it into and the one
     * `saveBusinessSettings` accepts a logo URL from (`BRAND_ASSET_FOLDER` in
     * `mytribe/functions/src/lib/brandAsset.ts`). Anywhere else, a desktop logo
     * would be refused on save. Every other upload keeps the folder this console
     * has always used.
     */
    internal fun uploadFolder(entityType: String, entityId: String): String =
        if (entityType.equals("BUSINESS", ignoreCase = true)) "tribetails/business/$entityId"
        else "tribetails/entity/$entityId"

    suspend fun upload(
        entityId: String,
        entityType: String,
        bytes: ByteArray,
        mimeType: String,
        // #1588: the household of a "kin" upload; ignored for every other target.
        kinfolkId: String = "",
    ): WriteResult<MediaFile> {
        if (entityId.isBlank()) return WriteResult.Err("uploadMedia requires a non-blank entityId")

        // 1. Resolve the file bytes (use provided bytes, else prompt with a picker).
        val (fileBytes, fileName, resolvedMime) = if (bytes.isNotEmpty()) {
            Triple(bytes, "upload_${Instant.now().toEpochMilli()}", mimeType.ifBlank { "application/octet-stream" })
        } else {
            val picked = pickImageFile() ?: return WriteResult.Err("No file selected")
            Triple(picked.readBytes(), picked.name, guessMime(picked))
        }
        if (fileBytes.isEmpty()) return WriteResult.Err("Selected file is empty")
        // Size validation: the JFileChooser filter (picker branch) restricts extension,
        // not bytes, and the direct-bytes branch has no OS-level gate at all - so this is
        // the one place both branches are checked. Fail-loud with the same wording
        // pattern Android's MediaUploadManager uses (parity, #518).
        if (fileBytes.size > MAX_FILE_SIZE_BYTES) {
            return WriteResult.Err("Selected media exceeds the ${MAX_FILE_SIZE_BYTES / (1024 * 1024)}MB limit")
        }
        return try {
            // 2. Fetch a signed-upload grant from the same backend the web/Android apps use.
            val token = jvmFirebaseIdToken() ?: return WriteResult.Err("Admin sign-in required before media upload")
            val folder = uploadFolder(entityType, entityId)
            // #583: the file's own MIME type picks the resource kind, so a photo
            // is always signed with the metadata strip and a video is never
            // signed with an image-only transformation Cloudinary would reject.
            val sign = fetchSignedUpload(token, folder, entityType, entityId, cloudinaryResourceKind(resolvedMime))

            // 3. Multipart upload to Cloudinary.
            val cloudResp = http.post("https://api.cloudinary.com/v1_1/${sign.cloudName}/auto/upload") {
                setBody(MultiPartFormDataContent(uploadFormData(fileBytes, fileName, resolvedMime, sign)))
            }
            val cloudText = cloudResp.bodyAsText()
            if (!cloudResp.status.isSuccess()) {
                val msg = runCatchingCancellable {
                    codec.parseToJsonElement(cloudText).jsonObject["error"]?.jsonObject
                        ?.get("message")?.jsonPrimitive?.content
                }.getOrNull() ?: "The upload failed (${cloudResp.status.value}). Try again."
                return WriteResult.Err(msg)
            }
            val obj = codec.parseToJsonElement(cloudText).jsonObject
            val publicId  = obj["public_id"]?.jsonPrimitive?.content.orEmpty()
            val secureUrl = obj["secure_url"]?.jsonPrimitive?.content.orEmpty()
            val resType   = obj["resource_type"]?.jsonPrimitive?.content.orEmpty()
            val format    = obj["format"]?.jsonPrimitive?.content.orEmpty()
            val isVideo   = resType.equals("video", ignoreCase = true)

            // 4. Write media_files metadata (same shape as wasm/Android so docs round-trip).
            val record = MediaFile(
                entityId = entityId,
                entityType = entityType,
                // #3 (2026-06-08): stamp kinfolkId so the gallery scopes kin-tagging to
                // the owning household (entityType "kinfolk" -> entityId is the kinfolkId).
                // Parity with wasm/Android.
                kinfolkId = mediaKinfolkIdFor(entityType, entityId, kinfolkId),
                fileName = publicId.substringAfterLast('/').ifBlank { fileName },
                originalFileName = fileName,
                fileType = if (isVideo) "VIDEO" else "IMAGE",
                mimeType = resolvedMime,
                fileSizeBytes = fileBytes.size.toLong(),
                storageUrl = if (isVideo) KinTaleMediaConfig.deliveryUrl(publicId, true, format) else secureUrl,
                thumbnailUrl = KinTaleMediaConfig.thumbnailUrl(publicId, isVideo),
                uploadedAt = Instant.now().toString(),
                // Real signed-in uploader (was hardcoded "auntie"); single-admin fallback.
                uploadedBy = jvmFirebaseUid()?.takeIf { it.isNotBlank() } ?: "auntie",
                cloudinaryPublicId = publicId,
                // #593. Only a video is queued for the asynchronous location
                // strip. An image was already stripped before Cloudinary stored
                // it (#583), so marking one PENDING would sit in the sweep's
                // queue forever as a false positive.
                gpsStripStatus = if (isVideo) "PENDING" else "",
            )
            // Stage 0I: a test admin must stamp kinfolkId == testTribeId or the rules deny the write.
            val scoped = record.withSandboxScope(platformTestTribeId(forceRefresh = false))
            val id = JvmFirestoreRest.addDoc("media_files", encodeMediaFileForWrite(scoped))
            WriteResult.Ok(scoped.copy(_id = id))
        } catch (c: CancellationException) {
            throw c
        } catch (e: Exception) {
            WriteResult.Err(e.message ?: "upload failed")
        }
    }

    /** The household stamped on a new `media_files` row (#1588): the entity itself for a household, the pet's household for a kin. */
    internal fun mediaKinfolkIdFor(entityType: String, entityId: String, kinfolkId: String): String = when {
        entityType.equals("kinfolk", ignoreCase = true) -> entityId
        // #1588: a pet's household rides along, so Tag kin offers that household's kin.
        entityType.equals("kin", ignoreCase = true) -> kinfolkId.trim()
        else -> ""
    }
    /**
     * #593. Serialises a `media_files` document, dropping the gpsStrip* keys
     * when there is no asynchronous strip to report.
     *
     * The codec here runs with `encodeDefaults = true`, so a data class field
     * always emits its key — which would stamp `gpsStripStatus: ""` on every
     * image. That is the equality-on-empty-string trap this repo already
     * documents for `kinfolkId` and `invoiceId`: a doc written blank and a doc
     * that never had the field read as two different things to any later
     * query, and only one of those two is what "no async strip applies" means.
     * Android's writer deletes the same keys for the same reason. Absent is the
     * one representation every reader already has to handle.
     *
     * Internal so the omission is assertable without a Firestore round trip.
     */
    internal fun encodeMediaFileForWrite(record: MediaFile): String {
        val encoded = codec.encodeToJsonElement(MediaFile.serializer(), record).jsonObject
        if (record.gpsStripStatus.isNotBlank()) return encoded.toString()
        val kept = encoded.filterKeys { it != "gpsStripStatus" && it != "gpsStripAttempts" && it != "gpsStripError" }
        return JsonObject(kept).toString()
    }
    /**
     * The exact multipart form posted to Cloudinary.
     *
     * #583: `transformation` is signed server-side, so it is posted exactly
     * when the signer signed one and never otherwise. A blank value means no
     * transformation was signed; posting one anyway is the same Invalid
     * Signature as dropping a signed one.
     *
     * Internal, and split out of [upload], so the posted field set is
     * assertable without a live signed-upload endpoint or a Cloudinary round
     * trip.
     */
    internal fun uploadFormData(
        fileBytes: ByteArray,
        fileName: String,
        mimeType: String,
        sign: CloudinarySignedUpload,
    ): List<PartData> = formData {
        append("file", fileBytes, Headers.build {
            append(HttpHeaders.ContentType, mimeType)
            append(HttpHeaders.ContentDisposition, ContentDisposition.File.withParameter(ContentDisposition.Parameters.FileName, fileName).toString())
        })
        append("api_key", sign.apiKey)
        append("timestamp", sign.timestamp.toString())
        append("signature", sign.signature)
        append("folder", sign.folder)
        if (sign.transformation.isNotBlank()) append("transformation", sign.transformation)
        // #593. Signed server-side on exactly the same terms.
        if (sign.tags.isNotBlank()) append("tags", sign.tags)
    }
    /**
     * #583. Cloudinary's own resource vocabulary for a picked file, sent to the
     * signer so it knows whether to sign the metadata-strip transformation.
     * IMAGE is the only kind that strips: `fl_force_strip` is an image flag, and
     * an incoming transformation on a video would mean re-encoding the whole
     * file inside the upload request.
     *
     * Internal rather than private so the upload contract is testable without a
     * picker, a signed-in admin, or a network call.
     */
    internal fun cloudinaryResourceKind(mimeType: String): String {
        val mime = mimeType.trim().lowercase()
        return when {
            mime.startsWith("image/") -> "image"
            mime.startsWith("video/") -> "video"
            else -> "raw"
        }
    }
    private suspend fun fetchSignedUpload(
        token: String,
        folder: String,
        entityType: String,
        entityId: String,
        resourceKind: String,
    ): CloudinarySignedUpload {
        val resp = http.post(SIGN_URL) {
            header(HttpHeaders.Authorization, "Bearer $token")
            contentType(ContentType.Application.Json)
            setBody(buildJsonObject {
                put("folder", folder)
                put("entityType", entityType)
                put("entityId", entityId)
                put("resourceKind", resourceKind)
            }.toString())
        }
        val text = resp.bodyAsText()
        if (!resp.status.isSuccess()) error("The upload could not start (${resp.status.value}): ${text.take(180)}. Try again.")
        val o: JsonObject = codec.parseToJsonElement(text).jsonObject
        val signed = CloudinarySignedUpload(
            cloudName = o["cloudName"]?.jsonPrimitive?.content.orEmpty(),
            apiKey = o["apiKey"]?.jsonPrimitive?.content.orEmpty(),
            timestamp = o["timestamp"]?.jsonPrimitive?.longOrNull ?: 0L,
            signature = o["signature"]?.jsonPrimitive?.content.orEmpty(),
            folder = o["folder"]?.jsonPrimitive?.content.orEmpty().ifBlank { folder },
            // Absent on a signer that predates #583: blank means "sign nothing
            // extra, post nothing extra", i.e. the old request verbatim.
            transformation = o["transformation"]?.jsonPrimitive?.content.orEmpty(),
            // #593. Same defaulting as `transformation`: a signer that predates
            // it signs no tags, so none are posted and the request is unchanged.
            tags = o["tags"]?.jsonPrimitive?.content.orEmpty(),
            entityType = entityType,
            entityId = entityId,
        )
        require(signed.cloudName.isNotBlank() && signed.apiKey.isNotBlank() && signed.signature.isNotBlank()) {
            "The upload could not start because the setup reply was incomplete. Try again."
        }
        return signed
    }

    /** Swing file picker, run on the EDT. Returns null if the user cancels. */
    private suspend fun pickImageFile(): File? = withContext(Dispatchers.IO) {
        var chosen: File? = null
        val task = Runnable {
            val chooser = JFileChooser().apply {
                dialogTitle = "Choose a photo"
                isAcceptAllFileFilterUsed = false
                fileFilter = FileNameExtensionFilter("Images", *IMAGE_EXTENSIONS)
            }
            if (chooser.showOpenDialog(null) == JFileChooser.APPROVE_OPTION) {
                chosen = chooser.selectedFile
            }
        }
        if (SwingUtilities.isEventDispatchThread()) task.run() else SwingUtilities.invokeAndWait(task)
        chosen
    }

    private fun guessMime(file: File): String = when (file.extension.lowercase()) {
        "jpg", "jpeg" -> "image/jpeg"
        "png" -> "image/png"
        "gif" -> "image/gif"
        "webp" -> "image/webp"
        "bmp" -> "image/bmp"
        "heic" -> "image/heic"
        else -> "application/octet-stream"
    }
}
