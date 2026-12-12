import type { Metadata } from "next";
import Link from "next/link";
import {
  fmt,
  METRIC_LABEL,
  site,
  VERDICT_TEXT,
  verdict,
} from "@/lib/data";

export const metadata: Metadata = { title: "Runs" };

export default function RunsIndex() {
  const { summary, runs } = site;
  return (
    <section>
      <div className="wrap">
        <p className="label">Runs</p>
        <h1>Pick a run to replay</h1>
        <p className="lede">
          Nine releases, three runs each. A replay steps through one run the
          way the cluster saw it: the traffic split, each check against its
          limit, and the moment the release was promoted or rolled back.
        </p>
        <table className="matrix">
          <thead>
            <tr>
              <th scope="col">Release</th>
              <th scope="col">Run 1</th>
              <th scope="col">Run 2</th>
              <th scope="col">Run 3</th>
            </tr>
          </thead>
          <tbody>
            {summary.releases.map((rel) => (
              <tr key={rel.name}>
                <th scope="row">
                  <span className="mono name">{rel.name}</span>
                  <span className={`tag tag-${rel.expect}`}>{rel.expect}</span>
                </th>
                {[1, 2, 3].map((k) => {
                  const r = runs.find(
                    (x) => x.release === rel.name && x.repeat === k,
                  );
                  if (!r) return <td key={k}>-</td>;
                  const v = verdict(r);
                  return (
                    <td key={k} data-k={`run ${k}`}>
                      <Link className={`cell v-${v}`} href={`/runs/${r.id}`}>
                        <span className={`vd vd-${v}`}>{VERDICT_TEXT[v]}</span>
                        <span className="mono cell-sub">
                          {r.outcome === "rolled_back"
                            ? `${fmt(r.detect_s, 0, " s")} by ${r.failed_metric ? METRIC_LABEL[r.failed_metric] : "?"}`
                            : `after ${fmt(r.time_to_promote_s, 0, " s")}`}
                        </span>
                      </Link>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
