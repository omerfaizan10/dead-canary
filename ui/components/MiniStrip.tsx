import type { RunRow } from "@/lib/data";

/** Canary share of live traffic for one run, with a red tick where analysis failed. */
export default function MiniStrip({
  run,
  span = 300,
  width = 180,
}: {
  run: RunRow;
  span?: number;
  width?: number;
}) {
  const w = width;
  const h = 34;
  const x = (t: number) => Math.max(0, Math.min(w, (t / span) * w));
  const y = (s: number) => h - 3 - s * (h - 8);
  const pts = run.spark.filter(([t]) => t <= span);
  const d = pts
    .map(([t, s], i) => `${i ? "L" : "M"}${x(t).toFixed(1)},${y(s).toFixed(1)}`)
    .join("");
  const cut =
    run.outcome === "rolled_back" && run.detect_s !== null
      ? x(run.detect_s)
      : null;
  return (
    <svg
      className="strip"
      viewBox={`0 0 ${w} ${h}`}
      preserveAspectRatio="none"
      role="img"
      aria-label={`${run.release} run ${run.repeat}: canary traffic share over ${span} s${cut !== null ? `, analysis failed at ${run.detect_s} s` : ", promoted"}`}
    >
      {[60, 120, 180, 240].map((t) => (
        <line key={t} x1={x(t)} x2={x(t)} y1={0} y2={h} stroke="var(--grid)" />
      ))}
      <line x1={0} x2={w} y1={y(0.2)} y2={y(0.2)} stroke="var(--grid)" />
      <line x1={0} x2={w} y1={y(0.5)} y2={y(0.5)} stroke="var(--grid)" />
      <path
        d={d}
        fill="none"
        stroke="var(--ink)"
        strokeWidth={1.2}
        vectorEffect="non-scaling-stroke"
      />
      {cut !== null && (
        <line
          x1={cut}
          x2={cut}
          y1={2}
          y2={h - 2}
          stroke="var(--accent)"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
      )}
    </svg>
  );
}
