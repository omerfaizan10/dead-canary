import raw from "@/data/bench.json";

export type Measurement = { t: number; phase: string; value: string };
export type Point = {
  t: number;
  share: number | null;
  errors: number;
  canary_male: number | null;
  stable_male: number | null;
  canary_mlog: number | null;
  stable_mlog: number | null;
  canary_labels: number;
  step: number | null;
  abort: boolean;
};
export type Run = {
  id: string;
  release: string;
  expect: "good" | "bad";
  repeat: number;
  outcome: "promoted" | "rolled_back";
  story: string;
  canary_hash: string;
  stable_hash: string;
  failed_metric: string | null;
  message: string | null;
  detect_s: number | null;
  time_to_rollback_s: number | null;
  time_to_promote_s: number | null;
  traffic_exposed_pct: number | null;
  canary_responses: number;
  canary_codes: Record<string, number>;
  ship_offset_s: number | null;
  points: Point[];
  metrics: Record<string, Measurement[]>;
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
  caught_by: string[];
  median_detect_s: number | null;
  median_time_to_rollback_s: number | null;
  median_traffic_exposed_pct: number | null;
  median_time_to_promote_s: number | null;
};
export type Summary = {
  tag: string;
  total_runs: number;
  valid_runs: number;
  harness_errors: number;
  bad_runs: number;
  good_runs: number;
  detection_rate_pct: number | null;
  false_rollback_rate_pct: number | null;
  median_detect_s: number | null;
  median_time_to_rollback_s: number | null;
  median_traffic_exposed_pct: number | null;
  max_traffic_exposed_pct: number | null;
  median_time_to_promote_s: number | null;
  thresholds: Record<string, number>;
  releases: ReleaseRow[];
};
export type Bench = {
  summary: Summary;
  calibration: {
    thresholds: Record<string, number>;
    offline_mae_s: Record<string, number>;
    window_requests: number;
    trials: number;
  };
  training: {
    models: Record<string, { mae_s: number; median_ape: number }>;
    naive_median_mae_s: number;
    train_rows: number;
  };
  runs: Run[];
};

export const bench = raw as unknown as Bench;

export const METRIC_LABEL: Record<string, string> = {
  "error-rate": "error rate",
  "latency-p95-delta": "p95 latency vs stable",
  "prediction-shift": "prediction shift",
  "delayed-label-quality": "delayed-label accuracy",
};

export const METRIC_LIMIT: Record<string, number> = {
  "error-rate": 0.005,
  "latency-p95-delta": 0.05,
  "prediction-shift": 0.17,
  "delayed-label-quality": 0.032,
};

export function fmt(
  v: number | null | undefined,
  digits = 0,
  unit = "",
): string {
  if (v === null || v === undefined || Number.isNaN(v)) return "n/a";
  return `${v.toFixed(digits)}${unit}`;
}

export function parseValue(v: string): number | null {
  if (!v || v === "[]") return null;
  const m = v.match(/-?\d+(\.\d+)?(e-?\d+)?/i);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}
