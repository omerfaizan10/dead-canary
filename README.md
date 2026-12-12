# Dead Canary

Automated canary releases for an ML prediction service, with rollback on system metrics and on model quality.

## The problem

A team ships a new version of a model service. It passes CI, the pods are healthy, and the dashboards are green. Then customers notice that ETAs are off, or that some requests fail, before anyone on the team does. Rollback is a manual `kubectl` session that starts after the complaint.

The two hard parts:

1. **Model bugs do not crash.** A model trained on shuffled labels, a feature in the wrong unit, or an hour computed in the wrong timezone all return HTTP 200 with a plausible number. Only the prediction distribution and, later, the real outcome can tell.
2. **Ground truth is late.** For a trip-duration model the true label arrives when the trip ends, minutes after the prediction. A release check has to wait for labels without exposing everyone in the meantime.

## What I built

Every new version of a trip-duration service goes out as a canary on part of live traffic. Argo Rollouts runs background analysis every 15 seconds against Prometheus and compares the canary with the stable version on four checks. If any check fails twice, the rollout aborts and traffic goes back to stable with no human involved. If the canary survives all steps, it is promoted.

```
 replayer (real NYC trips, 40 req/s) ──► Service ──► predictor pods (stable RS + canary RS)
        │  delayed labels (trip end, 60x)                    │ /metrics (latency, status)
        ▼                                                    ▼
 quality monitor: per-release windows ───────────────► Prometheus ◄── AnalysisRun (every 15 s)
 (prediction shift, abs log error)                                       │
                                                         Argo Rollouts: promote or abort
```

| Check                 | Source                                   | Fails when                                                          | Why                                            |
| --------------------- | ---------------------------------------- | ------------------------------------------------------------------- | ---------------------------------------------- |
| error rate            | replayer, per release hash               | canary non-200 share over 2 min > 0.5% (min 200 requests)           | crashes on some inputs                         |
| p95 latency delta     | service histogram, per pod-template hash | canary p95 minus stable p95 > 50 ms                                 | slow dependencies, regressions                 |
| prediction shift      | quality monitor                          | abs. difference in mean log prediction > 0.17 (min 500 predictions) | unit and feature bugs, before any label exists |
| delayed-label quality | quality monitor                          | canary mean abs. log error minus stable > 0.032 (min 500 labels)    | anything that makes the model worse            |

### Why NYC taxi trip duration

