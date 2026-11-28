"""Sends one site's read through curl_cffi with a Chrome handshake.

Reads {url, headers, cookies, n, gap, expect, profile} as JSON on stdin and
prints one JSON result per call, the same shape probe.ts's other tiers give.
Run as `uv run --with curl_cffi python -I impersonate.py`.
"""

import json
import sys
import time

from curl_cffi import requests

CHALLENGE = [
    "Just a moment",
    "_cf_chl_opt",
    "blocked by network security",
    "px-captcha",
    "captcha-delivery",
    "Robot or human",
    "Access Denied",
    "Access to this page has been denied",
    "Prove your humanity",
    "/errors/validateCaptcha",
]


def main() -> None:
    spec = json.load(sys.stdin)
    session = requests.Session(impersonate=spec.get("profile", "chrome"))
    for cookie in spec.get("cookies", []):
        session.cookies.set(
            cookie["name"], cookie["value"], domain=cookie["domain"], path=cookie.get("path", "/")
        )
    for i in range(spec["n"]):
        if i:
            time.sleep(spec["gap"])
        started = time.monotonic()
        try:
            response = session.get(spec["url"], headers=spec.get("headers", {}), timeout=30)
            body = response.text
            result = {
                "status": response.status_code,
                "len": len(body),
                "expect": spec["expect"] in body,
                "challenge": next((m for m in CHALLENGE if m in body), None),
                "headers": dict(response.headers) if i == 0 else None,
            }
        except Exception as error:  # noqa: BLE001 - every failure is a result here
            result = {"status": 0, "len": 0, "expect": False, "challenge": None, "error": str(error)[:200]}
        result["ms"] = round((time.monotonic() - started) * 1000)
        print(json.dumps(result), flush=True)


main()
