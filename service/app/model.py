"""Dependency-light scorer for the exported gradient-boosted model.

Training uses scikit-learn (TargetEncoder on the two zone columns, then a
HistGradientBoostingRegressor on log1p(duration)). Serving does not need
scikit-learn or scipy: training exports the fitted encodings and tree arrays to a
plain .npz file (no pickle), and this module walks the trees. A parity test checks
that predictions match scikit-learn on real trips.
"""

from __future__ import annotations

import math
from pathlib import Path

import numpy as np


class TreeModel:
    def __init__(self, path: str | Path):
        with np.load(path, allow_pickle=False) as z:
            self.cat_cols = [int(c) for c in z["cat_cols"]]
            self.passthrough_cols = [int(c) for c in z["passthrough_cols"]]
            self.target_mean = float(z["target_mean"])
            self.encodings = [
                dict(zip(z[f"cats_{i}"].tolist(), z[f"enc_{i}"].tolist(), strict=False))
                for i in range(len(self.cat_cols))
            ]
            self.baseline = float(z["baseline"])
            self.roots = z["roots"].tolist()
            self.feature = z["feature"].tolist()
            self.threshold = z["threshold"].tolist()
            self.left = z["left"].tolist()
            self.right = z["right"].tolist()
            self.is_leaf = z["is_leaf"].astype(bool).tolist()
            self.value = z["value"].tolist()
            self.version = str(z["version"])

    def _transform(self, row: list[float]) -> list[float]:
        # Same column layout the fitted ColumnTransformer produced: encoded zones first.
        enc = [self.encodings[i].get(row[c], self.target_mean) for i, c in enumerate(self.cat_cols)]
        return enc + [row[c] for c in self.passthrough_cols]

    def predict_log(self, row: list[float]) -> float:
        x = self._transform(row)
        total = self.baseline
        feature, threshold, left, right, is_leaf, value = (
            self.feature,
            self.threshold,
            self.left,
            self.right,
            self.is_leaf,
            self.value,
        )
        for node in self.roots:
            while not is_leaf[node]:
                node = left[node] if x[feature[node]] <= threshold[node] else right[node]
            total += value[node]
        return total

    def predict_seconds(self, rows: np.ndarray) -> np.ndarray:
        return np.array([math.expm1(self.predict_log(r)) for r in rows.tolist()])
