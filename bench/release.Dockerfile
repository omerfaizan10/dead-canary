# syntax=docker/dockerfile:1
# One image per release: the service build plus that release's model and config.
# A release is shipped by changing only the image tag on the Rollout.
ARG BASE=dead-canary/predictor:dev
FROM ${BASE}
ARG MODEL=baseline
ARG FAULT=none
ARG VERSION=baseline
ENV MODEL_PATH=/models/${MODEL}.npz \
    MODEL_VERSION=${VERSION} \
    RELEASE_FAULT=${FAULT}
LABEL org.opencontainers.image.title="dead-canary predictor" \
      org.opencontainers.image.version="${VERSION}"
