"""Auntie OS — Comms reconcile pipeline.

Watches the comms log collections for docs with reconcileStatus=pending,
matches each to a Kinfolk by phone or email, and folds the message into the
right record via Claude Sonnet. The stub path (--use-stub) appends a literal
trail entry for plumbing tests without LLM cost.

THERE ARE THREE DESTINATIONS, not two (issue #461, operator ruling 2026-08-18:
"kin are children of households and kinfolk are owners of the household. kinfolk
data go to kinfolks dossiers, kin data goes into the kins 411s. and then
household gets its own bank"):

    dossiers/{kinfolkId}          one human client        claude_merge
    the_411/411_{kinId}           one animal              claude_merge_411
    household_bank/{householdId}  the home itself         claude_merge_bank

A Tribal Intel note (`training_documents`) carries a targetType and is routed to
exactly ONE of the three, then stops. Every other channel is untargeted and keeps
its original behaviour: the dossier plus a 411 for every kin in the home. See
resolve_target_type for the classification, which is the same rule the clients
apply at read time.

Fail-loud: LLM errors mark reconcileStatus=error with a note; no silent fallback.

Run:
    python3 reconcile_comms.py                          # one pass, Claude merge
    python3 reconcile_comms.py --use-stub               # one pass, stub merge
    python3 reconcile_comms.py --dry-run                # print diffs, no writes
    python3 reconcile_comms.py --kinfolk-id <id>        # only that kinfolk
    python3 reconcile_comms.py --watch                  # loop every --interval seconds

Cloud Function: main.py calls init_firebase() + reconcile_pass() directly.
  Service account JSON is NOT needed in Cloud Function context — ADC is used.
  ANTHROPIC_API_KEY is bound as an env var via Secret Manager (secrets=[...]).
"""
from __future__ import annotations

import argparse
import html
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

import firebase_admin
from firebase_admin import credentials, firestore

PROJECT_ROOT     = Path(__file__).resolve().parent.parent.parent  # AuntieOS root when running locally
SERVICE_ACCOUNT  = PROJECT_ROOT / "auntieos-ttpc-firebase-adminsdk-fbsvc-7afc8dd201.json"

# Firestore collection name -> short channel label used in trail entries and
# matching logic. Must stay in sync with the four data classes in
# AuntieOS/android/.../data/model/Models.kt and AuntieOS/web/.../FirestoreClient.kt.
LOG_COLLECTIONS = {
    "voicemails":      "voicemail",
    "calls_log":       "call",
    "sms_messages":    "sms",
    "emails":          "email",
    "kin_care_reports": "kintale",
    # Tribal Intel (Phase 12 / spec 23): admin-authored notes targeting a
    # Kinfolk (household) or a single Kin (pet). Resolved by targetKinfolkId.
    "training_documents": "note",
}

# Maximum number of pending logs to process in one pass — keeps each invocation
# bounded so a backlog doesn't take the whole worker down on an exception.
DEFAULT_MAX_PER_RUN = 25
ANTHROPIC_MODEL_DEFAULT = "claude-sonnet-5-5"
NO_THINKING_BODY = {"thinking": {"type": "between_tools"}}


# ---------- helpers ----------

def utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def normalize_phone(raw: str) -> str:
    """Last-10-digit normalization. Cheap and tolerant of formatting differences."""
    digits = "".join(c for c in (raw or "") if c.isdigit())
    return digits[-10:] if len(digits) >= 10 else digits


def init_firebase():
    """Initialize Firebase Admin SDK.

    Cloud Function context: initialize_app() is already called in main.py with
    default credentials (ADC / service account attached to the Cloud Function).
    The _apps guard ensures we do not double-initialize.

    CLI / local context: if the service account JSON exists on disk (one level up
    from AuntieOS root), use it explicitly. Otherwise fall back to ADC.
    """
    if not firebase_admin._apps:
        if SERVICE_ACCOUNT.exists():
            firebase_admin.initialize_app(credentials.Certificate(str(SERVICE_ACCOUNT)))
        else:
            # ADC fallback — used in Cloud Function (already initialized by main.py)
            # or when running locally with gcloud application-default credentials.
            firebase_admin.initialize_app()
    return firestore.client()


# ---------- kinfolk resolution ----------

# Sentinel: returned when a log matches MORE THAN ONE distinct kinfolk (e.g. two
# kinfolk share the same last-10 phone digits). The caller must mark the source
# log reconcileStatus="error" (ambiguous) rather than silently folding the
# message into the wrong kinfolk's profile (WARNING-30).
AMBIGUOUS_MATCH = object()


def build_kinfolk_contact_index(db) -> dict:
    """Stream the kinfolk collection ONCE and build an in-memory contact index.

    WARNING-29: find_kinfolk_by_contact previously streamed the ENTIRE kinfolk
    collection for every phone/email log. On a nightly pass over many pending
    logs that is O(logs × kinfolk) reads. We stream kinfolk once per pass and
    reuse the result.

    Returns a dict:
        {
          "by_phone": { normalized_last10 -> {kinfolk_id, ...} },
          "by_email": { lowercased_email   -> {kinfolk_id, ...} },
          "docs":     { kinfolk_id -> kinfolk_dict },
        }

    A single contact value can map to MORE THAN ONE kinfolk (duplicate phone /
    email across households). We keep the full set so the matcher can surface
    that as AMBIGUOUS_MATCH instead of silently first-winning (WARNING-30
    parity).
    """
    by_phone: dict[str, set[str]] = {}
    by_email: dict[str, set[str]] = {}
    docs: dict[str, dict] = {}
    for snap in db.collection("kinfolk").stream():
        d = snap.to_dict() or {}
        docs[snap.id] = d
        for field in ("phoneNumber", "secondaryPhone"):
            key = normalize_phone(d.get(field) or "")
            if len(key) >= 10:
                by_phone.setdefault(key, set()).add(snap.id)
        for field in ("email", "secondaryEmail"):
            val = (d.get(field) or "").strip().lower()
            if val:
                by_email.setdefault(val, set()).add(snap.id)
    return {"by_phone": by_phone, "by_email": by_email, "docs": docs}


def _candidate_email_addresses(log: dict) -> list[str]:
    """Pick the COUNTERPARTY email address(es) to match a kinfolk against.

    WARNING-31: matching only fromAddress (or toAddresses[0]) silently fails for
    OUTBOUND business->kinfolk emails — the kinfolk is the recipient there, so
    we'd match the business's own from-address (never a kinfolk) and skip forever.

    Direction resolution:
      - direction == "inbound"  -> match fromAddress (kinfolk is the sender)
      - direction == "outbound" -> match ALL toAddresses (kinfolk is a recipient)
      - unknown/absent          -> defensive: try fromAddress AND all toAddresses
    """
    direction = (log.get("direction") or "").strip().lower()
    from_addr = (log.get("fromAddress") or "").strip().lower()
    to_addrs = [
        (a or "").strip().lower()
        for a in (log.get("toAddresses") or [])
        if (a or "").strip()
    ]
    if direction == "inbound":
        candidates = [from_addr]
    elif direction == "outbound":
        candidates = list(to_addrs)
    else:
        # Direction unknown — be defensive and consider both ends.
        candidates = ([from_addr] if from_addr else []) + to_addrs
    # De-dupe, preserve order, drop blanks.
    seen: set[str] = set()
    out: list[str] = []
    for c in candidates:
        if c and c not in seen:
            seen.add(c)
            out.append(c)
    return out


