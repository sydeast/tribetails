"""A Kin's 411 holds facts about that Kin and nothing else (issue #2902).

The shapes come from the issue: a KinTale about animals the household does not
have, an answer that remarks on the data, and "the sitter" and "pet" for the
Auntie and the Kin. The model is replaced by canned answers, so what is tested
is the prompt it gets and what is stored of what it says.

Run:
    ./venv/bin/python -m pytest test_kin411_attribution.py -q
"""
from __future__ import annotations

import sys
import types

import pytest

import reconcile_comms as rc
import reconcile_prompts as rp
import rebuild_the_411 as rb
from test_reconcile_note import FakeDb, FakeDocRef


def answer(summary: str = "", fields: str = "{}", tldr: str = "") -> str:
    return f"<summary>{summary}</summary>\n<fields>{fields}</fields>\n<tldr>{tldr}</tldr>"


# ---------- the prompt ----------

def test_prompt_names_this_kin_and_its_housemates():
    system, user = rp.build_411_prompt("Rex", "Dog", "", [], other_kin=["Nova", "Pip"])
    assert "THIS KIN: Rex (Dog)" in user
    assert "Other Kin in the household: Nova, Pip" in user
    assert "may be about any animal" in user
    assert "return an empty <summary></summary>" in system


def test_prompt_says_when_the_entry_is_known_to_be_about_this_kin():
    _, user = rp.build_411_prompt("Rex", "Dog", "", [], about_this_kin=True)
    assert "known to be about THIS KIN" in user
    assert "Other Kin in the household: (none)" in user


@pytest.mark.parametrize("build", [
    lambda: rp.build_411_prompt("Rex", "Dog", "", []),
    lambda: rp.build_dossier_prompt("Dana", "", []),
    lambda: rp.build_bank_prompt("the Reeds", "", []),
])
def test_every_prompt_uses_the_brand_words_and_bans_remarks(build):
    system, user = build()
    assert "NEVER COMMENT ON THE DATA" in system
    # The one place the banned words appear is the line that bans them.
    rest = "\n".join(ln for ln in (system + user).splitlines() if "Never write" not in ln).lower()
    for word in ("sitter", "pet-care", "per-pet", " pet ", " pets"):
        assert word not in rest


# ---------- what is stored of an answer ----------

def test_facts_about_animals_the_household_does_not_have_are_dropped():
    text = answer("- Biscuit chased Milo round the yard. [[source: kintale]]\n- Milo eats fast. [[source: kintale]]",
                  '{"personality": "Biscuit is bold, Milo is shy"}', "Biscuit and Milo play hard.")
    assert rp.parse_411_response(text, "- Rex naps. [[source: note]]", "Rex", ["Nova"]) is None


def test_one_kintale_about_two_kin_gives_each_its_own_line():
    text = answer("- Rex ate all his dinner. [[source: kintale]]\n- Nova hid under the bed. [[source: kintale]]",
                  '{"dietaryDetails": "Eats all his dinner"}', "Rex eats well.")
    summary, fields, tldr = rp.parse_411_response(text, "", "Rex", ["Nova"])
    assert summary == "- Rex ate all his dinner. [[source: kintale]]"
    assert fields == {"dietaryDetails": "Eats all his dinner"}
    assert tldr == "Rex eats well."
    assert rp.parse_411_response(text, "", "Nova", ["Rex"])[0] == "- Nova hid under the bed. [[source: kintale]]"


def test_a_field_about_a_housemate_is_dropped():
    text = answer("- Rex naps. [[source: kintale]]", '{"personality": "Nova is shy", "breed": "Beagle"}')
    assert rp.parse_411_response(text, "", "Rex", ["Nova"])[1] == {"breed": "Beagle"}


