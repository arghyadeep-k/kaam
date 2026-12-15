# syntax=docker/dockerfile:1

# Tag tradeoff: `22-bookworm-slim` follows Node 22 patch releases (security fixes arrive on the next
# build) but is not byte-for-byte reproducible. For reproducible builds pin a minor, e.g.
# `node:22.12-bookworm-slim`, or a digest, and bump it deliberately.
ARG NODE_IMAGE=node:22-bookworm-slim

# better-sqlite3 ships prebuilt binaries inside its npm package (prebuilds/: linux x64 and arm64, glibc
# and musl), has no install script and never compiles, so no C++ toolchain is needed in any stage.
# On other CPU architectures `npm ci` would still succeed but the server could not load the database.

# ---- build: all dependencies, then build shared, client and server ----
FROM ${NODE_IMAGE} AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY shared/package.json shared/
COPY server/package.json server/
COPY client/package.json client/
RUN npm ci
COPY . .
RUN npm run build

# ---- prod-deps: only what the server needs at run time (the client is static files) ----
FROM ${NODE_IMAGE} AS prod-deps
WORKDIR /app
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
# No KAAM_PASSWORD default on purpose: the server refuses to start without one.
RUN mkdir -p /data && chown node:node /data
VOLUME /data
USER node
EXPOSE 8787
# No curl in the slim image; use Node's fetch.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.KAAM_PORT||8787)+'/api/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))"]
CMD ["node", "server/dist/index.js"]
