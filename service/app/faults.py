"""Fault injection used only by the release-safety benchmark.

Each fault reproduces a real class of bug that ships in ML services. A release
selects at most one fault through the RELEASE_FAULT environment variable. With
RELEASE_FAULT unset (every real release), none of this code changes behaviour.

    crash_zero_passengers  a refactor divides by passenger_count; trips logged with
                           0 passengers (about 1% of the feed) raise and return 500
    slow_upstream          the release adds a blocking call to a zone-enrichment
                           service on the request path; the call is simulated as a
                           blocking wait drawn from a lognormal with a 120 ms median
    swapped_locations      a refactor swaps pickup and dropoff zone columns
    km_units               distance is converted to km before scoring (model expects miles)
    utc_hour               pickup hour is derived as if the timestamp were UTC and then
                           converted to New York time, shifting the hour by 4 to 5
"""

from __future__ import annotations

import random
import time
from datetime import UTC, datetime
from zoneinfo import ZoneInfo

FAULTS = {
    "none",
    "crash_zero_passengers",
    "slow_upstream",
    "swapped_locations",
    "km_units",
    "utc_hour",
}

NY = ZoneInfo("America/New_York")


def apply_row_fault(fault: str, row: dict[str, float], pickup_datetime: str) -> dict[str, float]:
    """Return the feature row as the faulty release would have built it."""
    if fault in ("none", "slow_upstream"):
        return row
    out = dict(row)
    if fault == "crash_zero_passengers":
        # The buggy code computes a per-passenger distance feature and never guards zero.
        _ = out["trip_distance"] / out["passenger_count"]
    elif fault == "swapped_locations":
        out["pu_location"], out["do_location"] = row["do_location"], row["pu_location"]
    elif fault == "km_units":
        out["trip_distance"] = row["trip_distance"] * 1.609344
    elif fault == "utc_hour":
        dt = datetime.fromisoformat(pickup_datetime).replace(tzinfo=UTC).astimezone(NY)
        out["pickup_hour"] = float(dt.hour)
        out["pickup_dow"] = float(dt.weekday())
    else:
        raise ValueError(f"unknown fault {fault!r}")
    return out


def upstream_wait(fault: str, rng: random.Random = random.Random()) -> None:
    """Blocking wait standing in for the slow enrichment call of the slow_upstream release."""
    if fault == "slow_upstream":
        time.sleep(min(rng.lognormvariate(-2.12, 0.35), 1.0))  # median exp(-2.12) = 0.12 s
