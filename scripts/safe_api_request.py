#!/usr/bin/env python3
"""
Safe API request helper for Predecessor.

特点：
- 零第三方依赖，仅使用 Python 标准库
- 兼容 Windows / PowerShell 输出编码
- 自动读取项目根目录 .env 中的 IAMHC_* 配置
- 三重防护：输入净化、请求体验证、文本模型路由隔离
- 连续 3 次 400 invalid input 自动降级

用法示例：
  python scripts\\safe_api_request.py --prompt-file prompt.txt --show-sanitized --dry-run
  python scripts\\safe_api_request.py --prompt "你好，请帮我生成计划" --api-key "xxx"
"""

from __future__ import annotations

import argparse
import json
import logging
import os
import re
import sys
import urllib.error
import urllib.parse
import urllib.request
import uuid
from pathlib import Path
from typing import Any


DEFAULT_API_URL = "https://api.iamhc.cn/v1/chat/completions"
DEFAULT_MODEL = "qwen-max"
DEFAULT_TIMEOUT = 60
MAX_PROMPT_LENGTH = 20_000
DEFAULT_AUTO_PROMPT = (
    "我现在已充分理解系统架构，请协助我制定详细的集成计划，并分步实现。"
)

UNICODE_BULLETS_PATTERN = r"[\u2022\u25CF\u25A0\u25A3\u25B7\u25BD\u23BF\u23BE\u27A2\u2043\u2219]"
ERROR_PREFIX_PATTERN = r"^(API Error|Error|Invalid|Traceback|Exception|WARNING|⚠️|❌).*?$"
NOISY_SINGLE_LINES = (
    r"invalid tool parameters",
    r"tool error",
    r"request failed",
    r"bad request",
)


if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
if hasattr(sys.stderr, "reconfigure"):
    sys.stderr.reconfigure(encoding="utf-8", errors="replace")


class LocalValidationError(Exception):
    """Raised when the script blocks invalid input locally."""


def setup_logger() -> logging.Logger:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(message)s",
        datefmt="%Y-%m-%d %H:%M:%S",
    )
    return logging.getLogger("safe_api")


logger = setup_logger()


def project_root() -> Path:
    return Path(__file__).resolve().parents[1]


def load_env_file(env_path: Path) -> dict[str, str]:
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


ENV_CACHE = load_env_file(project_root() / ".env")


def env_get(name: str, default: str = "") -> str:
    value = os.environ.get(name)
    if value is not None and value != "":
        return value
    return ENV_CACHE.get(name, default)


def is_valid_url(url: str) -> bool:
    try:
        parsed = urllib.parse.urlparse(url)
    except Exception:
        return False
    return parsed.scheme in {"http", "https"} and bool(parsed.netloc)


def force_utf8_text(text: str) -> str:
    return text.encode("utf-8", errors="ignore").decode("utf-8", errors="ignore").replace(
        "\ufeff", ""
    )


def sanitize_for_api(text: str) -> str:
    """
    尽量去掉会污染纯文本提示词的内容。
    """
    if not isinstance(text, str):
        raise LocalValidationError("prompt 必须是字符串")

    text = force_utf8_text(text)
    text = text.replace("\r\n", "\n").replace("\r", "\n")
    text = re.sub(UNICODE_BULLETS_PATTERN, " ", text)
    text = re.sub(ERROR_PREFIX_PATTERN, "", text, flags=re.MULTILINE | re.IGNORECASE)
    text = re.sub(r"^\s*⎿.*?$", "", text, flags=re.MULTILINE)
    text = re.sub(r"\s*⎿\s*", " ", text)
    text = re.sub(r"^\s*at\s+.+?$", "", text, flags=re.MULTILINE)
    text = re.sub(
        rf"^\s*({'|'.join(NOISY_SINGLE_LINES)})\s*$",
        "",
        text,
        flags=re.MULTILINE | re.IGNORECASE,
    )
    text = re.sub(
        rf"\b(?:{'|'.join(NOISY_SINGLE_LINES)})\b",
        "",
        text,
        flags=re.IGNORECASE,
    )

    punctuation_map = str.maketrans(
        {
            "，": ",",
            "。": ".",
            "：": ":",
            "；": ";",
            "（": "(",
            "）": ")",
            "【": "[",
            "】": "]",
            "“": '"',
            "”": '"',
            "‘": "'",
            "’": "'",
            "！": "!",
            "？": "?",
        }
    )
    text = text.translate(punctuation_map)
    text = "".join(ch for ch in text if ch == "\n" or ch == "\t" or ord(ch) >= 32)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n[ \t]+", "\n", text)
    text = re.sub(r"\n\s*\n\s*\n+", "\n\n", text.strip())

    if not text:
        raise LocalValidationError("净化后 prompt 为空，请检查输入内容")

    if len(text) > MAX_PROMPT_LENGTH:
        text = text[:MAX_PROMPT_LENGTH].rstrip()

    return text


