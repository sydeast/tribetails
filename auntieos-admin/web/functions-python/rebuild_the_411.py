"""Rebuild the 411s that were written from other animals' KinTales (issue #2902).

Until #2902 the nightly pass gave each Kin the whole text of a KinTale and stored
what came back, so a 411 can hold facts about other animals and remarks about
the data. New logs are checked before they are stored; this puts right what is
already there.

For each 411 the pass has written to, it
  1. drops stored lines that came from a log and do not name the Kin, and lines
     that remark on the data. Lines with no source marker may have been brought
     in by hand and stay.
  2. reads the household's applied logs again, oldest first, and adds what they
     say about that Kin.
  3. drops structured answers (Personality, Diet, ...) that remark on the data or
     name a housemate. An answer about an animal the household does not have
     cannot be told from a real one here, so read the plan and use --reset-fields
     for a Kin that has one: it clears every generated answer and fills them
     again. `reactive` is never cleared.

It never changes a log or its reconcileStatus. The 411 as it was goes to
the_411/{id}/before_rebuild/{time} before the new one is written.

DO NOT auto-run. The operator runs it, after the `reconcile` codebase is deployed
and not while the nightly pass is running.

  Plan (default, no model calls):  python3 rebuild_the_411.py
  With the new text, no writes:    python3 rebuild_the_411.py --preview --kin ID
  Write:  GCLOUD_PROJECT=auntieos-ttpc python3 rebuild_the_411.py --allow-prod [--household ID | --kin ID] [--reset-fields]
"""
from __future__ import annotations

import argparse
import sys

import reconcile_comms as rc
from reconcile_prompts import (
    _KIN411_STR_FIELDS,
    _PLACEHOLDER_VALUES,
    brand_words,
    count_sources,
    is_data_commentary,
    keep_411_fields,
    keep_stored_411,
    names_kin,
)

# Small, so the new lines of one call fit in max_tokens.
ENTRIES_PER_CALL = 5
# A log in any other state either was never folded in or still will be.
READ_AGAIN = ("applied", "partial")


def collect_entries(db) -> dict[str, list[dict]]:
    """{kin_id: [entry]} for every log already folded in, routed by the pass's own rules.

    An entry carries `filed`: True for a note the office filed on that Kin.
    """
    index = rc.build_kinfolk_contact_index(db)
    out: dict[str, list[dict]] = {}
    for coll, channel in rc.LOG_COLLECTIONS.items():
        for status in READ_AGAIN:
            for snap in db.collection(coll).where("reconcileStatus", "==", status).stream():
                log = snap.to_dict() or {}
                match = rc.find_kinfolk_by_contact(db, channel, log, index=index)
                if match is None or match is rc.AMBIGUOUS_MATCH:
                    continue
                kinfolk_id = match[0]
                filed = rc.resolve_target_type(channel, log) == rc.TARGET_KIN
                entry = {
                    **rc.log_entry(channel, snap.id, log, log.get("reconciledAt") or ""),
                    "filed": filed,
                    "household": kinfolk_id,
                }
                for kin_id in rc.kin_ids_for_household(db, kinfolk_id, log, channel):
                    out.setdefault(kin_id, []).append(entry)
    for entries in out.values():
        entries.sort(key=lambda e: str(e["timestamp"]))
    return out


def batches(entries: list[dict]) -> list[list[dict]]:
    """Runs of at most ENTRIES_PER_CALL, in order, never mixing filed notes with the rest."""
    out: list[list[dict]] = []
    for e in entries:
        if out and len(out[-1]) < ENTRIES_PER_CALL and out[-1][0]["filed"] == e["filed"]:
            out[-1].append(e)
        else:
            out.append([e])
    return out


def plan_doc(doc: dict, kin_name: str, others: list[str], reset_fields: bool) -> dict:
    """What stays of a stored 411 before the logs are read again."""
    kept, dropped = keep_stored_411(doc.get("rawSummary") or "", kin_name)
    stored = {k: doc[k] for k in sorted(_KIN411_STR_FIELDS) if isinstance(doc.get(k), str) and doc[k].strip() not in _PLACEHOLDER_VALUES}
    fields = {} if reset_fields else keep_411_fields(stored, kin_name, others)
    tldr = brand_words(doc.get("tldr") or "")
    if is_data_commentary(tldr) or not names_kin(tldr, kin_name):
        tldr = ""
    return {
        "lines": kept,
        "dropped_lines": dropped,
        "fields": fields,
        "dropped_fields": {k: v for k, v in stored.items() if k not in fields},
        "tldr": tldr,
    }


def fold(plan: dict, kin: dict, others: list[str], entries: list[dict], merge) -> dict:
    """The rebuilt text: what the plan kept, plus what the logs say of this Kin."""
    summary = "\n".join(plan["lines"])
    fields = dict(plan["fields"])
    tldr = plan["tldr"]
    for batch in batches(entries):
        filed = batch[0]["filed"]
        merged = merge(
            kin.get("name") or "", kin.get("species") or "", summary, batch,
            other_kin=others, about_this_kin=filed or not others, filed_on_kin=filed,
        )
        if merged is None:
            continue
        summary, new_fields, new_tldr = merged
        for k, v in new_fields.items():
            fields.setdefault(k, v)
        tldr = new_tldr or tldr
    return {"rawSummary": summary, "fields": fields, "tldr": tldr}


