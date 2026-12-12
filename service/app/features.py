"""Feature contract shared by training and serving.

The model is trained on a numpy matrix whose columns follow FEATURES exactly.
Serving must build the matrix in the same order; that ordering is one of the
things a bad release can get wrong, so it lives in one place.
"""

from __future__ import annotations

from datetime import datetime

import numpy as np

FEATURES: list[str] = [
    "trip_distance",
    "pickup_hour",
    "pickup_dow",
    "passenger_count",
    "pu_location",
    "do_location",
]
CATEGORICAL_IDX: list[int] = [FEATURES.index("pu_location"), FEATURES.index("do_location")]

MIN_DURATION_S = 60
MAX_DURATION_S = 3 * 3600


def parse_pickup(ts: str) -> datetime:
    """Pickup times in the TLC files are naive local (America/New_York) times."""
    return datetime.fromisoformat(ts)


def row_from_request(
    trip_distance: float,
    pickup_datetime: str,
    passenger_count: float | None,
    pu_location: int,
    do_location: int,
) -> dict[str, float]:
    dt = parse_pickup(pickup_datetime)
    return {
        "trip_distance": float(trip_distance),
        "pickup_hour": float(dt.hour),
        "pickup_dow": float(dt.weekday()),
        # Missing passenger counts are common in the raw feed (meterless trips); treat as 1.
        "passenger_count": float(passenger_count) if passenger_count is not None else 1.0,
        "pu_location": float(pu_location),
        "do_location": float(do_location),
    }


def to_matrix(rows: list[dict[str, float]], order: list[str] | None = None) -> np.ndarray:
    order = order or FEATURES
    return np.array([[r[f] for f in order] for r in rows], dtype=np.float64)
