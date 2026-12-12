"""Offline fault impact and analysis-threshold calibration.

Uses a calibration block of March 2024 trips (4 to 6 March) that does not overlap
the replay stream the benchmark sends (which starts 11 March).

1. Scores every release (model artifact + fault) on the block and reports its
   offline MAE, so each bad release's real damage is known before any canary runs.
2. Calibrates the model-quality gates used by the AnalysisTemplate:
   - quality gate (delayed labels): canary mean absolute log error minus stable
     mean absolute log error. Threshold = 99.9th percentile of the null, where
     canary and stable both run the baseline model and windows are drawn the way
     the live monitor sees them (contiguous slices, requests split 20/80 at random).
   - prediction shift gate (no labels needed): absolute difference in mean log
     prediction. A routine monthly retrain legitimately shifts predictions, so this
     threshold is the larger of the null 99.9th percentile and the 99.9th
     percentile of the shift that the February retrain produces offline.

No benchmark run is used to pick thresholds.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import joblib
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "service"))

from app.faults import apply_row_fault  # noqa: E402
from app.features import FEATURES, row_from_request, to_matrix  # noqa: E402

MODELS = ROOT / "artifacts" / "sklearn"
RELEASES = {
    "baseline": ("baseline", "none"),
    "retrain_feb": ("retrain_feb", "none"),
    "tuned": ("tuned", "none"),
    "shuffled_labels": ("shuffled", "none"),
    "swapped_locations": ("baseline", "swapped_locations"),
    "km_units": ("baseline", "km_units"),
    "utc_hour": ("baseline", "utc_hour"),
}
QS = (0.1, 0.5, 0.9)
WINDOW = 2500  # 20% canary share gives ~500 canary samples: the minimum the analysis gates on (conservative)
CANARY_SHARE = 0.2
TRIALS = 4000
SEED = 11


def build_rows(df: pd.DataFrame, fault: str) -> np.ndarray:
    rows = []
    for r in df.itertuples(index=False):
        pc = None if pd.isna(r.passenger_count) else float(r.passenger_count)
        row = row_from_request(r.trip_distance, r.pickup_datetime, pc, int(r.pu_location), int(r.do_location))
        if fault != "none" and not (fault == "crash_zero_passengers"):
            row = apply_row_fault(fault, row, r.pickup_datetime)
        rows.append(row)
    return to_matrix(rows, FEATURES)


def stats(pc: np.ndarray, yc: np.ndarray, ps: np.ndarray, ys: np.ndarray) -> tuple[float, float, float]:
    shift = abs(np.log(pc).mean() - np.log(ps).mean())
    male_diff = np.abs(np.log(pc / yc)).mean() - np.abs(np.log(ps / ys)).mean()
    mae_ratio = np.abs(pc - yc).mean() / np.abs(ps - ys).mean()
    return float(shift), float(male_diff), float(mae_ratio)


def calibration_block() -> pd.DataFrame:
    sys.path.insert(0, str(ROOT / "training"))
    from data import load_month

    mar = load_month("2024-03")
    blk = mar[(mar.tpep_pickup_datetime >= "2024-03-04") & (mar.tpep_pickup_datetime < "2024-03-07")]
    blk = blk.head(60_000)
    return pd.DataFrame(
        {
            "pickup_datetime": blk.tpep_pickup_datetime.dt.strftime("%Y-%m-%dT%H:%M:%S"),
            "trip_distance": blk.trip_distance,
            "passenger_count": blk.passenger_count,
            "pu_location": blk.PULocationID,
            "do_location": blk.DOLocationID,
            "duration_s": blk.duration_s,
        }
    ).reset_index(drop=True)


def main() -> None:
    df = calibration_block()
    y = df.duration_s.to_numpy(float)
    preds = {}
    for name, (model, fault) in RELEASES.items():
        pipe = joblib.load(MODELS / f"{model}.joblib")
        preds[name] = np.expm1(pipe.predict(build_rows(df, fault)))
        print(f"{name:18s} offline MAE={np.mean(np.abs(preds[name] - y)):7.1f}s")

    rng = np.random.default_rng(SEED)
    keys = ("shift", "male_diff", "mae_ratio")
    res = {name: {k: [] for k in keys} for name in RELEASES}
    for _ in range(TRIALS):
        start = rng.integers(0, len(df) - WINDOW)
        idx = np.arange(start, start + WINDOW)
        is_canary = rng.random(WINDOW) < CANARY_SHARE
        c, s = idx[is_canary], idx[~is_canary]
        for name in RELEASES:
            for k, v in zip(keys, stats(preds[name][c], y[c], preds["baseline"][s], y[s]), strict=False):
                res[name][k].append(v)
    arr = {n: {k: np.array(v) for k, v in d.items()} for n, d in res.items()}

    null_shift = float(np.quantile(arr["baseline"]["shift"], 0.999))
    retrain_shift = float(np.quantile(arr["retrain_feb"]["shift"], 0.999))
    shift_thr = max(null_shift, retrain_shift)
    male_thr = float(np.quantile(arr["baseline"]["male_diff"], 0.999))
    print(f"\nshift gate: null p99.9={null_shift:.4f} retrain p99.9={retrain_shift:.4f} -> {shift_thr:.4f}")
    print(f"quality gate (MALE diff): null p99.9={male_thr:.4f}\n")

    out = {
        "calibration_block": "2024-03-04..2024-03-06, first 60000 clean trips",
        "window_requests": WINDOW,
        "canary_share": CANARY_SHARE,
        "trials": TRIALS,
        "thresholds": {
            "prediction_shift": round(shift_thr, 3),
            "prediction_shift_null_p999": round(null_shift, 4),
            "prediction_shift_retrain_p999": round(retrain_shift, 4),
            "male_diff": round(male_thr, 3),
        },
        "offline_mae_s": {n: round(float(np.mean(np.abs(preds[n] - y))), 1) for n in RELEASES},
        "per_release": {},
    }
    for name in RELEASES:
        a = arr[name]
        flag = (a["shift"] > shift_thr) | (a["male_diff"] > male_thr)
        out["per_release"][name] = {
            "shift_median": round(float(np.median(a["shift"])), 4),
            "male_diff_median": round(float(np.median(a["male_diff"])), 4),
            "mae_ratio_median": round(float(np.median(a["mae_ratio"])), 4),
            "single_window_flag_rate": round(float(flag.mean()), 4),
        }
        print(
            f"{name:18s} shift={np.median(a['shift']):.3f} male_diff={np.median(a['male_diff']):+.3f} "
            f"mae_ratio={np.median(a['mae_ratio']):.3f}  flagged in {flag.mean():.1%} of single windows"
        )
    (ROOT / "artifacts" / "calibration.json").write_text(json.dumps(out, indent=2))


if __name__ == "__main__":
    main()
