# syntax=docker/dockerfile:1
# Live traffic replayer and delayed-label monitor. Build from the repo root:
#   docker build -f replayer/Dockerfile -t dead-canary/replayer:dev .
# Same pattern as the predictor: wheels built against Python 3.13 / trixie,
# distroless nonroot runtime.

FROM python:3.13-slim-trixie AS builder
ENV PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
COPY replayer/requirements.txt /tmp/requirements.txt
RUN pip install --only-binary=:all: --target /opt/site -r /tmp/requirements.txt \
 && find /opt/site -depth -name "__pycache__" -exec rm -rf {} +

FROM gcr.io/distroless/python3-debian13:nonroot AS runtime
COPY --from=builder /opt/site /opt/site
COPY replayer/replayer.py /srv/replayer.py
COPY data/replay/replay.csv /data/replay.csv
ENV PYTHONPATH=/opt/site PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
USER 65532:65532
EXPOSE 9000
ENTRYPOINT ["python3", "/srv/replayer.py"]
