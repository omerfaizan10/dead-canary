import type { Metadata } from "next";
import { CiFlow, ClusterMap, type NodeInfo } from "@/components/Pipeline";
import { site } from "@/lib/data";

export const metadata: Metadata = { title: "Pipeline" };

const CI: Record<string, NodeInfo> = {
  lint: {
    id: "lint",
    title: "lint",
    sub: "ci.yml, every push and PR",
    body: [
      "Ruff check and format on the Python, Hadolint on the three Dockerfiles, and a kustomize render of deploy/k8s/base so a broken manifest fails before anything is built.",
    ],
    facts: [
      ["ruff", "0.17.7, pinned"],
      ["hadolint", "v2.16.1 image"],
      ["kubectl", "v1.37.4"],
    ],
    file: ".github/workflows/ci.yml",
    status: { text: "Ran under act locally: passes.", kind: "ok" },
  },
  data: {
    id: "data",
    title: "data",
    sub: "train and calibrate",
    body: [
      "Downloads the NYC TLC yellow-cab records (cached by key), trains the models, exports them to .npz, and runs training/calibrate.py to produce the analysis limits. The artifacts and the replay file are uploaded for the later jobs.",
    ],
    facts: [
      ["train rows", "600,000 (January 2024)"],
      ["baseline hold-out MAE", "218.5 s"],
      ["median-guess MAE", "526.0 s"],
    ],
    file: "training/train.py, training/calibrate.py",
    status: {
      text: "Ran under act locally: trains and calibrates.",
      kind: "ok",
    },
  },
  test: {
    id: "test",
    title: "test",
    sub: "pytest on real artifacts",
    body: [
      "Unit, parity, service, monitor and manifest tests. The parity test checks that the pure-Python npz scorer matches scikit-learn to rtol 1e-9 on real trips; the manifest test fails if the AnalysisTemplate limits and the calibration output disagree.",
    ],
    facts: [["tests", "28 passing"]],
    file: "tests/",
    status: {
      text: "act's artifact server rejects upload-artifact v7, so this job did not run under act. I ran its steps directly: 28 tests pass.",
      kind: "partial",
    },
  },
  image: {
    id: "image",
    title: "image, scan, SBOM",
    sub: "predictor and replayer",
    body: [
      "Builds both images, then Trivy fails the job on any fixable HIGH or CRITICAL vulnerability, and Syft writes an SPDX SBOM for each.",
      "The predictor image ships no scikit-learn: a short pure-Python scorer walks the exported trees. It runs on distroless python3-debian13 as uid 65532 with a read-only root filesystem and all capabilities dropped.",
    ],
    facts: [
      ["predictor image", "179 MB (was 473 MB)"],
      ["replayer image", "117 MB"],
      ["Trivy, fixable HIGH/CRITICAL", "0 in both"],
      ["SBOM packages", "55 and 47"],
    ],
    file: "service/Dockerfile, replayer/Dockerfile",
    status: {
      text: "Steps run directly and through make ci-local, not on GitHub.",
      kind: "partial",
    },
  },
  scan: {
    id: "scan",
    title: "scan before push",
    sub: "release.yml, on a v* tag",
    body: [
      "The release workflow builds each image locally first and runs the same Trivy gate, so nothing vulnerable reaches the registry.",
    ],
    file: ".github/workflows/release.yml",
    status: {
      text: "Not run on GitHub: the repository is not pushed.",
      kind: "untested",
    },
  },
  push: {
    id: "push",
    title: "push to GHCR",
    sub: "tagged by version and SHA",
    body: [
      "Builds and pushes to ghcr.io with semver and SHA tags. Every action in both workflows is pinned to a commit SHA.",
    ],
    file: ".github/workflows/release.yml",
    status: {
      text: "Not run on GitHub: the repository is not pushed.",
      kind: "untested",
    },
  },
  sign: {
    id: "sign",
    title: "SBOM, sign, attest",
    sub: "keyless cosign",
    body: [
      "Generates an SPDX SBOM for the pushed digest, signs the image with keyless cosign through GitHub's OIDC token, and attaches the SBOM as a signed attestation bound to the same digest.",
      "Locally, make ci-local signs and verifies the SBOMs with cosign using a throwaway key pair instead.",
    ],
    file: ".github/workflows/release.yml, Makefile (ci-local)",
    status: {
      text: "Keyless signing needs GitHub's OIDC token, so this step is untested. The local key-pair variant works.",
      kind: "untested",
    },
  },
  verify: {
    id: "verify",
    title: "cosign verify",
    sub: "against the workflow identity",
    body: [
      "Verifies the signature against the GitHub Actions OIDC issuer and a certificate identity that must be this repository's release.yml.",
    ],
    file: ".github/workflows/release.yml",
    status: {
      text: "Untested for the same reason as signing.",
      kind: "untested",
    },
  },
};

