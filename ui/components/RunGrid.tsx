"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import MiniStrip from "./MiniStrip";
import {
  fmt,
  METRIC_LABEL,
  type RunRow,
  VERDICT_TEXT,
  verdict,
} from "@/lib/data";

type Expect = "all" | "good" | "bad";
type Outcome = "all" | "rolled_back" | "promoted";
type Sort = "release" | "detect" | "exposed";

function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="seg" role="group" aria-label={label}>
      <span className="seg-label">{label}</span>
      {options.map(([v, text]) => (
        <button
          key={v}
          type="button"
          aria-pressed={value === v}
          onClick={() => onChange(v)}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

export default function RunGrid({
  runs,
  releases,
}: {
  runs: RunRow[];
  releases: string[];
}) {
  const [expect, setExpect] = useState<Expect>("all");
  const [outcome, setOutcome] = useState<Outcome>("all");
  const [release, setRelease] = useState("all");
  const [sort, setSort] = useState<Sort>("release");

  const shown = useMemo(() => {
    const order = (r: RunRow) => releases.indexOf(r.release) * 10 + r.repeat;
    const list = runs.filter(
      (r) =>
        (expect === "all" || r.expect === expect) &&
        (outcome === "all" || r.outcome === outcome) &&
        (release === "all" || r.release === release),
    );
    return list.sort((a, b) => {
      if (sort === "detect")
        return (a.detect_s ?? 1e9) - (b.detect_s ?? 1e9) || order(a) - order(b);
      if (sort === "exposed")
        return (
          (a.outcome === "rolled_back" ? a.traffic_exposed_pct ?? 0 : 1e9) -
            (b.outcome === "rolled_back" ? b.traffic_exposed_pct ?? 0 : 1e9) ||
          order(a) - order(b)
        );
      return order(a) - order(b);
    });
  }, [runs, releases, expect, outcome, release, sort]);

  return (
    <div>
      <div className="filters">
        <Segmented<Expect>
          label="Release"
          value={expect}
          onChange={setExpect}
          options={[
            ["all", "all"],
            ["bad", "bad"],
            ["good", "good"],
          ]}
        />
        <Segmented<Outcome>
          label="Outcome"
          value={outcome}
          onChange={setOutcome}
          options={[
            ["all", "all"],
            ["rolled_back", "rolled back"],
            ["promoted", "promoted"],
          ]}
        />
        <label className="field">
          <span className="seg-label">Fault</span>
          <select value={release} onChange={(e) => setRelease(e.target.value)}>
            <option value="all">every release</option>
            {releases.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="seg-label">Sort</span>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value as Sort)}
          >
            <option value="release">by release</option>
            <option value="detect">fastest detection first</option>
            <option value="exposed">least traffic exposed first</option>
          </select>
        </label>
      </div>
      <p className="count mono" aria-live="polite">
        {shown.length} of {runs.length} runs
      </p>
      <ul className="rungrid">
        {shown.map((r) => {
          const v = verdict(r);
          return (
            <li key={r.id} className={`run v-${v}`}>
              <Link href={`/runs/${r.id}`} className="run-link">
                <span className="run-head">
                  <span className="mono run-name">
                    {r.release} <span className="rep">#{r.repeat}</span>
                  </span>
                  <span className={`tag tag-${r.expect}`}>{r.expect}</span>
                </span>
                <MiniStrip run={r} width={240} />
                <span className="run-foot mono">
                  <span className={`vd vd-${v}`}>{VERDICT_TEXT[v]}</span>
                  <span>
                    {r.outcome === "rolled_back"
                      ? `${fmt(r.detect_s, 0, " s")}, ${fmt(r.traffic_exposed_pct, 1, "%")}`
                      : fmt(r.time_to_promote_s, 0, " s")}
                  </span>
                </span>
                <span className="run-why">
                  {r.outcome === "rolled_back" && r.failed_metric
                    ? `caught by ${METRIC_LABEL[r.failed_metric]}`
                    : r.expect === "bad"
                      ? "no check failed twice"
                      : "all four checks passed"}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
      {shown.length === 0 && (
        <p className="prose-note">No run matches these filters.</p>
      )}
      <p className="prose-note">
        Times on rolled-back runs: detection (first canary request to the
        failing measurement), then the share of live traffic the canary served.
        On promoted runs: time to promotion.
      </p>
    </div>
  );
}
