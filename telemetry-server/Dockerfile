# Receiver for Pi Agent's "Send error reports and usage data".
# Build:  docker build -t pi-telemetry telemetry-server/
# Run:    see telemetry-server/README.md
FROM node:22-alpine
WORKDIR /app
COPY package.json server.mjs ./
RUN mkdir -p /data && chown node:node /data
USER node
ENV PORT=8788 HOST=0.0.0.0 TELEMETRY_DATA_DIR=/data
VOLUME ["/data"]
EXPOSE 8788
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:8788/healthz || exit 1
CMD ["node", "server.mjs"]
