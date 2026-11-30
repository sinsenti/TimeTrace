#!/usr/bin/env bash
set -euo pipefail

# Follow a launcher symlink on PATH back to the source checkout.
launcher=${BASH_SOURCE[0]}
while [[ -L "$launcher" ]]; do
    target=$(readlink "$launcher")
    if [[ "$target" == /* ]]; then
        launcher=$target
    else
        launcher=$(dirname -- "$launcher")/$target
    fi
done
cd -P -- "$(dirname -- "$launcher")/.."

uv sync --locked
npm ci --prefix frontend/agenda --include=dev --no-audit --no-fund
npm run build --prefix frontend/agenda

# Let uv parse dotenv rather than executing the file as shell code.
if [[ -z "${UV_ENV_FILE:-}" && -f .env ]]; then
    export UV_ENV_FILE="$PWD/.env"
fi
exec uv run --no-sync timetrace daemon "$@"
