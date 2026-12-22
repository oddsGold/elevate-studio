#!/usr/bin/env bash
set -euo pipefail

pnpm build
if [ "${VERCEL_ENV:-}" = "production" ]; then
  pnpm db:deploy
fi
