"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fmt,
  fmtMetric,
  METRIC_GATE,
  METRIC_LABEL,
  METRIC_RULE,
  METRICS,
  type MetricName,
  type Replay as ReplayData,
  type ReplayPoint,
  type RunRow,
} from "@/lib/data";
import { useWidth } from "@/lib/useWidth";

const SPEEDS = [1, 5, 10, 20];

type Ev = { t: number; text: string; kind?: "fail" | "ok" | "step" };

/** Index of the last point at or before t. */
function indexAt(points: ReplayPoint[], t: number) {
  let lo = 0;
  let hi = points.length - 1;
  if (t < points[0].t) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (points[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Configured canary weight from the Rollout step: 20% for steps 0 and 1, 50% for 2 and 3. */
function weightOf(run: RunRow, p: ReplayPoint, t: number) {
  if (p.abort) return 0;
  if (
    run.outcome === "rolled_back" &&
    run.detect_s !== null &&
    t >= run.detect_s
  )
    return 0;
  if (p.step === 4) return t > 0 ? 100 : 0;
  if (p.step === 2 || p.step === 3) return 50;
  return 20;
}

function stepName(run: RunRow, p: ReplayPoint, t: number) {
  if (
    run.outcome === "rolled_back" &&
    run.detect_s !== null &&
    t >= run.detect_s
  )
    return "aborted, back to stable";
  if (p.abort) return "aborted, back to stable";
  if (t < 0) return "canary pod starting";
  switch (p.step) {
    case 0:
      return "step 0: set weight 20%";
    case 1:
      return "step 1: pause 120 s at 20%";
    case 2:
      return "step 2: set weight 50%";
    case 3:
      return "step 3: pause 120 s at 50%";
    case 4:
      return "complete: canary promoted";
    default:
      return p.phase;
  }
}

function buildEvents(run: RunRow, data: ReplayData): Ev[] {
  const ev: Ev[] = [
    { t: data.ship_s, text: "Image tag changed on the Rollout" },
    { t: 0, text: `First live request answered by canary ${run.canary_hash}` },
  ];
  const fifty = data.points.find(
    (p) => p.t > 0 && !p.abort && (p.step === 2 || p.step === 3),
  );
  if (fifty)
    ev.push({
      t: fifty.t,
      text: "Pause over, weight set to 50%",
      kind: "step",
    });
  for (const m of METRICS) {
    const gate = METRIC_GATE[m];
    if (!gate) continue;
    const g = data.points.find((p) => p.t >= 0 && p[gate.field] >= gate.n);
    if (g)
      ev.push({
        t: g.t,
        text: `${gate.n} ${gate.what}: ${METRIC_LABEL[m]} starts counting`,
      });
  }
  for (const m of METRICS) {
    data.measurements[m]
      .filter((x) => x.failed)
      .forEach((x, i) =>
        ev.push({
          t: x.t,
          text: `${METRIC_LABEL[m]} failed (${i + 1} of 2 allowed): ${fmtMetric(m, x.v)}`,
          kind: "fail",
        }),
      );
  }
  if (run.outcome === "rolled_back") {
    if (run.detect_s !== null)
      ev.push({
        t: run.detect_s,
        text: `Analysis failed on ${run.failed_metric ? METRIC_LABEL[run.failed_metric] : "a metric"}. Rollout aborted`,
        kind: "fail",
      });
    if (run.time_to_rollback_s !== null)
      ev.push({
        t: run.time_to_rollback_s,
        text: "Last request answered by the canary. Stable serves everything",
      });
  } else if (run.time_to_promote_s !== null) {
    ev.push({
      t: run.time_to_promote_s,
      text: "All steps passed. Canary promoted to stable",
      kind: "ok",
    });
  }
  // a failure measurement and the abort it triggers share a timestamp: keep both, abort last
  return ev.sort((a, b) => a.t - b.t);
}

/* ---------- charts ---------- */

const PAD = { l: 62, r: 12, t: 10, b: 22 };

function useScales(width: number, height: number, t0: number, t1: number) {
  const x = (t: number) =>
    PAD.l +
    ((Math.max(t0, Math.min(t1, t)) - t0) / (t1 - t0)) *
      (width - PAD.l - PAD.r);
  return { x, inner: { top: PAD.t, bottom: height - PAD.b } };
}

function TimeAxis({
  x,
  t0,
  t1,
  bottom,
  top,
  width,
}: {
  x: (t: number) => number;
  t0: number;
  t1: number;
  bottom: number;
  top: number;
  width: number;
}) {
  const step = width < 420 ? 60 : 30;
  const ticks: number[] = [];
  for (let t = Math.ceil(t0 / step) * step; t <= t1; t += step) ticks.push(t);
  return (
    <g>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={x(t)} x2={x(t)} y1={top} y2={bottom} stroke="var(--grid)" />
          <text x={x(t)} y={bottom + 15} textAnchor="middle">
            {t}s
          </text>
        </g>
      ))}
    </g>
  );
}

