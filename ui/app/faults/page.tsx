import type { Metadata } from "next";
import FaultCatalog from "@/components/FaultCatalog";
import { site } from "@/lib/data";

export const metadata: Metadata = { title: "Faults" };

export default function FaultsPage() {
  const { summary, runs, calibration, faults, limits } = site;
  return (
    <section>
      <div className="wrap">
        <p className="label">Fault catalogue</p>
        <h1>Six ways I broke the service, and what caught each one</h1>
        <p className="lede">
          Each bad release is the same service build with one fault switched on
          by the image&apos;s RELEASE_FAULT, or a model artifact from a broken
          training run. Two are system faults, four are model faults that
          return HTTP 200. Two of them got past the checks at least once, and
          I explain why below.
        </p>
        <FaultCatalog
          releases={summary.releases}
          runs={runs}
          calibration={calibration.per_release}
          faultDocs={faults}
          limits={limits}
          baselineMae={calibration.offline_mae_s.baseline}
        />
      </div>
    </section>
  );
}
