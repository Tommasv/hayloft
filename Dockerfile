FROM node:24-slim AS base
WORKDIR /app

FROM base AS toolchain
RUN apt-get update \
    && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*

FROM toolchain AS dev
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-fund --no-audit
COPY . .

FROM dev AS build
RUN npm run build

FROM toolchain AS prod-deps
COPY package.json package-lock.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --omit=dev --no-fund --no-audit

FROM node:24-slim AS runtime
LABEL org.opencontainers.image.title="Hayloft" \
    org.opencontainers.image.description="A small S3-compatible object storage for local development with a web browser and a request log." \
    org.opencontainers.image.source="https://github.com/Tommasv/hayloft" \
    org.opencontainers.image.licenses="MIT" \
    org.opencontainers.image.version="0.1.0"
ENV NODE_ENV=production \
    HAYLOFT_DATA_DIR=/app/data \
    HAYLOFT_SEED_FILE=/seed.yaml \
    HAYLOFT_LISTEN_HOST=0.0.0.0 \
    NODE_OPTIONS=--max-old-space-size=128
WORKDIR /opt/hayloft
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json seed.example.yaml ./
COPY docker/entrypoint.sh /usr/local/bin/hayloft-entrypoint
RUN printf '#!/bin/sh\nexec hayloft-entrypoint node /opt/hayloft/dist/server/cli/main.js "$@"\n' > /usr/local/bin/hayloft \
    && chmod +x /usr/local/bin/hayloft /usr/local/bin/hayloft-entrypoint \
    && mkdir -p /app/data \
    && chown node:node /app/data
VOLUME /app/data
EXPOSE 9000 9001
HEALTHCHECK --interval=5s --timeout=3s --start-period=10s --retries=10 \
    CMD node -e "fetch('http://127.0.0.1:' + (process.env.HAYLOFT_CONSOLE_PORT || 9001) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"
ENTRYPOINT ["hayloft-entrypoint"]
CMD ["node", "/opt/hayloft/dist/server/main.js"]
