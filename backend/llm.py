"""OpenRouter client: text LLM + separate multimodal VLM."""

from __future__ import annotations

import base64
import json
import re
from typing import Any, Optional, Union

from openai import OpenAI

from backend.config import Settings, get_settings


def _openrouter_auth_hint(exc: BaseException) -> Optional[str]:
    """Turn OpenRouter 401s into an actionable message (invalid/revoked key)."""
    text = str(exc)
    lowered = text.lower()
    if "401" not in text and "unauthorized" not in lowered and "user not found" not in lowered:
        return None
    if "user not found" in lowered or "401" in text or "invalid api key" in lowered:
        return (
            "OpenRouter rejected the API key (401). "
            "Python loads .env then overrides with non-empty values from .env.local — "
            "check OPENROUTER_API_KEY in both files (they often diverge). "
            "If you saved a key in the account menu (BYOK), that key is used instead "
            "of the server key: clear or re-save it. "
            "Create a fresh key at https://openrouter.ai/keys"
        )
    return None


class OpenRouterClient:
    """Thin OpenAI-compatible wrapper pointed at OpenRouter."""

    def __init__(self, settings: Optional[Settings] = None) -> None:
        self.settings = settings or get_settings()
        if not self.settings.openrouter_api_key:
            raise ValueError(
                "No LLM API key. Add your own key in Settings → Providers, "
                "or set OPENROUTER_API_KEY on the server."
            )
        self.client = OpenAI(
            api_key=self.settings.openrouter_api_key,
            base_url=self.settings.openrouter_base_url,
            default_headers={
                "HTTP-Referer": self.settings.openrouter_site_url,
                "X-Title": self.settings.openrouter_app_name,
                **(
                    {
                        "anthropic-version": "2023-06-01",
                        "x-api-key": self.settings.openrouter_api_key,
                    }
                    if "anthropic.com" in (self.settings.openrouter_base_url or "")
                    else {}
                ),
            },
        )
        self.model = self.settings.openrouter_model
        self.manim_model = self.settings.openrouter_model_manim
        self.vlm_model = self.settings.openrouter_vlm_model
        self.image_model = self.settings.openrouter_image_model
        self.video_model = self.settings.openrouter_video_model
        self.usage_log: list[dict[str, Any]] = []

    def _track_usage(self, response: Any, *, model: str, kind: str) -> None:
        usage = getattr(response, "usage", None)
        if not usage:
            return
        tokens_in = int(getattr(usage, "prompt_tokens", 0) or 0)
        tokens_out = int(getattr(usage, "completion_tokens", 0) or 0)
        if tokens_in <= 0 and tokens_out <= 0:
            return
        self.usage_log.append(
            {
                "kind": kind,
                "model": model,
                "tokens_in": tokens_in,
                "tokens_out": tokens_out,
            }
        )

    def drain_usage_log(self) -> list[dict[str, Any]]:
        entries = list(self.usage_log)
        self.usage_log.clear()
        return entries

    def chat(
        self,
        *,
        system: str,
        user: Union[str, list[dict[str, Any]]],
        temperature: float = 0.4,
        max_tokens: int = 4096,
        json_mode: bool = False,
        model: Optional[str] = None,
        cache_system: bool = False,
    ) -> str:
        resolved_model = model or self.model
        # Most providers cache a repeated prefix by themselves; Claude has to be asked.
        mark = cache_system and "openrouter.ai" in (self.settings.openrouter_base_url or "") and resolved_model.startswith("anthropic/")
        messages: list[dict[str, Any]] = [
            {
                "role": "system",
                "content": [{"type": "text", "text": system, "cache_control": {"type": "ephemeral"}}] if mark else system,
            },
            {"role": "user", "content": user},
        ]
        kwargs: dict[str, Any] = {
            "model": resolved_model,
            "messages": messages,
            "temperature": temperature,
            "max_tokens": max_tokens,
        }
        if json_mode:
            kwargs["response_format"] = {"type": "json_object"}

        try:
            response = self.client.chat.completions.create(**kwargs)
        except Exception as exc:  # noqa: BLE001
            hint = _openrouter_auth_hint(exc)
            if hint:
                raise ValueError(hint) from exc
            raise
        if resolved_model == self.vlm_model:
            kind = "vlm"
        elif resolved_model == self.manim_model:
            kind = "manim"
        else:
            kind = "llm"
        self._track_usage(response, model=resolved_model, kind=kind)
        content = response.choices[0].message.content or ""
        return content.strip()

    def chat_json(
        self,
        *,
        system: str,
        user: Union[str, list[dict[str, Any]]],
        temperature: float = 0.3,
        max_tokens: int = 4096,
        model: Optional[str] = None,
        cache_system: bool = False,
    ) -> dict[str, Any]:
        raw = self.chat(
            system=system,
            user=user,
            temperature=temperature,
            max_tokens=max_tokens,
            json_mode=True,
            model=model,
            cache_system=cache_system,
        )
        return parse_json_object(raw)

    def chat_with_image(
        self,
        *,
        system: str,
        prompt: str,
        image_bytes: Union[bytes, list[bytes]],
        mime_type: str = "image/png",
        temperature: float = 0.2,
        max_tokens: int = 2048,
        json_mode: bool = True,
    ) -> Union[dict[str, Any], str]:
        """Image review always uses OPENROUTER_VLM_MODEL (multimodal)."""
        blobs = image_bytes if isinstance(image_bytes, list) else [image_bytes]
        user_content: list[dict[str, Any]] = [
            {"type": "text", "text": prompt},
        ]
        for blob in blobs:
            if not blob:
                continue
            b64 = base64.b64encode(blob).decode("utf-8")
            user_content.append(
                {
                    "type": "image_url",
                    "image_url": {"url": f"data:{mime_type};base64,{b64}"},
                }
            )
        if json_mode:
            return self.chat_json(
                system=system,
                user=user_content,
                temperature=temperature,
                max_tokens=max_tokens,
                model=self.vlm_model,
            )
        return self.chat(
            system=system,
            user=user_content,
            temperature=temperature,
            max_tokens=max_tokens,
            model=self.vlm_model,
        )

    def _openrouter_headers(self) -> dict[str, str]:
        return {
            "Authorization": f"Bearer {self.settings.openrouter_api_key}",
            "Content-Type": "application/json",
            "HTTP-Referer": self.settings.openrouter_site_url,
            "X-Title": self.settings.openrouter_app_name,
        }

    def generate_image(
        self,
        prompt: str,
        *,
        aspect_ratio: str = "16:9",
        output_format: str = "png",
        reference_png: Optional[bytes] = None,
        timeout: float = 90.0,
    ) -> bytes:
        """POST /api/v1/images — returns PNG/JPEG bytes."""
        import httpx

        payload: dict[str, Any] = {
            "model": self.image_model,
            "prompt": prompt,
            "aspect_ratio": aspect_ratio,
            "output_format": output_format,
        }
        if reference_png:
            b64 = base64.b64encode(reference_png).decode("utf-8")
            payload["input_references"] = [
                {
                    "type": "image_url",
                    "image_url": {"url": f"data:image/png;base64,{b64}"},
                }
            ]
        url = f"{self.settings.openrouter_base_url.rstrip('/')}/images"
        with httpx.Client(timeout=timeout) as http:
            response = http.post(url, headers=self._openrouter_headers(), json=payload)
        if response.status_code >= 400:
            raise ValueError(
                f"Image generation failed HTTP {response.status_code}: "
                f"{response.text[:800]}"
            )
        data = response.json()
        usage = data.get("usage") if isinstance(data, dict) else None
        if isinstance(usage, dict):
            self.usage_log.append(
                {
                    "kind": "image",
                    "model": self.image_model,
                    "tokens_in": int(usage.get("prompt_tokens") or 0),
                    "tokens_out": int(usage.get("completion_tokens") or 0),
                }
            )
        items = data.get("data") if isinstance(data, dict) else None
        if not isinstance(items, list) or not items:
            raise ValueError("Image generation returned no images")
        first = items[0] if isinstance(items[0], dict) else {}
        b64_json = first.get("b64_json") or first.get("b64")
        if not b64_json:
            raise ValueError("Image generation response missing b64_json")
        return base64.b64decode(b64_json)

    def generate_video_clip(
        self,
        prompt: str,
        *,
        duration: int = 4,
        resolution: str = "720p",
        aspect_ratio: str = "16:9",
        first_frame_png: Optional[bytes] = None,
        timeout: float = 420.0,
        poll_seconds: float = 12.0,
    ) -> bytes:
        """POST /api/v1/videos, poll until complete, return MP4 bytes."""
        import time

        import httpx

        model = (self.video_model or "").strip()
        if not model:
            raise ValueError("OPENROUTER_VIDEO_MODEL is not set")
        payload: dict[str, Any] = {
            "model": model,
            "prompt": prompt,
            "duration": int(duration),
            "resolution": resolution,
            "aspect_ratio": aspect_ratio,
            "generate_audio": False,
        }
        if first_frame_png:
            b64 = base64.b64encode(first_frame_png).decode("utf-8")
            payload["frame_images"] = [
                {
                    "type": "image_url",
                    "image_url": {"url": f"data:image/png;base64,{b64}"},
                    "frame_type": "first_frame",
                }
            ]
        base = self.settings.openrouter_base_url.rstrip("/")
        headers = self._openrouter_headers()
        with httpx.Client(timeout=60.0) as http:
            submitted = http.post(f"{base}/videos", headers=headers, json=payload)
        if submitted.status_code >= 400:
            raise ValueError(
                f"Video generation failed HTTP {submitted.status_code}: "
                f"{submitted.text[:800]}"
            )
        body = submitted.json()
        job_id = str(body.get("id") or "")
        polling_url = str(body.get("polling_url") or f"{base}/videos/{job_id}")
        if not job_id:
            raise ValueError("Video generation did not return a job id")
        deadline = time.time() + timeout
        status_body: dict[str, Any] = body
        with httpx.Client(timeout=60.0) as http:
            while time.time() < deadline:
                status = str(status_body.get("status") or "pending")
                if status == "completed":
                    urls = status_body.get("unsigned_urls") or []
                    content_url = (
                        urls[0]
                        if isinstance(urls, list) and urls
                        else f"{base}/videos/{job_id}/content?index=0"
                    )
                    clip = http.get(str(content_url), headers=headers)
                    if clip.status_code >= 400:
                        raise ValueError(
                            f"Video download failed HTTP {clip.status_code}"
                        )
                    usage = status_body.get("usage")
                    if isinstance(usage, dict):
                        self.usage_log.append(
                            {
                                "kind": "video",
                                "model": model,
                                "tokens_in": 0,
                                "tokens_out": 0,
                            }
                        )
                    return clip.content
                if status in {"failed", "cancelled", "expired"}:
                    raise ValueError(
                        f"Video generation {status}: "
                        f"{status_body.get('error') or 'unknown error'}"
                    )
                time.sleep(poll_seconds)
                polled = http.get(polling_url, headers=headers)
                if polled.status_code >= 400:
                    raise ValueError(
                        f"Video poll failed HTTP {polled.status_code}: "
                        f"{polled.text[:400]}"
                    )
                status_body = polled.json()
        raise ValueError("Video generation timed out")


