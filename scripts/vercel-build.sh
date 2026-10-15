#!/usr/bin/env bash
set -euo pipefail

command -v ssh >/dev/null || dnf install -y -q openssh-clients
pnpm vendor:editor --from-git
pnpm build
if [ "${VERCEL_ENV:-}" = "production" ]; then
  pnpm db:deploy
fi