def find_kinfolk_by_contact(db, channel: str, log: dict, index: dict | None = None):
    """Match a log entry to a Kinfolk record.

    Args:
        index: optional pre-built contact index from build_kinfolk_contact_index.
            When supplied, phone/email lookups resolve from memory instead of
            streaming the whole kinfolk collection per log (WARNING-29). When
            None, falls back to a live full-collection stream (behavior parity
            with the pre-index matcher).

    Returns:
        (kinfolkId, kinfolkDict) on a single unambiguous hit;
        AMBIGUOUS_MATCH if >1 DISTINCT kinfolk match (caller marks 'error');
        None on miss (caller marks 'skipped' — no fabricated data lands).
    """
    if channel == "kintale":
        kfid = (log.get("kinfolkId") or "").strip()
        if not kfid:
            return None
        snap = db.collection("kinfolk").document(kfid).get()
        if not snap.exists:
            return None
        return kfid, snap.to_dict() or {}

    if channel == "note":
        # Tribal Intel note: resolve directly by the admin-chosen targetKinfolkId.
        kfid = (log.get("targetKinfolkId") or log.get("kinfolkRef") or "").strip()
        if not kfid:
            return None
        snap = db.collection("kinfolk").document(kfid).get()
        if not snap.exists:
            return None
        return kfid, snap.to_dict() or {}

    if channel == "email":
        candidates = _candidate_email_addresses(log)
        if not candidates:
            return None
        candidate_set = set(candidates)
        # Collect ALL distinct kinfolk whose primary/secondary email is one of the
        # counterparty addresses, so a duplicate-email collision surfaces as
        # ambiguous instead of first-wins (WARNING-30 parity for email).
        hits: dict[str, dict] = {}
        if index is not None:
            # WARNING-29: resolve from the pre-built index — no per-log stream.
            for addr in candidate_set:
                for kfid in index["by_email"].get(addr, ()):
                    hits[kfid] = index["docs"].get(kfid, {})
        else:
            for snap in db.collection("kinfolk").stream():
                d = snap.to_dict() or {}
                emails = {
                    (d.get("email") or "").lower(),
                    (d.get("secondaryEmail") or "").lower(),
                }
                if emails & candidate_set:
                    hits[snap.id] = d
        if not hits:
            return None
        if len(hits) > 1:
            return AMBIGUOUS_MATCH
        kfid = next(iter(hits))
        return kfid, hits[kfid]

    # voicemail / call / sms — match by phone
    raw_number = (log.get("callerNumber")
                  or log.get("counterpartNumber")
                  or "")
    needle = normalize_phone(raw_number)
    # Reject short needles: a <10-digit needle would let normalize_phone's
    # suffix match collide across unrelated numbers. Require a full 10-digit key.
    if len(needle) < 10:
        return None
    # Collect ALL distinct kinfolk whose phone matches; >1 is ambiguous, never
    # first-wins into the wrong profile (WARNING-30).
    hits: dict[str, dict] = {}
    if index is not None:
        # WARNING-29: resolve from the pre-built index — no per-log stream.
        for kfid in index["by_phone"].get(needle, ()):
            hits[kfid] = index["docs"].get(kfid, {})
    else:
        for snap in db.collection("kinfolk").stream():
            d = snap.to_dict() or {}
            for field in ("phoneNumber", "secondaryPhone"):
                if normalize_phone(d.get(field) or "") == needle:
                    hits[snap.id] = d
                    break
    if not hits:
        return None
    if len(hits) > 1:
        return AMBIGUOUS_MATCH
    kfid = next(iter(hits))
    return kfid, hits[kfid]


# ---------- body extraction ----------

def extract_log_body(log: dict) -> str:
    """Pull the human-readable text out of a log doc across all channels.

    Tribal Intel notes carry title/content/notes (no transcript/body). We fold
    those in. Attachments are cited as provenance ONLY: the LLM cannot read
    image/file bytes, so we append a synthesized provenance line listing the
    file names + URLs and never claim to have analyzed them.
    """
    parts = []
    # Notes (Tribal Intel) fields first so they take effect for the note channel.
    for key in ("title", "content", "notes"):
        val = (log.get(key) or "").strip()
        if val:
            parts.append(val)
    # Standard comms fields.
    transcript = (log.get("transcript") or "").strip()
    if transcript:
        parts.append(transcript)
    body = (log.get("body") or log.get("bodyCopy") or "").strip()
    if body:
        parts.append(body)
    subject = (log.get("subject") or "").strip()
    if subject and subject not in parts:
        parts.insert(0, subject)

    text = "\n".join(p for p in parts if p).strip()

    attachments = log.get("attachments") or []
    if attachments:
        cited = []
        for a in attachments:
            if isinstance(a, dict):
                name = (a.get("fileName") or "file").strip()
                url = (a.get("storageUrl") or "").strip()
                cited.append(f"{name} ({url})" if url else name)
        if cited:
            text = (text + "\n" if text else "") + (
                f"Attachments ({len(cited)} file(s), provenance only, not analyzed): "
                + "; ".join(cited)
            )

    return text or "(no content)"


# ---------- recent-comms recap (admin callable: recap_recent_comms) ----------

RECAP_COLLECTIONS = {
    "sms_messages": "sms",
    "emails":       "email",
    "calls_log":    "call",
    "voicemails":   "voicemail",
}


def collect_recent_comms(db, kinfolk_id: str, per_collection_limit: int = 10, total_limit: int = 15) -> list[dict]:
    """Read recent sms/email/call/voicemail docs where kinfolkId == kinfolk_id.

    Returns a list of {channel, timestamp, text} sorted newest-first (lexicographic
    on the ISO timestamp string), capped at total_limit. Empty list if none.
    No order_by in the query (avoids a composite index requirement) — recency is
    resolved by the in-memory sort.
    """
    out: list[dict] = []
    for coll, channel in RECAP_COLLECTIONS.items():
        try:
            snaps = (db.collection(coll)
                       .where("kinfolkId", "==", kinfolk_id)
                       .limit(per_collection_limit)
                       .stream())
        except Exception:
            snaps = iter(())
        for snap in snaps:
            d = snap.to_dict() or {}
            ts = (d.get("timestamp") or d.get("sentAt") or "").strip()
            out.append({"channel": channel, "timestamp": ts, "text": extract_log_body(d)})
    out.extend(_recent_thread_entries(db, kinfolk_id, per_collection_limit))
    out.sort(key=lambda e: e["timestamp"], reverse=True)
    return out[:total_limit]


def _recent_thread_entries(db, kinfolk_id: str, limit: int) -> list[dict]:
    """#1878: the household's message thread, which the four logs never see.

    Keyed by `createdAtMs` (epoch ms), so it is written as the same ISO UTC shape
    the logs sort on. Bodies can hold markup, so the recap gets plain text.
    """
    try:
        snaps = list(db.collection("conversations").document(kinfolk_id)
                       .collection("messages")
                       .order_by("createdAtMs", direction="DESCENDING")
                       .limit(limit)
                       .stream())
    except Exception:
        return []
    out: list[dict] = []
    for snap in snaps:
        d = snap.to_dict() or {}
        ms = d.get("createdAtMs")
        if not isinstance(ms, (int, float)) or ms <= 0:
            continue
        when = datetime.fromtimestamp(ms / 1000, tz=timezone.utc)
        ts = when.strftime("%Y-%m-%dT%H:%M:%S.") + f"{when.microsecond // 1000:03d}Z"
        text = html.unescape(re.sub(r"<[^>]+>", " ", str(d.get("body") or "")))
        out.append({"channel": "message", "timestamp": ts, "text": " ".join(text.split())})
    return out


