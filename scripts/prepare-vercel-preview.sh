#!/usr/bin/env bash
# Work only from a named commit; never send a local checkout, credentials, or databases to Vercel.
set -euo pipefail

usage() { printf 'Usage: %s [--full] NEW_DIRECTORY [COMMIT]\n' "${0##*/}" >&2; exit 2; }
full=false
if [[ ${1:-} == --full ]]; then full=true; shift; fi
[[ $# -ge 1 && $# -le 2 ]] || usage
root=$(git -C "$(dirname -- "$0")" rev-parse --show-toplevel)
commit=$(git -C "$root" rev-parse --verify --end-of-options "${2:-HEAD}^{commit}")
# mkdir must succeed before writing anything, so it cannot overwrite or reuse an existing project.
mkdir -m 700 -- "$1"
target=$(cd -- "$1" && pwd -P)
if $full; then
    # Mirror the Git build inputs, not the working tree or a locally built React directory.
    git -C "$root" archive "$commit" -- .python-version .vercelignore LICENSE README.md \
        pyproject.toml uv.lock vercel.json deploy/vercel/git_app.py scripts/build-vercel-workspace.sh \
        frontend/agenda/{index.html,package.json,package-lock.json,tsconfig.json,vite.config.ts,src} src/timetrace |
        tar -xf - -C "$target"
    printf 'Staged full Git build inputs from %s in %s\n' "$commit" "$target"
    exit
fi
scratch=$(mktemp -d)
trap 'rm -rf -- "$scratch"' EXIT

git -C "$root" archive "$commit" -- .python-version pyproject.toml uv.lock deploy/vercel src/timetrace |
    tar -xf - -C "$scratch"
uv export --project "$scratch" --frozen --no-dev --no-emit-project --extra hosted --no-hashes \
    --format requirements-txt --output-file "$target/requirements.txt" --quiet
cp -- "$scratch/.python-version" "$scratch/deploy/vercel/"{app.py,vercel.json} "$target/"
mv -- "$scratch/src/timetrace" "$target/timetrace"
# The API-only preview does not serve the local frontend or load the local migration chain.
rm -rf -- "$target/timetrace/interfaces/api/"{static,templates} "$target/timetrace/db/migrations"
printf 'Staged commit %s in %s\n' "$commit" "$target"
