"""Export benchmark results for the web UI (ui/data).

Writes two kinds of file, both small and committed so the site builds on its own:

  ui/data/site.json        summary, calibration, training report, the enforced
                           analysis limits, faults catalogue and one row per run
  ui/data/runs/<id>.json   one replay file per run: the harness timeline (one sample
                           every 2 s or so) plus the AnalysisRun measurements Argo kept
                           (the last 10 per metric)

Nothing is modelled or filled in. Derived series are arithmetic on recorded fields:

  share      canary responses / all responses over the trailing 5 s (cumulative counts)
  shift      |canary - stable| mean log prediction from the monitor windows
  quality    canary - stable mean absolute log error from the monitor windows
  err2m      canary non-200 share over the trailing 120 s (replayer counts)

Times are seconds from the canary's first answered request.
"""

from __future__ import annotations

import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "ui" / "data"
METRICS = ("error-rate", "latency-p95-delta", "prediction-shift", "delayed-label-quality")


def rnd(v, d=4):
    if v is None:
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return None if f != f else round(f, d)


def parse_value(v: str):
    m = re.search(r"-?\d+(\.\d+)?(e-?\d+)?", v or "", re.I)
    return float(m.group(0)) if m else None


def enforced_limits() -> dict[str, float]:
    """Read the successCondition limit of each metric from the AnalysisTemplates."""
    text = (ROOT / "deploy" / "k8s" / "base" / "analysis-templates.yaml").read_text()
    out, name = {}, None
    for line in text.splitlines():
        m = re.match(r"\s+- name: ([\w-]+)$", line)
        if m:
            name = m.group(1)
        m = re.search(r"successCondition: .*<= ([\d.]+)", line)
        if m and name:
            out[name] = float(m.group(1))
    return out


def trailing(tl: list[dict], i: int, span: float, key: str) -> tuple[float, float]:
    """Change in a cumulative field over the trailing span ending at sample i."""
    t = tl[i]["t"]
    j = i
    while j > 0 and tl[j - 1]["t"] >= t - span:
        j -= 1
    base = tl[j - 1] if j > 0 else None
    if base is None:
        # the first sample: nothing earlier was recorded, and before the canary existed its counts were 0
        return tl[i][key], tl[i]["total"]
    return tl[i][key] - base[key], tl[i]["total"] - base["total"]


def replay(r: dict) -> dict:
    t0 = r["canary_first_seen"]
    tl = r["timeline"]
    pts = []
    last = None
    for i, p in enumerate(tl):
        changed = last is None or (p.get("step"), p.get("abort")) != (last.get("step"), last.get("abort"))
        if not changed and i != len(tl) - 1 and p["t"] - last["t"] < 2.0:
            continue
        last = p
        cw, sw = p.get("canary_window", {}), p.get("stable_window", {})
        d_c, d_tot = trailing(tl, i, 5.0, "canary_count")
        j = i
        while j > 0 and tl[j - 1]["t"] >= p["t"] - 120:
            j -= 1
        c0 = tl[j - 1] if j > 0 else {"canary_count": 0, "canary_errors": 0}
        n2m = p["canary_count"] - c0["canary_count"]
        e2m = p["canary_errors"] - c0["canary_errors"]
        shift = (
            abs(cw["pred_mean_log"] - sw["pred_mean_log"]) if "pred_mean_log" in cw and "pred_mean_log" in sw else None
        )
        qual = cw["male"] - sw["male"] if "male" in cw and "male" in sw else None
        pts.append(
            {
                "t": round(p["t"] - t0, 1),
                "step": p.get("step"),
                "phase": p.get("phase"),
                "abort": bool(p.get("abort")),
                "share": rnd(d_c / d_tot, 3) if d_tot > 0 else None,
                "cc": p["canary_count"],
                "ce": p["canary_errors"],
                "cp": cw.get("predictions", 0),
                "cl": cw.get("labels", 0),
                "shift": rnd(shift),
                "qual": rnd(qual),
                "err2m": rnd(e2m / n2m) if n2m > 0 else None,
                "n2m": n2m,
                "cmae": rnd(cw.get("mae_s"), 1),
                "smae": rnd(sw.get("mae_s"), 1),
            }
        )
    meas = {}
    for name in METRICS:
        m = (r.get("analysis") or {}).get("metrics", {}).get(name, {})
        meas[name] = [
            {"t": round(x["t"] - t0, 1), "v": rnd(parse_value(x["value"]), 5), "failed": x["phase"] == "Failed"}
            for x in m.get("measurements", [])
            if x.get("t")
        ]
    return {
        "id": f"{r['release']}-{r['repeat']}",
        "ship_s": round(r["t_ship"] - t0, 1),
        "points": pts,
        "measurements": meas,
    }


