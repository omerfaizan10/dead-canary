import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import Replay from "@/components/Replay";
import {
  fmt,
  METRIC_LABEL,
  runLabel,
  site,
  VERDICT_TEXT,
  verdict,
} from "@/lib/data";
import { loadReplay } from "@/lib/replay";

export const dynamicParams = false;

export function generateStaticParams() {
  return site.runs.map((r) => ({ id: r.id }));
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const run = site.runs.find((r) => r.id === id);
  return { title: run ? `Replay of ${runLabel(run)}` : "Run" };
}

export default async function RunPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const order = site.summary.releases.map((r) => r.name);
  const runs = [...site.runs].sort(
    (a, b) =>
      order.indexOf(a.release) - order.indexOf(b.release) || a.repeat - b.repeat,
  );
  const i = runs.findIndex((r) => r.id === id);
  if (i < 0) notFound();
  const run = runs[i];
  const prev = runs[(i - 1 + runs.length) % runs.length];
  const next = runs[(i + 1) % runs.length];
  const data = loadReplay(id);
  const v = verdict(run);

  return (
    <section>
      <div className="wrap">
        <nav className="crumbs mono" aria-label="Run navigation">
          <Link href="/runs">All runs</Link>
          <span className="crumb-pn">
            <Link href={`/runs/${prev.id}`} rel="prev">
              Previous: {runLabel(prev)}
            </Link>
            <Link href={`/runs/${next.id}`} rel="next">
              Next: {runLabel(next)}
            </Link>
          </span>
        </nav>
        <p className="label">
          Run replay, {run.expect} release, run {run.repeat} of 3
        </p>
        <h1 className="mono run-title">{run.release}</h1>
        <p className="lede">{run.story}</p>
        <dl className="facts mono">
          <div>
            <dt>outcome</dt>
            <dd className={`vd vd-${v}`}>{VERDICT_TEXT[v]}</dd>
          </div>
          <div>
            <dt>caught by</dt>
            <dd>{run.failed_metric ? METRIC_LABEL[run.failed_metric] : "-"}</dd>
          </div>
          {run.outcome === "rolled_back" ? (
            <>
              <div>
                <dt>detect</dt>
                <dd>{fmt(run.detect_s, 1, " s")}</dd>
              </div>
              <div>
                <dt>rollback</dt>
                <dd>{fmt(run.time_to_rollback_s, 1, " s")}</dd>
              </div>
            </>
          ) : (
            <div>
              <dt>promoted after</dt>
              <dd>{fmt(run.time_to_promote_s, 1, " s")}</dd>
            </div>
          )}
          <div>
            <dt>traffic exposed</dt>
            <dd>{fmt(run.traffic_exposed_pct, 1, "%")}</dd>
          </div>
          <div>
            <dt>canary responses</dt>
            <dd>
              {run.canary_responses}
              {run.canary_errors ? `, ${run.canary_errors} non-200` : ""}
            </dd>
          </div>
        </dl>
        <Replay run={run} data={data} limits={site.limits} />
        <p className="prose-note">
          Source: bench/results/runs/{site.summary.tag}/{run.id}.json. The
          timeline is what the harness polled from the replayer and the Rollout
          about once a second; times count from the first request the canary
          answered.
        </p>
      </div>
    </section>
  );
}
