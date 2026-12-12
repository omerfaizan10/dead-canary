"""Static checks on the deploy manifests."""

import json
import re
import shutil
import subprocess

import pytest
import yaml

from conftest import ROOT

BASE = ROOT / "deploy" / "k8s" / "base"


def docs(name):
    return [d for d in yaml.safe_load_all((BASE / name).read_text()) if d]


def test_rollout_runs_background_analysis_on_both_templates():
    (ro,) = docs("predictor-rollout.yaml")
    canary = ro["spec"]["strategy"]["canary"]
    names = {t["templateName"] for t in canary["analysis"]["templates"]}
    assert names == {"system-health", "model-quality"}
    args = {a["name"]: a["valueFrom"]["podTemplateHashValue"] for a in canary["analysis"]["args"]}
    assert args == {"canary-hash": "Latest", "stable-hash": "Stable"}
    assert canary["steps"][0] == {"setWeight": 20}


@pytest.mark.parametrize("name,kind", [("predictor-rollout.yaml", "Rollout"), ("replayer.yaml", "Deployment")])
def test_workloads_are_locked_down(name, kind):
    (w,) = docs(name)
    assert w["kind"] == kind
    pod = w["spec"]["template"]["spec"]
    assert pod["securityContext"]["runAsNonRoot"] is True
    for c in pod["containers"]:
        sc = c["securityContext"]
        assert sc["readOnlyRootFilesystem"] is True
        assert sc["allowPrivilegeEscalation"] is False
        assert sc["capabilities"]["drop"] == ["ALL"]


def test_model_quality_thresholds_match_calibration():
    calib_path = ROOT / "artifacts" / "calibration.json"
    if not calib_path.exists():
        pytest.skip("run `make data` first")
    thr = json.loads(calib_path.read_text())["thresholds"]
    tmpl = {d["metadata"]["name"]: d for d in docs("analysis-templates.yaml")}
    metrics = {m["name"]: m for m in tmpl["model-quality"]["spec"]["metrics"]}

    def limit(metric):
        return float(re.search(r"<= ([0-9.]+)$", metrics[metric]["successCondition"]).group(1))

    assert limit("prediction-shift") == pytest.approx(thr["prediction_shift"], abs=0.005)
    assert limit("delayed-label-quality") == pytest.approx(thr["male_diff"], abs=0.0005)


@pytest.mark.skipif(shutil.which("kubectl") is None, reason="kubectl not installed")
def test_kustomize_renders():
    out = subprocess.run(["kubectl", "kustomize", str(BASE)], capture_output=True, text=True, check=True).stdout
    kinds = [d["kind"] for d in yaml.safe_load_all(out) if d]
    assert kinds.count("AnalysisTemplate") == 2 and "Rollout" in kinds
