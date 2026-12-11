# Build context: the repository root (see docker-compose.yml), because the
# image also builds the C++ analyzer from ../cpp-analyzer.

# ─── Stage 1: C++ analyzer ───────────────────────────────────
FROM alpine:3.20 AS cpp
RUN apk add --no-cache build-base cmake
WORKDIR /src
COPY cpp-analyzer/ ./
RUN cmake -S . -B build -DCMAKE_BUILD_TYPE=Release && cmake --build build -j

# ─── Stage 2: compile TypeScript ─────────────────────────────
FROM node:22-alpine AS builder
WORKDIR /app
COPY server/package*.json ./
RUN npm ci
COPY server/tsconfig.json ./
COPY server/src ./src
RUN npm run build

# ─── Stage 3: runtime ────────────────────────────────────────
FROM node:22-alpine
RUN apk add --no-cache libstdc++
WORKDIR /app
ENV NODE_ENV=production \
    CPP_ANALYZER_PATH=/usr/local/bin/cpp-analyzer \
    UPLOAD_DIR=/data/uploads

COPY server/package*.json ./
RUN npm ci --omit=dev
COPY --from=builder /app/dist ./dist
COPY --from=cpp /src/build/cpp-analyzer /usr/local/bin/cpp-analyzer

RUN mkdir -p /data/uploads && chown -R node:node /data
USER node

EXPOSE 5000
CMD ["node", "dist/index.js"]