def claude_recap(entries: list[dict]) -> str:
    """1-2 sentence factual recap of where recent comms last left off. Fail-loud.

    API key priority mirrors claude_merge: os.environ (Secret Manager) > .env file.
    """
    import os
    from anthropic import Anthropic
    from dotenv import dotenv_values

    env_file = Path(__file__).resolve().parent / ".env"
    dot_env = dotenv_values(env_file) if env_file.exists() else {}
    env = {**dot_env, **os.environ}
    api_key = env.get("ANTHROPIC_API_KEY")
    if not api_key:
        raise RuntimeError("ANTHROPIC_API_KEY missing from env / Secret Manager (fail-loud)")
    model = env.get("ANTHROPIC_MODEL", ANTHROPIC_MODEL_DEFAULT)

    lines = "\n".join(f"[{e['channel']} | {e['timestamp']}] {e['text']}" for e in entries)
    system = (
        "You write a 1-2 sentence factual recap of where a TribeTails household's recent "
        "communications last left off, for an admin about to message them. No greeting, "
        "no preamble, no invented facts — only what the messages state. Plain language. "
        "Its people are Kinfolk, its animals are Kin and the person who visits is the "
        "Auntie; never write pet, client or sitter."
    )
    user = f"Recent communications (newest first):\n\n{lines}\n\nWrite the 1-2 sentence recap."
    client = Anthropic(api_key=api_key)
    resp = client.messages.create(
        model=model, max_tokens=200, extra_body=NO_THINKING_BODY,
        system=system, messages=[{"role": "user", "content": user}],
    )
    from reconcile_prompts import brand_words
    return brand_words((resp.content[0].text if resp.content else "").strip())


# ---------- merge step ----------

def claude_merge(kinfolk_name: str, existing_summary: str, channel: str, log_id: str, log: dict, ts: str) -> tuple[str, dict, str]:
    """LLM merge: call Claude Sonnet to weave new log fact into rolling summary.

    Fail-loud: any Claude error raises (caller decides retry/skip).
    Reuses reconcile_prompts.build_dossier_prompt + extract_summary + extract_fields.

    Returns:
        (summary, fields, tldr) where fields is a dict of structured Dossier
        fields that Claude confidently extracted (empty dict if none extracted)
        and tldr is a fresh <=2-sentence plain-language recap, regenerated each
        run (NOT byte-frozen like rawSummary); empty string if Claude emitted none.

    API key priority: os.environ["ANTHROPIC_API_KEY"] (Secret Manager binding in
    Cloud Function) > .env file on disk (local CLI runs).
    """
    import os
    from anthropic import Anthropic
    from dotenv import dotenv_values
    from reconcile_prompts import build_dossier_prompt, extract_summary, extract_fields, extract_tldr

    env_file = Path(__file__).resolve().parent / ".env"
    # Guard: dotenv_values raises on missing file in some versions.
    dot_env = dotenv_values(env_file) if env_file.exists() else {}
    # os.environ takes priority — Secret Manager binds ANTHROPIC_API_KEY here.
    env = {**dot_env, **os.environ}
    api_key = env.get("ANTHROPIC_API_KEY")
    if not api_key:
        raise RuntimeError("ANTHROPIC_API_KEY missing from env / Secret Manager (fail-loud)")
    model = env.get("ANTHROPIC_MODEL", ANTHROPIC_MODEL_DEFAULT)

    body = extract_log_body(log)
    new_entry = {
        "channel":   channel,
        "timestamp": log.get("timestamp") or log.get("visitDate") or log.get("sentAt") or ts,
        "id":        log_id,
        "body":      body,
    }
    system_prompt, user_prompt = build_dossier_prompt(kinfolk_name, existing_summary, [new_entry])

    client = Anthropic(api_key=api_key)
    resp = client.messages.create(
        model=model,
        max_tokens=1500,
        extra_body=NO_THINKING_BODY,
        system=system_prompt,
        messages=[{"role": "user", "content": user_prompt}],
    )
    text = resp.content[0].text if resp.content else ""
    summary = extract_summary(text).strip()
    if not summary:
        raise RuntimeError(f"Claude returned empty summary for {channel}/{log_id}")
    fields = extract_fields(text, doc_type="dossier")
    tldr = extract_tldr(text)
    return summary, fields, tldr


def stub_merge(existing_summary: str, channel: str, log_id: str, log: dict, ts: str) -> str:
    """STUB MERGE — appends a literal trail entry. Replace with Claude later.

    Real merge will: (1) extract intent + facts via LLM, (2) preserve the
    [[source: …]] citations and {{date, msgId}} supersession markers from
    project_auntieos_architecture.md, (3) update structured fields when
    operationally relevant.
    """
    raw = extract_log_body(log)
    snippet = raw[:240] + ("…" if len(raw) > 240 else "")
    # NOTE-60: emit a real [[source: ...]] citation so count_sources() sees the
    # stub-folded source. Without it every stub-built doc had zero citations and
    # was permanently flagged needsMoreSamples even after many merges. The marker
    # is keyed by channel/log_id so distinct source logs count as distinct
    # sources (the Claude path's citation format is unchanged).
    trail = (
        f"\n\n[reconcile-stub @ {ts}, source={channel}/{log_id}]\n"
        f"Raw: {snippet} [[source: stub {channel}/{log_id}]]"
    )
    return (existing_summary or "").rstrip() + trail


def upsert_dossier(db, kinfolk_id: str, new_summary: str, ts: str, source_id: str, needs_more_samples: bool = False, new_fields: dict | None = None, tldr: str = ""):
    """Find or create the Kinfolk's Dossier doc, write the new rawSummary +
    provenance. Keeps the most recent 10 source IDs in lastReconcileSourceLogIds.

    new_fields: structured Dossier fields extracted by Claude. Only keys whose
    current value is missing, empty, or "Not yet documented." will be written —
    operator-edited values are never overwritten.
    """
    from reconcile_prompts import merge_structured_fields
    q = db.collection("dossiers").where("kinfolkId", "==", kinfolk_id).limit(1).stream()
    existing = next(q, None)
    if existing is not None:
        ref = db.collection("dossiers").document(existing.id)
        prev = existing.to_dict() or {}
    else:
        # Deterministic doc-id == kinfolkId so the generator's point-read
        # (generate.js: dossiers.doc(kinfolkId)) finds a freshly-created dossier.
        # Was .document() (auto-id), which left auto-generated dossiers invisible
        # to the generator. the_411 already aligns (queried by the kinId field).
        ref  = db.collection("dossiers").document(kinfolk_id)
        prev = {"kinfolkId": kinfolk_id}
    ids = ([source_id] + (prev.get("lastReconcileSourceLogIds") or []))[:10]
    safe_fields = merge_structured_fields(prev, new_fields or {})
    ref.set({
        **prev,
        **safe_fields,
        "kinfolkId":                  kinfolk_id,
        "rawSummary":                 new_summary,
        "lastReconciledAt":           ts,
        "lastReconcileSourceLogIds":  ids,
        "needsMoreSamples":           needs_more_samples,
        **({"tldr": tldr} if tldr else {}),
    }, merge=True)
    return ref.id


