# syntax=docker/dockerfile:1

# Tag tradeoff: `22-bookworm-slim` follows Node 22 patch releases (security fixes arrive on the next
# build) but is not byte-for-byte reproducible. For reproducible builds pin a minor, e.g.
# `node:22.12-bookworm-slim`, or a digest, and bump it deliberately.
ARG NODE_IMAGE=node:22-bookworm-slim

# better-sqlite3 ships prebuilt binaries inside its npm package (prebuilds/: linux x64 and arm64, glibc
# and musl), so nothing is compiled. Its install step still runs `node-gyp rebuild`, which needs
# python3 and make (and fetches Node headers) even when every target is a no-op, so the two install
# stages have them. The runtime stage does not. Other CPU architectures are not supported.

# ---- deps-base: python3 and make for better-sqlite3's install step ----
FROM ${NODE_IMAGE} AS deps-base
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app

# ---- build: all dependencies, then build shared, client and server ----
FROM deps-base AS build
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci
COPY . .
RUN npm run build

# ---- prod-deps: only what the server needs at run time (the client is static files) ----
FROM deps-base AS prod-deps
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci --omit=dev -w @kaam/server && npm cache clean --force

# ---- runtime ----
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    KAAM_HOST=0.0.0.0 \
    KAAM_PORT=8787 \
    KAAM_DB=/data/kaam.db \
    KAAM_STATIC_DIR=/app/client/dist
WORKDIR /app
# The server bundle inlines @kaam/shared; better-sqlite3, hono and zod come from node_modules.
COPY --from=prod-deps /app/node_modules ./node_modules
COPY --from=build /app/server/package.json ./server/package.json
COPY --from=build /app/server/dist ./server/dist
COPY --from=build /app/client/dist ./client/dist
# No admin credentials are baked in: the first account comes from KAAM_ADMIN_USERNAME / KAAM_ADMIN_PASSWORD at run time.
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 8787
# No curl in the slim image; use Node's fetch.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.KAAM_PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server/dist/index.js"]
