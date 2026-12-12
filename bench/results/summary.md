# Benchmark final

- Bad releases caught: 14/18 (77.8%)
- Good releases wrongly rolled back: 0/9 (0.0%)
- Median detection after first canary request: 83.8 s
- Median time to rollback (first to last canary response): 92.8 s
- Median share of traffic served by a bad canary before rollback: 20.1%
- Harness errors: 0

| release | expect | rolled back / runs | caught by | detect s | rollback s | traffic exposed % |
|---|---|---|---|---|---|---|
| noop-rebuild | good | 0/3 | - | - | - | - |
| retrain-feb | good | 0/3 | - | - | - | - |
| tuned-hgb | good | 0/3 | - | - | - | - |
| crash-zero-passengers | bad | 3/3 | error-rate | 56.9 | 62.0 | 20.4 |
| slow-upstream | bad | 3/3 | latency-p95-delta | 23.4 | 28.9 | 19.4 |
| shuffled-labels | bad | 3/3 | delayed-label-quality | 99.6 | 105.7 | 20.1 |
| km-units | bad | 3/3 | prediction-shift | 88.3 | 98.4 | 20.0 |
| utc-hour | bad | 2/3 | prediction-shift | 83.0 | 92.2 | 19.7 |
| swapped-locations | bad | 0/3 | - | - | - | - |
