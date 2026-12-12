import importlib

import pytest
from fastapi.testclient import TestClient

from conftest import MODELS

pytestmark = pytest.mark.skipif(not (MODELS / "baseline.npz").exists(), reason="run `make data` first")

TRIP = {
    "pickup_datetime": "2024-03-11T08:15:00",
    "trip_distance": 2.5,
    "passenger_count": 1,
    "pu_location": 161,
    "do_location": 236,
}


def make_client(monkeypatch, fault="none", version="test"):
    monkeypatch.setenv("MODEL_PATH", str(MODELS / "baseline.npz"))
    monkeypatch.setenv("MODEL_VERSION", version)
    monkeypatch.setenv("POD_HASH", "abc123")
    monkeypatch.setenv("RELEASE_FAULT", fault)
    import sys

    from prometheus_client import REGISTRY

    # Reloading app.main re-registers its metrics; drop the previous module's collectors first.
    old = sys.modules.get("app.main")
    if old is not None:
        for c in (old.REQUESTS, old.LATENCY, old.PREDICTED):
            REGISTRY.unregister(c)
        del sys.modules["app.main"]
    return TestClient(importlib.import_module("app.main").app)


def test_predict_returns_duration_and_release_headers(monkeypatch):
    with make_client(monkeypatch) as client:
        r = client.post("/predict", json=TRIP)
    assert r.status_code == 200
    body = r.json()
    assert 60 < body["duration_s"] < 3 * 3600
    assert r.headers["x-pod-hash"] == "abc123"
    assert r.headers["x-model-version"] == "test"


def test_readiness_and_metrics(monkeypatch):
    with make_client(monkeypatch) as client:
        assert client.get("/readyz").status_code == 200
        client.post("/predict", json=TRIP)
        text = client.get("/metrics").text
    assert "dc_request_latency_seconds_bucket" in text
    assert 'dc_requests_total{status="200"}' in text


def test_invalid_payload_is_rejected(monkeypatch):
    with make_client(monkeypatch) as client:
        r = client.post("/predict", json={**TRIP, "pu_location": 999})
    assert r.status_code == 422


def test_crash_release_returns_500_with_hash(monkeypatch):
    with make_client(monkeypatch, fault="crash_zero_passengers") as client:
        ok = client.post("/predict", json=TRIP)
        bad = client.post("/predict", json={**TRIP, "passenger_count": 0})
    assert ok.status_code == 200
    assert bad.status_code == 500
    assert bad.headers["x-pod-hash"] == "abc123"


def test_unknown_fault_refuses_to_start(monkeypatch):
    with pytest.raises(RuntimeError):
        make_client(monkeypatch, fault="not-a-fault")
