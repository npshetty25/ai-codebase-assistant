# One image with the React app, the Node server and the C++ analyzer, for
# single-service hosts such as Render (see render.yaml and deploy/DEPLOY.md).
# The server serves the app itself, so both share one address.
# Build context: the repository root.

# ─── C++ analyzer ────────────────────────────────────────────
FROM alpine:3.20 AS cpp
RUN apk add --no-cache build-base cmake
WORKDIR /src
COPY cpp-analyzer/ ./
RUN cmake -S . -B build -DCMAKE_BUILD_TYPE=Release && cmake --build build -j

# ─── React app ───────────────────────────────────────────────
FROM node:22-alpine AS client
WORKDIR /app
COPY client/package*.json ./
RUN npm ci
COPY client/ ./
# "/" = call the server the page came from
ENV VITE_SERVER_URL=/
RUN npm run build

# ─── Server (TypeScript) ─────────────────────────────────────
FROM node:22-alpine AS server
WORKDIR /app
COPY server/package*.json ./
RUN npm ci
COPY server/tsconfig.json ./
COPY server/src ./src
RUN npm run build

# ─── Runtime ─────────────────────────────────────────────────
FROM node:22-alpine
RUN apk add --no-cache libstdc++
WORKDIR /app
ENV NODE_ENV=production \
    CPP_ANALYZER_PATH=/usr/local/bin/cpp-analyzer \
    CLIENT_DIR=/app/public \
    UPLOAD_DIR=/tmp/uploads

COPY server/package*.json ./
RUN npm ci --omit=dev
COPY --from=server /app/dist ./dist
COPY --from=client /app/dist ./public
COPY --from=cpp /src/build/cpp-analyzer /usr/local/bin/cpp-analyzer

USER node
# Render sets PORT; 5000 otherwise
EXPOSE 5000
CMD ["node", "dist/index.js"]
