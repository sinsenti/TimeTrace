#!/usr/bin/env bash
# Vercel runs this after Python dependency installation; no database or secret is needed.
set -euo pipefail
cd -- "$(dirname -- "$0")/.."
assets="$PWD/deploy/vercel/workspace-assets"
# A failed or partial rebuild must never retain the previous manifest.
rm -rf -- "$assets"
npm --prefix frontend/agenda ci --include=dev --ignore-scripts --no-audit --no-fund
npm --prefix frontend/agenda run build -- --outDir "$assets/react-agenda" --emptyOutDir
uv run --frozen --no-sync python -P src/timetrace/preview_assets.py src/timetrace/interfaces/api/static "$assets"