function Playhead({
  x,
  t,
  top,
  bottom,
}: {
  x: (t: number) => number;
  t: number;
  top: number;
  bottom: number;
}) {
  return (
    <line
      x1={x(t)}
      x2={x(t)}
      y1={top - 4}
      y2={bottom}
      stroke="var(--ink)"
      strokeWidth={1.5}
    />
  );
}

function pathOf(
  pts: { t: number; v: number }[],
  x: (t: number) => number,
  y: (v: number) => number,
) {
  let d = "";
  let prev: number | null = null;
  for (const p of pts) {
    // break the line across gaps (a gate closing, missing window)
    const move = prev === null || p.t - prev > 8;
    d += `${move ? "M" : "L"}${x(p.t).toFixed(1)},${y(p.v).toFixed(1)}`;
    prev = p.t;
  }
  return d;
}

function ShareChart({
  run,
  data,
  t,
  t0,
  t1,
}: {
  run: RunRow;
  data: ReplayData;
  t: number;
  t0: number;
  t1: number;
}) {
  const [ref, width] = useWidth<HTMLDivElement>();
  const h = 230;
  const { x, inner } = useScales(width, h, t0, t1);
  const y = (s: number) => inner.top + (1 - s) * (inner.bottom - inner.top);
  const share = data.points
    .filter((p) => p.share !== null && p.t >= -1)
    .map((p) => ({ t: p.t, v: p.share as number }));
  const played = share.filter((p) => p.t <= t);
  let wd = "";
  data.points.forEach((p, i) => {
    const w = weightOf(run, p, p.t) / 100;
    wd += `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(w).toFixed(1)}`;
    const next = data.points[i + 1];
    if (next) wd += `L${x(next.t).toFixed(1)},${y(w).toFixed(1)}`;
  });
  return (
    <div ref={ref}>
      <svg
        className="strip"
        width={width}
        height={h}
        viewBox={`0 0 ${width} ${h}`}
        role="img"
        aria-label="Share of live requests answered by the canary over time, with the configured weight"
      >
        <TimeAxis
          x={x}
          t0={t0}
          t1={t1}
          top={inner.top}
          bottom={inner.bottom}
          width={width}
        />
        {[0, 0.2, 0.5, 1].map((s) => (
          <g key={s}>
            <line
              x1={PAD.l}
              x2={width - PAD.r}
              y1={y(s)}
              y2={y(s)}
              stroke="var(--grid)"
            />
            <text x={PAD.l - 6} y={y(s) + 4} textAnchor="end">
              {Math.round(s * 100)}%
            </text>
          </g>
        ))}
        <path
          d={wd}
          fill="none"
          stroke="var(--stable)"
          strokeWidth={1.2}
          strokeDasharray="4 3"
        />
        <path
          d={pathOf(share, x, y)}
          fill="none"
          stroke="var(--rule-strong)"
          strokeWidth={1}
        />
        <path
          d={pathOf(played, x, y)}
          fill="none"
          stroke="var(--ink)"
          strokeWidth={1.5}
        />
        {run.outcome === "rolled_back" && run.detect_s !== null && (
          <line
            x1={x(run.detect_s)}
            x2={x(run.detect_s)}
            y1={inner.top}
            y2={inner.bottom}
            stroke="var(--accent)"
            strokeWidth={2}
            opacity={t >= run.detect_s ? 1 : 0.25}
          />
        )}
        <Playhead x={x} t={t} top={inner.top} bottom={inner.bottom} />
      </svg>
    </div>
  );
}

function seriesFor(m: MetricName, data: ReplayData) {
  const gate = METRIC_GATE[m];
  if (m === "latency-p95-delta" || !gate) return [];
  return data.points
    .filter((p) => p.t >= 0 && p[gate.field] >= gate.n)
    .map((p) => ({
      t: p.t,
      v: (m === "error-rate"
        ? p.err2m
        : m === "prediction-shift"
          ? p.shift
          : p.qual) as number | null,
    }))
    .filter((p): p is { t: number; v: number } => p.v !== null);
}