const CLUSTER: Record<string, NodeInfo> = {
  harness: {
    id: "harness",
    title: "bench harness",
    sub: "runs on the host",
    body: [
      "Ships each release by changing only the Rollout's image tag, then polls the replayer's /stats and the Rollout about once a second until it is promoted or aborted. That poll is the timeline every replay on this site plays back.",
    ],
    facts: [
      ["runs", "9 releases x 3"],
      ["harness errors", "0"],
    ],
    file: "bench/run_bench.py",
  },
  replayer: {
    id: "replayer",
    title: "replayer",
    sub: "traffic and quality monitor",
    body: [
      "Sends real March 2024 trips in pickup order at a fixed rate, opening a new connection per request so the replica split holds per request.",
      "It only learns a trip's true duration when the trip would have ended, compressed 60x, then joins it to the prediction and keeps 3 minute rolling windows per release: prediction count, mean log prediction, labels, mean absolute log error.",
    ],
    facts: [
      ["rate", "40 req/s"],
      ["label delay", "duration / 60"],
      ["window", "180 s"],
      ["NodePort", "30090"],
    ],
    file: "replayer/replayer.py, deploy/k8s/base/replayer.yaml",
  },
  service: {
    id: "service",
    title: "predictor Service",
    sub: "one Service, no mesh",
    body: [
      "A single Service selects every predictor pod, stable and canary alike. Without a service mesh the traffic split is the replica count, so the exposure figures are the share the canary actually served, not the configured weight.",
    ],
    facts: [["NodePort", "30080"]],
    file: "deploy/k8s/base/services.yaml",
  },
  stable: {
    id: "stable",
    title: "stable ReplicaSet",
    sub: "current release",
    body: [
      "The release that is already trusted. Its pods carry their own rollouts-pod-template-hash label, which is how every query tells stable from canary.",
    ],
    facts: [
      ["replicas", "5 in total"],
      ["readiness probe", "every 2 s"],
    ],
    file: "deploy/k8s/base/predictor-rollout.yaml",
  },
  canary: {
    id: "canary",
    title: "canary ReplicaSet",
    sub: "the new image",
    body: [
      "Steps: set weight 20% (one pod of five), pause 120 s, set weight 50% (three pods), pause 120 s, then promote. Analysis runs in the background through every step.",
      "Every caught release in the benchmark was stopped in the first step, while the canary was one pod of five.",
    ],
    facts: [
      ["steps", "20%, 120 s, 50%, 120 s"],
      ["maxSurge / maxUnavailable", "1 / 0"],
    ],
    file: "deploy/k8s/base/predictor-rollout.yaml",
  },
  prometheus: {
    id: "prometheus",
    title: "Prometheus",
    sub: "scrapes every 5 s",
    body: [
      "Only the Prometheus server from the community chart, scraping the dead-canary pods every 5 s so analysis has fresh data at a 15 s interval. Pod labels are copied onto every series, including the pod-template hash.",
    ],
    facts: [
      ["scrape interval", "5 s"],
      ["NodePort", "30091"],
    ],
    file: "deploy/helm/prometheus-values.yaml",
  },
  analysis: {
    id: "analysis",
    title: "AnalysisRun",
    sub: "4 checks every 15 s",
    body: [
      "Two AnalysisTemplates, system-health and model-quality, each query Prometheus every 15 s comparing canary with stable. Empty results count as passing, and each query waits for a minimum sample so early noise cannot roll anything back.",
      "A metric fails the rollout on its second failed measurement (failureLimit 1).",
    ],
    facts: Object.entries(site.limits).map(([k, v]) => [k, `limit ${v}`]),
    file: "deploy/k8s/base/analysis-templates.yaml",
  },
  argo: {
    id: "argo",
    title: "Argo Rollouts",
    sub: "controller, promote or abort",
    body: [
      "Walks the canary steps, starts the background analysis, and on a failed AnalysisRun aborts: the canary ReplicaSet is scaled away and stable serves everything again, with nobody involved.",
    ],
    facts: [["chart", "argo-rollouts 2.43.12"]],
    file: "deploy/helm/argo-rollouts-values.yaml, Makefile",
  },
};

