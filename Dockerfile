# ---- build ----
FROM node:20-alpine AS build
WORKDIR /app
ENV ELECTRON_SKIP_BINARY_DOWNLOAD=1
COPY . .
RUN npm install --no-audit --no-fund
RUN npm run build:web -w @nosql-studio/desktop

# ---- run (single bundled server file + static UI, no node_modules) ----
FROM node:20-alpine
WORKDIR /app
RUN apk add --no-cache openssh-client
COPY --from=build /app/apps/desktop/dist ./dist
COPY --from=build /app/apps/desktop/dist-server ./dist-server
ENV HOST=0.0.0.0 PORT=3000 NODE_ENV=production DATA_DIR=/data
RUN mkdir /data && chown node:node /data
VOLUME /data
EXPOSE ${PORT}
USER node
HEALTHCHECK --interval=30s --timeout=3s CMD wget -qO- http://127.0.0.1:${PORT}/healthz || exit 1
CMD ["node", "dist-server/server.cjs"]
