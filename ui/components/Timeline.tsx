"use client";

import { useMemo, useState } from "react";
import {
  fmt,
  METRIC_LABEL,
  METRIC_LIMIT,
  parseValue,
  type Run,
} from "@/lib/data";

const W = 760;
const PAD_L = 44;
const PAD_R = 12;

function axisX(span: number) {
  return (t: number) =>
    PAD_L + (Math.max(0, Math.min(span, t)) / span) * (W - PAD_L - PAD_R);
}

function Ticks({
  span,
  h,
  x,
}: {
  span: number;
  h: number;
  x: (t: number) => number;
}) {
  const ticks = [];
  for (let t = 0; t <= span; t += 30) ticks.push(t);
  return (
    <>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={x(t)} x2={x(t)} y1={6} y2={h - 18} stroke="var(--grid)" />
          <text x={x(t)} y={h - 4} textAnchor="middle">
            {t}s
          </text>
        </g>
      ))}
    </>
  );
}

function Marks({
  run,
  h,
  x,
}: {
  run: Run;
  h: number;
  x: (t: number) => number;
}) {
  return (
    <>
      {run.outcome === "rolled_back" && run.detect_s !== null && (
        <line
          x1={x(run.detect_s)}
          x2={x(run.detect_s)}
          y1={4}
          y2={h - 18}
          stroke="var(--accent)"
          strokeWidth={2}
        />
      )}
      {run.outcome === "rolled_back" && run.time_to_rollback_s !== null && (
        <line
          x1={x(run.time_to_rollback_s)}
          x2={x(run.time_to_rollback_s)}
          y1={4}
          y2={h - 18}
          stroke="var(--ink-3)"
          strokeDasharray="3 3"
        />
      )}
    </>
  );
}

