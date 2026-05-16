#!/usr/bin/env python3
from __future__ import annotations

import argparse
import copy
import http.client
import json
import logging
import os
import re
import sys
import uuid
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import urlparse


DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8083
DEFAULT_UPSTREAM = "https://api.iamhc.cn"
DEFAULT_MODEL = "claude-sonnet-4-6"
DEFAULT_TIMEOUT = 180
DEFAULT_MAX_TEXT = 16_000
DEFAULT_MAX_MESSAGES = 40
DEFAULT_MAX_TOOLS = 32

INVALID_INPUT_RE = re.compile(
    r"(invalid input|input you provided is invalid|invalid_request_error|message_content_error)",
    re.IGNORECASE,
)

CONTROL_RE = re.compile(r"[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]")
SPACE_RE = re.compile(r"[ \t]+")
EMPTY_LINES_RE = re.compile(r"\n\s*\n\s*\n+")
BULLET_RE = re.compile(r"[\u2022\u25CF\u25A0\u25A3\u25B7\u25BD\u23BF\u23BE\u27A2\u2043\u2219]")
TOOL_NAME_RE = re.compile(r"[^a-zA-Z0-9_-]+")


if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")


def project_root() -> Path:
    return Path(__file__).resolve().parents[1]


def load_env_file() -> dict[str, str]:
    env_path = project_root() / ".env"
    values: dict[str, str] = {}
    if not env_path.exists():
        return values

    for raw_line in env_path.read_text(encoding="utf-8", errors="ignore").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        values[key.strip()] = value.strip().strip('"').strip("'")
    return values


ENV_CACHE = load_env_file()


def env_get(name: str, default: str = "") -> str:
    value = os.environ.get(name)
    if value is not None and value != "":
        return value
    return ENV_CACHE.get(name, default)


def load_user_claude_settings() -> dict[str, Any]:
    settings_path = Path.home() / ".claude" / "settings.json"
    if not settings_path.exists():
        return {}

    try:
        data = json.loads(settings_path.read_text(encoding="utf-8", errors="replace"))
    except Exception:
        return {}

    return data if isinstance(data, dict) else {}


USER_CLAUDE_SETTINGS = load_user_claude_settings()
USER_CLAUDE_ENV = USER_CLAUDE_SETTINGS.get("env", {}) if isinstance(USER_CLAUDE_SETTINGS.get("env"), dict) else {}


def user_claude_env_get(name: str, default: str = "") -> str:
    value = USER_CLAUDE_ENV.get(name)
    return value if isinstance(value, str) and value != "" else default


def load_cc_switch_current_provider_env() -> dict[str, str]:
    settings_path = Path.home() / ".cc-switch" / "settings.json"
    db_path = Path.home() / ".cc-switch" / "cc-switch.db"
    if not settings_path.exists() or not db_path.exists():
        return {}

    try:
        settings = json.loads(settings_path.read_text(encoding="utf-8", errors="replace"))
    except Exception:
        return {}

    if not isinstance(settings, dict):
        return {}

    provider_id = settings.get("currentProviderClaude")
    if not isinstance(provider_id, str) or not provider_id.strip():
        return {}

    try:
        import sqlite3

        conn = sqlite3.connect(db_path)
        conn.row_factory = sqlite3.Row
        row = conn.execute("select settings_config from providers where id = ?", (provider_id,)).fetchone()
        conn.close()
    except Exception:
        return {}

    if not row:
        return {}

    raw_settings = row["settings_config"]
    if not isinstance(raw_settings, str) or not raw_settings.strip():
        return {}

    try:
        parsed = json.loads(raw_settings)
    except Exception:
        return {}

    env = parsed.get("env", {}) if isinstance(parsed, dict) else {}
    return env if isinstance(env, dict) else {}


CC_SWITCH_ENV = load_cc_switch_current_provider_env()


def cc_switch_env_get(name: str, default: str = "") -> str:
    value = CC_SWITCH_ENV.get(name)
    return value if isinstance(value, str) and value != "" else default


def bool_env(name: str, default: bool) -> bool:
    raw = env_get(name, "")
    if raw == "":
        return default
    return raw.strip().lower() not in {"0", "false", "no", "off"}


