"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import MiniStrip from "./MiniStrip";
import {
  CALIBRATION_KEY,
  type CalibrationRelease,
  fmt,
  fmtMetric,
  METRIC_LABEL,
  type MetricName,
  type ReleaseRow,
  type RunRow,
  VERDICT_TEXT,
  verdict,
} from "@/lib/data";
import { useWidth } from "@/lib/useWidth";

/** My notes on each release, condensed from the README's results discussion. */
const NOTES: Record<string, string[]> = {
  "noop-rebuild": [
    "Same model, same code, new image. If anything rolls this back, the checks are reacting to noise. It was promoted all three times.",
  ],
  "retrain-feb": [
    "A routine monthly retrain genuinely moves predictions. That is why the shift limit is the larger of the null 99.9th percentile and what this retrain moves offline: a better model that shifts predictions is not a bad release. It was promoted all three times.",
  ],
  "tuned-hgb": [
    "Twice the trees and leaves on the same January data. Marginally better offline, promoted all three times.",
  ],
  "crash-zero-passengers": [
    "About 1% of trips have 0 passengers, so the canary returned 7 to 14 errors per run. One run took 171 s because the 2 minute error share hovered near the 0.5% limit until the canary went to 50%.",
    "A stricter limit or a comparison relative to stable would be quicker.",
  ],
  "slow-upstream": [
    "System faults are fast. The p95 latency check caught this in about 25 s, on its first two measurements with data.",
    "The slow call is a simulated blocking wait, not a real dependency.",
  ],
  "shuffled-labels": [
    "The artifact is valid and serves fine, so nothing crashes and the predictions sit around the mean, which keeps the prediction shift small. Only the returned labels show it, and the quality check waits for 500 of them before it evaluates.",
  ],
  "km-units": [
    "Distances 1.6 times too long push every prediction up. The label-free prediction shift check failed twice first; in all three runs the label check had failed once by then, one measurement behind.",
  ],
  "utc-hour": [
    "This depends on the hour being replayed. The replayer loops over two days of trips. When the stream was in hours where a 4 hour shift changes congestion (runs 1 and 2) the shift was 0.27 and the label gap 0.13, far past the limits.",
    "In run 3 the shift was 0.056 and the label gap was slightly negative, so the release looked fine for those hours and was promoted. A time-of-day bug can hide behind the time of day of the canary window.",
  ],
  "swapped-locations": [
    "Never caught. It costs about 10% MAE offline. Live, the label gap peaked between 0.017 and 0.024, under the 0.032 limit. My offline calibration put the per-window detection power for this fault at about 11%, so this miss was expected.",
    "Catching it would take a longer canary or a paired comparison (scoring the same requests with both models in shadow) rather than a looser threshold, which would start rolling back honest retrains.",
  ],
};

/** The check most relevant to each release, used for its per-run peak readout. */
const FOCUS: Record<string, MetricName> = {
  "noop-rebuild": "delayed-label-quality",
  "retrain-feb": "prediction-shift",
  "tuned-hgb": "delayed-label-quality",
  "crash-zero-passengers": "error-rate",
  "slow-upstream": "latency-p95-delta",
  "shuffled-labels": "delayed-label-quality",
  "km-units": "prediction-shift",
  "utc-hour": "prediction-shift",
  "swapped-locations": "delayed-label-quality",
};

