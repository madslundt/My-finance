import base64

import pytest
from fastapi.testclient import TestClient
from mcp.server.fastmcp import FastMCP

import ledger
from app import MCP_ALLOW_IMPORTS, mcp, register_statement_tools


@pytest.fixture
def tools(tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_DIR", str(tmp_path))
    server = FastMCP(
        "test",
        stateless_http=True,
        json_response=True,
        max_request_body_size=16_100_000,
    )
    register_statement_tools(server)
    with TestClient(
        server.streamable_http_app(), base_url="http://localhost:8000"
    ) as client:

        def call(name, arguments):
            reply = client.post(
                "/mcp",
                headers={"Accept": "application/json, text/event-stream"},
                json={
                    "jsonrpc": "2.0",
                    "id": 1,
                    "method": "tools/call",
                    "params": {"name": name, "arguments": arguments},
                },
            )
            assert reply.status_code == 200
            return reply.json()["result"]

        yield call


def test_registration():
    import asyncio

    names = {tool.name for tool in asyncio.run(mcp.list_tools())}
    assert names & {"preview_statement", "import_statement"} == (
        {"preview_statement", "import_statement"} if MCP_ALLOW_IMPORTS else set()
    )


def test_csv_import(tools):
    args = {
        "filename": "bank.csv",
        "account": "A",
        "content_base64": base64.b64encode(
            "Dato;Tekst;Beløb\n01.12.2026;Shop;-100".encode()
        ).decode(),
    }
    preview = tools("preview_statement", args)["structuredContent"]
    assert preview["account"] == "A" and preview["total"] == 10000
    assert not ledger.ledger()["rows"]
    assert tools("import_statement", args)["structuredContent"]["added"] == 1
    assert tools("import_statement", args)["structuredContent"]["duplicates"] == 1
    assert len(ledger.ledger()["rows"]) == 1


@pytest.mark.parametrize(
    ("filename", "content"),
    [
        ("a.pdf", "not-base64"),
        ("a.pdf", "YQ=="),
        ("a.exe", "YQ=="),
        ("a.pdf", "A" * 16_000_004),
        ("a.pdf", "JVBERi0="),
    ],
)
def test_bad_input(tools, filename, content):
    result = tools(
        "import_statement", {"filename": filename, "content_base64": content}
    )
    assert result["isError"]
    assert not ledger.ledger()["rows"]


def test_mcp_pdf_preview_save_and_retry(tools, monkeypatch):
    end = "2026-12-15"
    monkeypatch.setattr(
        ledger,
        "norwegian",
        lambda _: ([ledger.purchase(end, "Shop", 100)], 0, "2026-11-16", end),
    )
    args = {
        "filename": "invoice.pdf",
        "content_base64": base64.b64encode(b"%PDF-12").decode(),
    }
    preview = tools("preview_statement", args)["structuredContent"]
    assert preview["source"] == "Bank Norwegian" and preview["end"] == end
    assert len(preview["rows"]) == 1 and not ledger.ledger()["imports"]
    saved = tools("import_statement", args)["structuredContent"]
    assert saved["added"] == 1 and saved["rows"] == []
    retry = tools("import_statement", args)["structuredContent"]
    assert retry["added"] == 0 and retry["duplicates"] == 1
    assert len(ledger.ledger()["imports"]) == 1
