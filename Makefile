SHELL := /bin/bash
CLUSTER := dead-canary
CTX := kind-$(CLUSTER)
PY := .venv/bin/python
ROLLOUTS_CHART := 2.43.12
PROMETHEUS_CHART := 31.2.0
REPEATS ?= 3

.PHONY: help venv data images up deploy bench bench-quick summary test lint ci-local ui down clean-results

help:
	@echo "make venv      create .venv (Python 3.12) and install dev deps"
	@echo "make data      download NYC TLC data, train models, calibrate thresholds"
	@echo "make images    build predictor, replayer and per-release images"
	@echo "make up        kind cluster + Argo Rollouts + Prometheus + app"
	@echo "make bench     fault-injection benchmark (REPEATS=$(REPEATS))"
	@echo "make ui        benchmark UI on http://localhost:3108"
	@echo "make down      delete the kind cluster"

venv:
	uv venv --python 3.12 .venv
	uv pip install --python $(PY) -r requirements-dev.txt

data:
	$(PY) training/data.py
	$(PY) training/train.py
	$(PY) training/calibrate.py

images:
	docker build -f service/Dockerfile -t dead-canary/predictor:dev .
	docker build -f replayer/Dockerfile -t dead-canary/replayer:dev .
	$(PY) bench/build_releases.py

up: images
	kind get clusters | grep -qx $(CLUSTER) || kind create cluster --config deploy/kind/cluster.yaml
	helm repo add argo https://argoproj.github.io/argo-helm >/dev/null
	helm repo add prometheus-community https://prometheus-community.github.io/helm-charts >/dev/null
	helm repo update >/dev/null
	helm upgrade --install argo-rollouts argo/argo-rollouts --version $(ROLLOUTS_CHART) \
	  -n argo-rollouts --create-namespace -f deploy/helm/argo-rollouts-values.yaml --kube-context $(CTX) --wait
	helm upgrade --install prometheus prometheus-community/prometheus --version $(PROMETHEUS_CHART) \
	  -n monitoring --create-namespace -f deploy/helm/prometheus-values.yaml --kube-context $(CTX) --wait
	$(MAKE) deploy

deploy:
	$(PY) bench/build_releases.py --load --cluster $(CLUSTER)
	kind load docker-image --name $(CLUSTER) dead-canary/replayer:dev
	kubectl --context $(CTX) apply -k deploy/k8s/base
	kubectl --context $(CTX) -n dead-canary rollout status deploy/replayer --timeout=180s
	kubectl argo rollouts --context $(CTX) -n dead-canary status predictor --timeout 300s

bench:
	$(PY) bench/run_bench.py --repeats $(REPEATS)
	$(PY) bench/export_ui.py

bench-quick:
	$(PY) bench/run_bench.py --repeats 1 --only noop-rebuild km-units crash-zero-passengers

summary:
	$(PY) bench/summarize.py $$(ls -d bench/results/runs/*/ | tail -1)
	$(PY) bench/export_ui.py

test:
	$(PY) -m pytest -q

lint:
	.venv/bin/ruff check .
	.venv/bin/ruff format --check .
	hadolint service/Dockerfile replayer/Dockerfile bench/release.Dockerfile
	actionlint
	kubectl kustomize deploy/k8s/base >/dev/null

# Supply-chain steps from CI, run locally against the dev images. Signing uses a
# throwaway key pair in build/ (keyless signing needs GitHub's OIDC token).
DOCKER_SOCK = $(shell docker context inspect --format '{{.Endpoints.docker.Host}}')
ci-local: lint test images
	mkdir -p build
	for i in predictor replayer; do \
	  trivy image --scanners vuln --severity HIGH,CRITICAL --ignore-unfixed --exit-code 1 dead-canary/$$i:dev || exit 1; \
	  DOCKER_HOST=$(DOCKER_SOCK) syft -q docker:dead-canary/$$i:dev -o spdx-json=build/$$i.spdx.json || exit 1; \
	done
	test -f build/cosign.key || (cd build && COSIGN_PASSWORD=local-demo cosign generate-key-pair)
	for i in predictor replayer; do \
	  COSIGN_PASSWORD=local-demo cosign sign-blob --yes --key build/cosign.key --tlog-upload=false \
	    --use-signing-config=false --bundle build/$$i.spdx.json.bundle build/$$i.spdx.json && \
	  cosign verify-blob --key build/cosign.pub --insecure-ignore-tlog=true \
	    --bundle build/$$i.spdx.json.bundle build/$$i.spdx.json || exit 1; \
	done

ui:
	cd ui && npm install && npm run build && npm run start

down:
	kind delete cluster --name $(CLUSTER)
