# Stage 1: Install vetted production Node dependencies cleanly
FROM node:22-alpine AS builder

WORKDIR /build

COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force

# Stage 2: Minimal hardened non-root Alpine runtime (zero npm/tar CLI CVEs)
FROM alpine:3.24

LABEL org.opencontainers.image.source="https://github.com/BalbyyO/VLP-manual-generator"
LABEL org.opencontainers.image.description="Self-contained air-gapped VLP Manual HTML Formatter & XML Builder"
LABEL org.opencontainers.image.version="0.3.7-beta"

# Install latest Alpine OS security upgrades + Node.js runtime + su-exec only (no npm/corepack/yarn CLI packages)
RUN apk update \
 && apk upgrade --no-cache \
 && apk add --no-cache nodejs su-exec \
 && addgroup -g 10001 -S vlp \
 && adduser -u 10001 -S -G vlp -h /app -s /sbin/nologin vlp \
 && rm -rf /var/cache/apk/* /tmp/*

WORKDIR /app

COPY --from=builder --chown=vlp:vlp /build/package.json /build/package-lock.json ./
COPY --from=builder --chown=vlp:vlp /build/node_modules ./node_modules

# Copy application source and offline reference manuals
COPY --chown=vlp:vlp server.js ./
COPY --chown=vlp:vlp public ./public
COPY --chown=vlp:vlp dsac.annexb.lab01-en ./dsac.annexb.lab01-en
COPY --chown=vlp:vlp dsac.annexc.lab01-en ./dsac.annexc.lab01-en
COPY --chown=vlp:vlp vlp-manual-html-formatter.txt ./vlp-manual-html-formatter.txt

COPY --chmod=0755 docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh

# Prepare persistent data directory for sessions and uploaded images
RUN mkdir -p /data/sessions /data/projects /data/users /data/shared-sessions /data/images \
 && chown -R vlp:vlp /data \
 && chmod 0700 /data

ENV NODE_ENV=production
ENV PORT=8080
ENV DATA_DIR=/data

VOLUME ["/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

ENTRYPOINT ["/usr/local/bin/docker-entrypoint.sh"]
CMD ["node", "server.js"]
