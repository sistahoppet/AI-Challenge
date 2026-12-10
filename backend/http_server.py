"""Serve the explorer over HTTP with content negotiation and a bounded gzip cache."""

import gzip
import io
import mimetypes
import os
import shutil
from collections import OrderedDict
from datetime import timezone
from email.utils import parsedate_to_datetime
from functools import partial
from http import HTTPStatus
from http.client import HTTPMessage
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from threading import Lock
from urllib.parse import urlsplit

from .assets import resolve_asset

Version = tuple[int, int, int]
CacheKey = tuple[Path, Version]
MAX_CACHED_REPRESENTATIONS = 128
DEFAULT_CACHE_BYTES = 32 * 1024 * 1024
CONTENT_TYPES = {".geojson": "application/geo+json", ".js": "text/javascript"}


def accepts_gzip(header: str) -> bool:
    """An explicit gzip preference takes precedence over a wildcard."""
    allowed = {}
    for entry in header.lower().split(","):
        name, *options = entry.strip().split(";")
        quality = 1.0
        for option in options:
            key, _, value = option.strip().partition("=")
            if key == "q":
                try:
                    quality = float(value)
                except ValueError:
                    quality = 0.0
        allowed[name.strip()] = 0 < quality <= 1
    return allowed.get("gzip", allowed.get("*", False))


def is_current(headers: HTTPMessage, etag: str, last_modified: float) -> bool:
    """Treat entity tags as authoritative when the client supplies both validators."""
    tags = headers.get("If-None-Match")
    if tags is not None:
        return any(
            tag.strip().removeprefix("W/") in {"*", etag} for tag in tags.split(",")
        )
    try:
        date = parsedate_to_datetime(headers.get("If-Modified-Since", ""))
        date = date.replace(tzinfo=timezone.utc) if date.tzinfo is None else date
        return int(last_modified) <= date.timestamp()
    except (ValueError, TypeError, OverflowError):
        return False


class CompressionCache:
    """Share recent compressed bodies across requests on this server."""

    def __init__(self, budget: int = DEFAULT_CACHE_BYTES):
        self.budget = budget
        self.entries: OrderedDict[CacheKey, bytes] = OrderedDict()
        self.size = 0
        self.lock = Lock()

    def get(self, key: CacheKey) -> bytes | None:
        with self.lock:
            body = self.entries.get(key)
            if body is not None:
                self.entries.move_to_end(key)
            return body

    def put(self, key: CacheKey, body: bytes) -> None:
        if len(body) > self.budget:
            return
        with self.lock:
            self.size -= len(self.entries.pop(key, b""))
            self.entries[key] = body
            self.size += len(body)
            while (
                self.size > self.budget
                or len(self.entries) > MAX_CACHED_REPRESENTATIONS
            ):
                self.size -= len(self.entries.popitem(last=False)[1])


class StaticHandler(BaseHTTPRequestHandler):
    def __init__(
        self, *args, root: Path, cache: CompressionCache, local_inputs: bool, **kwargs
    ):
        self.root = root
        self.cache = cache
        self.local_inputs = local_inputs
        super().__init__(*args, **kwargs)

    def log_request(self, code="-", size="-"):
        # Query strings can contain service settings. Record only the path.
        try:
            path = urlsplit(self.path).path
        except ValueError:
            path = "/"
        self.log_message("%s %s %s", self.command, path, code)

    def do_GET(self):
        self.serve_asset(send_body=True)

    def do_HEAD(self):
        self.serve_asset(send_body=False)

    def headers_for(
        self, status, local, etag, modified, use_gzip, path=None, length=None
    ):
        self.send_response(status)
        self.send_header("Vary", "Accept-Encoding")
        self.send_header("Cache-Control", "no-store" if local else "no-cache")
        self.send_header("X-Content-Type-Options", "nosniff")
        if not local:
            self.send_header("ETag", etag)
            self.send_header("Last-Modified", self.date_time_string(modified))
        if use_gzip:
            self.send_header("Content-Encoding", "gzip")
        if path is not None:
            content_type = (
                CONTENT_TYPES.get(path.suffix) or mimetypes.guess_type(path.name)[0]
            )
            self.send_header("Content-Type", content_type or "application/octet-stream")
            self.send_header("Content-Length", str(length))
        self.end_headers()

    def serve_asset(self, send_body: bool):
        try:
            path, local = resolve_asset(self.root, self.path, self.local_inputs)
            asset = path.open("rb")
        except (OSError, ValueError):
            self.send_error(HTTPStatus.NOT_FOUND)
            return

        with asset:
            stat = os.fstat(asset.fileno())
            version = (stat.st_mtime_ns, stat.st_ctime_ns, stat.st_size)
            use_gzip = not local and accepts_gzip(
                self.headers.get("Accept-Encoding", "")
            )
            suffix = "gz" if use_gzip else "identity"
            etag = '"' + "-".join([*(f"{value:x}" for value in version), suffix]) + '"'
            if not local and is_current(self.headers, etag, stat.st_mtime):
                self.headers_for(
                    HTTPStatus.NOT_MODIFIED, local, etag, stat.st_mtime, use_gzip
                )
                return

            if use_gzip:
                key = (path, version)
                body = self.cache.get(key)
                if body is None:
                    body = gzip.compress(asset.read(), compresslevel=6, mtime=0)
                    self.cache.put(key, body)
                stream, length = io.BytesIO(body), len(body)
            else:
                stream, length = asset, stat.st_size
            self.headers_for(
                HTTPStatus.OK, local, etag, stat.st_mtime, use_gzip, path, length
            )
            if send_body:
                try:
                    shutil.copyfileobj(stream, self.wfile)
                except (BrokenPipeError, ConnectionResetError):
                    # Closing a tab or switching areas can cancel an active download.
                    pass


def create_server(
    address: tuple[str, int],
    root: Path,
    local_inputs: bool = False,
    handler: type[StaticHandler] = StaticHandler,
) -> ThreadingHTTPServer:
    """Create an independent server with its own cache and asset root."""
    if local_inputs and address[0] != "127.0.0.1":
        raise ValueError("Local inputs require --bind 127.0.0.1")
    return ThreadingHTTPServer(
        address,
        partial(
            handler,
            root=root.resolve(),
            cache=CompressionCache(),
            local_inputs=local_inputs,
        ),
    )
