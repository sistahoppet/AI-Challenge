"""Command-line entry point for the explorer's static backend."""

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if __package__ in (None, ""):
    sys.path.insert(0, str(ROOT))

from backend.http_server import create_server


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=5500)
    parser.add_argument("--bind", default="127.0.0.1")
    parser.add_argument("--directory", type=Path, default=ROOT)
    parser.add_argument(
        "--local-inputs",
        action="store_true",
        help="serve operational CSV inputs on loopback",
    )
    args = parser.parse_args()
    try:
        server = create_server(
            (args.bind, args.port), args.directory, args.local_inputs
        )
    except ValueError as error:
        parser.error(str(error))
    with server:
        print(f"Serving on http://{args.bind}:{server.server_port} (gzip on)")
        server.serve_forever()


if __name__ == "__main__":
    main()
