#!/usr/bin/env bash
set -euo pipefail

repo_root="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$repo_root"
if ! command -v node >/dev/null 2>&1; then
  echo 'Node.js 22+ is required.' >&2
  exit 1
fi
if [[ ! -f .env ]]; then
  echo 'Create .env from .env.example and fill in the GPU settings first.' >&2
  exit 1
fi
# Parse dotenv as data. Sourcing .env would execute its contents as shell code.
exec node --env-file=.env scripts/start-local.mjs "$@"