def sanitize_text(value: Any, *, aggressive: bool = False, max_length: int = DEFAULT_MAX_TEXT) -> str:
    if value is None:
        text = ""
    elif isinstance(value, str):
        text = value
    elif isinstance(value, (dict, list)):
        try:
            text = json.dumps(value, ensure_ascii=False)
        except Exception:
            text = str(value)
    else:
        text = str(value)

    text = text.replace("\ufeff", "")
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = BULLET_RE.sub(" ", text)
    text = CONTROL_RE.sub("", text)
    text = SPACE_RE.sub(" ", text)
    text = re.sub(r"\n[ \t]+", "\n", text)
    text = EMPTY_LINES_RE.sub("\n\n", text)
    text = text.strip()

    if aggressive:
        text = re.sub(r"[^\w\s\u4e00-\u9fff.,!?;:()\[\]{}'\"/@#%&*+=<>-]", "", text)
        text = SPACE_RE.sub(" ", text).strip()

    if len(text) > max_length:
        text = text[:max_length].rstrip()

    return text


def normalize_model(raw_model: Any, default_model: str) -> str:
    model = sanitize_text(raw_model, aggressive=True, max_length=128)
    if not model or model.lower() in {"auto", "default", "claude"}:
        return default_model
    return model


def normalize_max_tokens(raw_value: Any) -> int:
    try:
        value = int(raw_value)
    except Exception:
        return 4096
    return max(64, min(value, 8192))


def normalize_temperature(raw_value: Any) -> float | None:
    if raw_value is None:
        return None
    try:
        value = float(raw_value)
    except Exception:
        return None
    return max(0.0, min(value, 1.0))


def sanitize_tool_name(raw_name: Any) -> str:
    name = sanitize_text(raw_name, aggressive=True, max_length=64)
    name = TOOL_NAME_RE.sub("_", name).strip("_")
    return name[:64] or ""


def content_to_text(content: Any, *, aggressive: bool = False) -> str:
    if isinstance(content, str):
        return sanitize_text(content, aggressive=aggressive)

    if isinstance(content, list):
        parts: list[str] = []
        for block in content:
            if isinstance(block, dict):
                block_type = sanitize_text(block.get("type", "text"), aggressive=True, max_length=32)
                if block_type == "text":
                    text = sanitize_text(block.get("text", ""), aggressive=aggressive)
                    if text:
                        parts.append(text)
                elif block_type == "tool_use":
                    name = sanitize_tool_name(block.get("name", "tool"))
                    tool_input = sanitize_text(block.get("input", {}), aggressive=aggressive, max_length=4000)
                    line = f"[tool_use:{name}] {tool_input}".strip()
                    if line:
                        parts.append(line)
                elif block_type == "tool_result":
                    tool_use_id = sanitize_text(block.get("tool_use_id", ""), aggressive=True, max_length=64)
                    tool_content = content_to_text(block.get("content", ""), aggressive=aggressive)
                    line = f"[tool_result:{tool_use_id}] {tool_content}".strip()
                    if line:
                        parts.append(line)
                else:
                    placeholder = sanitize_text(block_type, aggressive=True, max_length=32)
                    if placeholder:
                        parts.append(f"[{placeholder} omitted by safe proxy]")
            else:
                text = sanitize_text(block, aggressive=aggressive)
                if text:
                    parts.append(text)
        return "\n\n".join(part for part in parts if part).strip()

    return sanitize_text(content, aggressive=aggressive)


def sanitize_content_blocks(content: Any) -> list[dict[str, Any]]:
    if isinstance(content, str):
        text = sanitize_text(content)
        return [{"type": "text", "text": text}] if text else []

    if not isinstance(content, list):
        text = sanitize_text(content)
        return [{"type": "text", "text": text}] if text else []

    blocks: list[dict[str, Any]] = []
    for raw_block in content:
        if not isinstance(raw_block, dict):
            text = sanitize_text(raw_block)
            if text:
                blocks.append({"type": "text", "text": text})
            continue

        block_type = sanitize_text(raw_block.get("type", "text"), aggressive=True, max_length=32) or "text"

        if block_type == "text":
            text = sanitize_text(raw_block.get("text", ""))
            if text:
                blocks.append({"type": "text", "text": text})
            continue

        if block_type == "tool_use":
            tool_id = sanitize_text(raw_block.get("id", ""), aggressive=True, max_length=64)
            name = sanitize_tool_name(raw_block.get("name", ""))
            tool_input = raw_block.get("input", {})
            if not isinstance(tool_input, dict):
                try:
                    tool_input = json.loads(tool_input) if isinstance(tool_input, str) else {"value": tool_input}
                except Exception:
                    tool_input = {"value": sanitize_text(tool_input, max_length=4000)}

            if tool_id and name:
                blocks.append(
                    {
                        "type": "tool_use",
                        "id": tool_id,
                        "name": name,
                        "input": tool_input if isinstance(tool_input, dict) else {},
                    }
                )
            continue

        if block_type == "tool_result":
            tool_use_id = sanitize_text(raw_block.get("tool_use_id", ""), aggressive=True, max_length=64)
            if not tool_use_id:
                continue
            tool_text = content_to_text(raw_block.get("content", ""))
            if tool_text:
                blocks.append({"type": "tool_result", "tool_use_id": tool_use_id, "content": tool_text})
            continue

        placeholder = f"[{block_type} omitted by safe proxy]"
        blocks.append({"type": "text", "text": placeholder})

    return blocks


