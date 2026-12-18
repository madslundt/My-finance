import json
import sqlite3

import pytest
from fastapi.testclient import TestClient

import ledger
from app import app
from categories import DEFAULTS


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    return TestClient(app)


def record(text, day="01.03.2026"):
    return f"Dato;Tekst;Beløb\n{day};{text};-27,50".encode()


def commit(client, **plan):
    preview = client.post("/api/categories/preview", json=plan)
    assert preview.status_code == 200, preview.text
    report = preview.json()
    result = client.post(
        "/api/categories/confirm", json={"plan": plan, "token": report["token"]}
    )
    assert result.status_code == 200, result.text
    assert result.json()["count"] == len(report["rows"])
    return report


def test_legacy_migration(client, tmp_path):
    with sqlite3.connect(tmp_path / "fjord.sqlite") as db:
        db.execute("CREATE TABLE rules(merchant TEXT PRIMARY KEY,category TEXT)")
        db.execute("INSERT INTO rules VALUES('ølbutik','Groceries')")
    assert ledger.ingest(record("ØLBUTIK"))["rows"][0]["category"] == "Groceries"
    assert ledger.ledger()["rules"][0]["kind"] == "exact"
    assert len(ledger.ledger()["rules"]) == 1


def test_preview_is_read_only_and_confirmation_expires(client):
    ledger.ingest(record("Kiosk"), save=True)
    plan = {"action": "rule", "name": "Snacks", "pattern": "kiosk", "scope": "all"}
    before = ledger.ledger()
    response = client.post("/api/categories/preview", json=plan).json()
    assert len(response["rows"]) == 1
    assert ledger.ledger() == before
    ledger.ingest(record("Kiosk", "02.03.2026"), save=True)
    stale = client.post(
        "/api/categories/confirm", json={"plan": plan, "token": response["token"]}
    )
    assert stale.status_code == 409
    assert "Snacks" not in ledger.ledger()["categories"]
    assert not ledger.ledger()["rules"]
    assert len(commit(client, **plan)["rows"]) == 2


def test_priority_scopes_and_imports(client):
    for text in ("Dyrlæge", "Dyrlæge Vest", "Netto Dyrlæge", "Til konto Dyrlæge"):
        ledger.ingest(record(text), save=True)
    before = ledger.ledger()
    assert not commit(client, action="rule", pattern="DYRLÆGE", name="Kæledyr")["rows"]
    assert ledger.ledger()["rows"] == before["rows"]
    assert ledger.ingest(record("Dyrlæge Øst"))["rows"][0]["category"] == "Kæledyr"
    commit(client, action="rule", kind="suffix", pattern="læge vest", category="Travel")
    commit(
        client, action="rule", kind="prefix", pattern="Dyrlæge V", category="Leisure"
    )
    commit(
        client,
        action="rule",
        kind="exact",
        pattern="Dyrlæge Vest",
        category="Health & care",
    )
    assert (
        ledger.ingest(record("DYRLÆGE VEST", "03.03.2026"))["rows"][0]["category"]
        == "Health & care"
    )
    commit(client, action="apply_all", scope="uncategorized")
    data = ledger.ledger()
    cats = {r["merchant"]: r["category"] for r in data["rows"]}
    assert cats["Dyrlæge Vest"] == "Health & care"
    assert cats["Dyrlæge"] == "Kæledyr"
    assert cats["Netto Dyrlæge"] == "Groceries"
    assert len(commit(client, action="apply_all", scope="all")["rows"]) == 1
    assert ledger.report("2026-03")["total"] == 8250
    assert [r["excluded"] for r in ledger.ledger()["rows"]] == [
        r["excluded"] for r in before["rows"]
    ]


def test_catalog_edits_and_reassignment(client):
    ledger.ingest(record("Shop"), save=True)
    commit(client, action="category", name="Cykel")
    commit(client, action="rule", pattern="Shop", category="Cykel", scope="all")
    commit(client, action="category", category="Cykel", name="Cykler")
    assert ledger.ledger()["rules"][0]["category"] == "Cykler"
    assert ledger.ledger()["rows"][0]["category"] == "Cykler"
    commit(client, action="category", category="Transport", name="På farten")
    assert ledger.report("2026-03")["category_labels"]["Transport"] == "På farten"
    commit(client, action="delete_category", category="Cykler", replacement="Transport")
    assert ledger.ledger()["rules"][0]["category"] == "Transport"
    assert ledger.ledger()["rows"][0]["category"] == "Transport"
    assert "Cykler" not in ledger.ledger()["categories"]
    commit(
        client, action="rule", rule_id=1, pattern="Shop", category="Other", scope="all"
    )
    commit(client, action="delete_rule", rule_id=1)
    assert ledger.ledger()["rows"][0]["category"] == "Other"
    assert not ledger.ledger()["rules"]


