#!/usr/bin/env python3
"""Import private ZIP archives without putting member images in a repository.

Install Pillow locally. The input directory contains photos.jsonl (one JSON
object per line), archives.json (archive key -> local ZIP path), and optionally
results.json. Each photo object has sourceId="sha256:<original file digest>",
archive, member (ZIP entry name), date (YYYY, YYYY-MM or YYYY-MM-DD), category
and title. Result objects have sourceId, title, date, category and placing.

  python scripts/import-archive.py /private/seed --dry-run --limit 10
  TEGO_SITE_ORIGIN=https://YOUR-SITE python scripts/import-archive.py /private/seed

The import token is read from IMPORT_TOKEN or an interactive hidden prompt.
The optional SITES_SERVICE_TOKEN is for an owner-private Sites gateway.
"""
import argparse
import concurrent.futures
import getpass
import hashlib
import io
import json
import os
from pathlib import Path
import random
import re
import secrets
import sqlite3
import sys
import threading
import time
from urllib import error, parse, request
from zipfile import ZipFile

from PIL import Image, ImageOps

MAX_SIZE = 15 * 1024 * 1024
FORMATS = {"JPEG": ("image/jpeg", "jpg"), "MPO": ("image/jpeg", "jpg"),
           "PNG": ("image/png", "png"),
           "WEBP": ("image/webp", "webp"), "BMP": ("image/bmp", "bmp")}
LOCAL = threading.local()


class NoRedirect(request.HTTPRedirectHandler):
    def redirect_request(self, *_args):
        # A redirect must never forward member data or a bearer token.
        return None


def get_zip(archive):
    if not hasattr(LOCAL, "archives"):
        LOCAL.archives = {}
    if archive not in LOCAL.archives:
        LOCAL.archives[archive] = ZipFile(archive)
    return LOCAL.archives[archive]


def contents(row, paths):
    archive = get_zip(paths[row["archive"]])
    info = archive.getinfo(row["member"])
    if not 0 < info.file_size <= MAX_SIZE:
        raise ValueError("Invalid original file size")
    original = archive.read(info)
    if "sha256:" + hashlib.sha256(original).hexdigest() != row["sourceId"]:
        raise ValueError("The original does not match its manifest fingerprint")
    with Image.open(io.BytesIO(original)) as image:
        mime, extension = FORMATS[image.format]
        # Thumbnail dimensions respect the original EXIF orientation. Original
        # bytes, including timestamps and existing metadata, remain intact.
        small = ImageOps.exif_transpose(image)
        small.thumbnail((560, 560), Image.Resampling.LANCZOS)
        if small.mode != "RGB":
            background = Image.new("RGB", small.size, "white")
            rgba = small.convert("RGBA")
            background.paste(rgba, mask=rgba.getchannel("A"))
            small = background
        buffer = io.BytesIO()
        small.save(buffer, format="JPEG", quality=78, optimize=True)
    return original, mime, extension, buffer.getvalue()


def multipart(row, data):
    original, mime, extension, preview = data
    boundary = "tego-" + secrets.token_hex(24)
    out = io.BytesIO()
    def append(name, value, filename=None, content_type=None):
        out.write(("--" + boundary + "\r\n").encode("ascii"))
        header = f'Content-Disposition: form-data; name="{name}"'
        if filename:
            header += f'; filename="{filename}"\r\nContent-Type: {content_type}'
        out.write((header + "\r\n\r\n").encode("ascii"))
        out.write(value)
        out.write(b"\r\n")
    for key in ("sourceId", "title", "date", "category"):
        append(key, row[key].encode("utf-8"))
    append("file", original, "original." + extension, mime)
    append("thumb", preview, "preview.jpg", "image/jpeg")
    out.write(("--" + boundary + "--\r\n").encode("ascii"))
    return out.getvalue(), "multipart/form-data; boundary=" + boundary


class ImportFailure(Exception):
    pass