const LAYOUT = {
  harness: { x: 20, y: 20 },
  argo: { x: 790, y: 20 },
  replayer: { x: 20, y: 210 },
  service: { x: 270, y: 210 },
  stable: { x: 520, y: 130 },
  canary: { x: 520, y: 290 },
  prometheus: { x: 270, y: 380 },
  analysis: { x: 790, y: 380 },
};

const EDGES = [
  { from: "harness", to: "argo", label: "sets the image tag" },
  {
    from: "harness",
    to: "replayer",
    label: "polls /stats each second",
    dashed: true,
  },
  { from: "replayer", to: "service", label: "40 req/s, real trips" },
  { from: "service", to: "stable", label: "about 80%, then 50%" },
  { from: "service", to: "canary", label: "about 20%, then 50%" },
  {
    from: "replayer",
    to: "prometheus",
    label: "responses and monitor windows",
  },
  { from: "stable", to: "prometheus", label: "latency histogram" },
  { from: "canary", to: "prometheus", label: "latency histogram" },
  { from: "prometheus", to: "analysis", label: "queried every 15 s" },
  { from: "analysis", to: "argo", label: "Successful or Failed" },
  { from: "argo", to: "stable", label: "scales" },
  { from: "argo", to: "canary", label: "steps, promotes or aborts" },
];

export default function PipelinePage() {
  return (
    <>
      <section>
        <div className="wrap">
          <p className="label">Pipeline</p>
          <h1>From a commit to a canary that can be cut</h1>
          <p className="lede">
            CI lints, trains on real data, tests, builds, scans and writes an
            SBOM. A version tag pushes signed images. On the cluster, Argo
            Rollouts ships each release as a canary and Prometheus feeds it the
            four checks. Select any box for what it does and how far I tested
            it.
          </p>
        </div>
      </section>
      <section>
        <div className="wrap">
          <p className="label">CI/CD</p>
          <h2>Two workflows</h2>
          <CiFlow
            nodes={CI}
            lanes={[
              {
                name: "ci.yml",
                trigger: "push to main, pull request",
                ids: ["lint", "data", "test", "image"],
              },
              {
                name: "release.yml",
                trigger: "v* tag",
                ids: ["scan", "push", "sign", "verify"],
              },
            ]}
          />
          <p className="metric-note">
            Green: ran and passed. Amber: steps ran directly or locally rather
            than as the job. Grey: written and linted with actionlint, but not
            executed.
          </p>
        </div>
      </section>
      <section>
        <div className="wrap">
          <p className="label">Cluster</p>
          <h2>What runs where</h2>
          <ClusterMap
            nodes={CLUSTER}
            layout={LAYOUT}
            edges={EDGES}
            order={[
              "harness",
              "replayer",
              "service",
              "stable",
              "canary",
              "prometheus",
              "analysis",
              "argo",
            ]}
          />
        </div>
      </section>
    </>
  );
}
