"""Build one image per release from the service build and load them into kind.

python bench/build_releases.py            # build release images
python bench/build_releases.py --load     # build and load into the kind cluster
"""

from __future__ import annotations

import argparse
import subprocess
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]
REPO = "dead-canary/predictor"


def catalogue() -> list[dict]:
    spec = yaml.safe_load((ROOT / "bench" / "releases.yaml").read_text())
    return [spec["baseline"], *spec["releases"]]


def build(base: str) -> list[str]:
    tags = []
    for r in catalogue():
        tag = f"{REPO}:{r['name']}"
        subprocess.run(
            [
                "docker",
                "build",
                "-q",
                "-f",
                str(ROOT / "bench" / "release.Dockerfile"),
                "--build-arg",
                f"BASE={base}",
                "--build-arg",
                f"MODEL={r['model']}",
                "--build-arg",
                f"FAULT={r['fault']}",
                "--build-arg",
                f"VERSION={r['name']}",
                "-t",
                tag,
                str(ROOT / "bench"),
            ],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        tags.append(tag)
        print(f"built {tag}")
    return tags


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--base", default=f"{REPO}:dev")
    ap.add_argument("--load", action="store_true")
    ap.add_argument("--cluster", default="dead-canary")
    args = ap.parse_args()
    tags = build(args.base)
    if args.load:
        subprocess.run(["kind", "load", "docker-image", "--name", args.cluster, *tags], check=True)


if __name__ == "__main__":
    main()
