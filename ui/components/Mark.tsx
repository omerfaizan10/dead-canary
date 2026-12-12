/** The mark: a flat trace that jumps, and the red tick where the rollout was cut. */
export default function Mark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <rect
        x="0.5"
        y="0.5"
        width="19"
        height="19"
        fill="var(--surface)"
        stroke="var(--ink)"
      />
      <polyline
        points="2,13 7,13 9,6 11,13 13,13"
        fill="none"
        stroke="var(--ink)"
        strokeWidth="1.5"
      />
      <line
        x1="14.5"
        y1="3"
        x2="14.5"
        y2="17"
        stroke="var(--accent)"
        strokeWidth="2"
      />
    </svg>
  );
}