@pytest.mark.parametrize("remark", [
    "Rex has only test data so far.",
    "Rex: the log entry describes other animals.",
    "This entry may have been logged to the wrong profile for Rex.",
    "Rex is not mentioned in the KinTale.",
    "Rex: the KinTale mentions Biscuit and Milo.",
    "The report describes other animals, not Rex.",
    "No information about Rex.",
])
def test_remarks_about_the_data_are_never_stored(remark):
    assert rp.parse_411_response(answer(f"- {remark}", tldr=remark), "", "Rex") is None
    kept = rp.parse_411_response(
        answer("- Rex naps. [[source: sms]]", '{"personality": "%s"}' % remark, remark), "", "Rex")
    assert kept == ("- Rex naps. [[source: sms]]", {}, "")


@pytest.mark.parametrize("fact", [
    "Rex growls at another animal on walks.",
    "Rex barks at the entry when the bell rings.",
    "Rex chews logs in the yard.",
    "Rex had a blood test in March.",
    "Rex is scared of a different dog next door.",
    "Rex's vet report mentions a heart murmur.",
    "Rex's heartworm test records are with Dr. Lee.",
    "Rex's vet note names chicken as the trigger.",
    "Rex has test notes from the allergy clinic.",
])
def test_facts_that_look_a_little_like_remarks_are_kept(fact):
    assert rp.parse_411_response(answer(f"- {fact}"), "", "Rex")[0] == f"- {fact}"


def test_a_line_left_out_leaves_a_trace_without_its_text(capsys):
    rp.parse_411_response(answer("- Milo eats fast.\n- Rex is test data."), "", "Rex")
    said = capsys.readouterr().out
    assert "left out 1 line(s) that do not name the Kin and 1 that remark on the data" in said
    assert "Milo" not in said


def test_an_answer_with_no_summary_block_raises_instead_of_being_stored():
    with pytest.raises(RuntimeError):
        rp.parse_411_response("This looks like test data for another household.", "", "Rex")


def test_the_existing_summary_is_carried_byte_for_byte_and_not_repeated():
    old = "Hand-typed history,  two  spaces.\n- Rex naps. [[source: sms]]"
    out = rp.parse_411_response(answer("- Rex naps. [[source: sms]]\n- Rex swims. [[source: call]]"), old, "Rex")
    assert out[0] == old + "\n- Rex swims. [[source: call]]"


def test_a_note_filed_on_the_kin_is_kept_when_it_does_not_name_the_kin():
    text = answer("- Allergic to chicken. [[source: note]]")
    assert rp.parse_411_response(text, "", "Rex") is None
    assert rp.parse_411_response(text, "", "Rex", require_name=False)[0] == "- Allergic to chicken. [[source: note]]"


@pytest.mark.parametrize("before, after", [
    ("Rex follows the sitter around.", "Rex follows the Auntie around."),
    ("The sitter fed Rex.", "The Auntie fed Rex."),
    ("Rex knows a pet sitter.", "Rex knows an Auntie."),
    ("Rex barks at sitters.", "Rex barks at Aunties."),
    ("Rex guards the other pets.", "Rex guards the other Kin."),
    ("Rex wants you to pet him.", "Rex wants you to pet him."),
    ("Rex uses the pet door.", "Rex uses the pet door."),
    ("The house sitter walks Rex.", "The house sitter walks Rex."),
    ("The client asked for a walk.", "The Kinfolk asked for a walk."),
    ("Their client last wrote on Monday.", "Their Kinfolk last wrote on Monday."),
    ("Clients call in.", "Kinfolk call in."),
    ("This is a client-side bug.", "This is a client-side bug."),
])
def test_brand_words(before, after):
    assert rp.brand_words(before) == after


# ---------- the nightly pass ----------

def household(log: dict, coll: str = "kin_care_reports") -> FakeDb:
    db = FakeDb()
    db.data["kinfolk"] = {"kf1": {"firstName": "Dana", "lastName": "Reed"}}
    db.data["kin"] = {
        "k1": {"kinfolkId": "kf1", "name": "Rex", "species": "Dog"},
        "k2": {"kinfolkId": "kf1", "name": "Nova", "species": "Cat"},
    }
    db.data[coll] = {"r1": {"kinfolkId": "kf1", "reconcileStatus": "pending", **log}}
    return db