def repair_llm_json(text: str) -> str:
    """
    Repair common LLM JSON mistakes — especially unescaped LaTeX
    backslashes like \\frac, \\theta, \\left that cause Invalid \\escape.
    """
    # Drop trailing commas before } or ]
    text = re.sub(r",(\s*[}\]])", r"\1", text)

    out: list[str] = []
    i = 0
    n = len(text)
    in_string = False

    while i < n:
        ch = text[i]

        if not in_string:
            if ch == '"':
                in_string = True
            out.append(ch)
            i += 1
            continue

        # Inside a JSON string
        if ch == '"':
            in_string = False
            out.append(ch)
            i += 1
            continue

        if ch == "\n":
            out.append("\\n")
            i += 1
            continue

        if ch == "\r":
            out.append("\\r")
            i += 1
            continue

        if ch == "\t":
            out.append("\\t")
            i += 1
            continue

        if ch != "\\":
            out.append(ch)
            i += 1
            continue

        # Backslash sequence
        if i + 1 >= n:
            out.append("\\\\")
            i += 1
            continue

        nxt = text[i + 1]

        # Valid unicode escape
        if nxt == "u" and i + 5 < n and all(
            c in "0123456789abcdefABCDEF" for c in text[i + 2 : i + 6]
        ):
            out.append(text[i : i + 6])
            i += 6
            continue

        # Already-escaped backslash or quote or slash
        if nxt in '"\\/':
            out.append(ch)
            out.append(nxt)
            i += 2
            continue

        # \b \f \n \r \t — valid JSON escapes, but models often mean literal text
        # (e.g. identifiers like C_t written as C\t after a bad escape, or LaTeX
        # \theta / \frac). Prefer escaping the backslash whenever the following
        # chars look like a word/identifier rather than a real control char.
        if nxt in "bfnrt":
            # Real JSON control escapes are almost never followed by alnum/_ .
            if i + 2 < n and (text[i + 2].isalnum() or text[i + 2] in "_("):
                out.append("\\\\")
                out.append(nxt)
                i += 2
                continue
            # Lone \t / \n mid-sentence before punctuation → treat as literal.
            if i + 2 < n and text[i + 2] in "')]},.":
                out.append("\\\\")
                out.append(nxt)
                i += 2
                continue
            out.append(ch)
            out.append(nxt)
            i += 2
            continue

        # Invalid escape (e.g. \l in \left, \s in \sum) → escape the backslash
        out.append("\\\\")
        i += 1

    return "".join(out)


