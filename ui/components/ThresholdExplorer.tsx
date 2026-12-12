"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  fmtMetric,
  METRIC_LABEL,
  METRIC_RULE,
  METRICS,
  type MetricName,
  type RunRow,
  runLabel,
} from "@/lib/data";
import { useWidth } from "@/lib/useWidth";

export default function ThresholdExplorer({
  runs,
  releases,
  limits,
}: {
  runs: RunRow[];
  releases: string[];
  limits: Record<MetricName, number>;
}) {
  const [metric, setMetric] = useState<MetricName>("delayed-label-quality");
  const [what, setWhat] = useState<number | null>(null);
  const [ref, width] = useWidth<HTMLDivElement>(900);
  const limit = limits[metric];
  const probe = what ?? limit;

  const ordered = useMemo(
    () =>
      [...runs].sort(
        (a, b) =>
          releases.indexOf(a.release) - releases.indexOf(b.release) ||
          a.repeat - b.repeat,
      ),
    [runs, releases],
  );
  const all = ordered.flatMap((r) => r.peaks[metric].values);
  const lo = Math.min(0, ...all);
  const hi = Math.max(limit * 1.5, ...all) * 1.05;

  const narrow = width < 560;
  const labelW = narrow ? 0 : 190;
  const right = narrow ? 8 : 70;
  const rowH = 22;
  const top = 8;
  const gapAfter = new Set(
    ordered
      .filter((r, i) => ordered[i + 1] && ordered[i + 1].release !== r.release)
      .map((r) => r.id),
  );
  let yAcc = top;
  const ys = ordered.map((r) => {
    const y = yAcc + rowH / 2;
    yAcc += rowH + (gapAfter.has(r.id) ? 8 : 0);
    return y;
  });
  const h = yAcc + 26;
  const x = (v: number) =>
    labelW + ((v - lo) / (hi - lo)) * (width - labelW - right);

  const fails = (r: RunRow, at: number) =>
    r.peaks[metric].values.filter((v) => v > at).length >= 2;
  const good = ordered.filter((r) => r.expect === "good");
  const bad = ordered.filter((r) => r.expect === "bad");
  const goodHit = good.filter((r) => fails(r, probe)).length;
  const badHit = bad.filter((r) => fails(r, probe)).length;
  const ticks = niceTicks(lo, hi, narrow ? 3 : 5);
  const step = (hi - lo) / 400;

  return (
    <div>
      <div className="seg" role="group" aria-label="Check">
        <span className="seg-label">Check</span>
        {METRICS.map((m) => (
          <button
            key={m}
            type="button"
            aria-pressed={metric === m}
            onClick={() => {
              setMetric(m);
              setWhat(null);
            }}
          >
            {METRIC_LABEL[m]}
          </button>
        ))}
      </div>
      <p className="metric-rule">
        {METRIC_RULE[metric]} Enforced limit {fmtMetric(metric, limit)}.
      </p>

      <div className="whatif">
        <label className="whatif-slider">
          <span className="seg-label">Try a limit</span>
          <input
            type="range"
            min={lo}
            max={hi}
            step={step}
            value={probe}
            onChange={(e) => setWhat(Number(e.target.value))}
            aria-valuetext={fmtMetric(metric, probe)}
          />
          <span className="mono whatif-v">{fmtMetric(metric, probe)}</span>
        </label>
        <button
          type="button"
          className="textbtn"
          onClick={() => setWhat(null)}
          disabled={what === null}
        >
          Back to the enforced limit
        </button>
        <p className="whatif-out mono" aria-live="polite">
          <span className={goodHit ? "hit" : "ok"}>
            {goodHit} of {good.length} good runs
          </span>{" "}
          and{" "}
          <span>
            {badHit} of {bad.length} bad runs
          </span>{" "}
          have two or more recorded measurements above{" "}
          {fmtMetric(metric, probe)}.
        </p>
      </div>

      <div ref={ref} className="explorer">
        <svg
          className="strip"
          width={width}
          height={h}
          viewBox={`0 0 ${width} ${h}`}
          role="img"
          aria-label={`Every recorded ${METRIC_LABEL[metric]} measurement for each of the ${ordered.length} runs, against the limit of ${fmtMetric(metric, limit)}`}
        >
          {ticks.map((v) => (
            <g key={v}>
              <line
                x1={x(v)}
                x2={x(v)}
                y1={top}
                y2={h - 22}
                stroke="var(--grid)"
              />
              <text x={x(v)} y={h - 6} textAnchor="middle">
                {fmtMetric(metric, v)}
              </text>
            </g>
          ))}
          {ordered.map((r, i) => {
            const y = ys[i];
            const vals = r.peaks[metric].values;
            const flagged = fails(r, probe);
            return (
              <g key={r.id}>
                {flagged && (
                  <rect
                    x={0}
                    y={y - rowH / 2}
                    width={width}
                    height={rowH}
                    fill="var(--highlight)"
                  />
                )}
                {!narrow && (
                  <text
                    x={4}
                    y={y + 4}
                    className={r.expect === "good" ? "t-stable" : "t-ink"}
                  >
                    {r.release} #{r.repeat}
                  </text>
                )}
                <line
                  x1={labelW}
                  x2={width - right}
                  y1={y}
                  y2={y}
                  stroke="var(--rule)"
                />
                {vals.map((v, k) => (
                  <circle
                    key={k}
                    cx={x(v)}
                    cy={y}
                    r={3.2}
                    fill={
                      v > limit
                        ? "var(--accent)"
                        : r.expect === "good"
                          ? "var(--stable)"
                          : "var(--surface)"
                    }
                    stroke={
                      v > limit
                        ? "var(--accent)"
                        : r.expect === "good"
                          ? "var(--stable)"
                          : "var(--ink)"
                    }
                    strokeWidth={1.1}
                    opacity={0.9}
                  />
                ))}
                {!narrow && (
                  <text x={width - right + 6} y={y + 4}>
                    {vals.length ? `n=${vals.length}` : "empty"}
                  </text>
                )}
              </g>
            );
          })}
          <line
            x1={x(limit)}
            x2={x(limit)}
            y1={top - 4}
            y2={h - 22}
            stroke="var(--accent)"
            strokeWidth={1.5}
            strokeDasharray="5 4"
          />
          {what !== null && (
            <line
              x1={x(probe)}
              x2={x(probe)}
              y1={top - 4}
              y2={h - 22}
              stroke="var(--ink)"
              strokeWidth={1.5}
            />
          )}
        </svg>
      </div>
      {narrow && (
        <p className="metric-note">
          Rows run top to bottom in release order, three runs each:{" "}
          {releases.join(", ")}.
        </p>
      )}
      <p className="metric-note">
        Dashed red: the enforced limit. Filled blue rows are honest releases,
        open dots bad ones, red dots measurements above the limit. Shaded rows
        have two or more measurements above the limit you are trying. A
        rolled-back run stops measuring at the abort, so raising the limit
        cannot show what would have happened next, and Argo kept only the last
        10 measurements per metric, so early measurements on long runs are
        missing. Read the counts as a lower bound.
      </p>
      <details className="runlinks">
        <summary>Replay any of these runs</summary>
        <ul>
          {ordered.map((r) => (
            <li key={r.id}>
              <Link className="mono" href={`/runs/${r.id}`}>
                {runLabel(r)}
              </Link>
              <span className="mono cell-sub">
                {" "}
                peak {fmtMetric(metric, r.peaks[metric].max)}
              </span>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

function niceTicks(lo: number, hi: number, n: number) {
  const raw = (hi - lo) / n;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step =
    [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-12; v += step)
    out.push(Number(v.toFixed(10)));
  return out;
}
