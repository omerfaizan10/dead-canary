"""Fault-injection benchmark for the canary pipeline.

For each release in bench/releases.yaml (times --repeats), the harness:
  1. waits until the stable baseline is healthy and the monitor has a full window
  2. ships the release by changing only the Rollout's image tag
  3. polls the Rollout, its AnalysisRun and the replayer once a second until the
     release is promoted or rolled back
  4. records what happened, then restores the baseline

Every number is measured from the run itself:
  exposure start    first response the replayer received from the canary pods
  detection         the analysis measurement that pushed a metric past its failure limit
  rollback done     last response the replayer received from the canary pods
  traffic exposed   canary responses / all responses between exposure start and rollback done

    python bench/run_bench.py --repeats 2
    python bench/run_bench.py --only km-units --repeats 1
"""

from __future__ import annotations

import argparse
import json
import subprocess
import sys
import time
import uuid
from datetime import UTC, datetime
from pathlib import Path

import httpx
import yaml

ROOT = Path(__file__).resolve().parents[1]
RESULTS = ROOT / "bench" / "results"
CTX = ["--context", "kind-dead-canary", "-n", "dead-canary"]
REPLAYER = "http://127.0.0.1:30090/stats"
REPO = "dead-canary/predictor"
RUN_TIMEOUT_S = 600
RUN_ANNOTATION = "dead-canary/run"


def log(msg: str) -> None:
    print(f"[{datetime.now().strftime('%H:%M:%S')}] {msg}", flush=True)


def kubectl(*args: str, check: bool = True, attempts: int = 5) -> str:
    # The kind API server occasionally times out under load; retry transient failures.
    for i in range(attempts):
        out = subprocess.run(["kubectl", *CTX, *args], capture_output=True, text=True)
        if out.returncode == 0 or not check:
            return out.stdout
        transient = any(k in out.stderr for k in ("timeout", "Unable to connect", "connection refused", "EOF"))
        if not transient or i == attempts - 1:
            raise RuntimeError(f"kubectl {' '.join(args)} failed: {out.stderr.strip()}")
        time.sleep(2 * (i + 1))
    return ""


def rollout() -> dict:
    return json.loads(kubectl("get", "rollout", "predictor", "-o", "json"))


def stats() -> dict:
    for i in range(5):
        try:
            return httpx.get(REPLAYER, timeout=5).json()
        except httpx.HTTPError:
            if i == 4:
                raise
            time.sleep(2 * (i + 1))
    return {}


def parse_ts(ts: str | None) -> float | None:
    if not ts:
        return None
    return datetime.strptime(ts, "%Y-%m-%dT%H:%M:%SZ").replace(tzinfo=UTC).timestamp()


def ship(image: str, run_id: str | None) -> None:
    ops = [{"op": "replace", "path": "/spec/template/spec/containers/0/image", "value": image}]
    annotations = rollout()["spec"]["template"]["metadata"].get("annotations", {})
    key = RUN_ANNOTATION.replace("/", "~1")
    if run_id:
        ops.append({"op": "add", "path": f"/spec/template/metadata/annotations/{key}", "value": run_id})
    elif RUN_ANNOTATION in annotations:
        ops.append({"op": "remove", "path": f"/spec/template/metadata/annotations/{key}"})
    kubectl("patch", "rollout", "predictor", "--type", "json", "-p", json.dumps(ops))


def wait_until(pred, timeout: float, what: str, every: float = 2.0):
    deadline = time.time() + timeout
    while time.time() < deadline:
        v = pred()
        if v:
            return v
        time.sleep(every)
    raise TimeoutError(f"timed out waiting for {what}")


def stable_ready() -> str | None:
    ro = rollout()
    st = ro.get("status", {})
    if st.get("phase") != "Healthy" or st.get("currentPodHash") != st.get("stableRS"):
        return None
    image = ro["spec"]["template"]["spec"]["containers"][0]["image"]
    if image != f"{REPO}:baseline":
        return None
    h = st["stableRS"]
    w = stats()["releases"].get(h, {}).get("window", {})
    if w.get("labels", 0) < 1500:
        return None
    # Make sure no other release is still being served.
    s = stats()
    others = [k for k, r in s["releases"].items() if k not in (h, "none") and s["now"] - r["last_seen"] < 5]
    return h if not others else None