The [NYC TLC trip records](https://www.nyc.gov/site/tlc/about/tlc-trip-record-data.page) are real, public and large, and trip duration has exactly the property that makes model monitoring hard: the label is not known when the prediction is made, only at dropoff. Replaying trips in pickup order gives a natural live stream, and the dropoff time gives a natural label delay. I use January 2024 to train, February 2024 for the retrain release, 4 to 6 March for threshold calibration, and 11 March onward as the live stream. The calibration days are never replayed.

One simplification: I use the metered `trip_distance` as a feature. At request time a dispatch system would have a route-planner distance estimate instead. It is a reasonable proxy, but it makes the model look better than a real ETA model would.

### The model and the image

TargetEncoder on pickup and dropoff zone plus a HistGradientBoostingRegressor on `log1p(duration)`, trained on 600k January trips. On the 200k-trip replay block it scores **218.5 s MAE** against 526.0 s for always predicting the median.

The serving image does not ship scikit-learn. Training exports the fitted encodings and tree arrays to a plain `.npz` file (no pickle), and a short pure-Python scorer walks the trees. A test checks it matches scikit-learn exactly (rtol 1e-9) on real trips. That took the image from 473 MB (python slim plus scikit-learn) to 179 MB on `gcr.io/distroless/python3-debian13:nonroot`: no shell, no package manager, uid 65532, read-only root filesystem, all capabilities dropped. The replayer image is 117 MB.

### Thresholds come from calibration, not from the benchmark

`training/calibrate.py` scores every release offline on the calibration days, then builds a null distribution: canary and stable both serving the baseline, 4000 windows sampled the way the live monitor sees them (contiguous slices of the stream, 20/80 random split, 500 canary samples, the minimum the queries gate on). The quality threshold is the null's 99.9th percentile. The shift threshold is the larger of the null 99.9th percentile and what a normal monthly retrain moves predictions (0.169), because a better model that shifts predictions is not a bad release. A test fails if the YAML and the calibration output disagree.

## The fault-injection benchmark

Nine releases, each shipped by changing only the Rollout's image tag:

| release               | expected | what is wrong                                                            | offline MAE (baseline 216.5 s) |
| --------------------- | -------- | ------------------------------------------------------------------------ | ------------------------------ |
| noop-rebuild          | good     | nothing; A/A test of the pipeline                                        | 216.5 s                        |
| retrain-feb           | good     | nothing; February retrain                                                | 203.8 s                        |
| tuned-hgb             | good     | nothing; more trees and leaves                                           | 212.4 s                        |
| crash-zero-passengers | bad      | divides by passenger_count; about 1% of real trips log 0 and get a 500   | n/a                            |
| slow-upstream         | bad      | blocking enrichment call on the request path (simulated, 120 ms median)  | n/a                            |
| shuffled-labels       | bad      | training pipeline shuffled the target; valid artifact, noise predictions | 536.7 s                        |
| km-units              | bad      | distance converted to km before scoring                                  | 329.2 s                        |
| utc-hour              | bad      | pickup hour derived as if UTC                                            | 277.2 s                        |
| swapped-locations     | bad      | pickup and dropoff zone columns swapped                                  | 238.7 s                        |

The fault code lives in `service/app/faults.py` and is selected by the release image's `RELEASE_FAULT`. With it unset, no fault code path runs.

### How each number is measured

- **Detection rate**: bad runs that ended in an automatic abort / all bad runs.
- **False rollback rate**: good runs that were aborted / all good runs.
- **Detect**: from the first live request the canary answered to the AnalysisRun measurement that pushed a metric past its failure limit (timestamps from the AnalysisRun itself).
- **Time to rollback**: from the canary's first answered request to its last one, as seen by the replayer.
- **Traffic exposed**: requests answered by the canary / all requests in that same interval.

## Results

27 runs on a single-node kind cluster (9 releases x 3), all from `make bench`, raw records in `bench/results/runs/final/`, summary in `bench/results/summary.md`. Zero harness errors.

| | |
|---|---|
| Bad releases rolled back automatically | **14 of 18 (77.8%)** |
| Good releases rolled back by mistake | **0 of 9 (0%)** |
| Median detection, first canary request to failing measurement | 83.8 s |
| Median time to rollback, first to last canary response | 92.8 s |
| Median share of live traffic a bad canary served while live | 20.1% (max 28.1%) |
| Median time to promote a good release | 252.9 s |

| release | rolled back | caught by | detect | rollback | traffic exposed |
|---|---|---|---|---|---|
| noop-rebuild (good) | 0/3 | - | - | - | - |
| retrain-feb (good) | 0/3 | - | - | - | - |
| tuned-hgb (good) | 0/3 | - | - | - | - |
| crash-zero-passengers | 3/3 | error rate | 56.9 s | 62.0 s | 20.4% |
| slow-upstream | 3/3 | p95 latency | 23.4 s | 28.9 s | 19.4% |
| shuffled-labels | 3/3 | delayed-label quality | 99.6 s | 105.7 s | 20.1% |
| km-units | 3/3 | prediction shift | 88.3 s | 98.4 s | 20.0% |
| utc-hour | 2/3 | prediction shift | 83.0 s | 92.2 s | 19.7% |
| swapped-locations | 0/3 | - | - | - | - |

(Per-release times are medians over the rolled-back runs.)

What I take from it:

- **Every caught release was stopped in the first canary step.** Exposure sits at about 20% because the abort always landed while the canary was one pod of five. Without the canary, each of these would have reached 100% of traffic.
- **System faults are fast, model faults wait for data.** Latency was caught in about 25 s. Model faults need 500 predictions or 500 returned labels before the gate even evaluates, which at 40 req/s and 20% weight is a bit over a minute, plus two failed measurements. That is the price of not rolling back good releases on noise, and it held: 0 of 9 good releases were rolled back, including a retrain that genuinely moves predictions.
- **The crash release is caught, but slowly at this threshold.** About 1% of trips have 0 passengers, so the canary returned 7 to 14 errors per run. One run took 171 s because the 2 minute error share hovered near the 0.5% limit until the canary went to 50%. A stricter limit or a stable-relative comparison would be quicker.
- **utc-hour depends on the hour being replayed.** The replayer loops over two days of trips. When the stream was in hours where a 4 hour shift changes congestion (runs 1 and 2) the shift was 0.27 and the label gap 0.13, far past the limits. In run 3 the shift was 0.056 and the label gap was slightly negative, so the release looked fine for those hours and was promoted. A time-of-day bug can hide behind the time of day of the canary window.
- **swapped-locations was never caught.** It costs about 10% MAE offline. Live, the label gap was 0.012 to 0.020 against a limit of 0.032. My offline calibration put the per-window detection power for this fault at about 11%, so this miss was expected. Catching it would take a longer canary or a paired comparison (scoring the same requests with both models in shadow) rather than a looser threshold.

### Caveats

- Traffic is replayed at a fixed 40 req/s and labels are compressed 60x. Real label delays are minutes; the logic is the same, the clock is not.
- The slow-upstream fault is a simulated blocking wait, not a real dependency.
- Without a service mesh the split is by replica count (one pod of five, then three), so the exposure numbers are coarse.
- The host was shared with unrelated workloads. An earlier attempt stalled when the machine hit a load average of 14 and kubelet probes timed out. That run is excluded as an environment failure. Every run in `final` completed.


## Run it

Requirements: Docker, kind, kubectl, helm, the Argo Rollouts kubectl plugin, uv. About 6 GB free for Docker.

```bash
make venv        # .venv with Python 3.12
make data        # download TLC data, train, calibrate (about 1 minute after download)
make up          # kind cluster, Argo Rollouts and Prometheus via Helm, images, app via Kustomize
make bench       # 9 releases x 3 runs, about 90 minutes; REPEATS=1 for a shorter pass
make ui          # results and timelines at http://localhost:3108
make down        # delete the cluster
```

`make test`, `make lint` and `make ci-local` (lint, tests, image build, Trivy, SBOM) run the CI steps locally.

## CI/CD

- `.github/workflows/ci.yml`: ruff, hadolint, kustomize render, train and calibrate on real data, pytest, image build, Trivy (HIGH and CRITICAL, fixed only, fails the job), SPDX SBOM with Syft.
- `.github/workflows/release.yml`: on a `v*` tag, scan before push, push to GHCR, SBOM, keyless cosign signature and SBOM attestation bound to the digest, then `cosign verify` against the workflow identity.

All actions are pinned to commit SHAs. I validated both files with actionlint and ran `ci.yml` under `act`: the lint job passes and the data job trains and calibrates, but act's local artifact server rejects `upload-artifact` v7, so the test and image jobs (which download that artifact) did not run there. I ran their steps directly instead: pytest passes (28 tests), Trivy found 0 fixable HIGH or CRITICAL vulnerabilities in either image, Syft produced SPDX SBOMs (55 and 47 packages), and `make ci-local` signs and verifies the SBOMs with cosign using a throwaway key. I have not run them on GitHub because the repository is not pushed, and keyless signing needs GitHub's OIDC token, so the signing step is untested.

## Repository

```
service/       FastAPI predictor, npz scorer, fault catalogue, Dockerfile
replayer/      traffic replayer and delayed-label quality monitor, Dockerfile
training/      data download, training, npz export, threshold calibration
deploy/        kind config, Helm values, Kustomize base (Rollout, AnalysisTemplates, Services)
bench/         release catalogue, per-release image build, harness, summary, UI export
tests/         unit, parity, service, monitor and manifest tests
ui/            Next.js site (port 3108): overview, run replays, faults, thresholds, pipeline
```