def clear_dossier_household_notes_doc(db, kinfolk_id: str) -> bool:
    """Set householdNotes="" on the kinfolk's dossier doc, locating it the same way
    upsert_dossier does (query by kinfolkId, which handles legacy auto-id docs).

    Does NOT create a dossier if none exists (nothing to clear). Returns True if a
    doc was found and cleared, False if there was no dossier.
    """
    q = db.collection("dossiers").where("kinfolkId", "==", kinfolk_id).limit(1).stream()
    existing = next(q, None)
    if existing is None:
        return False
    db.collection("dossiers").document(existing.id).set({"householdNotes": ""}, merge=True)
    return True


def claude_merge_411(
    kin_name: str,
    kin_species: str,
    existing_summary: str,
    channel: str,
    log_id: str,
    log: dict,
    ts: str,
    other_kin: "list[str] | tuple[str, ...]" = (),
    about_this_kin: bool = False,
    filed_on_kin: bool = False,
) -> "tuple[str, dict, str] | None":
    """LLM merge of one log into one Kin's 411. See merge_411_entries."""
    return merge_411_entries(
        kin_name, kin_species, existing_summary, [log_entry(channel, log_id, log, ts)],
        other_kin=other_kin, about_this_kin=about_this_kin, filed_on_kin=filed_on_kin,
    )


def log_entry(channel: str, log_id: str, log: dict, ts: str) -> dict:
    """A log doc in the shape the prompt builders take."""
    return {
        "channel":   channel,
        "timestamp": log.get("timestamp") or log.get("visitDate") or log.get("sentAt") or ts,
        "id":        log_id,
        "body":      extract_log_body(log),
    }


def merge_411_entries(
    kin_name: str,
    kin_species: str,
    existing_summary: str,
    entries: list[dict],
    other_kin: "list[str] | tuple[str, ...]" = (),
    about_this_kin: bool = False,
    filed_on_kin: bool = False,
) -> "tuple[str, dict, str] | None":
    """LLM merge of some log entries into one Kin's 411.

    Fail-loud: any Claude error raises (caller decides retry/skip), and so does
    an answer that is not in the asked-for shape.

    Returns:
        None when the entries say nothing new about this Kin. That is a normal
        answer (#2902): a KinTale about one Kin is offered to every Kin it lists,
        and a model that had to write something wrote about the wrong animal.
        Otherwise (summary, fields, tldr): the existing summary with the new
        bullets after it, the structured Kin411 fields, and a fresh recap of at
        most 2 sentences, or "" when there is none.

    API key priority: os.environ["ANTHROPIC_API_KEY"] (Secret Manager binding in
    Cloud Function) > .env file on disk (local CLI runs).
    """
    import os
    from anthropic import Anthropic
    from dotenv import dotenv_values
    from reconcile_prompts import build_411_prompt, parse_411_response

    env_file = Path(__file__).resolve().parent / ".env"
    # Guard: dotenv_values raises on missing file in some versions.
    dot_env = dotenv_values(env_file) if env_file.exists() else {}
    # os.environ takes priority — Secret Manager binds ANTHROPIC_API_KEY here.
    env = {**dot_env, **os.environ}
    api_key = env.get("ANTHROPIC_API_KEY")
    if not api_key:
        raise RuntimeError("ANTHROPIC_API_KEY missing from env / Secret Manager (fail-loud)")
    model = env.get("ANTHROPIC_MODEL", ANTHROPIC_MODEL_DEFAULT)

    system_prompt, user_prompt = build_411_prompt(
        kin_name, kin_species, existing_summary, entries,
        other_kin=other_kin, about_this_kin=about_this_kin,
    )
    client = Anthropic(api_key=api_key)
    resp = client.messages.create(
        model=model,
        max_tokens=1500,
        extra_body=NO_THINKING_BODY,
        system=system_prompt,
        messages=[{"role": "user", "content": user_prompt}],
    )
    text = resp.content[0].text if resp.content else ""
    return parse_411_response(text, existing_summary, kin_name, other_kin, require_name=not filed_on_kin)


def other_kin_names(db, kinfolk_id: str, kin_id: str) -> list[str]:
    """The names of the household's Kin other than this one, in any status."""
    out: list[str] = []
    for snap in db.collection("kin").where("kinfolkId", "==", kinfolk_id).stream():
        if snap.id == kin_id:
            continue
        name = (snap.to_dict() or {}).get("name")
        if isinstance(name, str) and name.strip():
            out.append(name.strip())
    return sorted(set(out))


def upsert_kin411(db, kin_id: str, new_summary: str, ts: str, source_id: str, needs_more_samples: bool = False, new_fields: dict | None = None, tldr: str = "") -> str:
    """Find or create the_411 for this kin; write new rawSummary + provenance.

    Keeps the most recent 10 source IDs in lastReconcileSourceLogIds.
    Doc ID: preserved if existing; otherwise deterministic f'411_{kin_id}'.

    new_fields: structured Kin411 fields extracted by Claude. Only keys whose
    current value is missing, empty, or "Not yet documented." will be written —
    operator-edited values are never overwritten.
    """
    from reconcile_prompts import merge_structured_fields
    q = db.collection("the_411").where("kinId", "==", kin_id).limit(1).stream()
    existing = next(q, None)
    if existing is not None:
        ref = db.collection("the_411").document(existing.id)
        prev = existing.to_dict() or {}
    else:
        ref  = db.collection("the_411").document(f"411_{kin_id}")
        prev = {"kinId": kin_id}
    ids = ([source_id] + (prev.get("lastReconcileSourceLogIds") or []))[:10]
    safe_fields = merge_structured_fields(prev, new_fields or {})
    ref.set({
        **prev,
        **safe_fields,
        "kinId":                      kin_id,
        "rawSummary":                 new_summary,
        "lastUpdated":                ts,
        "lastReconciledAt":           ts,
        "lastReconcileSourceLogIds":  ids,
        "needsMoreSamples":           needs_more_samples,
        **({"tldr": tldr} if tldr else {}),
    }, merge=True)
    return ref.id


def claude_merge_bank(household_label: str, existing_summary: str, channel: str, log_id: str, log: dict, ts: str) -> tuple[str, dict, str]:
    """LLM merge for the household bank. Same fail-loud semantics as claude_merge.

    Calls build_bank_prompt (the home, not a person and not a pet) instead of
    build_dossier_prompt. Fail-loud: any Claude error raises (caller decides
    retry/skip).

    Returns:
        (summary, fields, tldr), the same triple the dossier and 411 merges
        return, so the three destinations stay interchangeable at the call site.

    API key priority: os.environ["ANTHROPIC_API_KEY"] (Secret Manager binding in
    Cloud Function) > .env file on disk (local CLI runs).
    """
    import os
    from anthropic import Anthropic
    from dotenv import dotenv_values
    from reconcile_prompts import build_bank_prompt, extract_summary, extract_fields, extract_tldr

    env_file = Path(__file__).resolve().parent / ".env"
    dot_env = dotenv_values(env_file) if env_file.exists() else {}
    env = {**dot_env, **os.environ}
    api_key = env.get("ANTHROPIC_API_KEY")
    if not api_key:
        raise RuntimeError("ANTHROPIC_API_KEY missing from env / Secret Manager (fail-loud)")
    model = env.get("ANTHROPIC_MODEL", ANTHROPIC_MODEL_DEFAULT)

    body = extract_log_body(log)
    new_entry = {
        "channel":   channel,
        "timestamp": log.get("timestamp") or log.get("visitDate") or log.get("sentAt") or ts,
        "id":        log_id,
        "body":      body,
    }
    system_prompt, user_prompt = build_bank_prompt(household_label, existing_summary, [new_entry])
    client = Anthropic(api_key=api_key)
    resp = client.messages.create(
        model=model,
        max_tokens=1500,
        extra_body=NO_THINKING_BODY,
        system=system_prompt,
        messages=[{"role": "user", "content": user_prompt}],
    )
    text = resp.content[0].text if resp.content else ""
    summary = extract_summary(text).strip()
    if not summary:
        raise RuntimeError(f"Claude returned empty household bank summary for {channel}/{log_id}")
    fields = extract_fields(text, doc_type="bank")
    tldr = extract_tldr(text)
    return summary, fields, tldr