def restore_baseline() -> str:
    ro = rollout()
    st = ro.get("status", {})
    ship(f"{REPO}:baseline", None)
    if not st.get("abort"):
        # The release was promoted; re-promote the baseline without a canary.
        time.sleep(2)
        subprocess.run(
            ["kubectl", "argo", "rollouts", *CTX, "promote", "predictor", "--full"], capture_output=True, check=False
        )
    return wait_until(stable_ready, 600, "baseline healthy with a warm window", every=3)


def analysis_run(name: str | None, canary_hash: str) -> dict | None:
    if name:
        out = kubectl("get", "analysisrun", name, "-o", "json", check=False)
        if out:
            return json.loads(out)
    items = json.loads(kubectl("get", "analysisrun", "-l", f"rollouts-pod-template-hash={canary_hash}", "-o", "json"))[
        "items"
    ]
    return items[-1] if items else None


def summarise_analysis(ar: dict | None) -> dict:
    if not ar:
        return {"phase": None, "metrics": {}, "failed_metric": None, "detected_at": None}
    limits = {m["name"]: int(m.get("failureLimit", 0)) for m in ar["spec"]["metrics"]}
    metrics, detected_at, failed_metric = {}, None, None
    for mr in ar.get("status", {}).get("metricResults", []):
        ms = [
            {
                "t": parse_ts(m.get("finishedAt") or m.get("startedAt")),
                "phase": m.get("phase"),
                "value": m.get("value"),
            }
            for m in mr.get("measurements", [])
        ]
        metrics[mr["name"]] = {"phase": mr.get("phase"), "failed": mr.get("failed", 0), "measurements": ms}
        fails = [m["t"] for m in ms if m["phase"] == "Failed" and m["t"]]
        if len(fails) > limits.get(mr["name"], 0):
            t = sorted(fails)[limits.get(mr["name"], 0)]
            if detected_at is None or t < detected_at:
                detected_at, failed_metric = t, mr["name"]
    return {
        "phase": ar.get("status", {}).get("phase"),
        "message": ar.get("status", {}).get("message"),
        "metrics": metrics,
        "failed_metric": failed_metric,
        "detected_at": detected_at,
    }