function DetectBoard({
  releases,
  runs,
  selected,
  onSelect,
}: {
  releases: ReleaseRow[];
  runs: RunRow[];
  selected: string;
  onSelect: (n: string) => void;
}) {
  const [ref, width] = useWidth<HTMLDivElement>(700);
  const span = 200;
  const left = width < 520 ? 130 : 180;
  const right = 20;
  const x = (t: number) =>
    left + (Math.min(t, span) / span) * (width - left - right);
  const row = 30;
  const bad = releases.filter((r) => r.expect === "bad");
  const h = bad.length * row + 30;
  return (
    <div ref={ref}>
      <svg
        className="strip board"
        width={width}
        height={h}
        viewBox={`0 0 ${width} ${h}`}
        role="img"
        aria-label="Seconds from first canary request to the failing measurement, each run of each fault. Runs that were never caught sit in the missed column."
      >
        {[0, 50, 100, 150].map((t) => (
          <g key={t}>
            <line x1={x(t)} x2={x(t)} y1={4} y2={h - 22} stroke="var(--grid)" />
            <text x={x(t)} y={h - 6} textAnchor="middle">
              {t}s
            </text>
          </g>
        ))}
        <text x={x(span) - 2} y={h - 6} textAnchor="end">
          missed
        </text>
        {bad.map((rel, i) => {
          const y = 18 + i * row;
          const rs = runs.filter((r) => r.release === rel.name);
          const on = rel.name === selected;
          return (
            <g key={rel.name} onClick={() => onSelect(rel.name)} style={{ cursor: "pointer" }}>
              <rect x={0} y={y - row / 2} width={width} height={row} fill="transparent" />
              {on && (
                <rect
                  x={0}
                  y={y - row / 2}
                  width={width}
                  height={row}
                  fill="var(--highlight)"
                />
              )}
              <text x={6} y={y + 4} className={on ? "t-ink" : undefined}>
                {rel.name}
              </text>
              <line
                x1={left}
                x2={width - right}
                y1={y}
                y2={y}
                stroke="var(--rule)"
              />
              {rs.map((r, k) =>
                r.outcome === "rolled_back" && r.detect_s !== null ? (
                  <circle
                    key={r.id}
                    cx={x(r.detect_s)}
                    cy={y}
                    r={5}
                    fill="var(--accent)"
                    stroke="var(--surface)"
                  />
                ) : (
                  <circle
                    key={r.id}
                    cx={x(span) - 14 - k * 12}
                    cy={y}
                    r={5}
                    fill="var(--surface)"
                    stroke="var(--ink)"
                    strokeWidth={1.4}
                  />
                ),
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export default function FaultCatalog({
  releases,
  runs,
  calibration,
  faultDocs,
  limits,
  baselineMae,
}: {
  releases: ReleaseRow[];
  runs: RunRow[];
  calibration: Record<string, CalibrationRelease>;
  faultDocs: Record<string, string>;
  limits: Record<MetricName, number>;
  baselineMae: number;
}) {
  const [sel, setSel] = useState(
    releases.find((r) => r.expect === "bad")?.name ?? releases[0].name,
  );

  // keep the choice in the URL hash so a fault can be linked
  useEffect(() => {
    const h = decodeURIComponent(window.location.hash.slice(1));
    if (releases.some((r) => r.name === h)) setSel(h);
  }, [releases]);
  const choose = (n: string) => {
    setSel(n);
    history.replaceState(null, "", `#${n}`);
  };

  const rel = releases.find((r) => r.name === sel) ?? releases[0];
  const rs = runs.filter((r) => r.release === rel.name);
  const calKey = CALIBRATION_KEY[rel.name];
  const cal = calKey ? calibration[calKey] : null;
  const doc = faultDocs[rel.name.replaceAll("-", "_")];
  const focus = FOCUS[rel.name];
  const maxMae = Math.max(...releases.map((r) => r.offline_mae_s ?? 0));
  const missed = rel.expect === "bad" ? rel.promoted : rel.rolled_back;

  return (
    <div>
      <div className="board-wrap">
        <div className="chart-cap">
          <span>Detection time per run, every injected fault</span>
          <span>red: rolled back, open: promoted (missed)</span>
        </div>
        <DetectBoard
          releases={releases}
          runs={runs}
          selected={sel}
          onSelect={choose}
        />
      </div>

      <div className="catalog">
        <div className="cat-index" role="group" aria-label="Choose a release">
          {(["bad", "good"] as const).map((group) => (
            <div key={group}>
              <p className="label">
                {group === "bad" ? "Injected faults" : "Honest releases"}
              </p>
              <ul>
                {releases
                  .filter((r) => r.expect === group)
                  .map((r) => {
                    const miss =
                      r.expect === "bad" ? r.promoted : r.rolled_back;
                    return (
                      <li key={r.name}>
                        <button
                          type="button"
                          aria-pressed={r.name === sel}
                          onClick={() => choose(r.name)}
                        >
                          <span className="mono">{r.name}</span>
                          <span className={`mono score${miss ? " hit" : ""}`}>
                            {r.expect === "bad"
                              ? `${r.rolled_back}/${r.valid_runs}`
                              : `${r.promoted}/${r.valid_runs}`}
                          </span>
                        </button>
                      </li>
                    );
                  })}
              </ul>
            </div>
          ))}
        </div>

        <article className="cat-detail" aria-live="polite">
          <p className="label">
            {rel.expect === "bad" ? "Injected fault" : "Honest release"}
            {missed
              ? rel.expect === "bad"
                ? ", missed in some runs"
                : ", rolled back by mistake"
              : ""}
          </p>
          <h2 className="mono">{rel.name}</h2>
          <p className="lede">{rel.story}</p>
          {doc && (
            <p className="doc">
              <span className="mono">service/app/faults.py</span>: {doc}.
            </p>
          )}

          <dl className="facts mono">
            <div>
              <dt>{rel.expect === "bad" ? "rolled back" : "promoted"}</dt>
              <dd
                className={
                  missed ? "hit" : rel.expect === "good" ? "ok" : undefined
                }
              >
                {rel.expect === "bad" ? rel.rolled_back : rel.promoted} of{" "}
                {rel.valid_runs}
              </dd>
            </div>
            <div>
              <dt>caught by</dt>
              <dd>
                {rel.caught_by.map((m) => METRIC_LABEL[m]).join(", ") || "-"}
              </dd>
            </div>
            <div>
              <dt>median detect</dt>
              <dd>{fmt(rel.median_detect_s, 1, " s")}</dd>
            </div>
            <div>
              <dt>median rollback</dt>
              <dd>{fmt(rel.median_time_to_rollback_s, 1, " s")}</dd>
            </div>
            <div>
              <dt>median exposed</dt>
              <dd>{fmt(rel.median_traffic_exposed_pct, 1, "%")}</dd>
            </div>
          </dl>

          <h3>Offline damage</h3>
          {rel.offline_mae_s !== null && calKey ? (
            <div className="maebar">
              <div className="maebar-row">
                <span className="mono">baseline</span>
                <span className="bar">
                  <span
                    style={{ width: `${(baselineMae / maxMae) * 100}%` }}
                    className="bar-base"
                  />
                </span>
                <span className="mono">{fmt(baselineMae, 1, " s")}</span>
              </div>
              <div className="maebar-row">
                <span className="mono">this release</span>
                <span className="bar">
                  <span
                    style={{ width: `${(rel.offline_mae_s / maxMae) * 100}%` }}
                    className={
                      rel.offline_mae_s > baselineMae ? "bar-bad" : "bar-good"
                    }
                  />
                </span>
                <span className="mono">
                  {fmt(rel.offline_mae_s, 1, " s")} (
                  {rel.offline_mae_s >= baselineMae ? "+" : ""}
                  {fmt(
                    ((rel.offline_mae_s - baselineMae) / baselineMae) * 100,
                    1,
                    "%",
                  )}
                  )
                </span>
              </div>
              <p className="metric-note">
                MAE on the calibration days (4 to 6 March 2024), which the
                benchmark never replays.
              </p>
            </div>
          ) : (
            <p className="metric-note">
              Not a model change: the predictions are the baseline&apos;s, so
              offline MAE does not apply. The damage is{" "}
              {rel.name === "slow-upstream" ? "latency" : "failed requests"}.
            </p>
          )}

          {cal && (
            <>
              <h3>What calibration predicted</h3>
              <dl className="facts mono">
                <div>
                  <dt>median shift</dt>
                  <dd>{cal.shift_median.toFixed(3)}</dd>
                </div>
                <div>
                  <dt>median label gap</dt>
                  <dd>
                    {fmtMetric("delayed-label-quality", cal.male_diff_median)}
                  </dd>
                </div>
                <div>
                  <dt>single windows flagged</dt>
                  <dd>{fmt(cal.single_window_flag_rate * 100, 1, "%")}</dd>
                </div>
              </dl>
              <p className="metric-note">
                Share of 4000 offline windows of 500 canary samples where either
                model check would have failed. This is one window; the live
                check needs two failures in a row.
              </p>
            </>
          )}

          <h3>Each run</h3>
          <ul className="cat-runs">
            {rs.map((r) => {
              const v = verdict(r);
              const peak = r.peaks[focus]?.max ?? null;
              return (
                <li key={r.id}>
                  <Link href={`/runs/${r.id}`}>
                    <span className="mono">run {r.repeat}</span>
                    <span className={`vd vd-${v}`}>{VERDICT_TEXT[v]}</span>
                    <MiniStrip run={r} width={200} />
                    <span className="mono cell-sub">
                      peak {METRIC_LABEL[focus]} {fmtMetric(focus, peak)} (limit{" "}
                      {fmtMetric(focus, limits[focus])})
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <p className="metric-note">
            Peak over the AnalysisRun measurements Argo kept for that run. Open
            a run to replay it.
          </p>

          <h3>What I take from it</h3>
          <div className="prose">
            {(NOTES[rel.name] ?? []).map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>
        </article>
      </div>
    </div>
  );
}
