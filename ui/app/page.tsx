import Link from "next/link";
import RunGrid from "@/components/RunGrid";
import { fmt, site } from "@/lib/data";

export default function Overview() {
  const { summary, runs, training } = site;
  const bad = runs.filter((r) => r.expect === "bad");
  const caught = bad.filter((r) => r.outcome === "rolled_back");
  const good = runs.filter((r) => r.expect === "good");
  const falseRb = good.filter((r) => r.outcome === "rolled_back");
  const faults = summary.releases.filter((r) => r.expect === "bad").length;
  const repeats = Math.max(...summary.releases.map((r) => r.runs));

  return (
    <>
      <section>
        <div className="wrap">
          <p className="label">Release safety for an ML prediction service</p>
          <h1>
            {caught.length} of {bad.length} bad releases rolled back on their
            own. {good.length - falseRb.length} of {good.length} good ones
            promoted.
          </h1>
          <p className="lede">
            Every new version of my NYC taxi trip-duration model goes out as a
            canary on part of live traffic. Argo Rollouts compares it with the
            stable version every 15 s on errors, latency, how far its
            predictions moved, and its accuracy once the real trip durations
            come back. If a check fails twice, traffic goes back to stable with
            nobody involved.
          </p>

          <div className="figures">
            <div className="figure">
              <div className="v">{fmt(summary.detection_rate_pct, 1, "%")}</div>
              <div className="k">bad releases rolled back</div>
              <div className="n mono">
                {caught.length}/{bad.length} runs
              </div>
            </div>
            <div className="figure">
              <div className="v">
                {fmt(summary.false_rollback_rate_pct, 0, "%")}
              </div>
              <div className="k">good releases rolled back</div>
              <div className="n mono">
                {falseRb.length}/{good.length} runs
              </div>
            </div>
            <div className="figure">
              <div className="v">
                {fmt(summary.median_time_to_rollback_s, 1, " s")}
              </div>
              <div className="k">median time to rollback</div>
              <div className="n">first to last canary response</div>
            </div>
            <div className="figure">
              <div className="v">
                {fmt(summary.median_traffic_exposed_pct, 1, "%")}
              </div>
              <div className="k">of traffic hit a bad canary</div>
              <div className="n">
                median while it was live, max{" "}
                {fmt(summary.max_traffic_exposed_pct, 1, "%")}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section>
        <div className="wrap cols">
          <div className="prose">
            <p className="label">The problem</p>
            <h2>Model bugs do not crash</h2>
            <p>
              A model trained on shuffled labels, a distance in the wrong unit,
              or an hour computed in the wrong timezone all return HTTP 200 with
              a plausible number. CI passes, the pods are healthy and the
              dashboards are green. Only the prediction distribution and, later,
              the real outcome can tell.
            </p>
            <p>
              Ground truth is also late. The true duration of a trip arrives
              when the trip ends, minutes after the prediction. A release check
              has to wait for those labels without exposing everyone in the
              meantime.
            </p>
          </div>
          <div className="prose">
            <p className="label">What I tested</p>
            <h2>
              {faults} broken releases, 3 honest ones, {repeats} times each
            </h2>
            <p>
              Each release is shipped by changing only the Rollout&apos;s image
              tag on a single-node kind cluster, while a replayer sends real
              March 2024 TLC trips at 40 requests a second. The baseline model
              scores {fmt(training.models.baseline?.mae_s, 1, " s")} MAE on the
              replay block against {fmt(training.naive_median_mae_s, 1, " s")}{" "}
              for always predicting the median.
            </p>
            <p>
              <Link href="/faults">What each fault breaks</Link>,{" "}
              <Link href="/thresholds">where the limits come from</Link>, and{" "}
              <Link href="/pipeline">how it is built and deployed</Link>.
            </p>
          </div>
        </div>
      </section>

      <section>
        <div className="wrap">
          <p className="label">All {runs.length} runs</p>
          <h2>Every release I shipped</h2>
          <p className="prose-note">
            Each strip is the share of live requests the canary answered over
            its first 300 s. It steps to about 20%, then 50%, then the release
            is promoted. A red tick is the moment analysis failed and the
            rollout was aborted. Open a run to replay it.
          </p>
          <RunGrid runs={runs} releases={summary.releases.map((r) => r.name)} />
        </div>
      </section>
    </>
  );
}
