"""Trip-duration prediction service.

POST /predict scores one trip request. Every response carries the serving pod's
rollout hash and model version so downstream consumers (and the delayed-label
monitor) can attribute predictions to a release.
"""

from __future__ import annotations

import logging
import os
import time
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, PlainTextResponse
from prometheus_client import CONTENT_TYPE_LATEST, Counter, Histogram, generate_latest
from pydantic import BaseModel, Field

from .faults import FAULTS, apply_row_fault, upstream_wait
from .features import row_from_request, to_matrix
from .model import TreeModel

log = logging.getLogger("predictor")

MODEL_PATH = os.environ.get("MODEL_PATH", "/models/baseline.npz")
MODEL_VERSION = os.environ.get("MODEL_VERSION", "dev")
POD_HASH = os.environ.get("POD_HASH", "local")
FAULT = os.environ.get("RELEASE_FAULT", "none") or "none"
if FAULT not in FAULTS:
    raise RuntimeError(f"unknown RELEASE_FAULT {FAULT!r}")

REQUESTS = Counter("dc_requests_total", "Prediction requests", ["status"])
LATENCY = Histogram(
    "dc_request_latency_seconds",
    "Server-side /predict latency",
    buckets=(0.002, 0.005, 0.01, 0.02, 0.03, 0.05, 0.075, 0.1, 0.15, 0.2, 0.3, 0.5, 1.0, 2.5),
)
PREDICTED = Histogram(
    "dc_predicted_duration_seconds",
    "Predicted trip duration",
    buckets=(120, 240, 360, 480, 600, 900, 1200, 1800, 2700, 3600, 5400),
)

state: dict[str, object] = {}


def load_model(path: str = MODEL_PATH) -> TreeModel:
    return TreeModel(path)


@asynccontextmanager
async def lifespan(app: FastAPI):
    state["model"] = load_model()
    log.info("loaded %s version=%s fault=%s", MODEL_PATH, MODEL_VERSION, FAULT)
    yield
    state.clear()


app = FastAPI(title="trip-duration-predictor", lifespan=lifespan)


class TripRequest(BaseModel):
    pickup_datetime: str = Field(examples=["2024-03-11T08:15:00"])
    trip_distance: float = Field(ge=0, le=200)
    passenger_count: float | None = None
    pu_location: int = Field(ge=1, le=265)
    do_location: int = Field(ge=1, le=265)


@app.middleware("http")
async def tag_release(request: Request, call_next):
    response = await call_next(request)
    response.headers["X-Pod-Hash"] = POD_HASH
    response.headers["X-Model-Version"] = MODEL_VERSION
    return response


@app.post("/predict")
def predict(trip: TripRequest):
    start = time.perf_counter()
    try:
        model: TreeModel = state["model"]  # type: ignore[assignment]
        upstream_wait(FAULT)
        row = row_from_request(
            trip.trip_distance, trip.pickup_datetime, trip.passenger_count, trip.pu_location, trip.do_location
        )
        row = apply_row_fault(FAULT, row, trip.pickup_datetime)
        seconds = float(model.predict_seconds(to_matrix([row]))[0])
    except Exception:
        log.exception("prediction failed")
        REQUESTS.labels(status="500").inc()
        LATENCY.observe(time.perf_counter() - start)
        return JSONResponse({"error": "prediction failed"}, status_code=500)
    REQUESTS.labels(status="200").inc()
    LATENCY.observe(time.perf_counter() - start)
    PREDICTED.observe(seconds)
    return {"duration_s": round(seconds, 1), "model_version": MODEL_VERSION, "pod_hash": POD_HASH}


@app.get("/healthz")
def healthz():
    return {"ok": True}


@app.get("/readyz")
def readyz():
    if "model" not in state:
        return JSONResponse({"ready": False}, status_code=503)
    return {"ready": True, "model_version": MODEL_VERSION}


@app.get("/metrics")
def metrics():
    return PlainTextResponse(generate_latest(), media_type=CONTENT_TYPE_LATEST)