function MetricPanel({
  m,
  run,
  data,
  t,
  t0,
  t1,
  limit,
  point,
}: {
  m: MetricName;
  run: RunRow;
  data: ReplayData;
  t: number;
  t0: number;
  t1: number;
  limit: number;
  point: ReplayPoint;
}) {
  const [ref, width] = useWidth<HTMLDivElement>(340);
  const h = 130;
  const { x, inner } = useScales(width, h, t0, t1);
  const series = useMemo(() => seriesFor(m, data), [m, data]);
  const meas = data.measurements[m];
  const vals = [...series.map((p) => p.v), ...meas.map((p) => p.v ?? 0)];
  const hi = Math.max(limit * 1.5, ...vals) * 1.08;
  const lo = Math.min(0, ...vals);
  const y = (v: number) =>
    inner.top + (1 - (v - lo) / (hi - lo)) * (inner.bottom - inner.top);
  const played = series.filter((p) => p.t <= t);
  const seen = meas.filter((p) => p.t <= t);
  const failedSoFar = seen.filter((p) => p.failed).length;
  const lastSeen = [...seen].reverse().find((p) => p.v !== null);
  const gate = METRIC_GATE[m];
  const gateOpen = !gate || point[gate.field] >= gate.n;
  const live = played.length ? played[played.length - 1] : null;
  const isCulprit = run.failed_metric === m;
  const state =
    failedSoFar >= 2
      ? "failed twice: abort"
      : failedSoFar === 1
        ? "1 failure, one more aborts"
        : "passing";
  const firstKept = meas[0]?.t;

  return (
    <div
      className={`metric${isCulprit && failedSoFar >= 2 ? " metric-hit" : ""}`}
    >
      <div className="metric-head">
        <h3>{METRIC_LABEL[m]}</h3>
        <span className={`mono metric-state${failedSoFar ? " hit" : ""}`}>
          {state}
        </span>
      </div>
      <p className="metric-rule">
        {METRIC_RULE[m]} Limit {fmtMetric(m, limit)}.
      </p>
      <dl className="readout mono">
        <div>
          <dt>{m === "latency-p95-delta" ? "monitor" : "monitor now"}</dt>
          <dd>
            {m === "latency-p95-delta"
              ? "not exported"
              : t < 0
                ? "no canary yet"
                : !gateOpen && gate
                  ? `${point[gate.field]} of ${gate.n} ${gate.what}`
                  : fmtMetric(m, live?.v)}
          </dd>
        </div>
        <div>
          <dt>last measurement</dt>
          <dd
            className={
              lastSeen && seen[seen.length - 1]?.failed ? "hit" : undefined
            }
          >
            {lastSeen
              ? `${fmtMetric(m, lastSeen.v)} at ${lastSeen.t.toFixed(0)}s`
              : "empty result"}
          </dd>
        </div>
      </dl>
      <div ref={ref}>
        <svg
          className="strip"
          width={width}
          height={h}
          viewBox={`0 0 ${width} ${h}`}
          role="img"
          aria-label={`${METRIC_LABEL[m]} against its limit of ${fmtMetric(m, limit)}`}
        >
          <TimeAxis
            x={x}
            t0={t0}
            t1={t1}
            top={inner.top}
            bottom={inner.bottom}
            width={width}
          />
          <line
            x1={PAD.l}
            x2={width - PAD.r}
            y1={y(0)}
            y2={y(0)}
            stroke="var(--rule-strong)"
          />
          {Math.abs(y(0) - y(limit)) > 14 && (
            <text x={PAD.l - 6} y={y(0) + 4} textAnchor="end">
              0
            </text>
          )}
          <line
            x1={PAD.l}
            x2={width - PAD.r}
            y1={y(limit)}
            y2={y(limit)}
            stroke="var(--accent)"
            strokeDasharray="5 4"
          />
          <text
            x={PAD.l - 6}
            y={y(limit) + 4}
            textAnchor="end"
            className="t-accent"
          >
            {fmtMetric(m, limit)}
          </text>
          <path
            d={pathOf(series, x, y)}
            fill="none"
            stroke="var(--grid-strong)"
            strokeWidth={1}
          />
          <path
            d={pathOf(played, x, y)}
            fill="none"
            stroke="var(--stable)"
            strokeWidth={1.4}
          />
          {meas.map((p, i) => {
            const shown = p.t <= t;
            if (p.v === null)
              return (
                <line
                  key={i}
                  x1={x(p.t)}
                  x2={x(p.t)}
                  y1={y(0) - 3}
                  y2={y(0) + 3}
                  stroke={shown ? "var(--ink-3)" : "var(--grid-strong)"}
                />
              );
            return (
              <circle
                key={i}
                cx={x(p.t)}
                cy={y(p.v)}
                r={p.failed ? 4 : 3}
                fill={
                  shown
                    ? p.failed
                      ? "var(--accent)"
                      : "var(--surface)"
                    : "none"
                }
                stroke={
                  shown
                    ? p.failed
                      ? "var(--accent)"
                      : "var(--ink)"
                    : "var(--grid-strong)"
                }
                strokeWidth={1.2}
              />
            );
          })}
          <Playhead x={x} t={t} top={inner.top} bottom={inner.bottom} />
        </svg>
      </div>
      {firstKept !== undefined && firstKept > 20 && (
        <p className="metric-note">
          Argo keeps the last 10 measurements per metric, so measurements before{" "}
          {firstKept.toFixed(0)}s were not recorded for this run.
        </p>
      )}
    </div>
  );
}