def run_row(r: dict, rep: dict) -> dict:
    a = r.get("analysis") or {}
    peaks = {}
    for name, ms in rep["measurements"].items():
        vals = [m["v"] for m in ms if m["v"] is not None]
        peaks[name] = {
            "max": max(vals) if vals else None,
            "n": len(vals),
            "failed": sum(m["failed"] for m in ms),
            "values": vals,
        }
    # peak of the continuous monitor series, only once the live gate would evaluate (>= 500 samples)
    live_shift = [p["shift"] for p in rep["points"] if p["t"] >= 0 and p["shift"] is not None and p["cp"] >= 500]
    live_qual = [p["qual"] for p in rep["points"] if p["t"] >= 0 and p["qual"] is not None and p["cl"] >= 500]
    spark = []
    for p in rep["points"]:
        if p["t"] >= 0 and p["share"] is not None and (not spark or p["t"] - spark[-1][0] >= 4):
            spark.append([round(p["t"]), p["share"]])
    errs = sum(v for k, v in (r.get("canary_codes") or {}).items() if k != "200")
    return {
        "id": rep["id"],
        "release": r["release"],
        "expect": r["expect"],
        "repeat": r["repeat"],
        "outcome": r["outcome"],
        "story": r.get("story"),
        "canary_hash": r.get("canary_hash"),
        "stable_hash": r.get("stable_hash"),
        "failed_metric": a.get("failed_metric"),
        "message": a.get("message"),
        "detect_s": r.get("detect_s"),
        "time_to_rollback_s": r.get("time_to_rollback_s"),
        "time_to_promote_s": r.get("time_to_promote_s"),
        "traffic_exposed_pct": r.get("traffic_exposed_pct"),
        "canary_responses": r.get("canary_responses"),
        "canary_errors": errs,
        "end_s": rep["points"][-1]["t"] if rep["points"] else None,
        "peaks": peaks,
        "monitor_peak": {
            "prediction-shift": max(live_shift) if live_shift else None,
            "delayed-label-quality": max(live_qual) if live_qual else None,
        },
        "spark": spark,
    }


def faults() -> dict[str, str]:
    """The one-line description of each fault from the docstring of service/app/faults.py."""
    doc = (ROOT / "service" / "app" / "faults.py").read_text().split('"""')[1]
    out: dict[str, str] = {}
    cur = None
    for line in doc.splitlines():
        m = re.match(r"    (\w+)\s{2,}(.*)", line)
        if m:
            cur = m.group(1)
            out[cur] = m.group(2).strip()
        elif cur and line.startswith(" " * 20) and line.strip():
            out[cur] += " " + line.strip()
        else:
            cur = None
    return out


def main() -> None:
    summary = json.loads((ROOT / "bench" / "results" / "summary.json").read_text())
    run_dir = ROOT / "bench" / "results" / "runs" / summary["tag"]
    raw = [json.loads(p.read_text()) for p in sorted(run_dir.glob("*.json"))]
    raw = [r for r in raw if r.get("outcome") in ("promoted", "rolled_back")]

    (OUT / "runs").mkdir(parents=True, exist_ok=True)
    rows = []
    for r in raw:
        rep = replay(r)
        (OUT / "runs" / f"{rep['id']}.json").write_text(json.dumps(rep, separators=(",", ":")))
        rows.append(run_row(r, rep))

    site = {
        "summary": summary,
        "calibration": json.loads((ROOT / "artifacts" / "calibration.json").read_text()),
        "training": json.loads((ROOT / "artifacts" / "training_report.json").read_text()),
        "limits": enforced_limits(),
        "faults": faults(),
        "runs": rows,
    }
    dest = OUT / "site.json"
    dest.write_text(json.dumps(site, separators=(",", ":")))
    total = sum(p.stat().st_size for p in (OUT / "runs").glob("*.json"))
    print(f"wrote {dest} ({dest.stat().st_size // 1024} KB) and {len(rows)} run files ({total // 1024} KB)")


if __name__ == "__main__":
    main()
