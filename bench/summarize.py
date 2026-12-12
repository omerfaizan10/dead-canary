"""Aggregate one benchmark directory into bench/results/summary.json and summary.md.

python bench/summarize.py bench/results/runs/<tag>
"""

from __future__ import annotations

import json
import statistics
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[1]


def med(xs: list[float]) -> float | None:
    xs = [x for x in xs if x is not None]
    return round(statistics.median(xs), 1) if xs else None


def pct(n: int, d: int) -> float | None:
    return round(100 * n / d, 1) if d else None


def main(run_dir: Path) -> None:
    runs = [json.loads(p.read_text()) for p in sorted(run_dir.glob("*.json"))]
    spec = yaml.safe_load((ROOT / "bench" / "releases.yaml").read_text())
    calib = json.loads((ROOT / "artifacts" / "calibration.json").read_text())
    offline = {
        "noop-rebuild": "baseline",
        "retrain-feb": "retrain_feb",
        "tuned-hgb": "tuned",
        "shuffled-labels": "shuffled_labels",
        "km-units": "km_units",
        "utc-hour": "utc_hour",
        "swapped-locations": "swapped_locations",
        "crash-zero-passengers": "baseline",
        "slow-upstream": "baseline",
    }

    valid = [r for r in runs if r["outcome"] in ("promoted", "rolled_back")]
    bad = [r for r in valid if r["expect"] == "bad"]
    good = [r for r in valid if r["expect"] == "good"]
    caught = [r for r in bad if r["outcome"] == "rolled_back"]
    false_rb = [r for r in good if r["outcome"] == "rolled_back"]

    per_release = []
    for rel in spec["releases"]:
        rs = [r for r in runs if r["release"] == rel["name"]]
        v = [r for r in rs if r["outcome"] in ("promoted", "rolled_back")]
        rb = [r for r in v if r["outcome"] == "rolled_back"]
        metrics = sorted({r["analysis"]["failed_metric"] for r in rb if r["analysis"].get("failed_metric")})
        per_release.append(
            {
                "name": rel["name"],
                "expect": rel["expect"],
                "story": rel["story"],
                "offline_mae_s": calib["offline_mae_s"].get(offline.get(rel["name"], ""), None),
                "runs": len(rs),
                "valid_runs": len(v),
                "rolled_back": len(rb),
                "promoted": len(v) - len(rb),
                "caught_by": metrics,
                "median_detect_s": med([r.get("detect_s") for r in rb]),
                "median_time_to_rollback_s": med([r.get("time_to_rollback_s") for r in rb]),
                "median_traffic_exposed_pct": med([r.get("traffic_exposed_pct") for r in rb]),
                "median_canary_responses": med([r.get("canary_responses") for r in rb]) if rb else None,
                "median_time_to_promote_s": med([r.get("time_to_promote_s") for r in v if r["outcome"] == "promoted"]),
                "run_files": [f"{r.get('release')}-{r.get('repeat')}.json" for r in rs],
            }
        )

    summary = {
        "tag": run_dir.name,
        "total_runs": len(runs),
        "valid_runs": len(valid),
        "harness_errors": len(runs) - len(valid),
        "bad_runs": len(bad),
        "good_runs": len(good),
        "detection_rate_pct": pct(len(caught), len(bad)),
        "false_rollback_rate_pct": pct(len(false_rb), len(good)),
        "median_detect_s": med([r.get("detect_s") for r in caught]),
        "median_time_to_rollback_s": med([r.get("time_to_rollback_s") for r in caught]),
        "median_traffic_exposed_pct": med([r.get("traffic_exposed_pct") for r in caught]),
        "max_traffic_exposed_pct": max((r.get("traffic_exposed_pct") or 0 for r in caught), default=None),
        "median_time_to_promote_s": med([r.get("time_to_promote_s") for r in good if r["outcome"] == "promoted"]),
        "thresholds": calib["thresholds"],
        "releases": per_release,
    }
    out = ROOT / "bench" / "results"
    (out / "summary.json").write_text(json.dumps(summary, indent=2))

    lines = [
        f"# Benchmark {summary['tag']}",
        "",
        f"- Bad releases caught: {len(caught)}/{len(bad)} ({summary['detection_rate_pct']}%)",
        f"- Good releases wrongly rolled back: {len(false_rb)}/{len(good)} ({summary['false_rollback_rate_pct']}%)",
        f"- Median detection after first canary request: {summary['median_detect_s']} s",
        f"- Median time to rollback (first to last canary response): {summary['median_time_to_rollback_s']} s",
        f"- Median share of traffic served by a bad canary before rollback: {summary['median_traffic_exposed_pct']}%",
        f"- Harness errors: {summary['harness_errors']}",
        "",
        "| release | expect | rolled back / runs | caught by | detect s | rollback s | traffic exposed % |",
        "|---|---|---|---|---|---|---|",
    ]
    for r in per_release:
        lines.append(
            f"| {r['name']} | {r['expect']} | {r['rolled_back']}/{r['valid_runs']} "
            f"| {', '.join(r['caught_by']) or '-'} "
            f"| {r['median_detect_s'] or '-'} | {r['median_time_to_rollback_s'] or '-'} "
            f"| {r['median_traffic_exposed_pct'] or '-'} |"
        )
    (out / "summary.md").write_text("\n".join(lines) + "\n")
    print("\n".join(lines))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
