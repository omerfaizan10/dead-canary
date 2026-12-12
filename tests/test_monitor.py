import math

import pytest

from replayer import QualityMonitor, trip_payload


def test_window_stats_join_predictions_and_labels():
    m = QualityMonitor(window_s=60)
    m.record_response("c", "200", 100.0)
    m.record_prediction("c", 600.0, 100.0)
    m.record_label("c", 600.0, 300.0, 110.0)
    s = m.window_stats(110.0)["c"]
    assert s["predictions"] == 1 and s["labels"] == 1
    assert s["pred_mean_log"] == pytest.approx(math.log(600))
    assert s["male"] == pytest.approx(math.log(2))
    assert s["mae_s"] == pytest.approx(300)


def test_window_expires_old_samples():
    m = QualityMonitor(window_s=60)
    m.record_prediction("c", 600.0, 0.0)
    m.record_label("c", 600.0, 600.0, 0.0)
    s = m.window_stats(61.0)["c"]
    assert s["predictions"] == 0 and s["labels"] == 0


def test_snapshot_counts_codes_per_release():
    m = QualityMonitor()
    for code in ("200", "200", "500"):
        m.record_response("c", code, 1.0)
    m.record_response("s", "200", 2.0)
    snap = m.snapshot(3.0)
    assert snap["total"] == 4
    assert snap["releases"]["c"]["codes"] == {"200": 2, "500": 1}
    assert snap["releases"]["s"]["first_seen"] == 2.0


def test_trip_payload_handles_missing_passenger_count():
    row = {
        "pickup_datetime": "2024-03-11T00:00:01",
        "trip_distance": "1.2",
        "passenger_count": "",
        "pu_location": "161",
        "do_location": "236",
        "duration_s": "500",
    }
    p = trip_payload(row)
    assert p["passenger_count"] is None and p["pu_location"] == 161
