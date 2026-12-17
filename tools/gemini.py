#!/usr/bin/env python3
"""Shared Gemini helpers for the CI map builders (knowledge graph, floorplan).

pick_model() asks Gemini which models this key can use and takes the newest
stable "flash" model, so a retired model name cannot break a build. Set
GEMINI_MODEL to choose one yourself. GEMINI_API_BASE points at another server
(used by the offline test with a fake server).

Errors carry Gemini's own reason, never the key.
"""

import json
import os
import re
import urllib.error
import urllib.request

API = os.environ.get("GEMINI_API_BASE", "https://generativelanguage.googleapis.com/v1beta")


def call(url: str, key: str, body: dict | None = None) -> dict:
    data = json.dumps(body).encode() if body is not None else None
    request = urllib.request.Request(
        url,
        data=data,
        headers={"x-goog-api-key": key, "content-type": "application/json"},
        method="POST" if body is not None else "GET",
    )
    try:
        with urllib.request.urlopen(request, timeout=120) as response:
            return json.load(response)
    except urllib.error.HTTPError as error:
        # Show Gemini's own reason (never the key), so a failure can be fixed.
        raw = error.read().decode("utf-8", "replace")
        try:
            info = json.loads(raw)["error"]
            reasons = [d.get("reason") for d in info.get("details", []) if d.get("reason")]
            detail = " ".join(filter(None, [*reasons, info.get("message")]))
        except (ValueError, KeyError, TypeError, AttributeError):
            detail = " ".join(raw.split())[:300]
        raise RuntimeError(f"HTTP {error.code}: {detail}") from None
    except urllib.error.URLError as error:
        raise RuntimeError(f"cannot reach Gemini: {error.reason}") from None
    except (TimeoutError, OSError) as error:
        # A slow or dropped reply must skip the AI step, never fail the build.
        raise RuntimeError(f"no reply from Gemini: {error}") from None


def pick_model(key: str) -> str:
    chosen = os.environ.get("GEMINI_MODEL", "").strip()
    if chosen:
        return chosen
    listing = call(f"{API}/models?pageSize=1000", key)
    names = [
        m["name"].removeprefix("models/")
        for m in listing.get("models", [])
        if "generateContent" in m.get("supportedGenerationMethods", [])
        and "flash" in m["name"]
        and not re.search(r"lite|preview|exp|image|tts|audio|live|thinking", m["name"])
    ]
    if not names:
        raise RuntimeError("no usable flash model for this key")

    def version(name: str) -> tuple:
        return tuple(int(n) for n in re.findall(r"\d+", name))

    return max(names, key=version)