def send(origin, token, endpoint, payload=None, ctype=None):
    headers = {"Authorization": "Bearer " + token, "Accept": "application/json"}
    service = os.environ.get("SITES_SERVICE_TOKEN")
    if service:
        headers["OAI-Sites-Authorization"] = "Bearer " + service
    if ctype:
        headers["Content-Type"] = ctype
    url = origin + "/api/import/" + endpoint
    for attempt in range(5):
        try:
            req = request.Request(url, data=payload, headers=headers)
            with request.build_opener(NoRedirect()).open(req, timeout=50) as resp:
                if resp.headers.get_content_type() != "application/json":
                    raise ImportFailure("Endpoint returned an unexpected content type")
                return json.load(resp)
        except (error.HTTPError, error.URLError, TimeoutError, ConnectionError) as exc:
            status = getattr(exc, "code", None)
            transient = status in (408, 425, 429, 500, 502, 503, 504) or status is None
            if not transient or attempt == 4:
                # Do not log headers, token, response body, or member names.
                raise ImportFailure(f"Import request failed (HTTP {status or 'network error'})") from None
            retry = getattr(exc, "headers", {}) or {}
            pause = str(retry.get("Retry-After", ""))
            time.sleep(min(60, int(pause)) if pause.isdigit() else 2 ** attempt + random.random())


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("directory", type=Path)
    ap.add_argument("--origin", default=os.environ.get("TEGO_SITE_ORIGIN", ""))
    ap.add_argument("--workers", type=int, choices=range(1, 13), default=5, metavar="1-12")
    ap.add_argument("--limit", type=int, help="Process only this many initial photos")
    ap.add_argument("--dry-run", action="store_true", help="Check fingerprints and thumbnails locally")
    ap.add_argument("--reconcile", action="store_true", help="Ignore local progress and recheck every ID against the server")
    args = ap.parse_args()
    if args.limit is not None and args.limit < 0:
        ap.error("--limit must be nonnegative")
    base = args.directory.resolve()
    paths = {key: (base / val).resolve() for key, val in json.loads((base / "archives.json").read_text()).items()}
    rows = [json.loads(s) for s in (base / "photos.jsonl").read_text().splitlines() if s.strip()]
    if args.limit is not None:
        rows = rows[:args.limit]
    origin = args.origin.rstrip("/")
    token = ""
    cache = None
    if not args.dry_run:
        parts = parse.urlsplit(origin)
        if parts.scheme != "https" or not parts.hostname or parts.username or parts.password or parts.query or parts.path or parts.fragment:
            ap.error("Supply the exact HTTPS site origin and no path")
        token = os.environ.get("IMPORT_TOKEN") or getpass.getpass("Import token: ")
        if not token:
            ap.error("A server import token is required")
        if not isinstance(send(origin, token, "status").get("total"), int):
            raise ImportFailure("Import endpoint did not confirm a valid initial status")
        cache = sqlite3.connect(base / "import-progress.sqlite3")
        cache.execute("CREATE TABLE IF NOT EXISTS receipts (origin TEXT, source_id TEXT, PRIMARY KEY(origin,source_id))")
        if not args.reconcile:
            seen = {row[0] for row in cache.execute("SELECT source_id FROM receipts WHERE origin=?", (origin,))}
            rows = [r for r in rows if r["sourceId"] not in seen]
    def process(row):
        data = contents(row, paths)
        if args.dry_run:
            return row["sourceId"]
        body, mime = multipart(row, data)
        result = send(origin, token, "photo", body, mime)
        if not result.get("id") or "created" not in result:
            raise ImportFailure("No photo acknowledgement returned")
        return row["sourceId"]
    checked = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=args.workers) as pool:
        # At most one batch is outstanding; an authentication failure stops the
        # import promptly instead of trying every remaining entry.
        batch = args.workers * 2
        for start in range(0, len(rows), batch):
            futures = [pool.submit(process, row) for row in rows[start:start + batch]]
            for future in concurrent.futures.as_completed(futures):
                key = future.result()
                checked += 1
                if cache is not None:
                    cache.execute("INSERT OR IGNORE INTO receipts VALUES (?, ?)", (origin, key))
                    cache.commit()
            if start // batch % 10 == 0 or start + batch >= len(rows):
                print(f"{checked}/{len(rows)} photos checked", flush=True)
    records = base / "results.json"
    if args.limit is None and records.exists() and not args.dry_run:
        data = json.loads(records.read_text())
        for row in data:
            ack = send(origin, token, "result", json.dumps(row, ensure_ascii=False).encode("utf-8"), "application/json")
            if not ack.get("id"):
                raise ImportFailure("No result acknowledgement returned")
        print(f"{len(data)} result records acknowledged")
    if cache is not None:
        cache.close()
        print("Server totals:", json.dumps(send(origin, token, "status"), ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except (ValueError, KeyError, OSError, ImportFailure) as exc:
        sys.exit(str(exc))
