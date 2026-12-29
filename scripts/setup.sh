#!/usr/bin/env bash
# ----------------------------------------------------------------------------
# MediQueue Phase 1 automated setup (Git Bash / WSL / Linux / macOS).
# Usage: bash scripts/setup.sh [--reset-db] [--skip-install] [--skip-engine] [--skip-tests]
# ----------------------------------------------------------------------------
set -u

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

RESET_DB=0
SKIP_INSTALL=0
SKIP_ENGINE=0
SKIP_TESTS=0
for arg in "$@"; do
  case "$arg" in
    --reset-db) RESET_DB=1 ;;
    --skip-install) SKIP_INSTALL=1 ;;
    --skip-engine) SKIP_ENGINE=1 ;;
    --skip-tests) SKIP_TESTS=1 ;;
    *) echo "Unknown option: $arg"; exit 1 ;;
  esac
done

step() { printf '\n=== %s ===\n' "$1"; }
fail() { printf 'ERROR: %s\n' "$1" >&2; exit 1; }

step "Checking prerequisites"
if command -v node >/dev/null 2>&1; then echo "Node.js $(node -v), npm $(npm -v)"; else fail "Node.js not found on PATH. Install Node.js 20+."; fi
if command -v g++ >/dev/null 2>&1; then echo "g++: $(g++ --version | head -1)"; else echo "g++ not found (engine build needs g++ or CMake + a compiler)."; fi
if command -v cmake >/dev/null 2>&1; then echo "cmake: $(cmake --version | head -1)"; else echo "cmake not found - scripts/build-engine.js will fall back to g++."; fi

step "Preparing .env"
if [ ! -f .env ]; then
  cp .env.example .env
  echo "Created .env from .env.example."
  echo "IMPORTANT: open .env and set DB_PASSWORD."
else
  echo ".env already exists - kept as is."
fi

step "Installing npm packages"
if [ "$SKIP_INSTALL" = "1" ]; then echo "Skipped."; else npm install || fail "npm install failed."; fi

step "Building the C++ engine"
if [ "$SKIP_ENGINE" = "1" ]; then echo "Skipped."; else npm run engine:build || fail "Engine build failed."; fi

if [ "$RESET_DB" = "1" ]; then
  step "Resetting the database (init + migrate + seed)"
  if grep -q "DB_PASSWORD=replace_with_your_mysql_password" .env; then
    fail ".env still has the placeholder DB_PASSWORD. Set the real MySQL password first."
  fi
  npm run db:reset || fail "Database reset failed. Check MySQL is running and .env is correct."
else
  step "Database"
  echo "Not changed. To create/refresh the demo database run: npm run db:reset"
fi

if [ "$SKIP_TESTS" != "1" ]; then
  step "Running verification tests (requires a seeded database)"
  npm run test || echo "Some tests failed or the database is not seeded yet. Run 'npm run db:reset' first."
  npm run test:api || echo "API tests failed or the database is not seeded yet."
fi

step "Done"
echo "Start the API:   npm start"
echo "Health check:    http://127.0.0.1:3000/api/health/db"
echo "This is an academic prototype with fictional data - not for clinical use."