def extract_first_json_object(text: str) -> Optional[str]:
    """Return the first balanced `{...}` slice, respecting JSON string escapes."""
    start = text.find("{")
    if start < 0:
        return None

    depth = 0
    in_string = False
    escape = False
    for i in range(start, len(text)):
        ch = text[i]
        if in_string:
            if escape:
                escape = False
            elif ch == "\\":
                escape = True
            elif ch == '"':
                in_string = False
            continue

        if ch == '"':
            in_string = True
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return text[start : i + 1]
    return None


def salvage_truncated_json(text: str) -> Optional[str]:
    """
    Close JSON cut off mid-response (unterminated strings / missing ] }).

    Common with VLMs that hit max_tokens while writing revision_instructions.
    """
    start = text.find("{")
    if start < 0:
        return None

    s = repair_llm_json(text[start:])
    # Drop a dangling backslash at EOF (incomplete escape).
    if s.endswith("\\") and not s.endswith("\\\\"):
        s = s[:-1]

    in_string = False
    escape = False
    stack: list[str] = []

    for ch in s:
        if in_string:
            if escape:
                escape = False
            elif ch == "\\":
                escape = True
            elif ch == '"':
                in_string = False
            continue
        if ch == '"':
            in_string = True
        elif ch == "{":
            stack.append("}")
        elif ch == "[":
            stack.append("]")
        elif ch in "}]":
            if stack and stack[-1] == ch:
                stack.pop()

    if not stack and not in_string:
        return s

    out = s
    if in_string:
        if out.endswith("\\"):
            out = out[:-1]
        out += '"'
    out = re.sub(r",\s*$", "", out)
    while stack:
        out += stack.pop()
    return out