def test_validation_and_existing_edit(client):
    ledger.ingest(record("Cafe"), save=True)
    assert client.patch(
        "/api/expense/1",
        json={"category": "Travel", "exclude": False, "remember": True},
    ).is_success
    assert ledger.ledger()["rules"][0]["pattern"] == "Cafe"
    for plan in [
        {"action": "rule", "kind": "exact", "pattern": "cAFe", "category": "Other"},
        {"action": "rule", "kind": "contains", "pattern": "  ", "category": "Other"},
        {"action": "category", "name": "dagligvarer"},
        {"action": "category", "name": "  "},
        {"action": "delete_category", "category": "Groceries", "replacement": "Other"},
        {"action": "apply_all", "scope": "future"},
    ]:
        assert client.post("/api/categories/preview", json=plan).status_code == 422
    assert ledger.ledger()["labels"] == DEFAULTS


@pytest.fixture
def chat(client, monkeypatch):
    monkeypatch.setenv("LLM_BASE_URL", "http://model.example/v1")
    monkeypatch.setenv("LLM_MODEL", "test")
    history = []

    def ask(question, response):
        history.append({"role": "user", "content": question})
        calls = []

        def reply(self, messages):
            assert messages[1:] == history
            calls.append(json.loads(messages[0]["content"].split("DATA:\n")[-1]))
            return response if isinstance(response, str) else json.dumps(response)

        monkeypatch.setattr("model_config.Connection.complete", reply)
        result = client.post(
            "/api/chat",
            json={
                "base_url": "http://model.example/v1",
                "model": "test",
                "start": "2026-03-01",
                "end": "2026-03-31",
                "previous_start": "2026-02-01",
                "messages": history,
            },
        )
        assert result.is_success, result.text
        assert len(calls) == 1
        data = result.json()
        history.append({"role": "assistant", "content": data["answer"]})
        return data, calls[0]

    return ask


def test_chat_period_is_independent_of_single_day_import(chat):
    ledger.ingest(record("Kiosk", "16.03.2026"), save=True)
    data, facts = chat(
        "Hvilken periode er valgt, og hvad dækker filen?",
        "Valgt [SELECTED] med [F1]. Forrige [PREVIOUS]. Fil [FILE1].",
    )
    assert data["answer"] == (
        "Valgt 1. marts 2026 – 31. marts 2026 med 27,50 kr. "
        "Forrige 1. februar 2026 – 28. februar 2026. Fil 16. marts 2026."
    )
    assert "2026-03-16" not in json.dumps(facts)
    assert facts["coverage"][0]["selected"] == "partial range"
    assert facts["coverage"][0]["previous"] == "none"
    result, _ = chat(
        "Flyt købet til Andet",
        {"action": "assign", "pattern": "Kiosk", "category": "Andet"},
    )
    plan = result["proposal"]
    assert [plan["start"], plan["end"]] == ["2026-03-01", "2026-03-31"]


@pytest.mark.parametrize(
    ("period", "expected"),
    [
        ("selected", ["2026-03-01", "2026-03-31"]),
        ("previous", ["2026-02-01", "2026-02-28"]),
        ("all", ["2026-01-03", "2026-03-16"]),
    ],
)
def test_assignment_periods_resolve_in_ledger(chat, period, expected):
    for day in ("03.01.2026", "18.02.2026", "16.03.2026"):
        ledger.ingest(record("Kiosk", day), save=True)
    data, _ = chat(
        "Flyt køb fra perioden",
        {"action": "assign", "pattern": "Kiosk", "category": "Andet", "period": period},
    )
    plan = data["proposal"]
    assert [plan["start"], plan["end"]] == expected


def test_chat_drafts_never_write(client, chat):
    ledger.ingest(record("Kiosk"), save=True)
    data, _ = chat(
        "Opret en regel for Kiosk som dagligvarer, også tidligere køb.",
        {
            "action": "rule",
            "category": "Dagligvarer",
            "pattern": "Kiosk",
            "scope": "all",
        },
    )
    plan = data["proposal"]
    assert plan["category"] == "Groceries"
    assert not ledger.ledger()["rules"]
    assert ledger.ledger()["rows"][0]["category"] == "Uncategorised"
    commit(client, **plan)
    assert ledger.ledger()["rows"][0]["category"] == "Groceries"
    data, facts = chat("Hvilke regler har vi?", "Kiosk går til Dagligvarer.")
    assert "proposal" not in data
    assert facts["rules"][0]["pattern"] == "Kiosk"
    assert facts["category_labels"]["Groceries"] == "Dagligvarer"
    assert facts["merchants"][0][2] == "Kiosk"
    invalid, _ = chat("Slet alt", {"action": "delete_everything"})
    assert "proposal" not in invalid
    assert len(ledger.ledger()["rules"]) == 1