function ShareChart({ run, span }: { run: Run; span: number }) {
  const h = 150;
  const x = axisX(span);
  const y = (s: number) => 8 + (1 - s) * (h - 34);
  const pts = run.points.filter(
    (p) => p.t >= 0 && p.t <= span && p.share !== null,
  );
  const sm = pts.map((p, i) => {
    const win = pts.slice(Math.max(0, i - 4), i + 1);
    return {
      t: p.t,
      s: win.reduce((a, b) => a + (b.share ?? 0), 0) / win.length,
    };
  });
  const d = sm
    .map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.s).toFixed(1)}`)
    .join("");
  return (
    <svg
      className="strip"
      viewBox={`0 0 ${W} ${h}`}
      role="img"
      aria-label="Share of live requests served by the canary"
    >
      <Ticks span={span} h={h} x={x} />
      {[0, 0.2, 0.5, 1].map((s) => (
        <g key={s}>
          <line
            x1={PAD_L}
            x2={W - PAD_R}
            y1={y(s)}
            y2={y(s)}
            stroke="var(--grid)"
          />
          <text x={PAD_L - 6} y={y(s) + 4} textAnchor="end">
            {Math.round(s * 100)}%
          </text>
        </g>
      ))}
      <Marks run={run} h={h} x={x} />
      <path d={d} fill="none" stroke="var(--ink)" strokeWidth={1.4} />
    </svg>
  );
}

function MetricChart({
  run,
  metric,
  span,
}: {
  run: Run;
  metric: string;
  span: number;
}) {
  const h = 150;
  const x = axisX(span);
  const ms = (run.metrics[metric] ?? [])
    .map((m) => ({ t: m.t, v: parseValue(m.value), phase: m.phase }))
    .filter((m) => m.t <= span);
  const limit = METRIC_LIMIT[metric];
  const vals = ms.map((m) => m.v).filter((v): v is number => v !== null);
  const hi = Math.max(limit * 1.6, ...vals.map((v) => v * 1.1));
  const lo = Math.min(0, ...vals);
  const y = (v: number) => 8 + (1 - (v - lo) / (hi - lo)) * (h - 34);
  const known = ms.filter((m) => m.v !== null) as {
    t: number;
    v: number;
    phase: string;
  }[];
  const d = known
    .map((m, i) => `${i ? "L" : "M"}${x(m.t).toFixed(1)},${y(m.v).toFixed(1)}`)
    .join("");
  const digits = limit < 0.1 ? 3 : 2;
  return (
    <svg
      className="strip"
      viewBox={`0 0 ${W} ${h}`}
      role="img"
      aria-label={`${METRIC_LABEL[metric]} measurements`}
    >
      <Ticks span={span} h={h} x={x} />
      <line
        x1={PAD_L}
        x2={W - PAD_R}
        y1={y(limit)}
        y2={y(limit)}
        stroke="var(--accent)"
        strokeDasharray="5 4"
      />
      <text
        x={PAD_L - 6}
        y={y(limit) + 4}
        textAnchor="end"
        style={{ fill: "var(--accent)" }}
      >
        {limit.toFixed(digits)}
      </text>
      <line
        x1={PAD_L}
        x2={W - PAD_R}
        y1={y(0)}
        y2={y(0)}
        stroke="var(--rule-strong)"
      />
      <text x={PAD_L - 6} y={y(0) + 4} textAnchor="end">
        0
      </text>
      <Marks run={run} h={h} x={x} />
      <path d={d} fill="none" stroke="var(--stable)" strokeWidth={1.2} />
      {ms.map((m, i) =>
        m.v === null ? (
          <line
            key={i}
            x1={x(m.t)}
            x2={x(m.t)}
            y1={y(0) - 3}
            y2={y(0) + 3}
            stroke="var(--ink-3)"
          />
        ) : (
          <circle
            key={i}
            cx={x(m.t)}
            cy={y(m.v)}
            r={m.phase === "Failed" ? 3.5 : 2.5}
            fill={m.phase === "Failed" ? "var(--accent)" : "var(--surface)"}
            stroke={m.phase === "Failed" ? "var(--accent)" : "var(--stable)"}
            strokeWidth={1.2}
          />
        ),
      )}
    </svg>
  );
}

type Ev = { t: number; text: string; hit?: boolean };

function events(run: Run): Ev[] {
  const ev: Ev[] = [];
  if (run.ship_offset_s !== null)
    ev.push({ t: run.ship_offset_s, text: "Image tag changed on the Rollout" });
  ev.push({
    t: 0,
    text: `First live request answered by canary ${run.canary_hash}`,
  });
  let prevStep: number | null = null;
  for (const p of run.points) {
    if (p.t < 0 || p.step === null) continue;
    if (prevStep !== null && p.step !== prevStep && !p.abort) {
      const names = [
        "weight 20%",
        "pause 120 s",
        "weight 50%",
        "pause 120 s",
        "promotion",
      ];
      ev.push({
        t: p.t,
        text: `Rollout moved to step ${p.step}: ${names[p.step] ?? ""}`,
      });
    }
    prevStep = p.step;
  }
  for (const [name, ms] of Object.entries(run.metrics)) {
    for (const m of ms) {
      if (m.phase === "Failed")
        ev.push({
          t: m.t,
          text: `${METRIC_LABEL[name] ?? name} failed: ${m.value}`,
          hit: true,
        });
    }
  }
  if (run.outcome === "rolled_back") {
    if (run.detect_s !== null)
      ev.push({
        t: run.detect_s,
        text: `Analysis failed on ${METRIC_LABEL[run.failed_metric ?? ""] ?? run.failed_metric}. Rollout aborted`,
        hit: true,
      });
    if (run.time_to_rollback_s !== null)
      ev.push({
        t: run.time_to_rollback_s,
        text: "Last request answered by the canary. Stable back at 100%",
      });
  } else if (run.time_to_promote_s !== null) {
    ev.push({
      t: run.time_to_promote_s,
      text: "All analysis passed. Canary promoted to stable",
    });
  }
  return ev.sort((a, b) => a.t - b.t);
}

export default function Timeline({
  runs,
  initial,
}: {
  runs: Run[];
  initial: string;
}) {
  const [id, setId] = useState(initial);
  const run = runs.find((r) => r.id === id) ?? runs[0];
  const metric = run.failed_metric ?? "delayed-label-quality";
  const span = useMemo(() => {
    const end =
      run.outcome === "rolled_back"
        ? (run.time_to_rollback_s ?? 120) + 20
        : (run.time_to_promote_s ?? 260) + 10;
    return Math.ceil(end / 30) * 30;
  }, [run]);
  const ev = events(run);

  return (
    <div>
      <div className="picker" role="group" aria-label="Choose a run">
        {runs.map((r) => (
          <button
            key={r.id}
            type="button"
            aria-pressed={r.id === run.id}
            onClick={() => setId(r.id)}
          >
            {r.release} #{r.repeat}
            {r.expect === "bad" && r.outcome === "promoted" ? " (missed)" : ""}
          </button>
        ))}
      </div>
      <p className="lede" style={{ fontSize: "var(--step-16)" }}>
        {run.story}
      </p>
      <div className="tl-grid" style={{ marginTop: 20 }}>
        <div>
          <div className="chart-cap">
            <span>
              Share of live requests answered by the canary (5 s average)
            </span>
            <span>red: analysis failed, dashed: canary gone</span>
          </div>
          <ShareChart run={run} span={span} />
          <div className="chart-cap">
            <span>
              {METRIC_LABEL[metric]}: canary measured every 15 s against the
              stable release
            </span>
            <span>dashed red: failure threshold</span>
          </div>
          <MetricChart run={run} metric={metric} span={span} />
        </div>
        <div>
          <ol className="events">
            {ev.map((e, i) => (
              <li key={i}>
                <span className="at">
                  {e.t >= 0 ? `+${e.t.toFixed(0)}s` : `${e.t.toFixed(0)}s`}
                </span>
                <span className={e.hit ? "hit" : undefined}>{e.text}</span>
              </li>
            ))}
          </ol>
          <table className="kv" style={{ marginTop: 16 }}>
            <tbody>
              <tr>
                <td>Requests answered by canary</td>
                <td className="mono">{run.canary_responses}</td>
              </tr>
              <tr>
                <td>Non-200 from canary</td>
                <td className="mono">
                  {Object.entries(run.canary_codes)
                    .filter(([k]) => k !== "200")
                    .reduce((a, [, v]) => a + v, 0)}
                </td>
              </tr>
              <tr>
                <td>Share of traffic while live</td>
                <td className="mono">{fmt(run.traffic_exposed_pct, 1, "%")}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