def upsert_household_bank(db, household_id: str, new_summary: str, ts: str, source_id: str, needs_more_samples: bool = False, new_fields: dict | None = None, tldr: str = "") -> str:
    """Find or create the household's bank doc; write new rawSummary + provenance.

    The third destination (issue #461), built to the same recipe as
    upsert_dossier and upsert_kin411 rather than to a new one: query by the
    identity field so a legacy auto-id doc is still found, deterministic doc id
    == household_id when creating so a point-read resolves it, the most recent
    ten source ids kept, structured fields merged through merge_structured_fields
    so an operator edit is never overwritten, and an empty tldr left out of the
    payload entirely so a stub/no-LLM pass cannot clobber a real one.

    HOUSEHOLD IDENTITY IS THE ANCHORING KINFOLK ID, the same id `families/{id}`
    and `household_data.kinfolkId` already use. Doc id == household_id (and NOT
    a prefixed 'bank_{id}') is load-bearing: the sandbox test-admin branch of
    firestore.rules is keyed on the DOC ID, exactly as it is for dossiers.
    """
    from reconcile_prompts import merge_structured_fields
    q = db.collection("household_bank").where("householdId", "==", household_id).limit(1).stream()
    existing = next(q, None)
    if existing is not None:
        ref = db.collection("household_bank").document(existing.id)
        prev = existing.to_dict() or {}
    else:
        ref  = db.collection("household_bank").document(household_id)
        prev = {"householdId": household_id}
    ids = ([source_id] + (prev.get("lastReconcileSourceLogIds") or []))[:10]
    safe_fields = merge_structured_fields(prev, new_fields or {})
    ref.set({
        **prev,
        **safe_fields,
        "householdId":                household_id,
        "rawSummary":                 new_summary,
        "lastUpdated":                ts,
        "lastReconciledAt":           ts,
        "lastReconcileSourceLogIds":  ids,
        "needsMoreSamples":           needs_more_samples,
        **({"tldr": tldr} if tldr else {}),
    }, merge=True)
    return ref.id


# ---------- three-way target routing (issue #461) ----------

TARGET_HOUSEHOLD = "HOUSEHOLD"
TARGET_KINFOLK   = "KINFOLK"
TARGET_KIN       = "KIN"

# WHAT AN UNTARGETED LEGACY ROW BECOMES, stated as a named constant rather than
# left to a fall-through, because issue #461 asks for the decision to be visible
# in the code.
#
# A Tribal Intel row written before the three targets existed (an NDJSON
# migration import, or any row predating PR #427) carries `kinfolkRef` and no
# `targetType` at all. The only thing such a row names is the household anchor,
# so HOUSEHOLD is the widest honest reading of it: filing it into one person's
# dossier or one pet's 411 would claim a scope the document never stated. It is
# also what such a row already does today (it fans out household-wide), so no
# existing row changes what it is ABOUT, only where the write lands.
#
# This is byte-for-byte the same rule the clients apply at read time
# (`auntieos-admin/src/lib/tribalIntelFormat.ts#tribalIntelTarget` and the
# Android `targetKindLabel` path): stored KIN with a real kin id is KIN, stored
# KINFOLK with a real anchor is KINFOLK, everything else is HOUSEHOLD. The
# pipeline and the screens agree by construction, not by coincidence.
LEGACY_UNTARGETED_TARGET = TARGET_HOUSEHOLD


def resolve_target_type(channel: str, log: dict) -> str | None:
    """Which of the three records this log belongs in, or None when it is not targeted.

    Returns None for every channel except `note`. Voicemails, calls, SMS, emails
    and KinTale reports are not addressed to a target by anybody; they keep the
    behaviour they have always had (fold into the household's dossier AND fan out
    to every kin's 411), and this function says so rather than silently treating
    them as household-targeted.

    For the `note` channel it classifies by POSITIVE match on the stored value,
    never "not one of the others, so it must be Y":
      - stored KIN with a non-blank targetKinId  -> KIN
      - stored KINFOLK with a non-blank anchor   -> KINFOLK
      - anything else                            -> LEGACY_UNTARGETED_TARGET

    A KIN row whose targetKinId is blank names no animal and a KINFOLK row whose
    anchor is blank names no person, so neither can route to one; both fall to
    the household, which is what the clients already render them as.
    """
    if channel != "note":
        return None
    stored = (log.get("targetType") or "").strip().upper()
    anchor = (log.get("targetKinfolkId") or log.get("kinfolkRef") or "").strip()
    kin_id = (log.get("targetKinId") or "").strip()
    if stored == TARGET_KIN and kin_id:
        return TARGET_KIN
    if stored == TARGET_KINFOLK and anchor:
        return TARGET_KINFOLK
    return LEGACY_UNTARGETED_TARGET


def kin_ids_for_household(db, kinfolk_id: str, log: dict, channel: str) -> list[str]:
    """Derive kin IDs to fan out a 411 update to.

    Issue #461 (operator ruling 2026-08-18: "kinfolk data go to kinfolks
    dossiers, kin data goes into the kins 411s, and then household gets its own
    bank") ended the household-wide fan-out for TARGETED notes. A note is now
    routed to exactly one record:
      - KIN-targeted      -> [targetKinId], that one pet and no other.
      - KINFOLK-targeted  -> [], the dossier is the destination, no pet is touched.
      - HOUSEHOLD-targeted-> [], the household bank is the destination.

    An UNTARGETED channel (voicemail / call / sms / email / kintale) is unchanged:
      (1) log.kinIds[] if non-empty (kintale w/ kinIds populated),
      (2) query kin.where('kinfolkId','==',kinfolk_id), the actual linkage direction.
    """
    target = resolve_target_type(channel, log)
    if target is not None:
        # A targeted note reaches at most one pet, and only when it named one.
        if target == TARGET_KIN:
            return [(log.get("targetKinId") or "").strip()]
        return []
    explicit = list(log.get("kinIds") or [])
    if explicit:
        return explicit
    snaps = db.collection("kin").where("kinfolkId", "==", kinfolk_id).stream()
    return [s.id for s in snaps]


def kin_belongs_to_household(kin_doc: dict, kinfolk_id: str) -> bool:
    """May a log anchored on `kinfolk_id` update this Kin's 411?

    A 411 takes notes from its own household only. `targetKinId` and a KinTale's
    `kinIds` are ids a log carries, and neither proves the Kin lives under the
    household the log was matched to, so the Kin's own record is the judge.

    Same rule as the save callables (`resolveTribalIntelTarget.ts`): a Kin whose
    record names a household must name this one. A Kin whose record names none
    is accepted, as it is there, because there is no second household for the
    note to cross into.

    A `kinfolkId` that is not text names no household either, which is how the
    callables read it (`str()` there returns '' for anything that is not a
    string). It must not raise here: this runs after the log is claimed, so an
    exception would end the pass and leave the log `in_progress`.
    """
    stored = kin_doc.get("kinfolkId")
    owner = stored.strip() if isinstance(stored, str) else ""
    return owner == "" or owner == kinfolk_id