@pytest.fixture
def model(monkeypatch):
    """Stand in for the Anthropic client: `model.reply(user_prompt)` is the answer."""
    seen: list[str] = []
    box = types.SimpleNamespace(seen=seen, reply=lambda user: answer())

    class Messages:
        def create(self, **kw):
            user = kw["messages"][0]["content"]
            seen.append(user)
            return types.SimpleNamespace(content=[types.SimpleNamespace(text=box.reply(user))])

    fake = types.ModuleType("anthropic")
    fake.Anthropic = lambda **_: types.SimpleNamespace(messages=Messages())
    monkeypatch.setitem(sys.modules, "anthropic", fake)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "test-key")
    monkeypatch.setattr(rc, "claude_merge", lambda *a, **k: ("dossier", {}, ""))
    return box


def test_a_kintale_about_one_kin_leaves_the_other_kins_411_alone(model):
    db = household({"bodyCopy": "Rex ate all his dinner."})
    model.reply = lambda user: answer("- Rex ate all his dinner. [[source: kintale]]", tldr="Rex eats well.")
    rc.reconcile_pass(db)
    assert db.data["the_411"]["411_k1"]["rawSummary"] == "- Rex ate all his dinner. [[source: kintale]]"
    assert "411_k2" not in db.data["the_411"]
    log = db.data["kin_care_reports"]["r1"]
    assert log["reconcileStatus"] == "applied"
    assert "nothing new for kin/k2" in log["reconcileNotes"]
    assert any("Other Kin in the household: Nova" in u for u in model.seen)


def test_a_filed_note_with_nothing_new_is_applied_not_an_error(model):
    db = household({"targetType": "KIN", "targetKinfolkId": "kf1", "targetKinId": "k1", "content": "ok"},
                   coll="training_documents")
    rc.reconcile_pass(db)
    assert db.data["training_documents"]["r1"]["reconcileStatus"] == "applied"
    assert "the_411" not in db.data
    assert "known to be about THIS KIN" in model.seen[0]


def test_an_answer_out_of_shape_leaves_the_log_to_retry(model):
    db = household({"bodyCopy": "Biscuit and Milo played."})
    model.reply = lambda user: "This appears to be test data."
    rc.reconcile_pass(db)
    assert db.data["kin_care_reports"]["r1"]["reconcileStatus"] == "partial"
    assert "the_411" not in db.data


# ---------- the rebuild ----------

BAD = {
    "kinId": "k1",
    "rawSummary": ("Came with the old files.\n"
                   "- Biscuit chased Milo. [[source: kintale]]\n"
                   "- Rex follows the sitter. [[source: kintale]]\n"
                   "The log entry may have been logged to the wrong profile."),
    "personality": "Biscuit is bold and Milo is shy",
    "dietaryDetails": "Nova eats wet food",
    "medicalNotes": "Not yet documented.",
    "reactive": True,
    "tldr": "This is test data.",
    "lastReconciledAt": "2026-12-01T00:00:00Z",
}


@pytest.fixture
def damaged(monkeypatch):
    # The shared fake has no subcollections; the rebuild keeps its copy in one.
    monkeypatch.setattr(
        FakeDocRef, "collection",
        lambda self, name: self._store.collection(f"{self._coll}/{self._id}/{name}"), raising=False)
    db = household({"bodyCopy": "Rex ate all his dinner.", "reconcileStatus": "applied", "visitDate": "2026-11-02"})
    db.data["the_411"] = {
        "411_k1": dict(BAD),
        "411_k2": {"kinId": "k2", "rawSummary": "Typed by hand about a pet."},
    }
    return db


