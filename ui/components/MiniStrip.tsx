import type { Run } from "@/lib/data";

/** Canary traffic share for one run, with a red tick where analysis failed. */
export default function MiniStrip({
  run,
  span = 300,
}: {
  run: Run;
  span?: number;
}) {
  const w = 180;
  const h = 34;
  const x = (t: number) => Math.max(0, Math.min(w, (t / span) * w));
  const y = (s: number) => h - 3 - s * (h - 8);
  const pts = run.points.filter(
    (p) => p.t >= 0 && p.t <= span && p.share !== null,
  );
  const smooth = pts.map((p, i) => {
    const win = pts.slice(Math.max(0, i - 4), i + 1);
    return {
      t: p.t,
      s: win.reduce((a, b) => a + (b.share ?? 0), 0) / win.length,
    };
  });
  const d = smooth
    .map((p, i) => `${i ? "L" : "M"}${x(p.t).toFixed(1)},${y(p.s).toFixed(1)}`)
    .join("");
  const cut =
    run.outcome === "rolled_back" && run.detect_s !== null
      ? x(run.detect_s)
      : null;
  return (
    <svg
      className="strip"
      viewBox={`0 0 ${w} ${h}`}
      width={w}
      height={h}
      role="img"
      aria-label={`${run.release} run ${run.repeat}: canary traffic share over time${cut !== null ? `, rolled back at ${run.detect_s} s` : ", promoted"}`}
    >
      {[60, 120, 180, 240].map((t) => (
        <line key={t} x1={x(t)} x2={x(t)} y1={0} y2={h} stroke="var(--grid)" />
      ))}
      <line x1={0} x2={w} y1={y(0.2)} y2={y(0.2)} stroke="var(--grid)" />
      <line x1={0} x2={w} y1={y(0.5)} y2={y(0.5)} stroke="var(--grid)" />
      <path d={d} fill="none" stroke="var(--ink)" strokeWidth={1.2} />
      {cut !== null && (
        <line
          x1={cut}
          x2={cut}
          y1={2}
          y2={h - 2}
          stroke="var(--accent)"
          strokeWidth={2}
        />
      )}
    </svg>
  );
}