# ---------- claim-first helpers ----------

def claim_log_atomic(db, coll: str, log_id: str, ts: str) -> bool:
    """Atomically claim a log doc for processing.

    Reads the doc inside a Firestore transaction. If reconcileStatus != 'pending',
    aborts and returns False (already claimed, applied, skipped, or errored). If
    pending, sets reconcileStatus='in_progress' and reconcileClaimedAt=ts, then
    returns True.

    A crash AFTER this returns True but BEFORE the caller marks 'applied' is the
    SAFE failure mode: the doc stays 'in_progress', not 'pending', so the next
    pass's 'pending' query skips it rather than re-merging.  The lease timestamp
    lets a future reclaim sweep recover orphaned in_progress docs.

    Falls back to a non-transactional check-and-set when db.transaction() is not
    available (e.g. the in-memory fake used in unit tests).  The fake is
    single-threaded so the race cannot occur there.

    Fail-loud: any transaction error propagates to the caller.
    """
    doc_ref = db.collection(coll).document(log_id)

    # Real Firestore path: use a transaction for atomicity.
    if hasattr(db, "transaction"):
        from firebase_admin import firestore as _fs

        @_fs.transactional
        def _claim(transaction):
            snap = doc_ref.get(transaction=transaction)
            if not snap.exists:
                return False
            data = snap.to_dict() or {}
            status = (data.get("reconcileStatus") or "pending").strip().lower()
            if status != "pending":
                return False
            transaction.update(doc_ref, {
                "reconcileStatus":    "in_progress",
                "reconcileClaimedAt": ts,
            })
            return True

        txn = db.transaction()
        return _claim(txn)

    # Fallback for unit-test FakeDb (no transaction() method):
    # synchronous check-and-set — safe because tests are single-threaded.
    snap = doc_ref.get()
    if not snap.exists:
        return False
    data = snap.to_dict() or {}
    status = (data.get("reconcileStatus") or "pending").strip().lower()
    if status != "pending":
        return False
    doc_ref.update({
        "reconcileStatus":    "in_progress",
        "reconcileClaimedAt": ts,
    })
    return True


# ---------- main loop ----------

