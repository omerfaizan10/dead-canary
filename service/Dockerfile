# syntax=docker/dockerfile:1
# Trip-duration prediction service. Build from the repo root:
#   docker build -f service/Dockerfile -t dead-canary/predictor:dev .
#
# Stage 1 installs pinned wheels into a plain directory with the same Python minor
# version (3.13) and Debian release (trixie) as the runtime image.
# Stage 2 is distroless: no shell, no package manager, runs as uid 65532 (nonroot).

FROM python:3.13-slim-trixie AS builder
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
COPY service/requirements.txt /tmp/requirements.txt
RUN pip install --only-binary=:all: --target /opt/site -r /tmp/requirements.txt \
 && find /opt/site -depth \( -name "__pycache__" -o -name "tests" -o -name "*.pyi" \) -exec rm -rf {} +

FROM gcr.io/distroless/python3-debian13:nonroot AS runtime
COPY --from=builder /opt/site /opt/site
COPY service/app /srv/app
COPY artifacts/models /models
ENV PYTHONPATH=/opt/site:/srv \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    MODEL_PATH=/models/baseline.npz
USER 65532:65532
EXPOSE 8080
ENTRYPOINT ["python3", "-m", "uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8080", "--no-access-log"]
