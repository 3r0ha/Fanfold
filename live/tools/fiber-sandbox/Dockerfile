# Build from the repository root. The Dockerfile-specific ignore file allows
# only the two first-party Python modules. Wallets are created at runtime.
FROM node:26.13.0-bookworm-slim@sha256:add5c17c14752c54d2f3d519ec46a3815684d41c33f198bcb09fb998f7dcbf68 AS base
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends \
    python3 libssl3 libstdc++6 ca-certificates \
    && rm -rf /var/lib/apt/lists/*
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1
COPY scripts/fiber_nodes.py scripts/

FROM base AS fetch
RUN apt-get update && apt-get install -y --no-install-recommends curl gzip tar
# The existing launcher checks each archive's SHA-256 before extraction.
RUN mkdir .local && python3 -c 'from scripts import fiber_nodes as net; net.dependencies()' \
    && install -D -m 755 .local/ckb /runtime/ckb \
    && install -m 755 .local/fnn /runtime/fnn

FROM base AS sandbox
COPY --from=fetch /runtime/ .local/
COPY --from=fetch /app/.local/fiber-0.10.1/tests/nodes/deployer/dev.toml .local/fiber-0.10.1/tests/nodes/deployer/dev.toml
COPY --from=fetch /app/.local/fiber-0.10.1/tests/deploy/contracts/ .local/fiber-0.10.1/tests/deploy/contracts/
COPY live/tools/fiber-sandbox/sandbox.py ./
# The native launcher normally appends raw node logs. Do not retain them here.
RUN for i in 0 1 2; do ln -s /dev/null ".local/service$i.log"; done \
    && install -d -o node -g node -m 700 /state /run/fiber \
    && .local/ckb --version | grep -F '0.210.0' \
    && .local/fnn --version | grep -F '0.10.1'
ENV HOME=/tmp
USER node
ENTRYPOINT ["python3", "sandbox.py"]
CMD ["serve"]