def merge_rex(name, species, summary, batch, **kw):
    text = answer(f"- {name} ate all his dinner. [[source: kintale]]",
                  '{"personality": "Easy-going", "dietaryDetails": "Eats all his dinner", "medicalNotes": "None known"}',
                  f"{name} eats well.")
    return rp.parse_411_response(text, summary, name, kw["other_kin"], require_name=not kw["filed_on_kin"])


def test_the_plan_calls_no_model_and_writes_nothing(damaged):
    before = {c: {k: dict(v) for k, v in docs.items()} for c, docs in damaged.data.items()}
    lines: list[str] = []
    counts = rb.run(damaged, merge=lambda *a, **k: pytest.fail("the plan must not call the model"), out=lines.append)
    assert damaged.data == before
    assert counts == {"read": 1, "skipped": 0, "written": 0, "failed": 0}
    text = "\n".join(lines)
    assert "drops line: - Biscuit chased Milo." in text
    assert "drops dietaryDetails" in text and "keeps personality" in text


def test_a_preview_writes_nothing(damaged):
    rb.run(damaged, preview=True, merge=merge_rex, out=lambda *_: None)
    assert damaged.data["the_411"]["411_k1"] == BAD


def test_the_rebuild_keeps_what_is_the_kins_and_reads_the_logs_again(damaged):
    counts = rb.run(damaged, write=True, reset_fields=True, kin="k1", merge=merge_rex, out=lambda *_: None)
    assert counts["written"] == 1
    doc = damaged.data["the_411"]["411_k1"]
    assert doc["rawSummary"] == (
        "Came with the old files.\n"
        "- Rex follows the Auntie. [[source: kintale]]\n"
        "- Rex ate all his dinner. [[source: kintale]]")
    assert doc["personality"] == "Easy-going"
    assert doc["dietaryDetails"] == "Eats all his dinner"
    assert doc["medicalNotes"] == "None known"
    assert doc["tldr"] == "Rex eats well."
    assert doc["reactive"] is True
    # The copy, and the log and the other 411 as they were.
    assert list(damaged.data["the_411/411_k1/before_rebuild"].values()) == [BAD]
    assert damaged.data["kin_care_reports"]["r1"]["reconcileStatus"] == "applied"
    assert damaged.data["the_411"]["411_k2"]["rawSummary"] == "Typed by hand about a pet."


def test_without_reset_an_answer_nobody_can_judge_stays_and_a_dropped_one_is_cleared(damaged):
    rb.run(damaged, write=True, merge=lambda *a, **k: None, out=lambda *_: None)
    doc = damaged.data["the_411"]["411_k1"]
    assert doc["personality"] == BAD["personality"]
    assert doc["dietaryDetails"] == ""
    assert doc["medicalNotes"] == "Not yet documented."
    assert doc["tldr"] == ""


def test_a_failed_model_call_leaves_that_411_as_it_was(damaged):
    def boom(*a, **k):
        raise RuntimeError("no answer")
    counts = rb.run(damaged, write=True, merge=boom, out=lambda *_: None)
    assert counts["failed"] == 1
    assert damaged.data["the_411"]["411_k1"] == BAD


def test_a_411_that_changed_meanwhile_is_not_overwritten(damaged):
    def meanwhile(*a, **k):
        damaged.data["the_411"]["411_k1"]["lastReconciledAt"] = "2026-12-30T00:00:00Z"
        return None
    counts = rb.run(damaged, write=True, merge=meanwhile, out=lambda *_: None)
    assert counts == {"read": 1, "skipped": 0, "written": 0, "failed": 1}
    assert damaged.data["the_411"]["411_k1"]["rawSummary"] == BAD["rawSummary"]


def test_batches_keep_order_and_never_mix_filed_notes():
    entries = [{"filed": f, "id": i} for i, f in enumerate([False] * 6 + [True] * 2 + [False])]
    assert [[e["id"] for e in b] for b in rb.batches(entries)] == [[0, 1, 2, 3, 4], [5], [6, 7], [8]]
