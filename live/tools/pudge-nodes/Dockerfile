# For a host that already built the private sandbox, FNN_SOURCE can be
# fanfold-fiber-sandbox-nodes:latest. Only the executable is copied.
ARG FNN_SOURCE=upstream
FROM node:26.13.0-bookworm-slim@sha256:add5c17c14752c54d2f3d519ec46a3815684d41c33f198bcb09fb998f7dcbf68 AS base
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 libssl3 libstdc++6 ca-certificates \
    && rm -rf /var/lib/apt/lists/*

FROM base AS upstream
WORKDIR /app/.local
RUN apt-get update && apt-get install -y --no-install-recommends curl gzip tar \
    && curl -fsSL --retry 3 --max-time 180 -o fnn.tar.gz \
       https://github.com/nervosnetwork/fiber/releases/download/v0.10.1/fnn_v0.10.1-x86_64-linux-portable.tar.gz \
    && echo 'a60206ba5f7056ba939cb889c9468f9892f9279c4e735ff3cdd555a692586bd7  fnn.tar.gz' | sha256sum -c - \
    && tar -xzf fnn.tar.gz fnn

FROM ${FNN_SOURCE} AS binary
FROM base AS node
COPY --from=binary /app/.local/fnn /usr/local/bin/fnn
WORKDIR /app
COPY pilot.py start.sh config.yml ./
RUN fnn --version | grep -F '0.10.1'
ENV PYTHONDONTWRITEBYTECODE=1 HOME=/tmp
USER node
ENTRYPOINT ["/bin/sh", "/app/start.sh"]
