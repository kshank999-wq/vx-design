"""Publish a built installer (run by the Windows build on the release branch only).

    python packaging/publish.py dist\\VX-Design-Setup-<version>.exe --signed true

VX Design's service (the gateway) accepts it only with this workflow's GitHub identity token (no stored secret), then
hands out a one-time upload link. Once uploaded and checked, the release goes live on vx-design.com/download and the
installed apps update to it. A version is published once; publishing it again is skipped (bump VERSION in
vxdesign/__init__.py to release again).
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from build import version  # noqa: E402

AUDIENCE = "vx-design-releases"


def oidc_token() -> str:
    url, bearer = os.environ.get("ACTIONS_ID_TOKEN_REQUEST_URL"), os.environ.get("ACTIONS_ID_TOKEN_REQUEST_TOKEN")
    if not url or not bearer:
        sys.exit("No GitHub identity token: the workflow needs `permissions: id-token: write`.")
    req = urllib.request.Request(f"{url}&audience={AUDIENCE}", headers={"Authorization": f"Bearer {bearer}"})
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read())["value"]


def call(method: str, url: str, token: str | None = None, body: dict | None = None, data: bytes | None = None,
         content_type: str = "application/json"):
    headers = {"User-Agent": "vx-design-release", "Content-Type": content_type}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    payload = data if data is not None else (json.dumps(body).encode() if body is not None else None)
    req = urllib.request.Request(url, data=payload, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=900) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw[:1] in (b"{", b"[") else raw)
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, json.loads(raw)
        except ValueError:
            return e.code, raw[:500]
    except urllib.error.URLError as e:
        return 0, str(e.reason)


def gateway_url(site: str) -> str:
    """The gateway's address from the website; "" while the website is deploying; None when it isn't set up."""
    status, res = call("GET", f"{site}/api/app/config")
    if status == 503:
        return None  # type: ignore[return-value]
    if status != 200 or not isinstance(res, dict) or not res.get("gateway_url"):
        return ""
    return str(res["gateway_url"]).rstrip("/")


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("installer", type=Path)
    p.add_argument("--signed", default="false")
    p.add_argument("--site", default=os.environ.get("VX_SITE", "https://vx-design.com"))
    p.add_argument("--gateway", default=os.environ.get("VX_RELEASE_SERVER", ""),
                   help="the gateway's address (default: what the website's /api/app/config says)")
    a = p.parse_args()
    data = a.installer.read_bytes()
    body = {"platform": "windows", "version": version(), "file_name": a.installer.name,
            "sha256": hashlib.sha256(data).hexdigest(), "size_bytes": len(data),
            "signed": a.signed.lower() == "true", "commit_sha": os.environ.get("GITHUB_SHA")}
    print(f"publishing {body['file_name']} {body['version']} ({len(data) / 1e6:.1f} MB, signed={body['signed']})")

    # The website and the gateway deploy from the same push; give them time to go live before giving up.
    deadline = time.time() + 25 * 60
    while True:
        server = a.gateway.rstrip("/") or gateway_url(a.site)
        if server is None:
            print("::warning::Not published: the website has no gateway address yet (set VX_GATEWAY_URL on Vercel "
                  "once the gateway is deployed). The installer is kept with this build's artifacts.")
            return
        if server:
            status, res = call("POST", f"{server}/v1/releases", oidc_token(), body)
            if status == 201:
                break
            err = res.get("error", "") if isinstance(res, dict) else ""
            if status == 409 and "already published" in str(err):
                print(f"version {body['version']} is already published; nothing to do "
                      "(bump VERSION in desktop/vxdesign/__init__.py to release)")
                return
            if status not in (0, 404, 405, 502, 503, 504):
                sys.exit(f"the gateway refused the release: {status} {res}")
            note = f"the gateway answered {status} ({res})"
        else:
            note = f"{a.site}/api/app/config does not give the gateway's address yet (VX_GATEWAY_URL on Vercel)"
        if time.time() > deadline:
            sys.exit(f"gave up: {note}")
        print(f"{note}; waiting for the deployment")
        time.sleep(30)

    release_id, upload_url = res["release_id"], res["upload_url"]
    status, res = call("PUT", upload_url, data=data, content_type="application/octet-stream")
    if status not in (200, 201):
        sys.exit(f"upload failed: {status} {res}. If it is about the file size, raise Storage > Settings > "
                 f"'Upload file size limit' in Supabase above {len(data) / 1e6:.0f} MB.")
    status, res = call("POST", f"{server}/v1/releases/publish", oidc_token(), {"release_id": release_id})
    if status != 200:
        sys.exit(f"publishing failed: {status} {res}")
    print(f"published: {a.site}/download now offers version {body['version']}")


if __name__ == "__main__":
    main()
