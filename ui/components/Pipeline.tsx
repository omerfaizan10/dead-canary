"use client";

import { useState } from "react";
import { useWidth } from "@/lib/useWidth";

export type NodeInfo = {
  id: string;
  title: string;
  sub: string;
  body: string[];
  facts?: [string, string][];
  file?: string;
  status?: { text: string; kind: "ok" | "partial" | "untested" };
};

/* ---------- CI/CD: a flow of jobs ---------- */

export function CiFlow({
  lanes,
  nodes,
}: {
  lanes: { name: string; trigger: string; ids: string[] }[];
  nodes: Record<string, NodeInfo>;
}) {
  const [sel, setSel] = useState(lanes[0].ids[0]);
  const n = nodes[sel];
  return (
    <div className="diagram">
      <div className="lanes">
        {lanes.map((lane) => (
          <div key={lane.name} className="lane">
            <p className="lane-head">
              <span className="mono">{lane.name}</span>
              <span>{lane.trigger}</span>
            </p>
            <ol className="flow" aria-label={`${lane.name} jobs in order`}>
              {lane.ids.map((id) => {
                const x = nodes[id];
                return (
                  <li key={id}>
                    <button
                      type="button"
                      aria-pressed={sel === id}
                      aria-controls="ci-detail"
                      onClick={() => setSel(id)}
                      className={`node st-${x.status?.kind ?? "none"}`}
                    >
                      <span className="node-title">{x.title}</span>
                      <span className="node-sub">{x.sub}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
        ))}
      </div>
      <Detail id="ci-detail" n={n} />
    </div>
  );
}

function Detail({ id, n }: { id: string; n: NodeInfo }) {
  return (
    <article id={id} className="node-detail" aria-live="polite">
      <p className="label">{n.sub}</p>
      <h3>{n.title}</h3>
      {n.body.map((p, i) => (
        <p key={i}>{p}</p>
      ))}
      {n.facts && (
        <dl className="kv-list mono">
          {n.facts.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {n.status && (
        <p className={`status st-${n.status.kind}`}>{n.status.text}</p>
      )}
      {n.file && <p className="mono file">{n.file}</p>}
    </article>
  );
}

/* ---------- cluster: a clickable SVG map ---------- */

type Pos = { x: number; y: number };
const NW = 190;
const NH = 58;

export function ClusterMap({
  nodes,
  layout,
  edges,
  order,
}: {
  nodes: Record<string, NodeInfo>;
  layout: Record<string, Pos>;
  edges: { from: string; to: string; label: string; dashed?: boolean }[];
  order: string[];
}) {
  const [sel, setSel] = useState("analysis");
  const [ref, width] = useWidth<HTMLDivElement>(980);
  const W = 1000;
  const H = 470;
  const narrow = width < 760;
  const n = nodes[sel];
  const related = new Set(
    edges
      .filter((e) => e.from === sel || e.to === sel)
      .flatMap((e) => [e.from, e.to]),
  );

  const anchor = (a: Pos, b: Pos) => {
    // point on the edge of box a facing the centre of box b
    const ca = { x: a.x + NW / 2, y: a.y + NH / 2 };
    const cb = { x: b.x + NW / 2, y: b.y + NH / 2 };
    const dx = cb.x - ca.x;
    const dy = cb.y - ca.y;
    const sx = Math.abs(dx) > 0 ? NW / 2 / Math.abs(dx) : Infinity;
    const sy = Math.abs(dy) > 0 ? NH / 2 / Math.abs(dy) : Infinity;
    const s = Math.min(sx, sy);
    return { x: ca.x + dx * s, y: ca.y + dy * s };
  };

  return (
    <div className="diagram cluster" ref={ref}>
      {narrow ? (
        <ol className="flow flow-v" aria-label="Cluster components">
          {order.map((id) => {
            const outs = edges.filter((e) => e.from === id);
            return (
              <li key={id}>
                <button
                  type="button"
                  aria-pressed={sel === id}
                  aria-controls="cluster-detail"
                  onClick={() => setSel(id)}
                  className="node"
                >
                  <span className="node-title">{nodes[id].title}</span>
                  <span className="node-sub">{nodes[id].sub}</span>
                </button>
                {outs.length > 0 && (
                  <ul className="node-edges">
                    {outs.map((e) => (
                      <li key={e.to}>
                        to {nodes[e.to].title}: {e.label}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ol>
      ) : (
        <svg
          viewBox={`0 0 ${W} ${H}`}
          width="100%"
          className="map"
          role="group"
          aria-label="Cluster architecture. Each component is a button that shows its details."
        >
          <defs>
            <marker
              id="arr"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M0,0 L10,5 L0,10 z" fill="var(--ink-3)" />
            </marker>
            <marker
              id="arr-on"
              viewBox="0 0 10 10"
              refX="9"
              refY="5"
              markerWidth="7"
              markerHeight="7"
              orient="auto-start-reverse"
            >
              <path d="M0,0 L10,5 L0,10 z" fill="var(--accent)" />
            </marker>
          </defs>
          <text x={20} y={H - 8} className="ns-label">
            one kind node; arrows show who sends what to whom
          </text>
          {edges.map((e, i) => {
            const a = anchor(layout[e.from], layout[e.to]);
            const b = anchor(layout[e.to], layout[e.from]);
            const on = e.from === sel || e.to === sel;
            const mx = (a.x + b.x) / 2;
            const my = (a.y + b.y) / 2;
            return (
              <g key={i} className={on ? "edge on" : "edge"}>
                <line
                  x1={a.x}
                  y1={a.y}
                  x2={b.x}
                  y2={b.y}
                  strokeDasharray={e.dashed ? "4 4" : undefined}
                  markerEnd={on ? "url(#arr-on)" : "url(#arr)"}
                />
                {on && (
                  <text
                    x={mx}
                    y={my - 6}
                    textAnchor="middle"
                    className="edge-label"
                  >
                    {e.label}
                  </text>
                )}
              </g>
            );
          })}
          {order.map((id) => {
            const p = layout[id];
            const on = sel === id;
            return (
              <g
                key={id}
                role="button"
                tabIndex={0}
                aria-pressed={on}
                aria-label={`${nodes[id].title}: ${nodes[id].sub}`}
                className={`mnode${on ? " on" : ""}${related.has(id) && !on ? " near" : ""}`}
                onClick={() => setSel(id)}
                onKeyDown={(ev) => {
                  if (ev.key === "Enter" || ev.key === " ") {
                    ev.preventDefault();
                    setSel(id);
                  }
                }}
              >
                <rect x={p.x} y={p.y} width={NW} height={NH} />
                <text x={p.x + 12} y={p.y + 24} className="mnode-title">
                  {nodes[id].title}
                </text>
                <text x={p.x + 12} y={p.y + 43} className="mnode-sub">
                  {nodes[id].sub}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      <Detail id="cluster-detail" n={n} />
    </div>
  );
}