def test_assignment_without_matches_does_not_create_category(client):
    plan = {
        "action": "assign",
        "name": "Snacks",
        "pattern": "Kiosk",
        "start": "2026-03-01",
        "end": "2026-03-31",
    }
    assert client.post("/api/categories/preview", json=plan).status_code == 422
    assert "Snacks" not in ledger.ledger()["labels"]
    ledger.ingest(record("Kiosk"), save=True)
    token = client.post("/api/categories/preview", json=plan).json()["token"]
    client.patch(
        "/api/expense/1", json={"category": "Other", "exclude": True}
    ).raise_for_status()
    stale = client.post("/api/categories/confirm", json={"plan": plan, "token": token})
    assert stale.status_code == 409
    assert "Snacks" not in ledger.ledger()["labels"]


def test_chat_spending_then_create_assign_and_rename(client, chat):
    ledger.ingest(record("Kiosk"), save=True)
    data, _ = chat("Hvor brugte vi penge?", "I brugte [F1] i Kiosk.")
    assert data == {"answer": "I brugte 27,50 kr. i Kiosk."}
    data, _ = chat("Opret Snacks", {"action": "category", "name": "Snacks"})
    assert "Snacks" not in ledger.ledger()["labels"]
    commit(client, **data["proposal"])
    data, facts = chat(
        "Flyt købet til den nye kategori",
        {"action": "assign", "pattern": "Kiosk", "category": "Snacks"},
    )
    assert facts["category_labels"]["Snacks"] == "Snacks"
    plan = data["proposal"]
    assert [plan["start"], plan["end"]] == facts["selected"]
    assert ledger.ledger()["rows"][0]["category"] == "Uncategorised"
    commit(client, **plan)
    data, facts = chat(
        "Omdøb den til Slik",
        {"action": "category", "category": "Snacks", "name": "Slik"},
    )
    assert facts["merchants"][0][1] == "Snacks"
    commit(client, **data["proposal"])
    assert ledger.ledger()["rows"][0]["category"] == "Slik"
    assert not ledger.ledger()["rules"]
    assert (
        ledger.ingest(record("Kiosk", "02.03.2026"))["rows"][0]["category"]
        == "Uncategorised"
    )


def test_assign_filters_stale_preview_and_combined_creation(client, chat):
    for text, day in [
        ("Kiosk", "01.02.2026"),
        ("Kiosk", "01.03.2026"),
        ("Kiosk Vest", "02.03.2026"),
        ("Netto Kiosk", "03.03.2026"),
        ("Til konto Kiosk", "04.03.2026"),
        ("Butik", "05.03.2026"),
    ]:
        ledger.ingest(record(text, day), save=True)
    data, _ = chat(
        "Flyt ukategoriserede Kiosk-køb til en ny kategori Snacks",
        {
            "action": "assign",
            "pattern": "kIOSK",
            "name": "Snacks",
            "source_category": "Ukategoriseret",
        },
    )
    plan = data["proposal"]
    assert plan["source_category"] == "Uncategorised"
    before = ledger.ledger()
    preview = client.post("/api/categories/preview", json=plan).json()
    assert [r["id"] for r in preview["rows"]] == [3, 2]
    assert ledger.ledger() == before
    client.patch(
        "/api/expense/2", json={"category": "Other", "exclude": False}
    ).raise_for_status()
    stale = client.post(
        "/api/categories/confirm", json={"plan": plan, "token": preview["token"]}
    )
    assert stale.status_code == 409
    assert "Snacks" not in ledger.ledger()["labels"]
    assert [r["id"] for r in commit(client, **plan)["rows"]] == [3]
    assert not ledger.ledger()["rules"]
    assert ledger.ledger()["rows"][0]["category"] == "Uncategorised"
    data, _ = chat(
        "Flyt kun Kiosk den 1. februar til Dagligvarer",
        {
            "action": "assign",
            "category": "Dagligvarer",
            "pattern": "Kiosk",
            "kind": "exact",
            "start": "2026-02-01",
            "end": "2026-02-01",
        },
    )
    assert data["proposal"]["category"] == "Groceries"
    assert [r["id"] for r in commit(client, **data["proposal"])["rows"]] == [1]


@pytest.mark.parametrize(
    "patch",
    [
        {"pattern": "  "},
        {"start": "2026-02-30", "end": "2026-03-01"},
        {"start": "2026-03-01"},
        {"exclude": True},
        {"rule_id": 1},
        {"source_category": "Unknown"},
        {"category": ""},
        {"name": "Snacks"},
    ],
)
def test_invalid_assignment_not_offered(chat, patch):
    plan = {"action": "assign", "pattern": "Kiosk", "category": "Other", **patch}
    data, _ = chat("Flyt købet", plan)
    assert "proposal" not in data


