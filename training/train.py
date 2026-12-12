"""Train the trip-duration models that the benchmark ships as releases.

Models (all scored on the same March 2024 hold-out that the replayer streams):
  baseline      January 2024, the stable production model
  retrain_feb   February 2024, a routine monthly retrain (good release)
  tuned         January 2024 with a bigger tree budget (good release)
  shuffled      January 2024 with the target column shuffled before fit, i.e. a
                broken training pipeline that still produces a valid artifact (bad release)

Each model is saved twice: the scikit-learn pipeline (artifacts/sklearn, used for
offline analysis and the parity test) and the exported .npz that the service loads
(artifacts/models, the only thing baked into the serving image).

Also writes the replay stream (March 2024 rows in pickup order) used by the replayer.
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import joblib
import numpy as np
import pandas as pd
from sklearn.compose import ColumnTransformer
from sklearn.ensemble import HistGradientBoostingRegressor
from sklearn.model_selection import KFold
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import TargetEncoder

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "service"))
sys.path.insert(0, str(ROOT / "training"))

from app.features import CATEGORICAL_IDX, FEATURES  # noqa: E402
from data import frame_to_features, load_month  # noqa: E402
from export import export_npz  # noqa: E402

MODELS = ROOT / "artifacts" / "models"
REPLAY = ROOT / "data" / "replay"
TRAIN_ROWS = 600_000
REPLAY_ROWS = 200_000
SEED = 7


def make_pipeline(max_iter: int, max_leaf_nodes: int) -> Pipeline:
    enc = ColumnTransformer(
        [
            (
                "zones",
                TargetEncoder(target_type="continuous", cv=KFold(5, shuffle=True, random_state=SEED)),
                CATEGORICAL_IDX,
            )
        ],
        remainder="passthrough",
    )
    model = HistGradientBoostingRegressor(
        max_iter=max_iter,
        max_leaf_nodes=max_leaf_nodes,
        learning_rate=0.1,
        early_stopping=False,
        random_state=SEED,
    )
    return Pipeline([("enc", enc), ("hgb", model)])


def sample(df: pd.DataFrame, n: int) -> pd.DataFrame:
    return df.sample(n=min(n, len(df)), random_state=SEED)


def xy(df: pd.DataFrame) -> tuple[np.ndarray, np.ndarray]:
    X = frame_to_features(df)[FEATURES].to_numpy(dtype=np.float64)
    return X, df.duration_s.to_numpy(dtype=np.float64)


def fit(name: str, X: np.ndarray, y: np.ndarray, max_iter=200, max_leaf_nodes=31) -> Pipeline:
    t = time.time()
    pipe = make_pipeline(max_iter, max_leaf_nodes)
    pipe.fit(X, np.log1p(y))
    print(f"trained {name} in {time.time() - t:.1f}s")
    return pipe


def predict(pipe: Pipeline, X: np.ndarray) -> np.ndarray:
    return np.expm1(pipe.predict(X))


def main() -> None:
    MODELS.mkdir(parents=True, exist_ok=True)
    (ROOT / "artifacts" / "sklearn").mkdir(parents=True, exist_ok=True)
    REPLAY.mkdir(parents=True, exist_ok=True)
    jan, feb, mar = load_month("2024-01"), load_month("2024-02"), load_month("2024-03")
    print(f"clean rows: jan={len(jan)} feb={len(feb)} mar={len(mar)}")

    Xj, yj = xy(sample(jan, TRAIN_ROWS))
    Xf, yf = xy(sample(feb, TRAIN_ROWS))
    rng = np.random.default_rng(SEED)

    models = {
        "baseline": fit("baseline", Xj, yj),
        "retrain_feb": fit("retrain_feb", Xf, yf),
        "tuned": fit("tuned", Xj, yj, max_iter=400, max_leaf_nodes=63),
        "shuffled": fit("shuffled", Xj, rng.permutation(yj)),
    }

    # Replay stream: a contiguous block of March trips starting Monday 2024-03-11, in pickup order.
    start = pd.Timestamp("2024-03-11")
    block = mar[mar.tpep_pickup_datetime >= start].head(REPLAY_ROWS)
    replay = pd.DataFrame(
        {
            "pickup_datetime": block.tpep_pickup_datetime.dt.strftime("%Y-%m-%dT%H:%M:%S"),
            "trip_distance": block.trip_distance.round(2),
            "passenger_count": block.passenger_count,
            "pu_location": block.PULocationID,
            "do_location": block.DOLocationID,
            "duration_s": block.duration_s.astype(int),
        }
    )
    replay.to_csv(REPLAY / "replay.csv", index=False)
    print(f"replay rows={len(replay)} from {replay.pickup_datetime.iloc[0]} to {replay.pickup_datetime.iloc[-1]}")

    Xr, yr = xy(block)
    report = {"train_rows": TRAIN_ROWS, "holdout": "2024-03 replay block", "holdout_rows": len(yr), "models": {}}
    for name, pipe in models.items():
        p = predict(pipe, Xr)
        mae = float(np.mean(np.abs(p - yr)))
        mape = float(np.median(np.abs(p - yr) / yr))
        report["models"][name] = {"mae_s": round(mae, 1), "median_ape": round(mape, 4)}
        joblib.dump(pipe, ROOT / "artifacts" / "sklearn" / f"{name}.joblib", compress=3)
        export_npz(pipe, MODELS / f"{name}.npz", version=name)
        print(f"{name:12s} holdout MAE={mae:7.1f}s  median APE={mape:.3f}")
    naive = float(np.mean(np.abs(np.median(yj) - yr)))
    report["naive_median_mae_s"] = round(naive, 1)
    print(f"naive median baseline MAE={naive:.1f}s")
    (ROOT / "artifacts" / "training_report.json").write_text(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
