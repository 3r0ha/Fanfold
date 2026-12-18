FROM node:26.13.0-bookworm-slim@sha256:add5c17c14752c54d2f3d519ec46a3815684d41c33f198bcb09fb998f7dcbf68
WORKDIR /app
COPY bridge.mjs .
RUN install -d -o node -g node -m 700 /var/lib/fanfold /run/fiber
USER node
ENTRYPOINT ["node", "/app/bridge.mjs"]
CMD ["serve"]
