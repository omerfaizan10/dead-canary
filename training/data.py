"""Download and clean NYC TLC yellow taxi trip records."""

from __future__ import annotations

import os
import sys
import urllib.request
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "service"))

from app.features import MAX_DURATION_S, MIN_DURATION_S  # noqa: E402

RAW = ROOT / "data" / "raw"
BASE_URL = "https://d37ci6vzurychx.cloudfront.net/trip-data/"
MONTHS = ["2024-01", "2024-02", "2024-03"]


def download(months: list[str] = MONTHS) -> None:
    RAW.mkdir(parents=True, exist_ok=True)
    for m in months:
        fn = f"yellow_tripdata_{m}.parquet"
        out = RAW / fn
        if out.exists() and out.stat().st_size > 0:
            print(f"have {fn}")
            continue
        print(f"downloading {fn}")
        urllib.request.urlretrieve(BASE_URL + fn, out)


def load_month(month: str) -> pd.DataFrame:
    df = pd.read_parquet(
        RAW / f"yellow_tripdata_{month}.parquet",
        columns=[
            "tpep_pickup_datetime",
            "tpep_dropoff_datetime",
            "passenger_count",
            "trip_distance",
            "PULocationID",
            "DOLocationID",
        ],
    )
    df["duration_s"] = (df.tpep_dropoff_datetime - df.tpep_pickup_datetime).dt.total_seconds()
    start = pd.Timestamp(month + "-01")
    end = start + pd.offsets.MonthBegin(1)
    keep = (
        df.duration_s.between(MIN_DURATION_S, MAX_DURATION_S)
        & df.trip_distance.between(0.05, 100)
        & (df.tpep_pickup_datetime >= start)
        & (df.tpep_pickup_datetime < end)
        & df.PULocationID.between(1, 263)
        & df.DOLocationID.between(1, 263)
    )
    df = df.loc[keep].sort_values("tpep_pickup_datetime").reset_index(drop=True)
    return df


def frame_to_features(df: pd.DataFrame) -> pd.DataFrame:
    """Same transformation as app.features.row_from_request, vectorised."""
    pc = df.passenger_count.fillna(1.0)
    return pd.DataFrame(
        {
            "trip_distance": df.trip_distance.astype(float),
            "pickup_hour": df.tpep_pickup_datetime.dt.hour.astype(float),
            "pickup_dow": df.tpep_pickup_datetime.dt.weekday.astype(float),
            "passenger_count": pc.astype(float),
            "pu_location": df.PULocationID.astype(float),
            "do_location": df.DOLocationID.astype(float),
        }
    )


if __name__ == "__main__":
    download()
    for m in MONTHS:
        print(m, len(load_month(m)), os.path.getsize(RAW / f"yellow_tripdata_{m}.parquet"))