def _strip_markdown_fences(text: str) -> str:
    cleaned = text.strip()
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, count=1)
        cleaned = re.sub(r"\s*```\s*$", "", cleaned)
    return cleaned.strip()


def _loads_object(text: str) -> dict[str, Any]:
    """Parse a JSON object, ignoring trailing junk after the first value."""
    decoder = json.JSONDecoder()
    data, _end = decoder.raw_decode(text.lstrip())
    if not isinstance(data, dict):
        raise ValueError("JSON root must be an object")
    return data


_WRAPPER_KEYS = (
    "plan",
    "scene_plan",
    "data",
    "result",
    "response",
    "output",
    "json",
    "content",
)


def _looks_like_json_payload(value: str) -> bool:
    s = value.strip()
    if not s:
        return False
    if s.startswith("```"):
        return True
    return s.startswith("{") and "}" in s


def _unwrap_nested_json_dict(data: dict[str, Any]) -> dict[str, Any]:
    """
    Models sometimes wrap the real object as:
      {"": "```json\\n{...}\\n```"}
      {"plan": {...}}
      {"data": "{...}"}
    Peel those layers so callers get the inner object.
    """
    current: Any = data
    for _ in range(4):
        if not isinstance(current, dict) or not current:
            break

        next_val: Any = None
        # Prefer known wrapper keys, then a lone string/dict value.
        for key in _WRAPPER_KEYS:
            if key in current:
                next_val = current[key]
                break

        if next_val is None:
            # Already looks like a useful payload (e.g. ScenePlan / VlmReview).
            if any(
                k in current
                for k in ("title", "scenes", "approved", "issues", "ok", "notes")
            ):
                break

            if len(current) == 1:
                next_val = next(iter(current.values()))

        if isinstance(next_val, dict):
            current = next_val
            continue
        if isinstance(next_val, str) and _looks_like_json_payload(next_val):
            try:
                current = _loads_object(_strip_markdown_fences(next_val))
                continue
            except (json.JSONDecodeError, ValueError):
                # Try a deeper extract inside the string.
                inner = extract_first_json_object(_strip_markdown_fences(next_val))
                if not inner:
                    break
                try:
                    current = _loads_object(repair_llm_json(inner))
                    continue
                except (json.JSONDecodeError, ValueError):
                    break
        break

    if not isinstance(current, dict):
        raise ValueError("Unwrapped JSON root must be an object")
    return current