def reconcile_pass(
    db,
    max_per_run: int = DEFAULT_MAX_PER_RUN,
    use_stub: bool = False,
    kinfolk_id_filter: str | None = None,
    dry_run: bool = False,
) -> int:
    processed = 0
    # WARNING-29: stream the kinfolk collection ONCE per pass and reuse the
    # in-memory contact index across every log, instead of a full-collection
    # stream per phone/email log.
    contact_index = build_kinfolk_contact_index(db)
    for coll, channel in LOG_COLLECTIONS.items():
        if processed >= max_per_run:
            break
        budget = max_per_run - processed

        # WARNING-32: query kin_care_reports with the same reconcileStatus==pending
        # filter as the other collections so already-applied/skipped docs don't
        # consume the .limit(budget) and starve genuinely-pending docs. Legacy
        # docs missing the field are backfilled to 'pending' by the one-off
        # backfill_kincare_reconcile_status.py migration (operator-run).
        q_iter = (db.collection(coll)
                    .where("reconcileStatus", "==", "pending")
                    .limit(budget)
                    .stream())

        # Drain stream into memory before per-doc Claude calls — long LLM latency
        # would otherwise time out the Firestore stream cursor.
        snaps = list(q_iter)
        for snap in snaps:
            log    = snap.to_dict() or {}
            log_id = snap.id
            ts     = utc_now_iso()
            source_id = f"{coll}/{log_id}"

            match = find_kinfolk_by_contact(db, channel, log, index=contact_index)
            contact = (log.get("callerNumber")
                       or log.get("counterpartNumber")
                       or log.get("fromAddress")
                       or log.get("kinfolkId")
                       or "unknown")

            # AMBIGUOUS: >1 distinct kinfolk matched (e.g. shared last-10 phone or
            # duplicate email). Mark 'error' (not 'skipped', not 'applied') so the
            # log is retried/triaged rather than folded into the WRONG profile
            # (WARNING-30). Never guess a winner.
            if match is AMBIGUOUS_MATCH:
                if not dry_run:
                    claim_log_atomic(db, coll, log_id, ts)
                    db.collection(coll).document(log_id).update({
                        "reconcileStatus": "error",
                        "reconciledAt":    ts,
                        "reconcileNotes":  f"ambiguous match: multiple kinfolk share contact {contact}",
                    })
                print(f"[{ts}] {source_id} → ERROR (ambiguous: multiple kinfolk for {contact})"
                      + (" [DRY-RUN: reconcileStatus write skipped]" if dry_run else ""))
                processed += 1
                continue

            if match is None:
                if not dry_run:
                    # claim before marking skipped so a concurrent worker can't
                    # race to also mark it (idempotent: skipped is the right outcome).
                    claim_log_atomic(db, coll, log_id, ts)
                    db.collection(coll).document(log_id).update({
                        "reconcileStatus": "skipped",
                        "reconciledAt":    ts,
                        "reconcileNotes":  f"no kinfolk match for {contact}",
                    })
                print(f"[{ts}] {source_id} → SKIP (no kinfolk for {contact})"
                      + (" [DRY-RUN: reconcileStatus write skipped]" if dry_run else ""))
                processed += 1
                continue

            kinfolk_id, kf = match

            # NOTE-59: kinfolk_id_filter is applied as early as possible — right
            # after the cheap in-memory match and BEFORE the expensive Claude
            # merge — so a filtered run never burns an LLM call on a non-matching
            # log. We DO count filtered-out logs against `processed` so max_per_run
            # actually bounds a filtered run (otherwise a filter that skips most
            # logs would scan unbounded entries). We do NOT claim them — they stay
            # pending so the next unfiltered pass can pick them up normally.
            if kinfolk_id_filter and kinfolk_id != kinfolk_id_filter:
                processed += 1
                continue

            # ---- claim-first -------------------------------------------------------
            # Atomically flip reconcileStatus pending -> in_progress BEFORE any
            # expensive work (Claude calls, dossier writes).  If the claim fails it
            # means another worker beat us to it (or the doc was already applied /
            # skipped / in_progress from a previous crashed run) — skip silently.
            # dry_run never mutates, so skip claiming entirely there.
            if not dry_run:
                claimed = claim_log_atomic(db, coll, log_id, ts)
                if not claimed:
                    print(f"[{ts}] {source_id} → SKIP (claim failed — already in_progress/applied/skipped)")
                    continue
            # ------------------------------------------------------------------------

            kinfolk_name = f"{kf.get('firstName', '')} {kf.get('lastName', '')}".strip() or kinfolk_id

            # ---------- three-way routing (issue #461) ----------
            # Operator ruling 2026-08-18: "kinfolk data go to kinfolks dossiers,
            # kin data goes into the kins 411s. and then household gets its own
            # bank." A TARGETED note therefore lands in exactly ONE record and
            # stops; nothing fans out sideways any more.
            #
            #   note + KINFOLK   -> that kinfolk's dossier      (no 411, no bank)
            #   note + KIN       -> that kin's 411              (no dossier, no bank)
            #   note + HOUSEHOLD -> the household bank          (no dossier, no 411)
            #   every other channel (voicemail/call/sms/email/kintale) is NOT
            #   targeted by anybody, so it keeps exactly the behaviour it has
            #   always had: the dossier plus a 411 for every kin in the home.
            target = resolve_target_type(channel, log)
            writes_dossier = target in (None, TARGET_KINFOLK)
            writes_bank    = target == TARGET_HOUSEHOLD

            prev_summary = ""
            new_summary = ""
            new_dossier_fields: dict = {}
            new_dossier_tldr = ""
            merge_label = "stub-append" if use_stub else "claude-merge"

            if writes_dossier:
                existing_q = db.collection("dossiers").where("kinfolkId", "==", kinfolk_id).limit(1).stream()
                existing   = next(existing_q, None)
                prev_summary = (existing.to_dict() or {}).get("rawSummary", "") if existing else ""

                if use_stub:
                    new_summary = stub_merge(prev_summary, channel, log_id, log, ts)
                else:
                    try:
                        new_summary, new_dossier_fields, new_dossier_tldr = claude_merge(kinfolk_name, prev_summary, channel, log_id, log, ts)
                    except Exception as e:
                        print(f"[{ts}] {source_id} → CLAUDE_ERROR: {e}")
                        if not dry_run:
                            db.collection(coll).document(log_id).update({
                                "reconcileStatus": "error",
                                "reconciledAt":    ts,
                                "reconcileNotes":  f"claude_merge failed: {str(e)[:200]}",
                            })
                        else:
                            print(f"  [DRY-RUN: would set reconcileStatus=error on {source_id}]")
                        processed += 1
                        continue

            # ---------- household bank ----------
            # The bank is this branch's SOLE write, so a failure here is 'error'
            # (retry the whole thing), never 'partial' (which means some of it
            # landed and the rest needs re-attempting).
            bank_doc_id = ""
            prev_bank = ""
            new_bank = ""
            new_bank_fields: dict = {}
            new_bank_tldr = ""
            if writes_bank:
                prev_bank_q   = db.collection("household_bank").where("householdId", "==", kinfolk_id).limit(1).stream()
                prev_bank_doc = next(prev_bank_q, None)
                prev_bank     = (prev_bank_doc.to_dict() or {}).get("rawSummary", "") if prev_bank_doc else ""

                if use_stub:
                    new_bank = stub_merge(prev_bank, channel, log_id, log, ts)
                else:
                    try:
                        new_bank, new_bank_fields, new_bank_tldr = claude_merge_bank(kinfolk_name, prev_bank, channel, log_id, log, ts)
                    except Exception as e:
                        print(f"[{ts}] {source_id} → BANK_CLAUDE_ERROR: {e}")
                        if not dry_run:
                            db.collection(coll).document(log_id).update({
                                "reconcileStatus": "error",
                                "reconciledAt":    ts,
                                "reconcileNotes":  f"claude_merge_bank failed: {str(e)[:200]}",
                            })
                        else:
                            print(f"  [DRY-RUN: would set reconcileStatus=error on {source_id}]")
                        processed += 1
                        continue

                if dry_run:
                    print(f"  [DRY-RUN] household/{kinfolk_id} ({kinfolk_name}) bank:")
                    print(f"    PREV_BANK: {(prev_bank or '(empty)')[:300]}")
                    print(f"    NEW_BANK:  {new_bank[:300]}")
                    if new_bank_fields:
                        print(f"    NEW_BANK_FIELDS: {new_bank_fields}")
                else:
                    from reconcile_prompts import count_sources
                    needs_more_bank = count_sources(new_bank) < 3
                    bank_doc_id = upsert_household_bank(db, kinfolk_id, new_bank, ts, source_id, needs_more_bank, new_fields=new_bank_fields, tldr=new_bank_tldr)
                    print(f"[{ts}] {source_id} → household/{kinfolk_id} ({kinfolk_name}) → household_bank/{bank_doc_id}")

            # ---------- Kin411 fan-out ----------
            # Derive kin IDs: a targeted note reaches at most the one kin it
            # named; an untargeted channel keeps its old priority order,
            # (1) log.kinIds[] if non-empty, (2) query kin.where('kinfolkId','==').
            fan_kin_ids = kin_ids_for_household(db, kinfolk_id, log, channel)

            # Fail-loud: kintale reports with no kin IDs is unusual.
            if channel == "kintale" and not fan_kin_ids:
                print(f"[{ts}] {source_id} → WARNING: kintale for kinfolk/{kinfolk_id} "
                      f"has no kin IDs; skipping 411 fan-out (dossier-only update)")

            touched_411_ids: list[str] = []
            # Kin a log named that live under a different household. Skipped,
            # and never a failure to retry: no later pass could land them.
            skipped_kin_ids: list[str] = []
            # WARNING-33: track whether ANY 411 fan-out failed. A failed 411 must
            # NOT let the source log be marked 'applied' (which would retire it
            # forever, silently dropping the 411 update). On failure we mark the
            # log 'partial' so a later pass re-attempts the fan-out.
            kin411_had_error = False
            for kin_id in fan_kin_ids:
                kin_snap = db.collection("kin").document(kin_id).get()
                if not kin_snap.exists:
                    print(f"[{ts}] {source_id} → WARNING: kin/{kin_id} not found; skipping 411 update")
                    continue
                kin_doc = kin_snap.to_dict() or {}
                # Checked before the 411 is read or merged, so nothing from the
                # other household is loaded, sent to the model or printed.
                if not kin_belongs_to_household(kin_doc, kinfolk_id):
                    print(f"[{ts}] {source_id} → WARNING: kin/{kin_id} belongs to another household, "
                          f"not kinfolk/{kinfolk_id}; skipping 411 update")
                    skipped_kin_ids.append(kin_id)
                    continue
                kin_name    = (kin_doc.get("name") or kin_id)
                kin_species = (kin_doc.get("species") or "")

                # Fetch existing 411 rawSummary for this kin
                prev_411_q   = db.collection("the_411").where("kinId", "==", kin_id).limit(1).stream()
                prev_411_doc = next(prev_411_q, None)
                prev_411     = (prev_411_doc.to_dict() or {}).get("rawSummary", "") if prev_411_doc else ""

                if use_stub:
                    new_411 = stub_merge(prev_411, channel, log_id, log, ts)
                    new_411_fields: dict = {}
                    new_411_tldr = ""
                else:
                    try:
                        others = other_kin_names(db, kinfolk_id, kin_id)
                        merged = claude_merge_411(
                            kin_name, kin_species, prev_411, channel, log_id, log, ts,
                            other_kin=others,
                            about_this_kin=target == TARGET_KIN or not others,
                            filed_on_kin=target == TARGET_KIN,
                        )
                    except Exception as e:
                        print(f"[{ts}] {source_id} → KIN411_CLAUDE_ERROR kin/{kin_id}: {e}")
                        # Fail-loud: record the failure and continue to other kin in
                        # the fan-out; the log will be marked 'partial' (not 'applied')
                        # so this kin's 411 is retried on a later pass (WARNING-33).
                        touched_411_ids.append(f"ERROR(kin/{kin_id})")
                        kin411_had_error = True
                        continue
                    if merged is None:
                        # Read, and nothing in it is about this Kin. The log's own
                        # note says so, and the 411 stays as it was.
                        touched_411_ids.append(f"nothing new for kin/{kin_id}")
                        print(f"[{ts}] {source_id} → kin/{kin_id} ({kin_name}): nothing new for the 411")
                        continue
                    new_411, new_411_fields, new_411_tldr = merged

                if dry_run:
                    print(f"  [DRY-RUN] kin/{kin_id} ({kin_name}, {kin_species}) 411 fan-out:")
                    print(f"    PREV_411: {(prev_411 or '(empty)')[:300]}")
                    print(f"    NEW_411:  {new_411[:300]}")
                    if new_411_fields:
                        print(f"    NEW_411_FIELDS: {new_411_fields}")
                else:
                    from reconcile_prompts import count_sources
                    needs_more_411 = count_sources(new_411) < 3
                    doc_id = upsert_kin411(db, kin_id, new_411, ts, source_id, needs_more_411, new_fields=new_411_fields, tldr=new_411_tldr)
                    touched_411_ids.append(f"the_411/{doc_id}")
                    print(f"[{ts}] {source_id} → kin/{kin_id} ({kin_name}) → the_411/{doc_id}")

            # ---------- Dossier write + source log mark ----------
            # THE LOG IS RETIRED HERE FOR ALL THREE ROUTES, not just the dossier
            # one. Before #461 this mark lived inside the dossier-write branch,
            # which was safe only because every log wrote a dossier. A bank-only
            # or 411-only note would have been left 'in_progress' forever.
            if dry_run:
                if writes_dossier:
                    print(f"[{ts}] {source_id} → kinfolk/{kinfolk_id} ({kinfolk_name}) [DRY-RUN]")
                    print(f"  PREV_SUMMARY: {(prev_summary or '(empty)')[:300]}")
                    print(f"  NEW_SUMMARY:  {new_summary[:300]}")
                    if new_dossier_fields:
                        print(f"  NEW_DOSSIER_FIELDS: {new_dossier_fields}")
                print(f"  [DRY-RUN: would mark {source_id} applied "
                      f"(target={target or 'untargeted'})]")
            else:
                reconcile_note_parts = []
                if writes_dossier:
                    from reconcile_prompts import count_sources
                    needs_more_dossier = count_sources(new_summary) < 3
                    dossier_id = upsert_dossier(db, kinfolk_id, new_summary, ts, source_id, needs_more_dossier, new_fields=new_dossier_fields, tldr=new_dossier_tldr)
                    reconcile_note_parts.append(f"{merge_label} → dossiers/{dossier_id}")
                if writes_bank:
                    reconcile_note_parts.append(f"{merge_label} → household_bank/{bank_doc_id}")
                if touched_411_ids:
                    reconcile_note_parts.append("411s: " + ", ".join(touched_411_ids))
                if skipped_kin_ids:
                    reconcile_note_parts.append(
                        "skipped " + ", ".join(f"kin/{k} (another household)" for k in skipped_kin_ids)
                    )
                # FAIL LOUD WHEN A ROUTE HAD NOWHERE TO GO. Routing sends a
                # targeted note to exactly one record, so it has no second
                # destination to fall back on: a KIN-targeted note whose pet has
                # been deleted skips the fan-out loop and lands nowhere at all.
                # Retiring that as 'applied' would drop the operator's words in
                # silence. Mark 'error' instead, the same status an ambiguous
                # contact match gets (WARNING-30), so it is triaged rather than
                # forgotten. It cannot fire on the other two routes: an upsert
                # creates the doc when there is none. A note naming a Kin from
                # another household lands here too, and the reason says so.
                wrote_nothing = not writes_dossier and not writes_bank and not touched_411_ids
                if wrote_nothing:
                    missing = ", ".join(
                        f"kin/{k}" + (" (another household)" if k in skipped_kin_ids else "")
                        for k in fan_kin_ids
                    ) or "no destination resolved"
                    reconcile_note = (
                        f"routing target={target or 'untargeted'} wrote nothing: {missing}"
                    )
                    db.collection(coll).document(log_id).update({
                        "reconcileStatus": "error",
                        "reconciledAt":    ts,
                        "reconcileNotes":  reconcile_note,
                    })
                    print(f"[{ts}] {source_id} → ERROR (target={target or 'untargeted'} "
                          f"resolved to nothing writable: {missing})")
                    processed += 1
                    continue

                reconcile_note = "; ".join(reconcile_note_parts)
                # WARNING-33: if any 411 fan-out failed, the writes that DID land
                # are complete but the slice is not. Mark 'partial' (a non-terminal
                # status the 'pending' query also ignores) rather than 'applied', so
                # an operator/retry can re-attempt the failed 411(s) without
                # re-merging the rest blindly. Detect failure via the flag AND any
                # lingering ERROR(...) marker (defensive).
                fan_failed = kin411_had_error or any(
                    isinstance(x, str) and x.startswith("ERROR(") for x in touched_411_ids
                )
                final_status = "partial" if fan_failed else "applied"
                db.collection(coll).document(log_id).update({
                    "reconcileStatus": final_status,
                    "reconciledAt":    ts,
                    "reconcileNotes":  reconcile_note,
                })
                print(f"[{ts}] {source_id} → kinfolk/{kinfolk_id} ({kinfolk_name})"
                      + ("  [PARTIAL: 411 fan-out had errors — will retry]" if fan_failed else ""))

            processed += 1
    return processed


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--watch",        action="store_true", help="poll forever")
    p.add_argument("--interval",     type=int, default=60, help="seconds between polls when --watch")
    p.add_argument("--max-per-run",  type=int, default=DEFAULT_MAX_PER_RUN,
                   help=f"max logs to process per pass (default: {DEFAULT_MAX_PER_RUN})")
    p.add_argument("--use-stub",     action="store_true",
                   help="use stub_merge (literal trail append) instead of Claude; zero LLM cost")
    p.add_argument("--kinfolk-id",   metavar="ID",
                   help="only reconcile entries that resolve to this kinfolk ID")
    p.add_argument("--dry-run",      action="store_true",
                   help="print intended writes (prev + new summary) but skip all Firestore writes")
    args = p.parse_args()

    db = init_firebase()
    if not SERVICE_ACCOUNT.exists():
        print(f"[reconcile] connected via ADC (no service account JSON at {SERVICE_ACCOUNT})")
    else:
        print(f"[reconcile] connected via {SERVICE_ACCOUNT.name}")
    if args.dry_run:
        print("[reconcile] DRY-RUN mode: no Firestore writes will occur.")
    if args.use_stub:
        print("[reconcile] STUB mode: using stub_merge (no LLM calls).")
    if args.kinfolk_id:
        print(f"[reconcile] kinfolk filter: {args.kinfolk_id}")

    pass_kwargs = dict(
        use_stub=args.use_stub,
        kinfolk_id_filter=args.kinfolk_id,
        dry_run=args.dry_run,
    )

    if args.watch:
        print(f"[reconcile] watching every {args.interval}s. Ctrl-C to stop.")
        try:
            while True:
                n = reconcile_pass(db, args.max_per_run, **pass_kwargs)
                if n == 0:
                    print(f"[{utc_now_iso()}] (no pending)")
                time.sleep(args.interval)
        except KeyboardInterrupt:
            print("\n[reconcile] stopped.")
    else:
        n = reconcile_pass(db, args.max_per_run, **pass_kwargs)
        print(f"[reconcile] processed {n} log(s).")


if __name__ == "__main__":
    main()
