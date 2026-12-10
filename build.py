"""Build the shareable HTML from the same sources used by the static app."""

import json
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent
OUTPUT = Path("dist/flood-scenario-explorer.html")
STYLESHEET = re.compile(r'<link rel="stylesheet" href="(?P<path>css/[\w./-]+\.css)">')
ENTRY = re.compile(
    r'<!-- explorer-entry:start -->\s*.*?<script type="module" src="(?P<path>js/[\w./-]+\.js)"></script>\s*<!-- explorer-entry:end -->',
    re.S,
)


@dataclass(frozen=True)
class Distribution:
    html: str
    assets: tuple[str, ...]


def module_graph(root: Path, entry: str) -> dict:
    try:
        result = subprocess.run(
            ["node", str(ROOT / "scripts/bundle.cjs"), str(root.resolve()), entry],
            capture_output=True,
            encoding="utf-8",
            check=True,
        )
    except FileNotFoundError as error:
        raise ValueError(
            "Install Node.js and run npm ci to build the standalone edition."
        ) from error
    except subprocess.CalledProcessError as error:
        raise ValueError(
            error.stderr.strip() or "JavaScript compilation failed."
        ) from error
    return json.loads(result.stdout)


def distribution(root: Path = ROOT) -> Distribution:
    """Inline declared styles and the validated module graph, leaving study data outside."""
    html = (root / "index.html").read_text(encoding="utf-8")
    entries = list(ENTRY.finditer(html))
    if len(entries) != 1:
        raise ValueError("Index must declare one JavaScript module entry.")
    entry = entries[0]
    graph = module_graph(root, entry["path"])
    code = graph["code"]
    if re.search(r"</script\b", code, re.I):
        raise ValueError("The bundle contains a closing script tag.")
    assets = list(graph["inputs"])
    html = html[: entry.start()] + f"<script>\n{code}</script>" + html[entry.end() :]

    def inline_style(match):
        path = (root / match["path"]).resolve()
        if not path.is_relative_to((root / "css").resolve()):
            raise ValueError("Stylesheet outside the public CSS source tree.")
        assets.append(match["path"])
        return f"<style>\n{path.read_text(encoding='utf-8')}</style>"

    return Distribution(STYLESHEET.sub(inline_style, html), tuple(assets))


def bundle(root: Path = ROOT) -> str:
    return distribution(root).html


if __name__ == "__main__":
    output = ROOT / OUTPUT
    try:
        document = bundle()
    except ValueError as error:
        raise SystemExit(str(error)) from error
    output.parent.mkdir(exist_ok=True)
    output.write_text(document, encoding="utf-8", newline="\n")
    print(f"Built {OUTPUT.as_posix()} ({output.stat().st_size / 1024:.0f} KiB)")
