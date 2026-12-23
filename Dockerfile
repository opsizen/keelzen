# syntax=docker/dockerfile:1
# Keelzen: one small image that serves many sites. Data lives in the /data volume.

# The runtime image takes the Node binary from the Node image, so both must be on the same Alpine (musl/libstdc++ ABI). Change it here
# only, to a version that has a tag node:24-alpine<version>.
ARG ALPINE_VERSION=3.25

# ---- build: compile TypeScript, generate icons/fonts, build the admin UI ----
# The result is the same for every processor, so an image for another one does not build in slow emulation.
FROM --platform=$BUILDPLATFORM node:24-alpine${ALPINE_VERSION} AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY admin/package.json admin/package-lock.json ./admin/
RUN npm ci --prefix admin --no-audit --no-fund
COPY admin ./admin
COPY tsconfig.json tsconfig.build.json ./
COPY scripts ./scripts
COPY src ./src
# The Workers build is not used in the image.
RUN npm run build && rm -rf dist/workers

# ---- deps: production dependencies only, trimmed; for the processor of the image, because sharp brings a binary ----
FROM node:24-alpine${ALPINE_VERSION} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
 && find node_modules -type f \( -name '*.md' -o -name '*.markdown' -o -name '*.map' -o -name '*.d.ts' -o -name '*.d.mts' -o -name '*.d.cts' -o -name 'CHANGELOG*' -o -name '*.ts.map' \) -delete \
 && find node_modules -type d \( -name test -o -name tests -o -name __tests__ -o -name docs -o -name example -o -name examples \) -prune -exec rm -rf {} + \
 && rm -rf node_modules/.package-lock.json

# ---- runtime: plain Alpine + the Node binary (no npm, yarn or corepack layers) ----
FROM alpine:${ALPINE_VERSION}
RUN apk add --no-cache libstdc++ tini \
 && addgroup -g 1000 node && adduser -u 1000 -G node -s /sbin/nologin -D node \
 && mkdir -p /data && chown node:node /data
COPY --from=deps /usr/local/bin/node /usr/local/bin/node
WORKDIR /app
ENV NODE_ENV=production KEELZEN_DATA=/data PORT=8080
COPY --from=deps /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY --from=build /app/assets ./assets
COPY --from=build /app/admin/dist ./admin/dist
COPY package.json LICENSE ./
USER node
VOLUME /data
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD wget -q -O /dev/null "http://127.0.0.1:${PORT}/healthz" || exit 1
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/entry/cli.js", "serve"]
