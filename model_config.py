"""Server-side settings for a Chat Completions endpoint."""

import json
import os
import ssl
import tempfile
from dataclasses import dataclass, field
from pathlib import Path

import httpx
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, Field, SecretStr

router = APIRouter(prefix="/api/llm")


def settings_path():
    return Path(os.getenv("DATA_DIR", "data")) / "llm.json"


@dataclass(frozen=True)
class Connection:
    base_url: str
    model: str
    # None references a provisioned secret, never copied into the settings file.
    key: str | None = field(default=None, repr=False)

    def credential(self):
        if self.key is not None:
            return self.key
        if not self.base_url or self.base_url != default_url():
            return ""
        path = Path(os.getenv("SECRET_DIR", "/run/secrets")) / "LLM_KEY"
        return os.getenv("LLM_KEY") or (
            path.read_text().strip() if path.is_file() else ""
        )

    def public(self):
        return {
            "base_url": self.base_url,
            "model": self.model,
            "has_key": bool(self.credential()),
            "configured": bool(self.base_url and self.model),
            "overridden": settings_path().exists(),
        }

    def validate(self):
        if not self.model or not self.base_url:
            raise HTTPException(422, "Angiv både API-adresse og modelnavn.")
        try:
            url = httpx.URL(self.base_url)
        except httpx.InvalidURL:
            url = None
        if (
            not url
            or url.scheme not in ("https", "http")
            or not url.host
            or url.userinfo
            or any(c in self.base_url for c in "?#@\\")
            or any(c.isspace() for c in self.base_url)
        ):
            raise HTTPException(
                422,
                "Brug en HTTP- eller HTTPS-adresse uden login, parametre eller fragment.",
            )
        allowed = os.getenv("LLM_ALLOWED_URLS", "").strip()
        if allowed and self.base_url not in {
            v.strip().rstrip("/") for v in allowed.split(",")
        }:
            raise HTTPException(403, "Serveren tillader ikke denne API-adresse.")
        key = self.credential()
        if key and (not key.isascii() or not key.isprintable()):
            raise HTTPException(422, "Tjek API-nøglens format.")

    def complete(self, messages, *, test=False):
        self.validate()
        key = self.credential()
        try:
            tls = ssl.create_default_context()
            if ca := os.getenv("LLM_CA"):
                tls.load_verify_locations(cafile=ca)
            with httpx.Client(
                timeout=30 if test else 100,
                trust_env=False,
                verify=tls,
                follow_redirects=False,
            ) as client:
                response = client.post(
                    self.base_url + "/chat/completions",
                    headers={"Authorization": "Bearer " + key} if key else {},
                    json={
                        "model": self.model,
                        "messages": messages,
                        "max_tokens": 64 if test else 2600,
                        "temperature": 0.15,
                    },
                )
                response.raise_for_status()
                content = response.json()["choices"][0]["message"]["content"]
                if isinstance(content, str) and content.strip():
                    return content.strip()
        except httpx.HTTPStatusError as ex:
            code = ex.response.status_code
            message = (
                "Tjek API-nøglen."
                if code in (401, 403)
                else "Tjek adressen og modelnavnet."
            )
            raise HTTPException(
                502, f"Modelserveren afviste kaldet ({code}). {message}"
            ) from None
        except (
            httpx.HTTPError,
            httpx.InvalidURL,
            ValueError,
            KeyError,
            TypeError,
            IndexError,
            OSError,
        ):
            pass
        raise HTTPException(
            503, "Intet brugbart svar. Tjek forbindelsen og modelserverens opsætning."
        )


def default_url():
    return os.getenv("LLM_BASE_URL", "").strip().rstrip("/")


def current():
    try:
        return Connection(**json.loads(settings_path().read_text()))
    except FileNotFoundError:
        return Connection(default_url(), os.getenv("LLM_MODEL", "").strip())


class Settings(BaseModel):
    base_url: str = Field(max_length=1024)
    model: str = Field(max_length=200)
    api_key: SecretStr = Field(default=SecretStr(""), max_length=4096)
    remove_key: bool = False

    def connection(self):
        saved = current()
        url = self.base_url.strip().rstrip("/")
        key = self.api_key.get_secret_value().strip()
        if not key and not self.remove_key and url == saved.base_url:
            key = saved.key
        conn = Connection(url, self.model.strip(), key)
        conn.validate()
        return conn


@router.get("")
def get_settings():
    return current().public()


@router.post("/test")
def test_settings(settings: Settings):
    settings.connection().complete(
        [{"role": "user", "content": "Svar kun med OK."}], test=True
    )
    return {"ok": True}


@router.put("")
def save_settings(settings: Settings):
    conn = settings.connection()
    target = settings_path()
    target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=target.parent, delete=False) as f:
        try:
            json.dump(vars(conn), f)
            f.flush()
            os.replace(f.name, target)
        finally:
            Path(f.name).unlink(missing_ok=True)
    return conn.public()


@router.delete("")
def reset_settings():
    settings_path().unlink(missing_ok=True)
    return get_settings()