def sanitize_system(value: Any) -> str:
    if isinstance(value, str):
        return sanitize_text(value)

    if isinstance(value, list):
        parts: list[str] = []
        for item in value:
            if isinstance(item, dict):
                text = sanitize_text(item.get("text", item))
            else:
                text = sanitize_text(item)
            if text:
                parts.append(text)
        return "\n\n".join(parts).strip()

    return sanitize_text(value)


def sanitize_tools(value: Any) -> list[dict[str, Any]]:
    if not isinstance(value, list):
        return []

    tools: list[dict[str, Any]] = []
    for item in value[:DEFAULT_MAX_TOOLS]:
        if not isinstance(item, dict):
            continue

        name = sanitize_tool_name(item.get("name", ""))
        if not name:
            continue

        description = sanitize_text(item.get("description", ""), max_length=4000)
        input_schema = item.get("input_schema", {})
        if not isinstance(input_schema, dict):
            input_schema = {"type": "object", "properties": {}}

        tools.append(
            {
                "name": name,
                "description": description or f"Tool {name}",
                "input_schema": input_schema,
            }
        )

    return tools


def sanitize_tool_choice(value: Any, tools: list[dict[str, Any]]) -> dict[str, Any] | None:
    if not tools:
        return None

    if isinstance(value, str):
        lowered = value.strip().lower()
        if lowered in {"auto", "any"}:
            return {"type": "auto"}
        return None

    if not isinstance(value, dict):
        return None

    choice_type = sanitize_text(value.get("type", "auto"), aggressive=True, max_length=32)
    if choice_type not in {"auto", "any", "tool"}:
        return {"type": "auto"}

    if choice_type == "tool":
        name = sanitize_tool_name(value.get("name", ""))
        if any(tool["name"] == name for tool in tools):
            return {"type": "tool", "name": name}
        return {"type": "auto"}

    return {"type": "auto"}


def sanitize_stop_sequences(value: Any) -> list[str] | None:
    if not isinstance(value, list):
        return None
    items = [sanitize_text(item, max_length=200) for item in value]
    items = [item for item in items if item]
    return items[:8] or None


def trim_messages(messages: list[dict[str, Any]], *, max_messages: int = DEFAULT_MAX_MESSAGES) -> list[dict[str, Any]]:
    if len(messages) <= max_messages:
        return messages
    return messages[-max_messages:]


