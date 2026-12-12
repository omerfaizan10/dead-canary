"""Copy the latest benchmark results into ui/data/bench.json for the web UI.

Timelines are kept as measured; only fields the UI draws are exported, with times
made relative to the canary's first response.
"""

from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def num(v):
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if f != f else round(f, 5)  # NaN -> None


def compact_run(r: dict) -> dict:
    t0 = r.get("canary_first_seen") or r.get("t_ship")
    tl = r.get("timeline", [])
    points = []
    for prev, cur in zip(tl, tl[1:], strict=False):
        d_total = cur["total"] - prev["total"]
        d_canary = cur["canary_count"] - prev["canary_count"]
        cw, sw = cur.get("canary_window", {}), cur.get("stable_window", {})
        points.append(
            {
                "t": round(cur["t"] - t0, 1),
                "share": round(d_canary / d_total, 3) if d_total > 0 else None,
                "errors": cur["canary_errors"],
                "canary_male": num(cw.get("male")),
                "stable_male": num(sw.get("male")),
                "canary_mlog": num(cw.get("pred_mean_log")),
                "stable_mlog": num(sw.get("pred_mean_log")),
                "canary_labels": cw.get("labels", 0),
                "step": cur.get("step"),
                "abort": cur.get("abort"),
            }
        )
    analysis = r.get("analysis") or {}
    metrics = {
        name: [
            {"t": round(m["t"] - t0, 1), "phase": m["phase"], "value": m["value"]}
            for m in data.get("measurements", [])
            if m.get("t")
        ]
        for name, data in analysis.get("metrics", {}).items()
    }
    return {
        "id": f"{r['release']}-{r['repeat']}",
        "release": r["release"],
        "expect": r["expect"],
        "repeat": r["repeat"],
        "outcome": r["outcome"],
        "story": r.get("story"),
        "canary_hash": r.get("canary_hash"),
        "stable_hash": r.get("stable_hash"),
        "failed_metric": analysis.get("failed_metric"),
        "message": analysis.get("message"),
        "detect_s": r.get("detect_s"),
        "time_to_rollback_s": r.get("time_to_rollback_s"),
        "time_to_promote_s": r.get("time_to_promote_s"),
        "traffic_exposed_pct": r.get("traffic_exposed_pct"),
        "canary_responses": r.get("canary_responses"),
        "canary_codes": r.get("canary_codes"),
        "ship_offset_s": round(r["t_ship"] - t0, 1) if r.get("t_ship") and t0 else None,
        "points": points,
        "metrics": metrics,
    }


def main() -> None:
    summary = json.loads((ROOT / "bench" / "results" / "summary.json").read_text())
    run_dir = ROOT / "bench" / "results" / "runs" / summary["tag"]
    runs = [json.loads(p.read_text()) for p in sorted(run_dir.glob("*.json"))]
    out = {
        "summary": summary,
        "calibration": json.loads((ROOT / "artifacts" / "calibration.json").read_text()),
        "training": json.loads((ROOT / "artifacts" / "training_report.json").read_text()),
        "runs": [compact_run(r) for r in runs if r.get("outcome") in ("promoted", "rolled_back")],
    }
    dest = ROOT / "ui" / "data" / "bench.json"
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(out))
    print(f"wrote {dest} ({dest.stat().st_size // 1024} KB, {len(out['runs'])} runs)")


if __name__ == "__main__":
    main()