def parse_json_object(text: str) -> dict[str, Any]:
    """Parse a JSON object from model output, tolerating fenced markdown & LaTeX."""
    cleaned = _strip_markdown_fences(text)

    candidates = [cleaned]
    balanced = extract_first_json_object(cleaned)
    if balanced:
        candidates.append(balanced)
    # Fallback: greedy match (may include trailing braces — raw_decode handles it)
    match = re.search(r"\{[\s\S]*\}", cleaned)
    if match:
        candidates.append(match.group(0))
    salvaged = salvage_truncated_json(cleaned)
    if salvaged:
        candidates.append(salvaged)

    last_error: Optional[Exception] = None
    seen: set[str] = set()
    for candidate in candidates:
        for variant in (candidate, repair_llm_json(candidate)):
            if variant in seen:
                continue
            seen.add(variant)
            try:
                return _unwrap_nested_json_dict(_loads_object(variant))
            except (json.JSONDecodeError, ValueError) as exc:
                last_error = exc
                continue

    raise ValueError(
        f"Failed to parse model JSON: {last_error}\n---\n{cleaned[:1200]}"
    ) from last_error


def extract_python_code(text: str) -> str:
    """Strip markdown fences from generated Python."""
    if "```python" in text:
        return text.split("```python", 1)[1].split("```", 1)[0].strip()
    if "```" in text:
        parts = text.split("```")
        if len(parts) >= 2:
            return parts[1].strip()
    return text.strip()