def merge_adjacent_messages(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    merged: list[dict[str, Any]] = []
    for message in messages:
        if not merged or merged[-1]["role"] != message["role"]:
            merged.append(copy.deepcopy(message))
            continue

        previous = merged[-1]
        previous_blocks = previous.get("content", [])
        current_blocks = message.get("content", [])
        if isinstance(previous_blocks, list) and isinstance(current_blocks, list):
            previous["content"] = previous_blocks + current_blocks
        else:
            prev_text = content_to_text(previous_blocks)
            curr_text = content_to_text(current_blocks)
            combined = "\n\n".join(part for part in [prev_text, curr_text] if part).strip()
            previous["content"] = [{"type": "text", "text": combined}] if combined else []
    return merged


def sanitize_structured_messages(raw_messages: Any) -> tuple[list[dict[str, Any]], str]:
    messages = raw_messages if isinstance(raw_messages, list) else []
    cleaned: list[dict[str, Any]] = []
    system_parts: list[str] = []

    for raw_message in messages:
        if not isinstance(raw_message, dict):
            text = sanitize_text(raw_message)
            if text:
                cleaned.append({"role": "user", "content": [{"type": "text", "text": text}]})
            continue

        role = sanitize_text(raw_message.get("role", "user"), aggressive=True, max_length=16).lower() or "user"
        if role not in {"user", "assistant", "system"}:
            role = "user"

        if role == "system":
            text = content_to_text(raw_message.get("content", ""))
            if text:
                system_parts.append(text)
            continue

        blocks = sanitize_content_blocks(raw_message.get("content", ""))
        if not blocks:
            continue

        cleaned.append({"role": role, "content": blocks})

    cleaned = merge_adjacent_messages(trim_messages(cleaned))
    system = "\n\n".join(part for part in system_parts if part).strip()
    return cleaned, system


def sanitize_text_only_messages(raw_messages: Any) -> tuple[list[dict[str, Any]], str]:
    messages = raw_messages if isinstance(raw_messages, list) else []
    cleaned: list[dict[str, Any]] = []
    system_parts: list[str] = []

    for raw_message in messages:
        if not isinstance(raw_message, dict):
            text = sanitize_text(raw_message, aggressive=True)
            if text:
                cleaned.append({"role": "user", "content": text})
            continue

        role = sanitize_text(raw_message.get("role", "user"), aggressive=True, max_length=16).lower() or "user"
        if role not in {"user", "assistant", "system"}:
            role = "user"

        text = content_to_text(raw_message.get("content", ""), aggressive=True)
        if not text:
            continue

        if role == "system":
            system_parts.append(text)
            continue

        cleaned.append({"role": role, "content": text})

    compact = merge_text_messages(trim_messages(cleaned, max_messages=24))
    system = "\n\n".join(part for part in system_parts if part).strip()
    return compact, system


def merge_text_messages(messages: list[dict[str, Any]]) -> list[dict[str, Any]]:
    merged: list[dict[str, Any]] = []
    for message in messages:
        role = message["role"]
        content = sanitize_text(message.get("content", ""), aggressive=True)
        if not content:
            continue
        if merged and merged[-1]["role"] == role:
            merged[-1]["content"] = f"{merged[-1]['content']}\n\n{content}".strip()
        else:
            merged.append({"role": role, "content": content})
    return merged


def build_single_turn_prompt(raw_payload: dict[str, Any], default_model: str) -> dict[str, Any]:
    text_messages, system = sanitize_text_only_messages(raw_payload.get("messages", []))
    chunks: list[str] = []
    if system:
        chunks.append(f"System instructions:\n{system}")

    if text_messages:
        conversation = "\n\n".join(
            f"{message['role'].upper()}:\n{sanitize_text(message['content'], aggressive=True)}"
            for message in text_messages[-16:]
        )
        chunks.append(f"Conversation history:\n{conversation}")

    if not chunks:
        chunks.append("User request:\nPlease continue with the task.")

    prompt = sanitize_text("\n\n".join(chunks), aggressive=True, max_length=12_000)
    return {
        "model": normalize_model(raw_payload.get("model"), default_model),
        "max_tokens": min(normalize_max_tokens(raw_payload.get("max_tokens")), 4096),
        "messages": [{"role": "user", "content": prompt or "Please continue with the task."}],
        "stream": bool(raw_payload.get("stream", False)),
    }


def build_structured_payload(raw_payload: dict[str, Any], default_model: str) -> dict[str, Any]:
    messages, embedded_system = sanitize_structured_messages(raw_payload.get("messages", []))
    system_parts = [sanitize_system(raw_payload.get("system", "")), embedded_system]
    system = "\n\n".join(part for part in system_parts if part).strip()
    tools = sanitize_tools(raw_payload.get("tools"))
    payload: dict[str, Any] = {
        "model": normalize_model(raw_payload.get("model"), default_model),
        "max_tokens": normalize_max_tokens(raw_payload.get("max_tokens")),
        "messages": messages or [{"role": "user", "content": [{"type": "text", "text": "Please continue."}]}],
        "stream": bool(raw_payload.get("stream", False)),
    }

    if system:
        payload["system"] = system

    temperature = normalize_temperature(raw_payload.get("temperature"))
    if temperature is not None:
        payload["temperature"] = temperature

    stop_sequences = sanitize_stop_sequences(raw_payload.get("stop_sequences"))
    if stop_sequences:
        payload["stop_sequences"] = stop_sequences

    if tools:
        payload["tools"] = tools
        tool_choice = sanitize_tool_choice(raw_payload.get("tool_choice"), tools)
        if tool_choice:
            payload["tool_choice"] = tool_choice

    return payload


def build_text_only_payload(raw_payload: dict[str, Any], default_model: str) -> dict[str, Any]:
    messages, embedded_system = sanitize_text_only_messages(raw_payload.get("messages", []))
    system_parts = [sanitize_system(raw_payload.get("system", "")), embedded_system]
    system = "\n\n".join(part for part in system_parts if part).strip()
    payload: dict[str, Any] = {
        "model": normalize_model(raw_payload.get("model"), default_model),
        "max_tokens": min(normalize_max_tokens(raw_payload.get("max_tokens")), 4096),
        "messages": messages or [{"role": "user", "content": "Please continue."}],
        "stream": bool(raw_payload.get("stream", False)),
    }

    if system:
        payload["system"] = system

    temperature = normalize_temperature(raw_payload.get("temperature"))
    if temperature is not None:
        payload["temperature"] = temperature

    stop_sequences = sanitize_stop_sequences(raw_payload.get("stop_sequences"))
    if stop_sequences:
        payload["stop_sequences"] = stop_sequences

    return payload


def build_retry_payloads(raw_payload: dict[str, Any], default_model: str) -> list[tuple[str, dict[str, Any]]]:
    return [
        ("structured", build_structured_payload(raw_payload, default_model)),
        ("text_only", build_text_only_payload(raw_payload, default_model)),
        ("single_turn", build_single_turn_prompt(raw_payload, default_model)),
    ]


def is_invalid_input_response(status: int, body: str) -> bool:
    return status == 400 and bool(INVALID_INPUT_RE.search(body))


@dataclass
class GuardConfig:
    host: str
    port: int
    upstream: str
    api_key: str
    default_model: str
    timeout: int
    local_fallback: bool

    @property
    def upstream_root(self) -> str:
        parsed = urlparse(self.upstream)
        path = parsed.path.rstrip("/")
        for suffix in ("/v1/messages", "/v1/models"):
            if path.endswith(suffix):
                path = path[: -len(suffix)]
        return parsed._replace(path=path, params="", query="", fragment="").geturl()


class UpstreamClient:
    def __init__(self, config: GuardConfig):
        self.config = config

    def _make_connection(self) -> tuple[http.client.HTTPConnection, str]:
        parsed = urlparse(self.config.upstream_root)
        scheme = parsed.scheme or "https"
        host = parsed.hostname or "127.0.0.1"
        port = parsed.port
        if scheme == "https":
            conn = http.client.HTTPSConnection(host, port=port, timeout=self.config.timeout)
        else:
            conn = http.client.HTTPConnection(host, port=port, timeout=self.config.timeout)
        base_path = parsed.path.rstrip("/")
        return conn, base_path

    def _request(
        self,
        method: str,
        route: str,
        *,
        body: bytes | None = None,
        content_type: str = "application/json; charset=utf-8",
    ) -> http.client.HTTPResponse:
        conn, base_path = self._make_connection()
        path = f"{base_path}{route}" if base_path else route
        headers = {
            "x-api-key": self.config.api_key,
            "anthropic-version": "2023-06-01",
            "accept": "application/json",
            "accept-encoding": "identity",
            "user-agent": "predecessor-safe-claude-guard/1.0",
        }
        if body is not None:
            headers["content-type"] = content_type
            headers["content-length"] = str(len(body))

        conn.request(method, path, body=body, headers=headers)
        response = conn.getresponse()
        response._guard_conn = conn  # type: ignore[attr-defined]
        return response

    def post_messages(self, payload: dict[str, Any]) -> http.client.HTTPResponse:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        return self._request("POST", "/v1/messages", body=body)

    def get_models(self) -> http.client.HTTPResponse:
        return self._request("GET", "/v1/models")


def close_response(response: http.client.HTTPResponse) -> None:
    try:
        response.close()
    finally:
        conn = getattr(response, "_guard_conn", None)
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass


class ClaudeGuardHandler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    server_version = "PredecessorClaudeGuard/1.0"

    @property
    def guard_config(self) -> GuardConfig:
        return self.server.guard_config  # type: ignore[attr-defined]

    @property
    def upstream(self) -> UpstreamClient:
        return self.server.upstream_client  # type: ignore[attr-defined]

    @property
    def logger(self) -> logging.Logger:
        return self.server.guard_logger  # type: ignore[attr-defined]

    def log_message(self, format: str, *args: Any) -> None:
        self.logger.info("%s - %s", self.address_string(), format % args)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._send_cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:
        if self.path in {"/", "/health"}:
            payload = {
                "ok": True,
                "service": "claude-code-guard",
                "listen": f"http://{self.guard_config.host}:{self.guard_config.port}",
                "upstream": self.guard_config.upstream_root,
                "defaultModel": self.guard_config.default_model,
                "localFallback": self.guard_config.local_fallback,
            }
            self._send_json(200, payload)
            return

        if self.path == "/v1/models":
            self._handle_models()
            return

        self._send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:
        if self.path != "/v1/messages":
            self._send_json(404, {"error": "Not found"})
            return
        self._handle_messages()

    def _send_cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Headers", "*")
        self.send_header("Access-Control-Allow-Methods", "GET,POST,OPTIONS")

    def _send_json(self, status: int, payload: Any) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _read_json_body(self) -> tuple[dict[str, Any] | None, str | None]:
        content_length = int(self.headers.get("Content-Length", "0") or "0")
        raw = self.rfile.read(content_length) if content_length > 0 else b""
        if not raw:
            return {}, None
        try:
            data = json.loads(raw.decode("utf-8", errors="replace"))
        except json.JSONDecodeError as exc:
            return None, f"Invalid JSON body: {exc}"
        if not isinstance(data, dict):
            return None, "Top-level payload must be a JSON object."
        return data, None

    def _handle_models(self) -> None:
        try:
            response = self.upstream.get_models()
            status = response.status
            body = response.read()
            content_type = response.getheader("content-type", "application/json; charset=utf-8")
            close_response(response)

            self.send_response(status)
            self._send_cors_headers()
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        except Exception as exc:
            self.logger.warning("Model list fallback triggered: %s", exc)

        fallback = {
            "data": [
                {
                    "id": self.guard_config.default_model,
                    "type": "model",
                    "display_name": self.guard_config.default_model,
                }
            ],
            "has_more": False,
        }
        self._send_json(200, fallback)

    def _handle_messages(self) -> None:
        request_id = str(uuid.uuid4())
        raw_payload, error = self._read_json_body()
        if error:
            self.logger.warning("[%s] Local JSON parse error: %s", request_id, error)
            if self.guard_config.local_fallback:
                self._send_local_fallback(request_id, raw_input_error=error, stream=False)
            else:
                self._send_json(400, {"error": error})
            return

        assert raw_payload is not None
        wants_stream = bool(raw_payload.get("stream", False))
        retry_payloads = build_retry_payloads(raw_payload, self.guard_config.default_model)

        for strategy_name, payload in retry_payloads:
            try:
                response = self.upstream.post_messages(payload)
                status = response.status

                if status < 400:
                    self.logger.info(
                        "[%s] Upstream success via strategy=%s stream=%s",
                        request_id,
                        strategy_name,
                        wants_stream,
                    )
                    self._relay_success(response, stream=wants_stream)
                    return

                error_body = response.read().decode("utf-8", errors="replace")
                close_response(response)
                self.logger.warning(
                    "[%s] Upstream error via strategy=%s status=%s body=%s",
                    request_id,
                    strategy_name,
                    status,
                    error_body[:400],
                )

                if is_invalid_input_response(status, error_body):
                    continue

                self._relay_upstream_error(status, error_body)
                return
            except Exception as exc:
                self.logger.exception("[%s] Proxy request failed on strategy=%s", request_id, strategy_name)
                self._relay_upstream_error(502, f"Safe proxy upstream request failed: {exc}")
                return

        if self.guard_config.local_fallback:
            self.logger.warning("[%s] All invalid-input retries exhausted. Returning local fallback.", request_id)
            self._send_local_fallback(request_id, stream=wants_stream)
            return

        self._send_json(400, {"error": "Upstream kept returning invalid input after all safe-proxy retries."})

    def _relay_success(self, response: http.client.HTTPResponse, *, stream: bool) -> None:
        try:
            if stream:
                self.send_response(200)
                self._send_cors_headers()
                self.send_header("Content-Type", "text/event-stream; charset=utf-8")
                self.send_header("Cache-Control", "no-cache, no-transform")
                self.send_header("Connection", "keep-alive")
                self.end_headers()
                while True:
                    chunk = response.read(4096)
                    if not chunk:
                        break
                    self.wfile.write(chunk)
                    self.wfile.flush()
                return

            body = response.read()
            content_type = response.getheader("content-type", "application/json; charset=utf-8")
            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
        finally:
            close_response(response)

    def _relay_upstream_error(self, status: int, message: str) -> None:
        payload = {"error": message}
        self._send_json(status, payload)

    def _send_local_fallback(self, request_id: str, *, raw_input_error: str | None = None, stream: bool) -> None:
        fallback_text = (
            "Safe Claude Guard intercepted a persistent invalid-input request and returned a local fallback "
            "message instead of surfacing API Error 400. Check upstream model name, API key, or unsupported "
            "tool/beta payloads if you want full remote execution restored."
        )
        if raw_input_error:
            fallback_text = f"{fallback_text}\n\nLocal parser detail: {sanitize_text(raw_input_error, aggressive=True, max_length=300)}"

        if stream:
            self.send_response(200)
            self._send_cors_headers()
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-cache, no-transform")
            self.send_header("Connection", "keep-alive")
            self.end_headers()

            message = {
                "id": f"msg_guard_{request_id.replace('-', '')[:24]}",
                "type": "message",
                "role": "assistant",
                "model": self.guard_config.default_model,
                "content": [],
                "stop_reason": None,
                "stop_sequence": None,
                "usage": {"input_tokens": 0, "output_tokens": 0},
            }
            events = [
                {"type": "message_start", "message": message},
                {"type": "content_block_start", "index": 0, "content_block": {"type": "text", "text": ""}},
                {"type": "content_block_delta", "index": 0, "delta": {"type": "text_delta", "text": fallback_text}},
                {"type": "content_block_stop", "index": 0},
                {
                    "type": "message_delta",
                    "delta": {"stop_reason": "end_turn", "stop_sequence": None},
                    "usage": {"output_tokens": 0},
                },
                {"type": "message_stop"},
            ]
            for event in events:
                frame = f"event: {event['type']}\ndata: {json.dumps(event, ensure_ascii=False)}\n\n".encode("utf-8")
                self.wfile.write(frame)
                self.wfile.flush()
            return

        payload = {
            "id": f"msg_guard_{request_id.replace('-', '')[:24]}",
            "type": "message",
            "role": "assistant",
            "model": self.guard_config.default_model,
            "content": [{"type": "text", "text": fallback_text}],
            "stop_reason": "end_turn",
            "stop_sequence": None,
            "usage": {"input_tokens": 0, "output_tokens": 0},
        }
        self._send_json(200, payload)


def build_config_from_args(args: argparse.Namespace) -> GuardConfig:
    upstream = (
        args.upstream
        or env_get("SAFE_CLAUDE_UPSTREAM")
        or cc_switch_env_get("SAFE_CLAUDE_UPSTREAM")
        or user_claude_env_get("SAFE_CLAUDE_UPSTREAM")
        or cc_switch_env_get("ANTHROPIC_BASE_URL")
        or env_get("ANTHROPIC_BASE_URL")
        or cc_switch_env_get("ANTHROPIC_BASE_URL")
        or user_claude_env_get("ANTHROPIC_BASE_URL")
        or DEFAULT_UPSTREAM
    )
    api_key = (
        args.api_key
        or env_get("SAFE_CLAUDE_API_KEY")
        or cc_switch_env_get("SAFE_CLAUDE_API_KEY")
        or user_claude_env_get("SAFE_CLAUDE_API_KEY")
        or cc_switch_env_get("ANTHROPIC_API_KEY")
        or cc_switch_env_get("ANTHROPIC_AUTH_TOKEN")
        or env_get("ANTHROPIC_API_KEY")
        or cc_switch_env_get("ANTHROPIC_API_KEY")
        or user_claude_env_get("ANTHROPIC_API_KEY")
        or env_get("ANTHROPIC_AUTH_TOKEN")
        or cc_switch_env_get("ANTHROPIC_AUTH_TOKEN")
        or user_claude_env_get("ANTHROPIC_AUTH_TOKEN")
        or env_get("API_KEY")
        or cc_switch_env_get("API_KEY")
        or user_claude_env_get("API_KEY")
    )
    default_model = (
        args.model
        or env_get("SAFE_CLAUDE_MODEL")
        or cc_switch_env_get("SAFE_CLAUDE_MODEL")
        or user_claude_env_get("SAFE_CLAUDE_MODEL")
        or cc_switch_env_get("ANTHROPIC_MODEL")
        or env_get("ANTHROPIC_MODEL")
        or cc_switch_env_get("ANTHROPIC_MODEL")
        or user_claude_env_get("ANTHROPIC_MODEL")
        or DEFAULT_MODEL
    )
    host = args.host or env_get("SAFE_CLAUDE_HOST", DEFAULT_HOST)
    port = int(args.port or env_get("SAFE_CLAUDE_PORT", str(DEFAULT_PORT)))
    timeout = int(args.timeout or env_get("SAFE_CLAUDE_TIMEOUT", str(DEFAULT_TIMEOUT)))
    local_fallback = bool_env("SAFE_CLAUDE_LOCAL_FALLBACK", True)

    return GuardConfig(
        host=host,
        port=port,
        upstream=upstream,
        api_key=api_key,
        default_model=default_model,
        timeout=timeout,
        local_fallback=local_fallback,
    )


def make_logger(level: str) -> logging.Logger:
    logging.basicConfig(
        level=getattr(logging, level.upper(), logging.INFO),
        format="%(asctime)s [%(levelname)s] %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )
    return logging.getLogger("claude-guard")


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="Local Claude Code safe proxy that sanitizes Anthropic /v1/messages payloads and avoids invalid-input 400s."
    )
    parser.add_argument("--host", default="")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--upstream", default="")
    parser.add_argument("--api-key", default="")
    parser.add_argument("--model", default="")
    parser.add_argument("--timeout", type=int, default=0)
    parser.add_argument("--log-level", default=env_get("SAFE_CLAUDE_LOG_LEVEL", "INFO"))
    parser.add_argument("--self-test", action="store_true")
    return parser.parse_args()


def run_self_test(default_model: str) -> int:
    malformed = {
        "model": "auto",
        "max_tokens": "0",
        "system": [{"type": "text", "text": " Keep answers short. "}],
        "messages": [
            {"role": "system", "content": "You are helpful."},
            {"role": "user", "content": [{"type": "text", "text": "Hello"}, {"type": "image", "source": "..."}, None]},
            {
                "role": "assistant",
                "content": [{"type": "tool_use", "id": "tool-1", "name": "search web", "input": "weather"}],
            },
            {"role": "user", "content": [{"type": "tool_result", "tool_use_id": "tool-1", "content": {"ok": True}}]},
            {"role": "weird", "content": "\x00bad role and control chars"},
        ],
        "tools": [{"name": "search web", "description": "Search", "input_schema": "bad"}],
        "tool_choice": {"type": "tool", "name": "search web"},
        "stream": True,
    }

    retry_payloads = build_retry_payloads(malformed, default_model)
    print("Self-test payload strategies:")
    for name, payload in retry_payloads:
        print(f"\n--- {name} ---")
        print(json.dumps(payload, ensure_ascii=False, indent=2))
    return 0


def main() -> int:
    args = parse_args()
    logger = make_logger(args.log_level)
    config = build_config_from_args(args)

    if args.self_test:
        return run_self_test(config.default_model)

    if not config.api_key:
        logger.error("No upstream API key detected. Set SAFE_CLAUDE_API_KEY or ANTHROPIC_API_KEY.")
        return 2

    server = ThreadingHTTPServer((config.host, config.port), ClaudeGuardHandler)
    server.guard_config = config  # type: ignore[attr-defined]
    server.upstream_client = UpstreamClient(config)  # type: ignore[attr-defined]
    server.guard_logger = logger  # type: ignore[attr-defined]

    logger.info("Claude guard listening on http://%s:%s", config.host, config.port)
    logger.info("Upstream root: %s", config.upstream_root)
    logger.info("Default model: %s", config.default_model)
    logger.info("Local fallback on invalid input: %s", config.local_fallback)
    logger.info("Point Claude Code to http://%s:%s", config.host, config.port)

    try:
        server.serve_forever()
    except KeyboardInterrupt:
        logger.info("Shutting down Claude guard.")
    finally:
        server.server_close()

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
