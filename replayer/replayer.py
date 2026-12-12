"""Live traffic replayer and delayed-label quality monitor.

Replays real NYC TLC trips (March 2024, pickup order) against the prediction
service as live requests at a fixed rate. Each trip's true duration is only
revealed once the trip would have ended: the label arrives after
duration / TIME_COMPRESSION seconds, the same way a dispatch system only learns
the real duration at dropoff.

The monitor joins predictions with their delayed labels per serving release
(rollout pod-template hash) and exports rolling-window statistics to Prometheus:

  dc_replay_responses_total{pod_hash,code}   client-observed responses
  dc_window_predictions{pod_hash}            predictions in the window
  dc_window_pred_mean_log{pod_hash}          mean log predicted duration
  dc_window_labels{pod_hash}                 labels that arrived in the window
  dc_window_male{pod_hash}                   mean absolute log error on those labels
  dc_window_mae_seconds{pod_hash}            mean absolute error in seconds

GET /stats returns per-release counts and window statistics as JSON for the
benchmark harness.
"""

from __future__ import annotations

import asyncio
import csv
import json
import logging
import math
import os
import threading
import time
from collections import defaultdict, deque
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import httpx
from prometheus_client import CONTENT_TYPE_LATEST, Counter, Gauge, generate_latest

log = logging.getLogger("replayer")

TARGET_URL = os.environ.get("TARGET_URL", "http://predictor:8080/predict")
RPS = float(os.environ.get("RPS", "20"))
TIME_COMPRESSION = float(os.environ.get("TIME_COMPRESSION", "60"))
WINDOW_S = float(os.environ.get("WINDOW_S", "180"))
REPLAY_PATH = os.environ.get("REPLAY_PATH", "/data/replay.csv")
PORT = int(os.environ.get("PORT", "9000"))

RESPONSES = Counter("dc_replay_responses_total", "Responses seen by the replayer", ["pod_hash", "code"])
G_PRED_N = Gauge("dc_window_predictions", "Predictions in window", ["pod_hash"])
G_PRED_MLOG = Gauge("dc_window_pred_mean_log", "Mean log prediction in window", ["pod_hash"])
G_LAB_N = Gauge("dc_window_labels", "Delayed labels in window", ["pod_hash"])
G_MALE = Gauge("dc_window_male", "Mean absolute log error in window", ["pod_hash"])
G_MAE = Gauge("dc_window_mae_seconds", "Mean absolute error in window", ["pod_hash"])


@dataclass
class ReleaseStats:
    first_seen: float = 0.0
    last_seen: float = 0.0
    codes: dict[str, int] = field(default_factory=lambda: defaultdict(int))
    preds: deque = field(default_factory=deque)  # (t, log_pred)
    labels: deque = field(default_factory=deque)  # (t, abs_log_err, abs_err)


class QualityMonitor:
    """Joins predictions with delayed labels per release and keeps rolling windows."""

    def __init__(self, window_s: float = WINDOW_S):
        self.window_s = window_s
        self.lock = threading.Lock()
        self.releases: dict[str, ReleaseStats] = defaultdict(ReleaseStats)
        self.total = 0

    def record_response(self, pod_hash: str, code: str, now: float) -> None:
        with self.lock:
            r = self.releases[pod_hash]
            if not r.first_seen:
                r.first_seen = now
            r.last_seen = now
            r.codes[code] += 1
            self.total += 1
        RESPONSES.labels(pod_hash=pod_hash, code=code).inc()

    def record_prediction(self, pod_hash: str, pred_s: float, now: float) -> None:
        with self.lock:
            self.releases[pod_hash].preds.append((now, math.log(max(pred_s, 1.0))))

    def record_label(self, pod_hash: str, pred_s: float, true_s: float, now: float) -> None:
        pred_s = max(pred_s, 1.0)
        with self.lock:
            self.releases[pod_hash].labels.append((now, abs(math.log(pred_s / true_s)), abs(pred_s - true_s)))

    def window_stats(self, now: float) -> dict[str, dict[str, float]]:
        cutoff = now - self.window_s
        out = {}
        with self.lock:
            for h, r in self.releases.items():
                while r.preds and r.preds[0][0] < cutoff:
                    r.preds.popleft()
                while r.labels and r.labels[0][0] < cutoff:
                    r.labels.popleft()
                s: dict[str, float] = {"predictions": len(r.preds), "labels": len(r.labels)}
                if r.preds:
                    s["pred_mean_log"] = sum(p for _, p in r.preds) / len(r.preds)
                if r.labels:
                    s["male"] = sum(e for _, e, _ in r.labels) / len(r.labels)
                    s["mae_s"] = sum(a for _, _, a in r.labels) / len(r.labels)
                out[h] = s
        return out

    def export(self, now: float) -> None:
        for h, s in self.window_stats(now).items():
            if s["predictions"] == 0 and s["labels"] == 0:
                for g in (G_PRED_N, G_PRED_MLOG, G_LAB_N, G_MALE, G_MAE):
                    try:
                        g.remove(h)
                    except KeyError:
                        pass
                continue
            G_PRED_N.labels(h).set(s["predictions"])
            G_LAB_N.labels(h).set(s["labels"])
            if "pred_mean_log" in s:
                G_PRED_MLOG.labels(h).set(s["pred_mean_log"])
            if "male" in s:
                G_MALE.labels(h).set(s["male"])
                G_MAE.labels(h).set(s["mae_s"])

    def snapshot(self, now: float) -> dict:
        windows = self.window_stats(now)
        with self.lock:
            releases = {
                h: {
                    "first_seen": r.first_seen,
                    "last_seen": r.last_seen,
                    "codes": dict(r.codes),
                    "count": sum(r.codes.values()),
                    "window": windows.get(h, {}),
                }
                for h, r in self.releases.items()
            }
            return {"now": now, "total": self.total, "releases": releases}


