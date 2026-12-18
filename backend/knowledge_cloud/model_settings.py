"""Server-side model settings and their environment defaults."""

import json
import os
from uuid import uuid4
from ipaddress import ip_address
from pathlib import Path
from typing import Literal
from urllib.parse import urlsplit

from dotenv import load_dotenv
from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator

from . import storage

load_dotenv(Path(__file__).resolve().parents[1] / ".env")

SUFFIXES = {
    "chat_completions": "/chat/completions",
    "responses": "/responses",
}


class ModelSettings(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True)

    baseUrl: str = Field(default="", max_length=500)
    modelId: str = Field(default="", max_length=200)
    protocol: Literal["chat_completions", "responses"] = "chat_completions"
    maxOutputTokens: int | None = Field(default=None, ge=1, le=1_000_000)
    apiKey: str | None = Field(default=None, max_length=4096, repr=False)

    @property
    def endpoint(self):
        return self.baseUrl.rstrip("/") + SUFFIXES[self.protocol]

    @property
    def configured(self):
        return bool(self.baseUrl and self.modelId)

    def public(self, version):
        return {
            **self.model_dump(exclude={"apiKey"}),
            "hasApiKey": bool(self.apiKey),
            "configured": self.configured,
            "version": version,
        }


class ModelSettingsUpdate(ModelSettings):
    baseUrl: str = Field(min_length=1, max_length=500)
    modelId: str = Field(min_length=1, max_length=200)
    expectedVersion: str | None = Field(max_length=120)

    @field_validator("baseUrl")
    @classmethod
    def validate_url(cls, value):
        base = value.rstrip("/")
        if any(char.isspace() or ord(char) < 32 or ord(char) == 127 for char in base):
            raise ValueError("URL contains whitespace")
        parsed = urlsplit(base)
        if (
            parsed.scheme not in {"http", "https"}
            or not parsed.hostname
            or parsed.username is not None
            or parsed.password is not None
            or "?" in base
            or "#" in base
            or "\\" in base
            or parsed.port == 0
        ):
            raise ValueError("Invalid base URL")
        for suffix in SUFFIXES.values():
            if parsed.path.endswith(suffix):
                return base.removesuffix(suffix)
        return base

    @field_validator("apiKey")
    @classmethod
    def validate_key(cls, value):
        if value and any(not 33 <= ord(char) <= 126 for char in value):
            raise ValueError("Invalid credential characters")
        return value or None


def environment_settings():
    base = os.getenv("HCC_LLM_BASE_URL", "").strip().rstrip("/")
    protocol = "chat_completions"
    for name, suffix in SUFFIXES.items():
        if base.endswith(suffix):
            protocol = name
            base = base.removesuffix(suffix)
            break
    return ModelSettings(
        baseUrl=base,
        modelId=os.getenv("HCC_LLM_MODEL", ""),
        protocol=protocol,
        apiKey=os.getenv("HCC_LLM_API_KEY") or None,
    )


class Connection(ModelSettings):
    id: str
    name: str


class Connections(BaseModel):
    connections: list[Connection]
    activeId: str | None

    def active(self):
        return next((item for item in self.connections if item.id == self.activeId), ModelSettings())

    def public(self, version):
        return {
            **self.active().public(version),
            "activeId": self.activeId,
            "connections": [item.public(version) for item in self.connections],
        }


def read_connections(db):
    row = db.execute("SELECT config, updated FROM model_settings WHERE id = 1").fetchone()
    if row:
        document = json.loads(row["config"])
        if "connections" in document:
            return Connections.model_validate(document), row["updated"]
        previous = ModelSettings.model_validate(document)
    else:
        previous = environment_settings()
    items = [Connection(id="default", name=previous.modelId or "默认接口", **previous.model_dump())] if (
        previous.baseUrl or previous.modelId or previous.apiKey
    ) else []
    return Connections(connections=items, activeId="default" if items else None), row["updated"] if row else None


def configuration():
    with storage.transaction() as db:
        return read_connections(db)[0].active()


def loopback_hostname(host):
    if not host:
        return False
    if host == "localhost":
        return True
    try:
        return ip_address(host).is_loopback
    except ValueError:
        return False


def require_local_settings(request: Request):
    origin = request.headers.get("origin")
    if (
        not request.client
        or not loopback_hostname(request.client.host)
        or not loopback_hostname(request.url.hostname)
        or request.headers.get("sec-fetch-site") == "cross-site"
        or (origin and origin != f"{request.url.scheme}://{request.url.netloc}")
    ):
        raise HTTPException(403, "请从本机打开知识云设置。")


class Selection(BaseModel):
    id: str = Field(min_length=1, max_length=120)
    expectedVersion: str | None = Field(max_length=120)


class ConnectionUpdate(ModelSettingsUpdate):
    action: Literal["add", "edit", "save"] = "save"
    id: str | None = Field(default=None, max_length=120)
    name: str | None = Field(default=None, min_length=1, max_length=80)


def update_settings(payload):
    try:
        selecting = isinstance(payload, dict) and payload.get("action") == "select"
        incoming = Selection.model_validate(payload) if selecting else ConnectionUpdate.model_validate(payload)
    except ValidationError as error:
        messages = {
            "baseUrl": "请填写有效的 HTTP 或 HTTPS 接口地址，地址中不能携带凭据或查询参数。",
            "modelId": "请填写有效的模型 ID。",
            "protocol": "请选择支持的接口协议。",
            "maxOutputTokens": "输出上限需为 1 到 1,000,000 的整数，也可以留空。",
            "apiKey": "API Key 格式无效。",
        }
        location = error.errors(include_input=False)[0]["loc"]
        detail = messages.get(location[0] if location else None, "模型设置格式无效。")
        raise HTTPException(422, detail) from error
    with storage.transaction(write=True) as db:
        catalog, version = read_connections(db)
        if incoming.expectedVersion != version:
            raise HTTPException(409, "模型配置已在其他窗口更新，请重新加载后再保存。")
        if selecting:
            if not any(item.id == incoming.id for item in catalog.connections):
                raise HTTPException(404, "接口不存在。")
            catalog.activeId = incoming.id
        else:
            target = catalog.activeId if incoming.action == "save" else incoming.id
            previous = next((item for item in catalog.connections if item.id == target), None)
            if incoming.action == "edit" and previous is None:
                raise HTTPException(404, "接口不存在。")
            if incoming.action == "add":
                previous = None
            values = incoming.model_dump(include=set(ModelSettings.model_fields))
            if previous and "apiKey" not in incoming.model_fields_set and incoming.baseUrl == previous.baseUrl:
                values["apiKey"] = previous.apiKey
            item = Connection(
                id=previous.id if previous else uuid4().hex,
                name=incoming.name or (previous.name if previous else incoming.modelId),
                **values,
            )
            if previous:
                catalog.connections[catalog.connections.index(previous)] = item
            else:
                catalog.connections.append(item)
            if not catalog.activeId:
                catalog.activeId = item.id
        updated = storage.now()
        db.execute(
            """INSERT INTO model_settings (id, config, updated) VALUES (1, ?, ?)
            ON CONFLICT (id) DO UPDATE SET config = excluded.config, updated = excluded.updated""",
            (catalog.model_dump_json(), updated),
        )
    return catalog.public(updated)
