import Mark from "@/components/Mark";
import MiniStrip from "@/components/MiniStrip";
import Timeline from "@/components/Timeline";
import { bench, fmt, METRIC_LABEL, METRIC_LIMIT } from "@/lib/data";

export default function Page() {
  const { summary, calibration, training, runs } = bench;
  const bad = runs.filter((r) => r.expect === "bad");
  const caughtBad = bad.filter((r) => r.outcome === "rolled_back");
  const good = runs.filter((r) => r.expect === "good");
  const falseRb = good.filter((r) => r.outcome === "rolled_back");
  const missedBad = bad.filter((r) => r.outcome === "promoted");
  const timelineRuns = [...caughtBad, ...missedBad, ...good.filter((r) => r.outcome === "promoted").slice(0, 1)];
  // Open on a model-quality catch if there is one: those are the failures a status page never shows.
  const initial =
    caughtBad.find((r) => r.failed_metric === "delayed-label-quality")?.id ??
    caughtBad[0]?.id ??
    timelineRuns[0]?.id;

  return (
    <>
      <header className="masthead">
        <div className="wrap">
          <a className="wordmark" href="#top">
            <Mark />
            dead canary
          </a>
          <nav className="nav" aria-label="Sections">
            <a href="#results">Results</a>
            <a href="#timeline">Timeline</a>
            <a href="#method">Method</a>
          </nav>
          <span className="runstamp mono">
            bench {summary.tag}, {summary.valid_runs} runs
          </span>
        </div>
      </header>

      <main id="top">
        <section id="results">
          <div className="wrap">
            <p className="label">Release safety for an ML prediction service</p>
            <h1>
              {caughtBad.length} of {bad.length} bad releases rolled back on
              their own, {good.length - falseRb.length} of {good.length} good
              ones promoted.
            </h1>
            <p className="lede">
              Every new version of a NYC taxi trip-duration model goes out as a
              canary on part of live traffic. Argo Rollouts compares it with the
              stable version on errors, latency, how far its predictions moved,
              and its accuracy once the real trip durations come back. I broke
              the service six different ways and shipped each break{" "}
              {Math.max(...summary.releases.map((r) => r.runs))} times on a
              local Kubernetes cluster, next to three honest releases.
            </p>

            <div className="figures">
              <div className="figure">
                <div className="v">
                  {fmt(summary.detection_rate_pct, 0, "%")}
                </div>
                <div className="k">bad releases rolled back</div>
                <div className="n mono">
                  {caughtBad.length}/{bad.length} runs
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
                  {fmt(summary.median_time_to_rollback_s, 0, " s")}
                </div>
                <div className="k">median time to rollback</div>
                <div className="n">first to last canary response</div>
              </div>
              <div className="figure">
                <div className="v">
                  {fmt(summary.median_traffic_exposed_pct, 1, "%")}
                </div>
                <div className="k">of traffic hit a bad canary</div>
                <div className="n">median while it was live</div>
              </div>
            </div>

            <table className="log">
              <thead>
                <tr>
                  <th>Release</th>
                  <th>Outcome</th>
                  <th>Caught by</th>
                  <th className="num">Detect</th>
                  <th className="num">Rollback</th>
                  <th className="num">Exposed</th>
                  <th>Canary share, each run</th>
                </tr>
              </thead>
              <tbody>
                {summary.releases.map((r) => {
                  const rs = runs.filter((x) => x.release === r.name);
                  const missed =
                    r.expect === "bad" ? r.promoted > 0 : r.rolled_back > 0;
                  return (
                    <tr key={r.name} className={missed ? "miss" : undefined}>
                      <td>
                        <div className="name mono">{r.name}</div>
                        <div className="story">{r.story}</div>
                      </td>
                      <td className="mono" data-k="outcome">
                        {r.expect === "bad" ? (
                          <span
                            className={
                              r.rolled_back === r.valid_runs
                                ? "verdict-rb"
                                : undefined
                            }
                          >
                            {r.rolled_back}/{r.valid_runs} rolled back
                          </span>
                        ) : (
                          <span
                            className={
                              r.promoted === r.valid_runs
                                ? "verdict-ok"
                                : "verdict-rb"
                            }
                          >
                            {r.promoted}/{r.valid_runs} promoted
                          </span>
                        )}
                      </td>
                      <td className="mono" data-k="caught by">
                        {r.caught_by
                          .map((m) => METRIC_LABEL[m] ?? m)
                          .join(", ") || "-"}
                      </td>
                      <td className="num mono" data-k="detect">
                        {fmt(r.median_detect_s, 0, " s")}
                      </td>
                      <td className="num mono" data-k="rollback">
                        {fmt(r.median_time_to_rollback_s, 0, " s")}
                      </td>
                      <td className="num mono" data-k="exposed">
                        {fmt(r.median_traffic_exposed_pct, 1, "%")}
                      </td>
                      <td className="stripcell">
                        {rs.map((x) => (
                          <div key={x.id} style={{ marginBottom: 4 }}>
                            <MiniStrip run={x} />
                          </div>
                        ))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <p
              style={{
                fontSize: "var(--step-14)",
                color: "var(--ink-3)",
                marginTop: 12,
              }}
            >
              Times are medians over rolled-back runs, measured from the first
              live request the canary answered. Each strip covers 300 s; the red
              tick is the moment analysis failed. Rows shaded red are where the
              pipeline got it wrong.
            </p>
          </div>
        </section>

        <section id="timeline">
          <div className="wrap">
            <p className="label">One canary, second by second</p>
            <h2>How a release gets caught</h2>
            <p
              className="prose"
              style={{ color: "var(--ink-2)", maxWidth: "70ch" }}
            >
              Every line below was recorded during the benchmark: the replayer
              logged which release answered each request, and the AnalysisRun
              kept every measurement Argo Rollouts took. Pick a run.
            </p>
            {timelineRuns.length > 0 && (
              <Timeline runs={timelineRuns} initial={initial} />
            )}
          </div>
        </section>

        <section id="method">
          <div className="wrap">
            <p className="label">Method</p>
            <h2>What runs, and where the thresholds come from</h2>
            <div className="cols prose">
              <div>
                <h3>Traffic and labels</h3>
                <p>
                  A replayer sends real March 2024 yellow-cab trips from the NYC
                  TLC records at 40 requests a second, in pickup order. The true
                  duration of each trip only reaches the monitor when that trip
                  would have ended, at 60x speed, so a 12 minute ride reports
                  back 12 s later. That is the delayed label the model-quality
                  check waits for.
                </p>
                <h3>The split</h3>
                <p>
                  No service mesh: five replicas behind one Service, so 20%
                  weight is one canary pod and 50% is three. The replayer opens
                  a new connection per request so the split holds per request.
                  The exposure figures above are the share the canary actually
                  served, not the configured weight.
                </p>
                <h3>Four checks, every 15 s</h3>
                <p>
                  Error rate over 2 minutes (limit 0.5%), p95 latency against
                  stable (limit +50 ms), shift in mean log prediction against
                  stable (limit {METRIC_LIMIT["prediction-shift"]}), and
                  mean absolute log error against stable on trips whose duration
                  has come back (limit +{METRIC_LIMIT["delayed-label-quality"]}
                  ). A metric fails the rollout on its second failed
                  measurement.
                </p>
              </div>
              <div>
                <h3>Calibration, not tuning</h3>
                <p>
                  The two model thresholds are the 99.9th percentile of a null
                  run offline: canary and stable both serving the baseline,{" "}
                  {calibration.trials} windows drawn from 4 to 6 March trips
                  that the benchmark never replays. The shift limit is raised to
                  cover what a normal monthly retrain moves.
                </p>
                <table className="kv">
                  <tbody>
                    <tr>
                      <td>Baseline model, hold-out MAE</td>
                      <td className="mono">
                        {fmt(training.models.baseline?.mae_s, 1, " s")}
                      </td>
                    </tr>
                    <tr>
                      <td>Predicting the median, MAE</td>
                      <td className="mono">
                        {fmt(training.naive_median_mae_s, 1, " s")}
                      </td>
                    </tr>
                    {Object.entries(calibration.offline_mae_s).map(([k, v]) => (
                      <tr key={k}>
                        <td>Offline MAE, {k.replaceAll("_", " ")}</td>
                        <td className="mono">{fmt(v, 1, " s")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>
      </main>
      <footer>
        <div className="wrap">
          Numbers on this page come from bench/results/summary.json, written by
          make bench on a kind cluster.
        </div>
      </footer>
    </>
  );
}