def run_release(rel: dict, rep: int) -> dict:
    run_id = f"{rel['name']}-{rep}-{uuid.uuid4().hex[:6]}"
    stable_hash = wait_until(stable_ready, 600, "stable baseline", every=3)
    log(f"run {run_id}: stable={stable_hash}, shipping {REPO}:{rel['name']}")

    t_ship = time.time()
    ship(f"{REPO}:{rel['name']}", run_id)
    canary_hash, ar_name, outcome, t_outcome = None, None, None, None
    timeline = []
    while time.time() - t_ship < RUN_TIMEOUT_S:
        now = time.time()
        ro, s = rollout(), stats()
        st = ro.get("status", {})
        if canary_hash is None and st.get("currentPodHash") and st.get("currentPodHash") != stable_hash:
            canary_hash = st["currentPodHash"]
        bg = (st.get("canary") or {}).get("currentBackgroundAnalysisRunStatus") or {}
        ar_name = bg.get("name") or ar_name
        c = s["releases"].get(canary_hash or "", {})
        b = s["releases"].get(stable_hash, {})
        timeline.append(
            {
                "t": round(now, 2),
                "phase": st.get("phase"),
                "step": st.get("currentStepIndex"),
                "abort": bool(st.get("abort")),
                "total": s["total"],
                "canary_count": c.get("count", 0),
                "canary_errors": sum(v for k, v in c.get("codes", {}).items() if k != "200"),
                "stable_count": b.get("count", 0),
                "canary_window": c.get("window", {}),
                "stable_window": b.get("window", {}),
            }
        )
        if outcome is None:
            if st.get("abort"):
                outcome, t_outcome = "rolled_back", now
                log(f"run {run_id}: ABORTED ({st.get('message', '')})")
            elif canary_hash and st.get("stableRS") == canary_hash and st.get("phase") == "Healthy":
                outcome, t_outcome = "promoted", now
                log(f"run {run_id}: promoted")
                break
        else:
            # After an abort, keep polling until the canary has stopped serving for 10 s.
            if c and now - c.get("last_seen", now) > 10:
                break
        time.sleep(1.0)
    else:
        outcome = outcome or "timeout"
        log(f"run {run_id}: {outcome}")

    s = stats()
    c = s["releases"].get(canary_hash or "", {})
    ar = summarise_analysis(analysis_run(ar_name, canary_hash) if canary_hash else None)
    first, last = c.get("first_seen"), c.get("last_seen")

    def total_at(t: float) -> float:
        # Replayer request total at time t, interpolated from the once-a-second polls.
        pts = [(p["t"], p["total"]) for p in timeline]
        for (t0, v0), (t1, v1) in zip(pts, pts[1:], strict=False):
            if t0 <= t <= t1:
                return v0 + (v1 - v0) * (t - t0) / max(t1 - t0, 1e-9)
        return pts[0][1] if t < pts[0][0] else pts[-1][1]

    result = {
        "run_id": run_id,
        "release": rel["name"],
        "expect": rel["expect"],
        "repeat": rep,
        "story": rel["story"],
        "stable_hash": stable_hash,
        "canary_hash": canary_hash,
        "outcome": outcome,
        "t_ship": t_ship,
        "t_outcome": t_outcome,
        "canary_first_seen": first,
        "canary_last_seen": last,
        "canary_responses": c.get("count", 0),
        "canary_codes": c.get("codes", {}),
        "analysis": ar,
        "timeline": timeline,
    }
    if first and last:
        window_total = total_at(last) - total_at(first)
        result["exposure_window_requests"] = round(window_total)
        result["traffic_exposed_pct"] = round(100 * c["count"] / window_total, 2) if window_total > 0 else None
    if outcome == "rolled_back" and first:
        result["detect_s"] = round(ar["detected_at"] - first, 1) if ar["detected_at"] else None
        result["time_to_rollback_s"] = round(last - first, 1)
        result["abort_seen_s"] = round(t_outcome - first, 1)
    if outcome == "promoted" and first:
        result["time_to_promote_s"] = round(t_outcome - first, 1)
    return result


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--repeats", type=int, default=2)
    ap.add_argument("--only", nargs="*")
    ap.add_argument("--tag", default=datetime.now().strftime("%Y%m%d-%H%M%S"))
    args = ap.parse_args()

    spec = yaml.safe_load((ROOT / "bench" / "releases.yaml").read_text())
    releases = [r for r in spec["releases"] if not args.only or r["name"] in args.only]
    out_dir = RESULTS / "runs" / args.tag
    out_dir.mkdir(parents=True, exist_ok=True)
    log(f"benchmark {args.tag}: {len(releases)} releases x {args.repeats} repeats")

    for rep in range(1, args.repeats + 1):
        for rel in releases:
            path = out_dir / f"{rel['name']}-{rep}.json"
            if path.exists() and json.loads(path.read_text()).get("outcome") in ("promoted", "rolled_back"):
                log(f"skip {path.name}: already recorded (resume)")
                continue
            try:
                res = run_release(rel, rep)
            except Exception as e:  # keep going; a harness failure is recorded, not hidden
                log(f"run {rel['name']}#{rep} harness error: {e}")
                res = {
                    "release": rel["name"],
                    "expect": rel["expect"],
                    "repeat": rep,
                    "outcome": "harness_error",
                    "error": str(e),
                }
            path.write_text(json.dumps(res, indent=1))
            log(
                f"  -> {res['outcome']} exposed={res.get('traffic_exposed_pct')}% "
                f"detect={res.get('detect_s')}s rollback={res.get('time_to_rollback_s')}s "
                f"metric={(res.get('analysis') or {}).get('failed_metric')}"
            )
            for attempt in range(3):
                try:
                    restore_baseline()
                    break
                except Exception as e:
                    log(f"restore attempt {attempt + 1} failed: {e}")
            else:
                sys.exit(1)

    subprocess.run([sys.executable, str(ROOT / "bench" / "summarize.py"), str(out_dir)], check=True)


if __name__ == "__main__":
    main()