def test_outlays_do_not_count_in_costs(client):
    from app import context, find_expenses, spending_months

    ledger.ingest(record("Firma"), save=True)
    ledger.ingest(record("Netto"), save=True)
    ledger.ingest(record("Firma", "01.02.2026"), save=True)
    commit(client, action="rule", pattern="Firma", exclude=True, scope="all")
    feb = ledger.report("2026-02")
    mar = ledger.report("2026-03")
    assert feb["total"] == 0 and mar["last"] is None
    assert mar["total"] == mar["average"] == mar["median"] == 2750
    assert "Udlæg" not in ledger.ledger()["categories"]
    assert "Udlæg" not in mar["categories"]
    assert spending_months() == {"2026-03": 2750}
    assert find_expenses("2026-03")["count"] == 1
    assert find_expenses("2026-03", category="Udlæg")["count"] == 0
    facts, _ = context("2026-03-01", "2026-03-31", "2026-02-01")
    assert "Firma" not in str(facts["merchants"])
    future = record("Firma", "01.04.2026")
    assert ledger.ingest(future)["rows"][0]["excluded"] == "Rule"
    saved = ledger.ingest(future, save=True)
    assert saved["total"] == 0 and saved["excluded"] == 1
    book = ledger.ledger()
    assert book["imports"][0]["excluded"] == 1 and book["imports"][0]["total"] == 0
    assert client.patch(
        "/api/expense/1", json={"category": "Travel", "exclude": False}
    ).is_success
    assert ledger.report("2026-03")["total"] == 5500
    assert client.patch(
        "/api/expense/1", json={"category": "Travel", "exclude": True}
    ).is_success
    assert ledger.report("2026-03")["total"] == 2750
    assert (
        client.post(
            "/api/categories/preview",
            json={"action": "category", "category": "Udlæg", "name": "Andet navn"},
        ).status_code
        == 422
    )


def test_outlay_rule_keeps_manual_exclusion(client):
    ledger.ingest(record("Kiosk"), save=True)
    client.patch("/api/expense/1", json={"category": "Other", "exclude": True})
    commit(client, action="rule", pattern="Kiosk", exclude=True, scope="all")
    commit(
        client,
        action="rule",
        rule_id=1,
        pattern="Kiosk",
        category="Travel",
        scope="all",
    )
    assert ledger.ledger()["rows"][0]["excluded"] == "Manual"
    assert ledger.report("2026-03")["total"] == 0


def test_exclude_rule_and_chat_keep_original_category(client, chat):
    ledger.ingest(record("Netto"), save=True)
    data, _ = chat(
        "Udelad Netto, også tidligere køb",
        {"action": "rule", "category": "Udlæg", "pattern": "Netto", "scope": "all"},
    )
    plan = data["proposal"]
    assert plan["exclude"] and not plan["category"]
    preview = commit(client, **plan)
    assert preview["rows"][0]["exclude"]
    row = ledger.ledger()["rows"][0]
    assert row["category"] == "Groceries" and row["excluded"] == "Rule"
    new = ledger.ingest(record("Netto Vest"))["rows"][0]
    assert new["category"] == "Groceries" and new["excluded"] == "Rule"
    for reserved in ("udlæg", "Udelad fra udgifter"):
        assert (
            client.post(
                "/api/categories/preview", json={"action": "category", "name": reserved}
            ).status_code
            == 422
        )
    client.patch("/api/expense/1", json={"category": "Groceries", "exclude": False})
    assert ledger.report("2026-03")["total"] == 2750


def test_outlay_migration(client, tmp_path):
    ledger.ingest(record("Netto"), save=True)
    with sqlite3.connect(tmp_path / "fjord.sqlite") as db:
        db.execute("INSERT INTO categories VALUES('Udlæg','Udlæg')")
        db.execute("UPDATE expenses SET category='Udlæg'")
        db.execute(
            "INSERT INTO match_rules(kind,pattern,category) VALUES('exact','Netto','Udlæg')"
        )
        db.execute("PRAGMA user_version=2")
    result = ledger.ledger()
    assert "Udlæg" not in result["categories"]
    assert result["rows"][0]["excluded"] == "Manual"
    assert result["rows"][0]["category"] == "Uncategorised"
    assert result["rules"][0]["exclude"]
    assert ledger.report("2026-03")["total"] == 0


def test_category_style_follows_rename_and_deletion(client):
    ledger.ingest(record("Dyrlæge"), save=True)
    style = {"icon": "PawPrint", "color": "#137e81"}
    plan = {
        "action": "rule",
        "pattern": "Dyr",
        "name": "Hund",
        "scope": "all",
        "style": style,
    }
    client.post("/api/categories/preview", json=plan).raise_for_status()
    assert ledger.ledger()["styles"] == {}
    commit(client, **plan)
    assert client.get("/api/book").json()["styles"] == {"Hund": style}
    commit(client, action="category", category="Hund", name="Kæledyr")
    assert ledger.ledger()["styles"] == {"Kæledyr": style}
    commit(client, action="delete_category", category="Kæledyr", replacement="Other")
    assert ledger.ledger()["styles"] == {}
    assert ledger.ledger()["rows"][0]["category"] == "Other"