function Pods({ weight }: { weight: number }) {
  const canary = weight >= 100 ? 5 : weight >= 50 ? 3 : weight >= 20 ? 1 : 0;
  return (
    <div className="pods" aria-hidden="true">
      {Array.from({ length: 5 }, (_, i) => (
        <span key={i} className={i < canary ? "pod pod-canary" : "pod"} />
      ))}
    </div>
  );
}

/* ---------- the replay ---------- */

export default function Replay({
  run,
  data,
  limits,
}: {
  run: RunRow;
  data: ReplayData;
  limits: Record<MetricName, number>;
}) {
  const t0 = Math.floor(Math.min(data.ship_s, data.points[0].t, 0) / 5) * 5;
  const t1 = data.points[data.points.length - 1].t;
  const [t, setT] = useState(t0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(10);
  const raf = useRef<number | null>(null);

  const tRef = useRef(t);
  tRef.current = t;

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(0.25, (now - last) / 1000);
      last = now;
      const next = Math.min(t1, tRef.current + dt * speed);
      tRef.current = next;
      setT(next);
      if (next >= t1) setPlaying(false);
      else raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => {
      if (raf.current !== null) cancelAnimationFrame(raf.current);
    };
  }, [playing, speed, t1]);

  const toggle = useCallback(() => {
    if (!playing && tRef.current >= t1) {
      tRef.current = t0;
      setT(t0);
    }
    setPlaying(!playing);
  }, [playing, t0, t1]);

  const events = useMemo(() => buildEvents(run, data), [run, data]);
  const point = data.points[indexAt(data.points, t)];
  const weight = weightOf(run, point, t);
  const cut =
    run.outcome === "rolled_back" && run.detect_s !== null && t >= run.detect_s;
  const promoted =
    run.outcome === "promoted" &&
    run.time_to_promote_s !== null &&
    t >= run.time_to_promote_s;
  const verdictText = cut
    ? `Rolled back at +${run.detect_s?.toFixed(1)} s: ${run.failed_metric ? METRIC_LABEL[run.failed_metric] : "a check"} failed twice.`
    : promoted
      ? `Promoted at +${run.time_to_promote_s?.toFixed(1)} s. Every check passed.`
      : t < 0
        ? "New image tagged. Waiting for the canary pod."
        : "Canary is live. Analysis runs every 15 s.";
  const metrics: MetricName[] = run.failed_metric
    ? [run.failed_metric, ...METRICS.filter((m) => m !== run.failed_metric)]
    : METRICS;

  const onSliderKey = (e: React.KeyboardEvent) => {
    if (e.key === " " || e.key === "k") {
      e.preventDefault();
      toggle();
    }
  };

  return (
    <div className="replay">
      <div className="controls" role="group" aria-label="Replay controls">
        <button
          type="button"
          className="play"
          onClick={toggle}
          aria-label={playing ? "Pause replay" : "Play replay"}
        >
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            {playing ? (
              <>
                <rect x="2" y="1" width="3.5" height="12" fill="currentColor" />
                <rect
                  x="8.5"
                  y="1"
                  width="3.5"
                  height="12"
                  fill="currentColor"
                />
              </>
            ) : (
              <path d="M2 1 L13 7 L2 13 Z" fill="currentColor" />
            )}
          </svg>
          <span>{playing ? "Pause" : t >= t1 ? "Replay" : "Play"}</span>
        </button>
        <label className="scrub">
          <span className="sr-only">
            Time since the canary&apos;s first request
          </span>
          <input
            type="range"
            min={t0}
            max={t1}
            step={0.5}
            value={t}
            onChange={(e) => {
              setPlaying(false);
              setT(Number(e.target.value));
            }}
            onKeyDown={onSliderKey}
            aria-valuetext={`${t.toFixed(0)} seconds, ${stepName(run, point, t)}`}
          />
        </label>
        <span className="clock mono" aria-hidden="true">
          {t >= 0 ? "+" : ""}
          {t.toFixed(1)} s
        </span>
        <div className="seg speeds" role="group" aria-label="Playback speed">
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              aria-pressed={speed === s}
              onClick={() => setSpeed(s)}
            >
              {s}x
            </button>
          ))}
        </div>
      </div>
      <p className="hint">
        Space on the slider plays or pauses, arrow keys step by half a second,
        Home and End jump to the ends. At 1x the replay runs in real time.
      </p>

      <p
        className={`verdict-line${cut ? " is-cut" : promoted ? " is-ok" : ""}`}
        aria-live="polite"
      >
        {verdictText}
      </p>

      <div className="split">
        <div className="split-state">
          <p className="label">Rollout</p>
          <p className="mono split-step">{stepName(run, point, t)}</p>
          <Pods weight={weight} />
          <p className="split-cap">
            Five predictor pods behind one Service. With no mesh, the weight is
            a pod count: 1 canary pod at 20%, 3 at 50%.
          </p>
          <dl className="kv-list mono">
            <div>
              <dt>configured weight</dt>
              <dd>{weight}%</dd>
            </div>
            <div>
              <dt>measured share, last 5 s</dt>
              <dd>
                {t < 0 || point.share === null
                  ? "0%"
                  : `${(point.share * 100).toFixed(0)}%`}
              </dd>
            </div>
            <div>
              <dt>canary responses</dt>
              <dd>{t < 0 ? 0 : point.cc}</dd>
            </div>
            <div>
              <dt>canary non-200</dt>
              <dd className={point.ce > 0 && t >= 0 ? "hit" : undefined}>
                {t < 0 ? 0 : point.ce}
              </dd>
            </div>
            <div>
              <dt>labels back (3 min window)</dt>
              <dd>{t < 0 ? 0 : point.cl}</dd>
            </div>
            <div>
              <dt>window MAE, canary vs stable</dt>
              <dd>
                {t >= 0 && point.cmae !== null
                  ? `${point.cmae.toFixed(0)} s vs ${fmt(point.smae, 0, " s")}`
                  : "no labels yet"}
              </dd>
            </div>
          </dl>
        </div>
        <div className="split-chart">
          <div className="chart-cap">
            <span>Share of live requests answered by the canary</span>
            <span>solid: measured, dashed: configured weight</span>
          </div>
          <ShareChart run={run} data={data} t={t} t0={t0} t1={t1} />
        </div>
      </div>

      <h2 className="replay-h">The four checks</h2>
      <p className="prose-note">
        Line: the quality monitor&apos;s rolling window, as the replayer
        exported it to Prometheus, drawn once the check&apos;s minimum sample is
        met. Dots: what the AnalysisRun actually measured every 15 s; red dots
        failed. Small ticks on zero are empty results, which count as passing.
        Latency has no monitor line because only the AnalysisRun recorded it.
      </p>
      <div className="metrics">
        {metrics.map((m) => (
          <MetricPanel
            key={m}
            m={m}
            run={run}
            data={data}
            t={t}
            t0={t0}
            t1={t1}
            limit={limits[m]}
            point={point}
          />
        ))}
      </div>

      <h2 className="replay-h">Event log</h2>
      <p className="prose-note">Select an event to jump the replay to it.</p>
      <ol className="events">
        {events.map((e, i) => (
          <li key={i} className={e.t <= t ? "past" : undefined}>
            <button
              type="button"
              onClick={() => {
                setPlaying(false);
                setT(Math.max(t0, Math.min(t1, e.t)));
              }}
            >
              <span className="at mono">
                {e.t >= 0 ? "+" : ""}
                {e.t.toFixed(1)}s
              </span>
              <span
                className={
                  e.kind === "fail" ? "hit" : e.kind === "ok" ? "ok" : undefined
                }
              >
                {e.text}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </div>
  );
}
