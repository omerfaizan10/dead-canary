import raw from "@/data/site.json";

export type MetricName =
  | "error-rate"
  | "latency-p95-delta"
  | "prediction-shift"
  | "delayed-label-quality";

export const METRICS: MetricName[] = [
  "error-rate",
  "latency-p95-delta",
  "prediction-shift",
  "delayed-label-quality",
];

export type Peak = {
  max: number | null;
  n: number;
  failed: number;
  values: number[];
};

export type RunRow = {
  id: string;
  release: string;
  expect: "good" | "bad";
  repeat: number;
  outcome: "promoted" | "rolled_back";
  story: string;
  canary_hash: string;
  stable_hash: string;
  failed_metric: MetricName | null;
  message: string | null;
  detect_s: number | null;
  time_to_rollback_s: number | null;
  time_to_promote_s: number | null;
  traffic_exposed_pct: number | null;
  canary_responses: number;
  canary_errors: number;
  end_s: number;
  peaks: Record<MetricName, Peak>;
  monitor_peak: Record<
    "prediction-shift" | "delayed-label-quality",
    number | null
  >;
  spark: [number, number][];
};

export type ReleaseRow = {
  name: string;
  expect: "good" | "bad";
  story: string;
  offline_mae_s: number | null;
  runs: number;
  valid_runs: number;
  rolled_back: number;
  promoted: number;
  caught_by: MetricName[];
  median_detect_s: number | null;
  median_time_to_rollback_s: number | null;
  median_traffic_exposed_pct: number | null;
  median_canary_responses: number | null;
  median_time_to_promote_s: number | null;
};

export type Summary = {
  tag: string;
  total_runs: number;
  valid_runs: number;
  harness_errors: number;
  bad_runs: number;
  good_runs: number;
  detection_rate_pct: number;
  false_rollback_rate_pct: number;
  median_detect_s: number;
  median_time_to_rollback_s: number;
  median_traffic_exposed_pct: number;
  max_traffic_exposed_pct: number;
  median_time_to_promote_s: number;
  releases: ReleaseRow[];
};

export type CalibrationRelease = {
  shift_median: number;
  male_diff_median: number;
  mae_ratio_median: number;
  single_window_flag_rate: number;
};

export type Site = {
  summary: Summary;
  calibration: {
    calibration_block: string;
    window_requests: number;
    canary_share: number;
    trials: number;
    thresholds: {
      prediction_shift: number;
      prediction_shift_null_p999: number;
      prediction_shift_retrain_p999: number;
      male_diff: number;
    };
    offline_mae_s: Record<string, number>;
    per_release: Record<string, CalibrationRelease>;
  };
  training: {
    train_rows: number;
    holdout: string;
    holdout_rows: number;
    models: Record<string, { mae_s: number; median_ape: number }>;
    naive_median_mae_s: number;
  };
  limits: Record<MetricName, number>;
  faults: Record<string, string>;
  runs: RunRow[];
};

export const site = raw as unknown as Site;

/** Replay file for one run (ui/data/runs/<id>.json). */
export type ReplayPoint = {
  t: number;
  step: number | null;
  phase: string;
  abort: boolean;
  share: number | null;
  cc: number;
  ce: number;
  cp: number;
  cl: number;
  shift: number | null;
  qual: number | null;
  err2m: number | null;
  n2m: number;
  cmae: number | null;
  smae: number | null;
};
export type Measurement = { t: number; v: number | null; failed: boolean };
export type Replay = {
  id: string;
  ship_s: number;
  points: ReplayPoint[];
  measurements: Record<MetricName, Measurement[]>;
};

export const METRIC_LABEL: Record<MetricName, string> = {
  "error-rate": "error rate",
  "latency-p95-delta": "p95 latency vs stable",
  "prediction-shift": "prediction shift",
  "delayed-label-quality": "delayed-label quality",
};

/** How each check is computed, in one line, as configured in the AnalysisTemplates. */
export const METRIC_RULE: Record<MetricName, string> = {
  "error-rate":
    "Canary non-200 share over 2 min, once it has served 200 requests.",
  "latency-p95-delta": "Canary p95 latency minus stable p95, over 1 min.",
  "prediction-shift":
    "Absolute difference in mean log prediction, canary vs stable, once the canary has 500 predictions in the 3 min window.",
  "delayed-label-quality":
    "Canary mean absolute log error minus stable, on trips whose true duration has come back, once there are 500 such labels.",
};

/** Minimum sample each query gates on, and the field of a replay point that counts it. */
export const METRIC_GATE: Record<
  MetricName,
  { n: number; field: "n2m" | "cp" | "cl"; what: string } | null
> = {
  "error-rate": { n: 200, field: "n2m", what: "canary responses in 2 min" },
  "latency-p95-delta": null,
  "prediction-shift": { n: 500, field: "cp", what: "canary predictions" },
  "delayed-label-quality": { n: 500, field: "cl", what: "labels returned" },
};

export function fmtMetric(m: MetricName, v: number | null | undefined): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "n/a";
  if (m === "error-rate") return `${(v * 100).toFixed(2)}%`;
  if (m === "latency-p95-delta") {
    const ms = Math.round(v * 1000);
    return `${ms > 0 ? "+" : ""}${ms === 0 ? 0 : ms} ms`;
  }
  if (m === "delayed-label-quality")
    return `${v >= 0 ? "+" : ""}${v.toFixed(3)}`;
  return v.toFixed(3);
}

export function fmt(
  v: number | null | undefined,
  digits = 0,
  unit = "",
): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "n/a";
  return `${v.toFixed(digits)}${unit}`;
}

/** Map from release name to its key in the calibration output. */
export const CALIBRATION_KEY: Record<string, string | null> = {
  "noop-rebuild": "baseline",
  "retrain-feb": "retrain_feb",
  "tuned-hgb": "tuned",
  "shuffled-labels": "shuffled_labels",
  "km-units": "km_units",
  "utc-hour": "utc_hour",
  "swapped-locations": "swapped_locations",
  "crash-zero-passengers": null,
  "slow-upstream": null,
};

export function runLabel(r: { release: string; repeat: number }) {
  return `${r.release} #${r.repeat}`;
}

export function verdict(r: RunRow): "caught" | "missed" | "promoted" | "false" {
  if (r.expect === "bad")
    return r.outcome === "rolled_back" ? "caught" : "missed";
  return r.outcome === "promoted" ? "promoted" : "false";
}

export const VERDICT_TEXT = {
  caught: "rolled back",
  missed: "promoted, missed",
  promoted: "promoted",
  false: "rolled back by mistake",
} as const;
