"""Validate all browser entry points, shipped datasets and the committed bundle."""

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from build import OUTPUT, distribution


def main() -> int:
    try:
        built = distribution()
    except ValueError as error:
        print(f"::error::{error}")
        return 1
    assets = set(built.assets)
    errors = []
    for folder, suffix in (("js", "*.js"), ("css", "*.css")):
        for path in (ROOT / folder).rglob(suffix):
            if path.relative_to(ROOT).as_posix() not in assets:
                errors.append(f"Unreferenced asset: {path.name}")
    files = [p for p in (ROOT / "data").rglob("*") if p.suffix in {".json", ".geojson"}]
    for path in files:
        try:
            json.loads(path.read_text(encoding="utf-8"))
        except (ValueError, UnicodeError) as error:
            errors.append(f"Invalid JSON in {path.relative_to(ROOT)}: {error}")
    if not errors and (
        not (ROOT / OUTPUT).is_file()
        or (ROOT / OUTPUT).read_text(encoding="utf-8") != built.html
    ):
        errors.append("Rebuild the distribution with python build.py")
    print(f"{len(assets)} local assets and {len(files)} data files checked")
    for error in errors:
        print(f"::error::{error}")
    return int(bool(errors))


if __name__ == "__main__":
    raise SystemExit(main())