def test_restyling_does_not_move_expenses_and_invalidates_previews(client):
    ledger.ingest(record("Netto"), save=True)
    before = ledger.ledger()
    plan = {"action": "category", "category": "Groceries", "name": "Dagligvarer"}
    token = client.post("/api/categories/preview", json=plan).json()["token"]
    style = {"icon": "Coffee", "color": "#7453c8"}
    assert not commit(client, **plan, style=style)["rows"]
    assert ledger.ledger() == {**before, "styles": {"Groceries": style}}
    stale = client.post("/api/categories/confirm", json={"plan": plan, "token": token})
    assert stale.status_code == 409
    for invalid in [{"icon": "../coffee"}, {"color": "white"}]:
        response = client.post(
            "/api/categories/preview",
            json={**plan, "style": {**style, **invalid}},
        )
        assert response.status_code == 422


def test_remember_exclusion_from_already_excluded_expense(client):
    ledger.ingest(record("Opsparing", "01.01.2025"), account="Løn", save=True)
    ledger.ingest(record("OPSparing"), account="Fælles", save=True)
    ledger.ingest(record("Opsparing ferie"), account="Fælles", save=True)
    commit(client, action="rule", kind="exact", pattern="opsparing", category="Other")
    edit = {"category": "Travel", "exclude": True}
    assert client.patch("/api/expense/2", json=edit).is_success
    assert ledger.report("2025-01")["total"] == 2750

    edit["remember_exclusion"] = True
    assert client.patch("/api/expense/2", json=edit).is_success
    data = ledger.ledger()
    assert len(data["rules"]) == 1 and data["rules"][0]["exclude"]
    assert {r["id"]: (r["category"], r["excluded"]) for r in data["rows"]} == {
        1: ("Uncategorised", "Rule"),
        2: ("Travel", "Manual"),
        3: ("Uncategorised", ""),
    }
    assert ledger.report("2025-01")["total"] == 0
    future = record("OPSPARING", "04.04.2026")
    assert ledger.ingest(future)["rows"][0]["excluded"] == "Rule"
    assert ledger.ingest(future, save=True)["total"] == 0


def test_remember_exclusion_requires_one_unambiguous_rule(client):
    ledger.ingest(record("Netto"), save=True)
    before = ledger.ledger()
    edit = {"category": "Other", "remember_exclusion": True}
    for exclude in (True, False):
        response = client.patch(
            "/api/expense/1", json=dict(edit, exclude=exclude, remember=exclude)
        )
        assert response.status_code == 422
        assert ledger.ledger() == before
    assert client.patch("/api/expense/1", json=dict(edit, exclude=True)).is_success
    assert ledger.ledger()["rows"][0]["excluded"] == "Rule"


def test_create_category_during_expense_edit(client):
    for day in ("01.03.2026", "02.03.2026"):
        ledger.ingest(record("Cykelsmed", day), save=True)
    style = {"icon": "Bike", "color": "#3468d9"}
    response = client.patch(
        "/api/expense/1",
        json={
            "category": {"name": "  Min   cykel ", "style": style},
            "exclude": True,
            "remember": True,
        },
    )
    assert response.is_success
    data = ledger.ledger()
    assert data["styles"] == {"Min cykel": style}
    assert data["labels"]["Min cykel"] == "Min cykel"
    assert {row["category"] for row in data["rows"]} == {"Min cykel"}
    assert {row["id"]: row["excluded"] for row in data["rows"]} == {1: "Manual", 2: ""}
    assert (
        ledger.ingest(record("Cykelsmed", "03.03.2026"))["rows"][0]["category"]
        == "Min cykel"
    )


def test_rejected_new_category_leaves_expense_and_rules_unchanged(client):
    ledger.ingest(record("Netto"), save=True)
    before = ledger.ledger()
    for row_id, name, color, status in (
        (1, "dagligvarer", "#3468d9", 422),
        (1, "  ", "#3468d9", 422),
        (1, "Udlæg", "#3468d9", 422),
        (1, "Cykler", "invalid", 422),
        (999, "Cykler", "#3468d9", 404),
    ):
        response = client.patch(
            f"/api/expense/{row_id}",
            json={
                "category": {"name": name, "style": {"icon": "Bike", "color": color}},
                "exclude": True,
                "remember": True,
            },
        )
        assert response.status_code == status
        assert ledger.ledger() == before


