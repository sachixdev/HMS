# syntax=docker/dockerfile:1
# MediQueue - academic prototype. Builds the C++17 scheduling engine and runs the
# Node.js backend (which also serves the static frontend) in one container.
# The frontend, API and engine depend on the .env values supplied by compose.

# ---- Stage 1: build the C++17 engine (Linux binary) ----
FROM node:22-bookworm-slim AS engine-build
RUN apt-get update \
 && apt-get install -y --no-install-recommends g++ \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY cpp-engine ./cpp-engine
RUN mkdir -p cpp-engine/build \
 && g++ -std=c++17 -O2 -Wall -Wextra -Wpedantic -I cpp-engine/include -isystem cpp-engine/third_party \
      cpp-engine/src/models/PatientQueueEntry.cpp \
      cpp-engine/src/heap/MaxHeap.cpp \
      cpp-engine/src/queue/DepartmentQueueManager.cpp \
      cpp-engine/src/protocol/ProtocolHandler.cpp \
      cpp-engine/src/main.cpp \
      -o cpp-engine/build/mediqueue_engine

# ---- Stage 2: application image ----
FROM node:22-bookworm-slim AS app
WORKDIR /app
ENV NODE_ENV=production
COPY package.json package-lock.json ./
COPY backend/package.json ./backend/package.json
# Install runtime dependencies only (root workspace deps + backend workspace deps).
RUN npm ci --omit=dev --no-audit --no-fund

COPY backend ./backend
COPY frontend ./frontend
COPY database ./database
COPY scripts ./scripts
COPY --from=engine-build /app/cpp-engine/build/mediqueue_engine ./cpp-engine/build/mediqueue_engine
RUN chmod +x ./cpp-engine/build/mediqueue_engine

# Non-secret container defaults (override via Render / docker-compose env vars).
# Required at runtime: DB_HOST, DB_PORT, DB_USER, DB_PASSWORD, DB_NAME, and
# INITIAL_ADMIN_PASSWORD (when the users table is empty).
# Optional cloud settings: DB_SSL, DB_SSL_REJECT_UNAUTHORIZED, DB_SSL_CA,
# TRUST_PROXY (set to 1 behind Render), CORS_ORIGINS, INITIAL_ADMIN_EMAIL.
ENV ENGINE_PATH=cpp-engine/build/mediqueue_engine \
    HOST=0.0.0.0 \
    PORT=3000 \
    DB_SSL=false \
    DB_SSL_REJECT_UNAUTHORIZED=true \
    TRUST_PROXY=0 \
    AUTH_TOKEN_TTL_MS=28800000 \
    BCRYPT_ROUNDS=10
EXPOSE 3000

# Basic container health check against the liveness endpoint.
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Run DB migrations + clean bootstrap (creates admin and roles if missing, keeps data on restart),
# then start the server.
CMD ["sh", "-c", "node database/scripts/migrate.js && node database/scripts/bootstrap.js && exec node backend/src/server.js"]