def load_trips(path: str) -> list[dict]:
    with open(path, newline="") as f:
        return list(csv.DictReader(f))


def trip_payload(row: dict) -> dict:
    pc = row["passenger_count"]
    return {
        "pickup_datetime": row["pickup_datetime"],
        "trip_distance": float(row["trip_distance"]),
        "passenger_count": float(pc) if pc not in ("", None) else None,
        "pu_location": int(row["pu_location"]),
        "do_location": int(row["do_location"]),
    }


async def send_one(client: httpx.AsyncClient, monitor: QualityMonitor, row: dict) -> None:
    loop = asyncio.get_running_loop()
    try:
        resp = await client.post(TARGET_URL, json=trip_payload(row))
    except httpx.HTTPError:
        monitor.record_response("none", "conn_error", time.time())
        return
    now = time.time()
    pod_hash = resp.headers.get("x-pod-hash", "none")
    monitor.record_response(pod_hash, str(resp.status_code), now)
    if resp.status_code != 200:
        return
    pred = float(resp.json()["duration_s"])
    monitor.record_prediction(pod_hash, pred, now)
    true_s = float(row["duration_s"])
    delay = true_s / TIME_COMPRESSION
    loop.call_later(delay, lambda: monitor.record_label(pod_hash, pred, true_s, time.time()))


async def replay(monitor: QualityMonitor, trips: list[dict]) -> None:
    # No keep-alive: every request opens a new connection, so the Service spreads
    # requests across pods per request rather than per long-lived connection.
    limits = httpx.Limits(max_keepalive_connections=0, max_connections=200)
    async with httpx.AsyncClient(limits=limits, timeout=5.0, headers={"Connection": "close"}) as client:
        i = 0
        interval = 1.0 / RPS
        next_t = time.perf_counter()
        pending: set[asyncio.Task] = set()
        while True:
            task = asyncio.create_task(send_one(client, monitor, trips[i % len(trips)]))
            pending.add(task)
            task.add_done_callback(pending.discard)
            i += 1
            next_t += interval
            await asyncio.sleep(max(0.0, next_t - time.perf_counter()))


async def exporter(monitor: QualityMonitor) -> None:
    while True:
        monitor.export(time.time())
        await asyncio.sleep(2.0)


def serve_http(monitor: QualityMonitor, port: int) -> ThreadingHTTPServer:
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):  # noqa: N802
            if self.path.startswith("/metrics"):
                body, ctype = generate_latest(), CONTENT_TYPE_LATEST
            elif self.path.startswith("/stats"):
                body, ctype = json.dumps(monitor.snapshot(time.time())).encode(), "application/json"
            elif self.path.startswith("/healthz"):
                body, ctype = b"ok", "text/plain"
            else:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("0.0.0.0", port), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


async def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    trips = load_trips(REPLAY_PATH)
    log.info("loaded %d trips; target=%s rps=%s compression=%sx", len(trips), TARGET_URL, RPS, TIME_COMPRESSION)
    monitor = QualityMonitor()
    serve_http(monitor, PORT)
    await asyncio.gather(replay(monitor, trips), exporter(monitor))


if __name__ == "__main__":
    asyncio.run(main())
