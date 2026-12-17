import json

import pytest
from fastapi.testclient import TestClient

import ledger
from app import app


@pytest.fixture(autouse=True)
def temp_db(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    monkeypatch.setenv("SECRET_DIR", str(tmp_path))


def export(*rows, encoding="utf-16", delimiter="\t"):
    header = "Id;Bogføringsdag;Depot;Transaktionstype;Ticker;Valuta;Beløb;Valuta;Resultat;Valuta"
    return "\r\n".join([header, *rows]).replace(";", delimiter).encode(encoding)


A = "1;2026-10-03;11115678;INDBETALING;;EUR;2.500,00;DKK;;USD"
B = "1;2026-10-03;22225678;INDBETALING;;EUR;2.500,00;DKK;;USD"
DIV = "2;2026-10-05;11115678;UDB.;Stock;DKK;200;USD;;DKK"
TAX = "3;2026-10-05;11115678;UDBYTTESKAT;Stock;DKK;-54;USD;;DKK"
INTEREST = "4;2026-10-31;22225678;KREDITRENTE;;;12,37;DKK;;DKK"


def test_preview_depots_currencies_and_spending_isolation():
    ledger.ingest(
        "Dato;Tekst;Beløb\n03.10.2026;Nordnet;-2500\n03.10.2026;Shop;-100".encode(),
        save=True,
    )
    before = ledger.report("2026-10")
    raw = export(
        A,
        B,
        DIV,
        TAX,
        INTEREST,
        "5;2026-10-04;11115678;KØBT;Stock;DKK;-50;USD;;DKK",
        "6;2026-10-09;11115678;SOLGT;Stock;DKK;100;USD;;DKK",
    )
    preview = ledger.ingest(raw, "Budget")
    assert preview["source"] == "Nordnet"
    assert (preview["added"], preview["skipped"], preview["total"]) == (7, 0, 0)
    assert not ledger.ledger()["investments"]
    assert "11115678" not in str(preview)
    assert len({r["depot"] for r in preview["rows"]}) == 2
    assert [(r["kind"], r["cents"], r["currency"]) for r in preview["rows"]] == [
        ("deposit", 250000, "DKK"),
        ("deposit", 250000, "DKK"),
        ("dividend", 20000, "USD"),
        ("tax", -5400, "USD"),
        ("interest", 1237, "DKK"),
        ("buy", -5000, "USD"),
        ("sell", 10000, "USD"),
    ]
    assert ledger.ingest(raw, save=True)["rows"] == []
    book = ledger.ledger()
    assert book["investment_imports"][0]["depots"] == 2
    assert len(book["investments"]) == 7
    assert len(book["rows"]) == 2
    assert ledger.report("2026-10") == before
    assert before["total"] == 10000


@pytest.mark.parametrize(
    "encoding,delimiter", [("utf-16-le", "\t"), ("utf-8-sig", ";"), ("cp1252", ";")]
)
def test_overlap_separate_accounts_and_reversals(encoding, delimiter):
    raw = export(A, A, DIV, encoding=encoding, delimiter=delimiter)
    assert ledger.ingest(raw, "First", True)["added"] == 2
    assert ledger.ingest(export(B), "First", True)["added"] == 1
    overlap = export(
        A,
        B,
        DIV,
        TAX,
        DIV.replace("2;", "9;", 1)
        .replace("UDB.", "MAK. UDB.")
        .replace(";200;", ";-200;"),
    )
    preview = ledger.ingest(overlap, "Changed")
    assert (preview["added"], preview["duplicates"]) == (2, 3)
    assert preview["rows"][1]["kind"] == "dividend"
    assert preview["rows"][1]["cents"] == -20000
    ledger.ingest(overlap, save=True)
    assert ledger.ingest(overlap, save=True)["duplicates"] == 5


def test_without_ids_keeps_repeated_movements_and_separate_depots():
    a, b = A[1:], B[1:]
    ledger.ingest(export(a, a, b), save=True)
    assert ledger.ingest(export(b, a, a, b), save=True)["added"] == 1
    assert len(ledger.ledger()["investments"]) == 4


@pytest.mark.parametrize(
    "bad",
    [
        A.replace("11115678", ""),
        A.replace("DKK", ""),
        A.replace("2.500,00", "x"),
        A.replace("2026-10-03", "31.11.2026"),
        A + ";extra",
    ],
)
def test_malformed_nordnet_row_is_atomic(bad):
    with pytest.raises(ValueError, match="3"):
        ledger.ingest(export(B, bad), save=True)
    assert not ledger.ledger()["investments"]


def test_http_preview_save_delete_and_partial_reimport():
    client = TestClient(app)

    def upload(*rows, save=True):
        result = client.post(
            "/api/import",
            files={"file": ("depot.csv", export(*rows))},
            data={"save": save},
        )
        assert result.status_code == 200
        return result.json()

    assert upload(A, save=False)["added"] == 1
    assert upload(A)["added"] == 1
    assert upload(A, B)["added"] == 1
    book = client.get("/api/book").json()
    assert not book["reports"]
    assert not book["imports"]
    assert len(book["investment_imports"]) == 2
    old_id = book["investment_imports"][-1]["id"]
    assert client.delete(f"/api/import/{old_id}").is_success
    assert len(ledger.ledger()["investments"]) == 1
    assert upload(A, B)["added"] == 1
    assert upload(A, B)["added"] == 0
    assert len(ledger.ledger()["investments"]) == 2


def test_aliases_apply_to_existing_and_future_imports_without_changing_identity():
    client = TestClient(app)
    a, b = [row["depot"] for row in ledger.ingest(export(A, B))["rows"]]
    data = {
        "save": True,
        "investment_names": json.dumps(
            {"aliases": {a: "  Mit   depot  ", b: "Pension"}}
        ),
    }
    files = {"file": ("depot.csv", export(A, B))}
    assert client.post("/api/import", files=files, data=data).is_success
    assert ledger.ledger()["investment_aliases"] == {a: "Mit depot", b: "Pension"}

    def change(aliases):
        return client.patch("/api/investments/aliases", json={"aliases": aliases})

    for invalid in [{b: "MIT DEPOT"}, {b: "a" * 61}, {"unknown": "Example"}]:
        assert change(invalid).status_code == 422
    assert ledger.ledger()["investment_aliases"][b] == "Pension"
    assert change({a: "Aktiesparekonto", b: ""}).is_success
    assert ledger.ingest(export(A, B, DIV), save=True)["duplicates"] == 2
    book = client.get("/api/book").json()
    assert book["investment_aliases"] == {a: "Aktiesparekonto"}
    assert book["investment_imports"][0]["depot"] == a
    assert [r["depot"] for r in book["investments"]].count(a) == 2
    for batch in reversed(book["investment_imports"]):
        assert client.delete(f"/api/import/{batch['id']}").is_success
        if batch["depots"] == 2:
            assert ledger.ledger()["investment_aliases"] == {a: "Aktiesparekonto"}
    assert ledger.ledger()["investment_aliases"] == {}


def test_import_with_invalid_aliases_rolls_back():
    client = TestClient(app)
    a, b = [row["depot"] for row in ledger.ingest(export(A, B))["rows"]]
    for aliases in [{a: "Fælles", b: "fælles"}, {"other": "Anden"}]:
        result = client.post(
            "/api/import",
            files={"file": ("depot.csv", export(A, B))},
            data={"save": True, "investment_names": json.dumps({"aliases": aliases})},
        )
        assert result.status_code == 422
        book = ledger.ledger()
        assert not book["investment_aliases"]
        assert not book["investment_imports"]
        assert not book["investments"]


def test_danish_nordnet_export_layout():
    # Preserve the column order and repeated currency headers of the Danish
    # transactions-and-notes export, using only synthetic account and trade data.
    columns = [
        "Id",
        "Bogføringsdag",
        "Handelsdag",
        "Valørdag",
        "Depot",
        "Transaktionstype",
        "Værdipapirer",
        "ISIN",
        "Antal",
        "Kurs",
        "Rente",
        "Samlede afgifter",
        "Valuta",
        "Beløb",
        "Valuta",
        "Indkøbsværdi",
        "Valuta",
        "Resultat",
        "Valuta",
        "Totalt antal",
        "Saldo",
        "Vekslingskurs",
        "Transaktionstekst",
        "Makuleringsdato",
        "Notanummer",
        "Verifikationsnummer",
        "Kurtage",
        "Valuta",
        "Middelkurs",
        "Oprindelig rente",
    ]
    lines = ["\t".join(columns)]
    for index, (kind, value) in enumerate(
        [
            ("INDBETALING", "1000"),
            ("KØBT", "-999,15"),
            ("UDBYTTE", "12,5"),
            ("UDBYTTESKAT", "-3,38"),
        ]
    ):
        fields = [""] * len(columns)
        fields[:6] = [
            str(index + 1),
            "2026-04-15",
            "2026-04-14",
            "2026-04-16",
            "12340001",
            kind,
        ]
        if index:
            fields[6] = "Eksempelfond"
            fields[7] = "DK0000000001"
        fields[13:15] = [value, "DKK"]
        lines.append("\t".join(fields))
    preview = ledger.ingest(("\r\n".join(lines) + "\r\n").encode("utf-16"))
    assert preview["rows"][1]["details"]["isin"] == "DK0000000001"
    assert preview["skipped"] == 0
    assert preview["start"] == preview["end"] == "2026-04-15"
    assert [(r["kind"], r["instrument"], r["cents"]) for r in preview["rows"]] == [
        ("deposit", "", 100000),
        ("buy", "Eksempelfond", -99915),
        ("dividend", "Eksempelfond", 1250),
        ("tax", "Eksempelfond", -338),
    ]


def holdings(*rows):
    header = "Navn;Valuta;Antal;GAK;I dag %;Seneste kurs;Belåningsværdi DKK;Værdi;Værdi DKK;Ureal.afkast %;Afkast DKK;ISIN;Market"
    return "\r\n".join([header, *rows]).replace(";", "\t").encode("utf-16")


FIRST = "Eksempelfond;DKK;12,5;12,3456;0,35;20;0;250;250;62;95,68;DK0000000001;XCSE"
SECOND = "Anden fond;USD;2;10;-0,5;9;0;18;120;-10;-13,33;US0000000002;XNAS"


def filename(depot="11115678", day="2026-10-17"):
    return f"Aktietabel, Nordnet kontonummer {depot}, {day}.csv"


@pytest.mark.parametrize("snapshot_first", [True, False])
def test_shared_alias_in_both_orders_and_delete(snapshot_first):
    client = TestClient(app)
    a = ledger.ingest(export(A))["rows"][0]["depot"]
    inputs = [(filename(), holdings(FIRST, SECOND)), ("depot.csv", export(A, DIV))]
    if not snapshot_first:
        inputs.reverse()
    for i, f in enumerate(inputs):
        result = client.post(
            "/api/import",
            files={"file": f},
            data={
                "save": True,
                "investment_names": json.dumps(
                    {"aliases": {a: "Pension"} if not i else {}}
                ),
            },
        )
        assert result.status_code == 200
        assert result.json()["snapshot"] == (snapshot_first == (i == 0))
    book = client.get("/api/book").json()
    assert book["investment_aliases"] == {a: "Pension"}
    assert len(book["investments"]) == 4
    assert {r["depot"] for r in book["investments"]} == {a}
    assert not book["imports"] and not book["rows"]
    assert "11115678" not in str(book)
    imported = book["investment_imports"]
    assert {i["snapshot"] for i in imported} == {0, 1}
    assert client.delete(f"/api/import/{imported[-1]['id']}").is_success
    assert ledger.ledger()["investment_aliases"] == {a: "Pension"}
    assert client.delete(f"/api/import/{imported[0]['id']}").is_success
    assert not ledger.ledger()["investment_aliases"]
    with ledger.database() as db:
        assert db.execute("SELECT COUNT(*) FROM investment_details").fetchone()[0] == 0


def test_snapshot_idempotent_ignores_order_rejects_conflict_and_keeps_history():
    preview = ledger.ingest(holdings(FIRST, SECOND), filename=filename())
    assert preview["snapshot"] and preview["added"] == 2
    assert not ledger.ledger()["investments"]
    assert preview["rows"][0]["details"]["average"] == "12.3456"
    assert preview["rows"][1]["details"]["gain"] == -1333
    assert preview["rows"][1]["details"]["price_currency"] == "USD"
    assert preview["rows"][1]["cents"] == 12000
    ledger.ingest(holdings(FIRST, SECOND), save=True, filename=filename())
    dup = ledger.ingest(
        holdings(SECOND, FIRST),
        save=True,
        filename=filename().replace(".csv", " (1).csv"),
    )
    assert dup["duplicates"] == 2 and dup["added"] == 0
    for changed in [holdings(FIRST), holdings(FIRST, SECOND.replace("-13,33", "-12"))]:
        with pytest.raises(ValueError, match="allerede"):
            ledger.ingest(changed, save=True, filename=filename())
    for name in [filename(day="2026-09-10"), filename(depot="22225678")]:
        assert (
            ledger.ingest(holdings(FIRST, SECOND), save=True, filename=name)["added"]
            == 2
        )
    book = ledger.ledger()
    assert len(book["investment_imports"]) == 3
    assert len(book["investments"]) == 6
    assert len({r["depot"] for r in book["investments"]}) == 2
    assert ledger.report("2026-10")["coverage"] == []


def test_renamed_and_invalid_snapshot():
    client = TestClient(app)
    files = {"file": ("renamed.csv", holdings(FIRST))}
    assert client.post("/api/import", files=files).status_code == 400
    fallback = client.post(
        "/api/import",
        files=files,
        data={"depot_number": "11115678", "snapshot_date": "2026-10-17", "save": True},
    )
    assert fallback.json()["added"] == 1
    assert ledger.ingest(holdings(FIRST), filename=filename())["duplicates"] == 1
    for raw in [
        holdings(FIRST, FIRST),
        holdings(FIRST, SECOND.replace(";-13,33;", ";bad;")),
        holdings(),
    ]:
        with pytest.raises(ValueError):
            ledger.ingest(raw, save=True, filename=filename(day="2026-09-01"))
    with pytest.raises(ValueError):
        ledger.ingest(holdings(FIRST), save=True, filename=filename(day="2026-02-31"))
    assert len(ledger.ledger()["investments"]) == 1


def test_legacy_transactions_can_gain_details_on_confirm_without_double_counting():
    raw = export(DIV)
    ledger.ingest(raw, save=True)
    with ledger.database() as db:
        db.execute("DELETE FROM investment_details")
    before = ledger.ledger()
    preview = ledger.ingest(raw)
    assert preview["enriched"] == 1 and preview["can_save"] and not preview["added"]
    assert before == ledger.ledger()
    ledger.ingest(raw, save=True)
    after = ledger.ledger()
    assert after["investment_imports"] == before["investment_imports"]
    assert after["investments"][0]["details"]["type"] == "UDB."
    assert not ledger.ingest(raw)["can_save"]