@pytest.mark.parametrize(
    ("text", "expected"),
    [
        ("Name It - City, Aarhus", "Shopping"),
        ("HM DK1234", "Shopping"),
        ("H&M", "Shopping"),
        ("Bog & Idé / Legekæden", "Kids & toys"),
        ("Børneloppen", "Kids & toys"),
        ("MobilePay * Lagkagehuset 45", "Dining & takeaway"),
        ("101 LAGKAGEHUST", "Dining & takeaway"),
        ("Byens Bageri", "Dining & takeaway"),
        ("BONE'S", "Dining & takeaway"),
        ("Zettle_*Café Nord", "Dining & takeaway"),
        ("Lalandia Supermarked", "Groceries"),
        ("Coop365Bymidten", "Groceries"),
        ("Normal City DK1234", "Health & care"),
        ("Apoteket ICA Maxi", "Health & care"),
        ("Søstrene Grene", "Home & utilities"),
        ("Sostrene Grene", "Home & utilities"),
        ("JEM & FIX", "Home & utilities"),
        ("LEGO House parking", "Transport"),
        ("Frilandsmuseet", "Leisure"),
        ("Microsoft 365", "Subscriptions"),
        ("Apple.com/bill", "Subscriptions"),
        ("Revolut**1234*", "Uncategorised"),
        ("Unknown, Netto", "Uncategorised"),
        ("MobilePay 365", "Uncategorised"),
        ("Cooperation", "Uncategorised"),
        ("BookingXcom", "Uncategorised"),
        ("Unicorn Name Items", "Uncategorised"),
    ],
)
def test_builtin_categories(text, expected):
    refund = ledger.purchase("2026-03-01", text, -100)
    assert refund["category"] == expected
    assert refund["merchant"] == text


def test_suggestions_only_apply_selected_eligible_rows(client):
    for text in ("Name It", "Lagkagehuset", "Jem & Fix", "Kiosk", "Tivoli", "Netto"):
        ledger.ingest(record(text), save=True)
    # Simulate the category state before the new built-in matches were available.
    with ledger.database() as db:
        db.execute("UPDATE expenses SET category='Uncategorised' WHERE id <= 5")
        db.execute("UPDATE expenses SET excluded='Manual' WHERE id=3")
    commit(client, action="rule", pattern="Tivoli", exclude=True)
    commit(client, action="rule", pattern="Lagkagehuset", name="Bager")
    assert ledger.ingest(record("Lagkagehuset 7"))["rows"][0]["category"] == "Bager"
    before = ledger.ledger()
    plan = {"action": "suggest"}
    preview = client.post("/api/categories/preview", json=plan).json()
    assert {r["id"]: r["target"] for r in preview["rows"]} == {
        1: "Shopping",
        2: "Bager",
    }
    # Kiosk has no match and Tivoli has a future exclusion rule. Both still
    # count towards the included transactions missing a category.
    assert set(preview["without_suggestion_ids"]) == {4, 5}
    assert preview["matches"] + len(preview["without_suggestion_ids"]) == 4
    payload = {"plan": plan, "token": preview["token"]}
    for ids in (None, [], [1, 3], [1, 4], [5], [6], [999]):
        result = client.post(
            "/api/categories/confirm", json={**payload, "selected_ids": ids}
        )
        assert result.status_code == 422
    assert ledger.ledger() == before
    result = client.post(
        "/api/categories/confirm", json={**payload, "selected_ids": [1]}
    )
    assert result.json() == {"count": 1}
    before["rows"][-1]["category"] = "Shopping"
    assert ledger.ledger() == before
    assert ledger.ingest(record("Name It"))["duplicates"] == 1
    assert (
        ledger.ingest(record("Name It", "02.03.2026"))["rows"][0]["category"]
        == "Shopping"
    )


def test_suggestions_expire_on_manual_change(client):
    ledger.ingest(record("Name It"), save=True)
    client.patch("/api/expense/1", json={"category": "Uncategorised", "exclude": False})
    plan = {"action": "suggest"}
    preview = client.post("/api/categories/preview", json=plan).json()
    assert len(preview["rows"]) == 1
    assert preview["without_suggestion_ids"] == []
    client.patch("/api/expense/1", json={"category": "Gifts", "exclude": False})
    result = client.post(
        "/api/categories/confirm",
        json={"plan": plan, "token": preview["token"], "selected_ids": [1]},
    )
    assert result.status_code == 409
    assert ledger.ledger()["rows"][0]["category"] == "Gifts"
    preview = client.post("/api/categories/preview", json=plan).json()
    assert not preview["rows"]
    assert not preview["without_suggestion_ids"]


