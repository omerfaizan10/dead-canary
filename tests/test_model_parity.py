"""The serving scorer must reproduce scikit-learn exactly on real trips."""

import numpy as np
import pytest

from conftest import MODELS, REPLAY, SKLEARN

pytestmark = pytest.mark.skipif(
    not (SKLEARN / "baseline.joblib").exists() or not REPLAY.exists(),
    reason="run `make data` first to train models and build the replay stream",
)


@pytest.mark.parametrize("name", ["baseline", "retrain_feb", "tuned", "shuffled"])
def test_npz_scorer_matches_sklearn(name):
    import joblib
    import pandas as pd

    from app.model import TreeModel
    from calibrate import build_rows

    df = pd.read_csv(REPLAY).head(2000)
    X = build_rows(df, "none")
    expected = np.expm1(joblib.load(SKLEARN / f"{name}.joblib").predict(X))
    got = TreeModel(MODELS / f"{name}.npz").predict_seconds(X)
    np.testing.assert_allclose(got, expected, rtol=1e-9)


def test_baseline_beats_naive_median():
    import json

    from conftest import ROOT

    report = json.loads((ROOT / "artifacts" / "training_report.json").read_text())
    assert report["models"]["baseline"]["mae_s"] < 0.6 * report["naive_median_mae_s"]
