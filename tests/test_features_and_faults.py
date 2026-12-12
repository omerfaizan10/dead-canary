import pytest

from app.faults import FAULTS, apply_row_fault
from app.features import FEATURES, row_from_request, to_matrix

TRIP = dict(
    trip_distance=2.5,
    pickup_datetime="2024-03-11T08:15:00",
    passenger_count=1.0,
    pu_location=161,
    do_location=236,
)


def test_row_from_request_extracts_local_time_features():
    row = row_from_request(**TRIP)
    assert row["pickup_hour"] == 8.0
    assert row["pickup_dow"] == 0.0  # Monday
    assert row["pu_location"] == 161.0 and row["do_location"] == 236.0


def test_missing_passenger_count_is_imputed_as_one():
    row = row_from_request(**{**TRIP, "passenger_count": None})
    assert row["passenger_count"] == 1.0


def test_matrix_follows_feature_contract():
    row = row_from_request(**TRIP)
    m = to_matrix([row])
    assert m.shape == (1, len(FEATURES))
    assert list(m[0]) == [row[f] for f in FEATURES]


def test_none_fault_is_identity():
    row = row_from_request(**TRIP)
    assert apply_row_fault("none", row, TRIP["pickup_datetime"]) == row


def test_crash_fault_only_fires_on_zero_passengers():
    ok = row_from_request(**TRIP)
    apply_row_fault("crash_zero_passengers", ok, TRIP["pickup_datetime"])
    zero = row_from_request(**{**TRIP, "passenger_count": 0.0})
    with pytest.raises(ZeroDivisionError):
        apply_row_fault("crash_zero_passengers", zero, TRIP["pickup_datetime"])


def test_swapped_locations_swaps_zones():
    row = row_from_request(**TRIP)
    out = apply_row_fault("swapped_locations", row, TRIP["pickup_datetime"])
    assert (out["pu_location"], out["do_location"]) == (236.0, 161.0)


def test_km_units_scales_distance():
    row = row_from_request(**TRIP)
    out = apply_row_fault("km_units", row, TRIP["pickup_datetime"])
    assert out["trip_distance"] == pytest.approx(2.5 * 1.609344)


def test_utc_hour_shifts_by_new_york_offset():
    row = row_from_request(**TRIP)
    out = apply_row_fault("utc_hour", row, TRIP["pickup_datetime"])
    # 11 March 2024 is after the DST switch: New York is UTC-4.
    assert out["pickup_hour"] == 4.0


def test_fault_catalogue_matches_releases():
    import yaml

    from conftest import ROOT

    spec = yaml.safe_load((ROOT / "bench" / "releases.yaml").read_text())
    used = {r["fault"] for r in spec["releases"]}
    assert used <= FAULTS