def test_bulk_edits_only_change_selected_fields_and_rows(client):
    for day, text in enumerate(("Netto", "Bank Norwegian", "Netto"), 1):
        ledger.ingest(record(text, f"0{day}.03.2026"), save=True)

    def rows():
        return {
            r["id"]: (r["category"], r["excluded"]) for r in ledger.ledger()["rows"]
        }

    before = rows()
    assert before[2][1] == "Card repayment"
    response = client.patch("/api/expenses", json={"ids": [1, 2], "category": "Travel"})
    assert response.json() == {"count": 2}
    assert rows() == {1: ("Travel", ""), 2: ("Travel", "Card repayment"), 3: before[3]}
    assert client.patch(
        "/api/expenses", json={"ids": [1, 2], "exclude": True}
    ).is_success
    assert rows() == {
        1: ("Travel", "Manual"),
        2: ("Travel", "Card repayment"),
        3: before[3],
    }
    assert ledger.report("2026-03")["total"] == 2750
    assert client.patch(
        "/api/expenses", json={"ids": [1, 2], "exclude": False, "category": "Other"}
    ).is_success
    assert rows() == {1: ("Other", ""), 2: ("Other", ""), 3: before[3]}
    assert not ledger.ledger()["rules"]


def test_rejected_bulk_edits_leave_everything_unchanged(client):
    ledger.ingest(record("Netto"), save=True)
    before = ledger.ledger()
    new = {"name": "Cykler", "style": {"icon": "Bike", "color": "#3468d9"}}
    for change, status in (
        ({"ids": [], "exclude": True}, 422),
        ({"ids": [1]}, 422),
        ({"ids": [1], "category": "Unknown", "exclude": True}, 422),
        ({"ids": [1, 999], "category": new, "exclude": True}, 409),
    ):
        assert client.patch("/api/expenses", json=change).status_code == status
        assert ledger.ledger() == before


def test_optional_goals_survive_rename_and_clear_without_moving(client):
    ledger.ingest(record("Netto"), save=True)
    before = ledger.ledger()
    assert before["goals"] == {}
    commit(client, action="goal", category="Groceries", goal_cents=0)
    assert ledger.ledger() == {**before, "goals": {"Groceries": 0}}
    commit(client, action="category", category="Groceries", name="Mad")
    commit(client, action="category", name="Hund")
    commit(client, action="goal", category="Hund", goal_cents=55099)
    commit(client, action="category", category="Hund", name="Dyr")
    assert client.get("/api/book").json()["goals"] == {"Groceries": 0, "Dyr": 55099}
    deletion = commit(
        client, action="delete_category", category="Dyr", replacement="Groceries"
    )
    assert deletion["previous_goal"] == 55099
    assert ledger.ledger()["goals"] == {"Groceries": 0}
    commit(client, action="goal", category="Groceries", goal_cents=None)
    assert ledger.ledger()["goals"] == {}


def test_goal_preview_rejects_stale_or_invalid_changes(client):
    plan = {"action": "goal", "category": "Groceries"}
    for invalid in [
        plan,
        {**plan, "category": "Missing", "goal_cents": 10},
        {**plan, "category": "Uncategorised", "goal_cents": 10},
        {"action": "category", "name": "Mad", "goal_cents": 10},
        *({**plan, "goal_cents": x} for x in [-1, 0.1, "10", True, 2**53]),
    ]:
        assert client.post("/api/categories/preview", json=invalid).status_code == 422
    proposal = {**plan, "goal_cents": 20000}
    preview = client.post("/api/categories/preview", json=proposal).json()
    assert not preview["rows"]
    assert not ledger.ledger()["goals"]
    commit(client, **plan, goal_cents=15000)
    response = client.post(
        "/api/categories/confirm", json={"plan": proposal, "token": preview["token"]}
    )
    assert response.status_code == 409
    assert ledger.ledger()["goals"] == {"Groceries": 15000}


def test_goal_chat_uses_only_eligible_filtered_history(client, chat, monkeypatch):
    from datetime import date

    from app import context
    from baseline import goal_history

    monkeypatch.setattr(
        "app.monthly_history", lambda data: goal_history(data, {}, date(2026, 4, 12))
    )
    proposal = {"action": "goal", "category": "Dagligvarer", "basis": "minus_5"}
    assert "proposal" not in chat("Foreslå et mål", proposal)[0]
    ledger.ingest(
        (
            "Dato;Tekst;Beløb\n"
            "01.01.2026;Netto;-150\n01.02.2026;Netto;-200\n31.03.2026;Netto;-300\n"
            "01.04.2026;Netto;-4000"
        ).encode(),
        save=True,
    )
    commit(client, action="goal", category="Transport", goal_cents=10000)
    data, facts = chat("Foreslå et mål for dagligvarer", proposal)
    assert facts["monthly_goals"]["Transport"].endswith("100.00 DKK")
    assert facts["goal_months"] == ["2026-01", "2026-02", "2026-03"]
    assert facts["goal_options"]["Groceries"]["median"].endswith("200.00 DKK")
    assert data["proposal"]["category"] == "Groceries"
    assert data["proposal"]["goal_cents"] == 19000
    assert "5 %" in data["answer"]
    assert ledger.ledger()["goals"] == {"Transport": 10000}
    for invalid in [
        {**proposal, "goal_cents": 50000},
        {**proposal, "basis": "minus_90"},
        {**proposal, "category": "Transport"},
    ]:
        assert "proposal" not in chat("Prøv igen", invalid)[0]
    commit(client, **data["proposal"])
    filtered, _ = context(
        "2026-03-01", "2026-03-31", "2026-02-01", category_filter={"Transport"}
    )
    assert not filtered["goal_options"]
    assert set(filtered["monthly_goals"]) == {"Transport"}
    assert ledger.ledger()["goals"] == {"Transport": 10000, "Groceries": 19000}


