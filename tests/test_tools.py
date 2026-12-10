"""Regression checks for the distribution and the local HTTP server."""

import gzip
import json
import tempfile
import unittest
from http.client import HTTPConnection
from pathlib import Path
from threading import Thread

from backend.assets import resolve_asset
from backend.http_server import CompressionCache, StaticHandler, create_server
from build import OUTPUT, ROOT, bundle, distribution
from scripts.tile_grid import TileGrid


class QuietHandler(StaticHandler):
    def log_message(self, fmt, *args):
        pass


class ToolTests(unittest.TestCase):
    def test_committed_bundle(self):
        html = bundle()
        self.assertEqual(html, (ROOT / OUTPUT).read_text(encoding="utf-8"))
        self.assertNotIn('<script src="js/', html)
        self.assertIn("cdn.jsdelivr.net", html)

    def test_bundle_inlines_only_declared_code(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "js").mkdir()
            (root / "data").mkdir()
            (root / "data/team.json").write_text('{"marker":"private-fixture"}')
            (root / "js/main.js").write_text('import "./public.js";')
            (root / "js/public.js").write_text('console.log("demo");')
            (root / "index.html").write_text(
                '<!-- explorer-entry:start --><script type="module" src="js/main.js"></script>'
                "<!-- explorer-entry:end -->"
            )
            built = distribution(root)
            self.assertEqual(set(built.assets), {"js/main.js", "js/public.js"})
            self.assertIn('console.log("demo")', built.html)
            self.assertNotIn("private-fixture", built.html)
            (root / "private.js").write_text('console.log("private-fixture");')
            (root / "js/main.js").write_text('import "../private.js";')
            with self.assertRaisesRegex(ValueError, "outside the public"):
                bundle(root)

    def test_public_allowlist_and_operational_opt_in(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp).resolve()
            data = root / "data"
            data.mkdir()
            for filename in ["grid.geojson", "team-notes.json", "prm.csv"]:
                (data / filename).write_text("fixture", encoding="utf-8")
            self.assertEqual(
                resolve_asset(root, "/data/grid.geojson"),
                (data / "grid.geojson", False),
            )
            for path in ["/data/prm.csv", "/data/team-notes.json", "/data/%2e%2e/.env"]:
                with self.assertRaises(FileNotFoundError):
                    resolve_asset(root, path)
            self.assertEqual(
                resolve_asset(root, "/data/prm.csv", True), (data / "prm.csv", True)
            )
            with self.assertRaisesRegex(ValueError, "loopback|127"):
                create_server(("0.0.0.0", 0), root, local_inputs=True)

    def test_gzip_cache_evicts_older_bodies_at_its_budget(self):
        cache = CompressionCache(budget=4)
        one, two, three = [(Path(name), (0, 0, 1)) for name in ("one", "two", "three")]
        cache.put(one, b"12")
        cache.put(two, b"34")
        self.assertEqual(cache.get(one), b"12")
        cache.put(three, b"56")
        self.assertIsNone(cache.get(two))
        self.assertEqual(cache.get(one), b"12")
        self.assertEqual(cache.get(three), b"56")

    def test_export_tile_roundtrip(self):
        for zoom in [12, 14]:
            grid = TileGrid(zoom)
            lon, lat = grid.lonlat(grid.column(5.8), grid.row(50.57))
            self.assertAlmostEqual(lon, 5.8)
            self.assertAlmostEqual(lat, 50.57)


class ServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = create_server(("127.0.0.1", 0), ROOT, handler=QuietHandler)
        cls.thread = Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def request(self, path, headers=None, method="GET"):
        connection = HTTPConnection("127.0.0.1", self.server.server_port, timeout=10)
        try:
            connection.request(method, path, headers=headers or {})
            response = connection.getresponse()
            return response.status, dict(response.getheaders()), response.read()
        finally:
            connection.close()

    def test_gzip_get_head_and_revalidation(self):
        path = "/data/cities/index.json"
        status, headers, body = self.request(path, {"Accept-Encoding": "gzip"})
        self.assertEqual(status, 200)
        self.assertIsInstance(json.loads(gzip.decompress(body)), list)
        self.assertEqual(headers["Vary"], "Accept-Encoding")
        status, _, body = self.request(
            path, {"Accept-Encoding": "gzip", "If-None-Match": headers["ETag"]}
        )
        self.assertEqual((status, body), (304, b""))
        status, head, body = self.request(path, {"Accept-Encoding": "gzip"}, "HEAD")
        self.assertEqual((status, body, head["ETag"]), (200, b"", headers["ETag"]))
        status, head, _ = self.request(path, {"Accept-Encoding": "*;q=1,gzip;q=0"})
        self.assertEqual(status, 200)
        self.assertNotIn("Content-Encoding", head)
        identity_tag = head["ETag"]
        self.assertNotEqual(identity_tag, headers["ETag"])
        status, _, body = self.request(
            path, {"If-None-Match": '"old", W/' + identity_tag}
        )
        self.assertEqual((status, body), (304, b""))

    def test_last_modified_validator(self):
        path = "/data/cities/index.json"
        status, headers, _ = self.request(path)
        self.assertEqual(status, 200)
        same = {"If-Modified-Since": headers["Last-Modified"]}
        self.assertEqual(self.request(path, same)[0], 304)
        self.assertEqual(
            self.request(path, {**same, "If-None-Match": '"older"'})[0], 200
        )

    def test_every_shipped_asset_is_served_intact(self):
        files = [ROOT / path for path in distribution().assets]
        files += [
            file
            for file in (ROOT / "data").rglob("*")
            if file.suffix in {".json", ".geojson"}
        ]
        for file in files:
            path = "/" + file.relative_to(ROOT).as_posix()
            with self.subTest(path=path):
                status, _, body = self.request(path)
                self.assertEqual(status, 200)
                self.assertEqual(body, file.read_bytes())

    def test_public_assets_and_private_metadata(self):
        for path in [
            "/.git/config",
            "/.env",
            "/scripts/serve.py",
            "/data/",
            "/node_modules/",
        ]:
            self.assertEqual(self.request(path)[0], 404, path)
        for path in ["/", "/dist/flood-scenario-explorer.html", "/js/app/main.js"]:
            self.assertEqual(self.request(path)[0], 200, path)
