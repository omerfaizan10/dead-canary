"""Export a fitted scikit-learn pipeline to the .npz format served by app.model.TreeModel."""

from __future__ import annotations

from pathlib import Path

import numpy as np
from sklearn.pipeline import Pipeline


def export_npz(pipe: Pipeline, path: Path, version: str) -> None:
    enc = pipe.named_steps["enc"]
    hgb = pipe.named_steps["hgb"]
    names = [name for name, _, _ in enc.transformers_]
    assert names == ["zones", "remainder"], names
    te = enc.named_transformers_["zones"]
    cat_cols = list(enc.transformers_[0][2])
    passthrough_cols = list(enc.transformers_[1][2])
    assert hgb.n_trees_per_iteration_ == 1

    feature, threshold, left, right, is_leaf, value, roots = [], [], [], [], [], [], []
    offset = 0
    for (pred,) in hgb._predictors:
        nodes = pred.nodes
        assert not nodes["is_categorical"].any()
        roots.append(offset)
        feature.append(nodes["feature_idx"])
        threshold.append(nodes["num_threshold"])
        left.append(nodes["left"].astype(np.int64) + offset)
        right.append(nodes["right"].astype(np.int64) + offset)
        is_leaf.append(nodes["is_leaf"])
        value.append(nodes["value"])
        offset += len(nodes)

    arrays = {
        "version": np.array(version),
        "cat_cols": np.array(cat_cols),
        "passthrough_cols": np.array(passthrough_cols),
        "target_mean": np.array(float(te.target_mean_)),
        "baseline": np.array(float(np.ravel(hgb._baseline_prediction)[0])),
        "roots": np.array(roots, dtype=np.int64),
        "feature": np.concatenate(feature).astype(np.int64),
        "threshold": np.concatenate(threshold).astype(np.float64),
        "left": np.concatenate(left),
        "right": np.concatenate(right),
        "is_leaf": np.concatenate(is_leaf).astype(np.uint8),
        "value": np.concatenate(value).astype(np.float64),
    }
    for i, (cats, encs) in enumerate(zip(te.categories_, te.encodings_, strict=False)):
        arrays[f"cats_{i}"] = np.asarray(cats, dtype=np.float64)
        arrays[f"enc_{i}"] = np.asarray(encs, dtype=np.float64)
    np.savez_compressed(path, **arrays)