def test_suggest_all_goals_once_and_review_a_subset(client, chat, monkeypatch):
    monkeypatch.setattr(
        "app.monthly_history",
        lambda data: {
            "months": ["2026-01", "2026-02", "2026-03"],
            "medians": {"Groceries": 120000, "Housing": 900000, "Transport": 31000},
        },
    )
    commit(client, action="goal", category="Transport", goal_cents=0)
    commit(client, action="category", name="Hund")
    before = ledger.ledger()
    calls = []
    draft = {
        "action": "goals",
        "choices": {
            "Dagligvarer": "minus_5",
            "Housing": "median",
            "Transport": 500,
            "Hund": "minus_10",
            "Fake": "median",
        },
    }

    def complete(self, messages):
        calls.append(json.loads(messages[-1]["content"].split("Data:\n")[-1]))
        return json.dumps(draft)

    monkeypatch.setattr("model_config.Connection.complete", complete)
    body = {"model": "test", "base_url": "http://model.example/v1"}
    assert (
        client.post("/api/goals/suggest", json={**body, "model": "old"}).status_code
        == 409
    )
    result = client.post("/api/goals/suggest", json=body).json()
    assert len(calls) == 1
    assert set(calls[0]) == {
        "category_labels",
        "monthly_goals",
        "goal_months",
        "goal_options",
    }
    assert ledger.ledger() == before
    items = {r["category"]: r for r in result["items"]}
    assert set(items) == set(before["categories"]) - {"Uncategorised"}
    assert items["Groceries"]["goal_cents"] == 114000
    assert items["Housing"]["goal_cents"] == 900000
    assert items["Transport"]["basis"] is None
    assert items["Transport"]["previous_goal"] == 0
    assert items["Transport"]["goal_cents"] == 31000
    assert items["Hund"]["goal_cents"] is None
    proposal, _ = chat("Foreslå mål for alle kategorier", draft)
    assert proposal["proposal"] == result
    changes = {
        key: {k: items[key][k] for k in ("previous_goal", "label", "goal_cents")}
        for key in ["Groceries", "Housing"]
    }
    changes["Groceries"]["goal_cents"] = 100001
    assert client.patch("/api/goals", json=changes).json() == {"count": 2}
    assert ledger.ledger() == {
        **before,
        "goals": {"Groceries": 100001, "Housing": 900000, "Transport": 0},
    }


def test_goal_batch_is_atomic_and_validates_selected_categories(client):
    new = {"label": "Dagligvarer", "previous_goal": None, "goal_cents": 0}
    commit(client, action="goal", category="Transport", goal_cents=20000)
    for invalid in [
        {},
        {"Uncategorised": {**new, "label": "Ukategoriseret"}},
        *({"Groceries": {**new, "goal_cents": v}} for v in [None, -1, True, "12", 0.5]),
    ]:
        assert client.patch("/api/goals", json=invalid).status_code == 422
    for key, label in [
        ("Transport", "Transport"),
        ("Housing", "Gammelt navn"),
        ("Slettet", "Slettet"),
    ]:
        result = client.patch(
            "/api/goals", json={"Groceries": new, key: {**new, "label": label}}
        )
        assert result.status_code == 409
        assert ledger.ledger()["goals"] == {"Transport": 20000}


def test_batch_medians_when_model_unavailable(client, chat, monkeypatch):
    monkeypatch.setattr(
        "app.monthly_history",
        lambda data: {
            "months": ["2026-01", "2026-02", "2026-03"],
            "medians": {"Groceries": 50000},
        },
    )
    monkeypatch.setattr(
        "model_config.Connection.complete", lambda self, messages: "invalid"
    )
    for body in [
        {"model": "test", "base_url": "http://model.example/v1"},
        {"model": "", "base_url": ""},
    ]:
        result = client.post("/api/goals/suggest", json=body).json()
        proposed = [r for r in result["items"] if r["goal_cents"] is not None]
        assert len(proposed) == 1
        assert proposed[0]["goal_cents"] == 50000
        assert proposed[0]["basis"] is None
    assert not ledger.ledger()["goals"]