def ensure_text_only_endpoint(api_url: str) -> None:
    if not is_valid_url(api_url):
        raise LocalValidationError(f"API URL 非法: {api_url}")

    lowered = api_url.lower()
    if "vision" in lowered or "image" in lowered or "audio" in lowered:
        raise LocalValidationError("检测到非文本模型路径，请改用 /v1/chat/completions")
    if "/chat/completions" not in lowered:
        raise LocalValidationError("当前脚本仅支持兼容 Chat Completions 的纯文本接口")


def build_payload(prompt: str, model: str) -> dict[str, Any]:
    if not model or not isinstance(model, str):
        raise LocalValidationError("model 不能为空")
    return {
        "model": model.strip(),
        "messages": [{"role": "user", "content": prompt}],
        "temperature": 0.2,
        "stream": False,
    }


def validate_payload(payload: dict[str, Any]) -> None:
    if not isinstance(payload, dict):
        raise LocalValidationError("payload 必须是对象")
    if not payload.get("model"):
        raise LocalValidationError("payload.model 不能为空")
    messages = payload.get("messages")
    if not isinstance(messages, list) or not messages:
        raise LocalValidationError("payload.messages 必须是非空数组")
    first = messages[0]
    if not isinstance(first, dict):
        raise LocalValidationError("payload.messages[0] 必须是对象")
    if first.get("role") != "user":
        raise LocalValidationError("payload.messages[0].role 必须是 user")
    if not isinstance(first.get("content"), str) or not first["content"].strip():
        raise LocalValidationError("payload.messages[0].content 不能为空")
    try:
        json.dumps(payload, ensure_ascii=False)
    except (TypeError, ValueError) as exc:
        raise LocalValidationError(f"payload 无法序列化为 JSON: {exc}") from exc


def build_degraded_result(prompt: str, model: str, request_id: str) -> dict[str, Any]:
    return {
        "degraded": True,
        "request_id": request_id,
        "model": model,
        "message": "连续 3 次触发 400 invalid input，已自动切换到降级模式。",
        "fallback_result": (
            "基础模板代码:\n\n"
            "def main():\n"
            "    prompt = '''"
            + prompt[:300].replace("'''", " ")
            + "'''\n"
            "    print('degraded mode active')\n\n"
            "if __name__ == '__main__':\n"
            "    main()\n"
        ),
    }


