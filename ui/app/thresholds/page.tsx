import type { Metadata } from "next";
import ThresholdExplorer from "@/components/ThresholdExplorer";
import { CALIBRATION_KEY, fmt, site } from "@/lib/data";

export const metadata: Metadata = { title: "Thresholds" };

function Ruler({
  title,
  field,
  limit,
  marks,
  signed,
}: {
  title: string;
  field: "shift_median" | "male_diff_median";
  limit: number;
  marks: { v: number; label: string }[];
  signed?: boolean;
}) {
  const { summary, calibration } = site;
  const rows = summary.releases
    .map((r) => ({ r, key: CALIBRATION_KEY[r.name] }))
    .filter((x): x is { r: (typeof summary.releases)[number]; key: string } => !!x.key);
  const vals = rows.map(({ key }) => calibration.per_release[key][field]);
  const lo = Math.min(0, ...vals) - 0.01;
  const hi = Math.max(limit * 1.3, ...vals) * 1.05;
  const pos = (v: number) => `${(((v - lo) / (hi - lo)) * 100).toFixed(2)}%`;
  const f = (v: number) => (signed && v >= 0 ? "+" : "") + v.toFixed(3);
  return (
    <figure className="ruler">
      <figcaption className="chart-cap">
        <span>{title}</span>
        <span>median over 4000 offline windows</span>
      </figcaption>
      <div className="ruler-rows">
        {rows.map(({ r, key }) => {
          const c = calibration.per_release[key];
          const v = c[field];
          return (
            <div className="ruler-row" key={r.name}>
              <span className="mono ruler-name">{r.name}</span>
              <span className="ruler-track">
                <span className="ruler-limit" style={{ left: pos(limit) }} />
                <span
                  className={`ruler-dot ${r.expect === "good" ? "is-good" : v > limit ? "is-over" : "is-under"}`}
                  style={{ left: pos(v) }}
                />
              </span>
              <span className="mono ruler-v">{f(v)}</span>
            </div>
          );
        })}
        <div className="ruler-row ruler-axis">
          <span />
          <span className="ruler-track">
            {marks.map((m, i) => (
              <span key={m.label} className="ruler-mark" style={{ left: pos(m.v), top: i * 15 }}>
                <span className="mono">{m.label}</span>
              </span>
            ))}
          </span>
          <span />
        </div>
      </div>
    </figure>
  );
}

export default function ThresholdsPage() {
  const { calibration, limits, runs, summary } = site;
  const th = calibration.thresholds;
  return (
    <>
      <section>
        <div className="wrap">
          <p className="label">Thresholds</p>
          <h1>The limits come from calibration, not from the benchmark</h1>
          <p className="lede">
            I picked the two model-quality limits before any canary ran, from a
            null run offline: canary and stable both serving the baseline model
            on trips the benchmark never replays. A test fails if the
            AnalysisTemplate and the calibration output disagree.
          </p>
          <div className="figures">
            <div className="figure">
              <div className="v">{calibration.trials}</div>
              <div className="k">offline windows</div>
              <div className="n">
                {calibration.window_requests} requests each, split{" "}
                {calibration.canary_share * 100}/{100 - calibration.canary_share * 100}
              </div>
            </div>
            <div className="figure">
              <div className="v">{fmt(th.male_diff, 3)}</div>
              <div className="k">label gap limit</div>
              <div className="n">null 99.9th percentile</div>
            </div>
            <div className="figure">
              <div className="v">{fmt(limits["prediction-shift"], 2)}</div>
              <div className="k">prediction shift limit</div>
              <div className="n">
                max of null {fmt(th.prediction_shift_null_p999, 4)} and retrain{" "}
                {fmt(th.prediction_shift_retrain_p999, 4)}
              </div>
            </div>
            <div className="figure">
              <div className="v">{fmt(limits["error-rate"] * 100, 1, "%")}</div>
              <div className="k">error rate limit</div>
              <div className="n">
                p95 latency limit +{fmt(limits["latency-p95-delta"] * 1000, 0, " ms")}
              </div>
            </div>
          </div>
        </div>
      </section>

      <section>
        <div className="wrap cols">
          <div className="prose">
            <p className="label">How I calibrated</p>
            <h2>A null distribution shaped like the live monitor</h2>
            <p>
              training/calibrate.py scores every release on {calibration.calibration_block}.
              Then it draws {calibration.trials} windows the way the live monitor
              sees them: a contiguous slice of {calibration.window_requests}{" "}
              trips from the stream, split at random{" "}
              {calibration.canary_share * 100}/{100 - calibration.canary_share * 100},
              which gives about 500 canary samples, the minimum the live
              queries wait for.
            </p>
            <p>
              The label gap limit is the 99.9th percentile of canary minus
              stable mean absolute log error when both serve the baseline. The
              prediction shift limit is the larger of the null 99.9th
              percentile ({fmt(th.prediction_shift_null_p999, 4)}) and the
              99.9th percentile of what the February retrain moves (
              {fmt(th.prediction_shift_retrain_p999, 4)}), because a better
              model that shifts predictions is not a bad release. That gives{" "}
              {fmt(th.prediction_shift, 3)}, which the AnalysisTemplate carries
              as {fmt(limits["prediction-shift"], 2)}.
            </p>
            <p>
              The error rate and latency limits are fixed choices, not
              calibrated: 0.5% non-200 over 2 minutes, and 50 ms of extra p95.
            </p>
          </div>
          <div>
            <Ruler
              title="Prediction shift, each release offline"
              field="shift_median"
              limit={th.prediction_shift}
              marks={[
                { v: th.prediction_shift_null_p999, label: "null" },
                { v: th.prediction_shift, label: "limit" },
              ]}
            />
            <Ruler
              title="Label gap, each release offline"
              field="male_diff_median"
              limit={th.male_diff}
              signed
              marks={[
                { v: th.male_diff, label: "limit" },
              ]}
            />
            <p className="metric-note">
              Blue: honest releases. Red: median past the limit. Open: a bad
              release whose median window stays under it. swapped-locations sits
              under both limits offline, and utc-hour under the shift limit:
              the first hint that they are the hard ones.
            </p>
          </div>
        </div>
      </section>

      <section>
        <div className="wrap">
          <p className="label">Live measurements</p>
          <h2>Where every run landed against the limits</h2>
          <p className="prose-note">
            Each dot is one measurement the AnalysisRun recorded during the
            benchmark, one row per run. Pick a check, then drag the slider to
            see how many runs a different limit would have flagged.
          </p>
          <ThresholdExplorer
            runs={runs}
            releases={summary.releases.map((r) => r.name)}
            limits={limits}
          />
        </div>
      </section>
    </>
  );
}
