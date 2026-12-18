# Build from the repository root with -f live/Dockerfile.
ARG NODE_IMAGE=node:26.13.0-bookworm-slim@sha256:add5c17c14752c54d2f3d519ec46a3815684d41c33f198bcb09fb998f7dcbf68
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-fund --no-audit --ignore-scripts --maxsockets=4 --fetch-retries=2 --fetch-timeout=30000 --fetch-retry-mintimeout=2000
COPY tsconfig.json ./
COPY live/ ./live/
RUN --mount=type=cache,target=/root/.npm GOMAXPROCS=2 RAYON_NUM_THREADS=2 npm run live:build && npm prune --offline --omit=dev --ignore-scripts --no-fund --no-audit

FROM ${NODE_IMAGE} AS web
RUN apt-get update && apt-get install -y --no-install-recommends espeak-ng \
    && apt-get clean && find /var/lib/apt/lists -mindepth 1 -delete
ENV NODE_ENV=production FANFOLD_PAYMENTS=off
WORKDIR /app
COPY --from=build /app/node_modules ./node_modules
COPY package.json ./
COPY live/docs/privacy.md ./live/docs/privacy.md
COPY live/server/ ./live/server/
COPY live/shared/ ./live/shared/
COPY --from=build /app/live/dist ./live/dist
USER node
EXPOSE 4320
CMD ["node", "live/server/index.ts"]