def do_http_post(api_url: str, headers: dict[str, str], payload: dict[str, Any], timeout: int) -> tuple[int, str]:
    body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
    request = urllib.request.Request(api_url, data=body, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            charset = response.headers.get_content_charset() or "utf-8"
            return response.getcode(), response.read().decode(charset, errors="replace")
    except urllib.error.HTTPError as exc:
        body_text = exc.read().decode("utf-8", errors="replace")
        return exc.code, body_text


def safe_api_call(
    prompt: str,
    api_key: str,
    api_url: str = DEFAULT_API_URL,
    model: str = DEFAULT_MODEL,
    timeout: int = DEFAULT_TIMEOUT,
) -> dict[str, Any]:
    ensure_text_only_endpoint(api_url)
    if not api_key or not api_key.strip():
        raise LocalValidationError("API Key 不能为空")

    sanitized_prompt = sanitize_for_api(prompt)
    payload = build_payload(sanitized_prompt, model)
    validate_payload(payload)

    request_id = str(uuid.uuid4())
    logger.info(
        "[HCNSEC-TRACE] Request ID: %s, Input length: %s, Model: %s",
        request_id,
        len(sanitized_prompt),
        model,
    )

    headers = {
        "Authorization": f"Bearer {api_key.strip()}",
        "Content-Type": "application/json; charset=utf-8",
        "Accept": "application/json",
        "X-Request-ID": request_id,
        "User-Agent": "predecessor-safe-api-script/1.0",
    }

    last_400_response = ""

    for attempt in range(1, 4):
        status_code, response_text = do_http_post(api_url, headers, payload, timeout)

        if status_code == 400:
            last_400_response = response_text
            logger.warning("[HCNSEC] 第 %s 次触发 400，Request ID: %s", attempt, request_id)

            simplified_prompt = re.sub(r"[^\w\s\u4e00-\u9fff.,!?;:()\-\n]", "", sanitized_prompt)
            simplified_prompt = re.sub(r"\s+", " ", simplified_prompt).strip()
            if simplified_prompt:
                payload = build_payload(simplified_prompt[:8000], model)
                validate_payload(payload)
            continue

        if status_code < 200 or status_code >= 300:
            raise RuntimeError(f"API 调用失败，HTTP {status_code}: {response_text}")

        try:
            parsed = json.loads(response_text)
        except json.JSONDecodeError:
            parsed = response_text

        return {
            "degraded": False,
            "request_id": request_id,
            "status_code": status_code,
            "data": parsed,
        }

    degraded = build_degraded_result(sanitized_prompt, model, request_id)
    degraded["last_400_response"] = last_400_response
    return degraded


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(
        description="三重防护版文本 API 调用脚本，可直接在 Predecessor 项目中运行。"
    )
    parser.add_argument("--prompt", help="直接传入文本提示词")
    parser.add_argument("--prompt-file", help="从文本文件读取提示词，支持 UTF-8/UTF-8 BOM")
    parser.add_argument("--api-key", default=env_get("IAMHC_API_KEY", ""), help="API Key")
    parser.add_argument("--api-url", default=env_get("IAMHC_API_URL", DEFAULT_API_URL), help="接口地址")
    parser.add_argument("--model", default=env_get("IAMHC_MODEL", DEFAULT_MODEL), help="模型名")
    parser.add_argument("--timeout", type=int, default=DEFAULT_TIMEOUT, help="超时秒数")
    parser.add_argument("--show-sanitized", action="store_true", help="显示净化后的 prompt")
    parser.add_argument("--dry-run", action="store_true", help="只做校验和净化，不发送请求")
    return parser.parse_args()


def resolve_input_path(path_text: str) -> Path:
    path = Path(path_text)
    if path.is_absolute():
        return path
    cwd_candidate = Path.cwd() / path
    if cwd_candidate.exists():
        return cwd_candidate
    script_relative = project_root() / path
    return script_relative


def load_prompt(args: argparse.Namespace) -> str:
    if args.prompt:
        return args.prompt
    if args.prompt_file:
        path = resolve_input_path(args.prompt_file)
        try:
            return path.read_text(encoding="utf-8-sig", errors="replace")
        except OSError as exc:
            raise LocalValidationError(f"读取 prompt 文件失败: {exc}") from exc
    return DEFAULT_AUTO_PROMPT


def main() -> int:
    try:
        args = parse_args()
        raw_prompt = load_prompt(args)
        sanitized = sanitize_for_api(raw_prompt)
        ensure_text_only_endpoint(args.api_url)
        payload = build_payload(sanitized, args.model)
        validate_payload(payload)
        effective_dry_run = args.dry_run or not args.api_key

        if args.show_sanitized:
            print("===== Sanitized Prompt =====")
            print(sanitized)
            print("============================")

        if effective_dry_run:
            print(
                json.dumps(
                    {
                        "degraded": False,
                        "dry_run": True,
                        "auto_switched_to_dry_run": not args.dry_run and not args.api_key,
                        "api_url": args.api_url,
                        "model": args.model,
                        "sanitized_prompt": sanitized,
                        "payload": payload,
                    },
                    ensure_ascii=False,
                    indent=2,
                )
            )
            return 0

        result = safe_api_call(
            prompt=raw_prompt,
            api_key=args.api_key,
            api_url=args.api_url,
            model=args.model,
            timeout=args.timeout,
        )
        print(json.dumps(result, ensure_ascii=False, indent=2))
        return 0

    except LocalValidationError as exc:
        print(f"[LOCAL BLOCKED] {exc}", file=sys.stderr)
        return 2
    except Exception as exc:
        print(f"[FAILED] {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