def write_rebuilt(db, doc_id: str, before: dict, rebuilt: dict, ts: str) -> bool:
    """Keep a copy, then write. False when the 411 changed since it was read."""
    ref = db.collection("the_411").document(doc_id)
    now = ref.get().to_dict() or {}
    if now.get("lastReconciledAt") != before.get("lastReconciledAt") or now.get("rawSummary") != before.get("rawSummary"):
        return False
    ref.collection("before_rebuild").document(ts).set(before)
    answers = {k: rebuilt["fields"].get(k, before.get(k) if before.get(k) in _PLACEHOLDER_VALUES else "") for k in _KIN411_STR_FIELDS if k in before or k in rebuilt["fields"]}
    if "reactive" in rebuilt["fields"] and before.get("reactive") is None:
        answers["reactive"] = rebuilt["fields"]["reactive"]
    ref.update({
        **answers,
        "rawSummary":       rebuilt["rawSummary"],
        "tldr":             rebuilt["tldr"],
        "needsMoreSamples": count_sources(rebuilt["rawSummary"]) < 3,
        "lastUpdated":      ts,
        "rebuiltAt":        ts,
    })
    return True


def run(db, *, household: str = "", kin: str = "", reset_fields: bool = False,
        preview: bool = False, write: bool = False, merge=rc.merge_411_entries, out=print) -> dict:
    counts = {"read": 0, "skipped": 0, "written": 0, "failed": 0}
    entries_by_kin = collect_entries(db)
    for snap in list(db.collection("the_411").stream()):
        doc = snap.to_dict() or {}
        kin_id = str(doc.get("kinId") or "")
        if not kin_id or not doc.get("lastReconciledAt") or (kin and kin_id != kin):
            continue
        kin_snap = db.collection("kin").document(kin_id).get()
        kin_doc = (kin_snap.to_dict() or {}) if kin_snap.exists else {}
        home = kin_doc.get("kinfolkId") if isinstance(kin_doc.get("kinfolkId"), str) else ""
        if household and home != household:
            continue
        if not (kin_doc.get("name") or "").strip():
            out(f"the_411/{snap.id}: kin/{kin_id} is missing or has no name, skipped")
            counts["skipped"] += 1
            continue
        counts["read"] += 1
        others = rc.other_kin_names(db, home, kin_id) if home else []
        entries = [e for e in entries_by_kin.get(kin_id, []) if rc.kin_belongs_to_household(kin_doc, e["household"])]
        plan = plan_doc(doc, kin_doc["name"].strip(), others, reset_fields)
        out(f"\nthe_411/{snap.id} (kin/{kin_id}, {kin_doc['name']}): keeps {len(plan['lines'])} line(s), "
            f"drops {len(plan['dropped_lines'])}; {len(entries)} log(s) to read in {len(batches(entries))} call(s)")
        for line in plan["dropped_lines"]:
            out(f"  drops line: {line[:200]}")
        for k, v in plan["dropped_fields"].items():
            out(f"  drops {k}: {v[:200]}")
        for k, v in plan["fields"].items():
            out(f"  keeps {k}: {v[:200]}")
        if not preview and not write:
            continue
        try:
            rebuilt = fold(plan, kin_doc, others, entries, merge)
        except Exception as e:  # noqa: BLE001 - one Kin's failure must not stop the rest
            out(f"  FAILED, left as it was: {e}")
            counts["failed"] += 1
            continue
        out(f"  new tldr: {rebuilt['tldr'] or '(none)'}")
        out("  new text:\n    " + (rebuilt["rawSummary"].replace("\n", "\n    ") or "(empty)"))
        for k, v in rebuilt["fields"].items():
            out(f"  new {k}: {v}")
        if write:
            if write_rebuilt(db, snap.id, doc, rebuilt, rc.utc_now_iso()):
                counts["written"] += 1
            else:
                out("  FAILED, it changed while this ran: run it again for this Kin")
                counts["failed"] += 1
    out(f"\n[rebuild-411] {'WRITTEN' if write else 'NO WRITES'}: " + ", ".join(f"{k} {v}" for k, v in counts.items()))
    return counts


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--allow-prod", action="store_true", help="write the rebuilt 411s")
    ap.add_argument("--preview", action="store_true", help="call the model and print the new text; write nothing")
    ap.add_argument("--household", default="", help="only this household's Kin")
    ap.add_argument("--kin", default="", help="only this Kin")
    ap.add_argument("--reset-fields", action="store_true",
                    help="clear every generated answer before reading the logs again; needs --kin or --household")
    args = ap.parse_args()
    if args.reset_fields and not (args.kin or args.household):
        sys.exit("[rebuild-411] --reset-fields needs --kin or --household: read the plan for that Kin first.")
    from backfill_kincare_reconcile_status import init_firebase
    db = init_firebase(args.allow_prod)
    counts = run(
        db, household=args.household, kin=args.kin, reset_fields=args.reset_fields,
        preview=args.preview, write=args.allow_prod and not args.preview,
    )
    sys.exit(1 if counts["failed"] else 0)


if __name__ == "__main__":
    main()
