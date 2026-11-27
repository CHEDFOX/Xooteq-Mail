#!/usr/bin/env bash
#
# Xooteq Mail on the VPS, brought up to date with main: run by GitHub on every push to main
# (.github/workflows/deploy.yml), through a key that can run nothing else; or by hand:
#
#   sudo ~/xooteq-mail/deploy/ship.sh
#
# 1. The checkout this script lives in moves to main as GitHub has it, fast-forward only: if the server's checkout has
#    commits or edits of its own, nothing is thrown away and the deploy stops and says so. (.env is not in git; it stays.)
# 2. The forms service's code goes to /opt/postal/forms and its image is rebuilt (setup.sh does this on the first run;
#    workspace-setup.sh does not).
# 3. workspace-setup.sh, the documented way to update (safe to run again): it copies the compose file, the dashboard and
#    the bridge to /opt/postal, applies Stalwart's settings, rebuilds and restarts the dashboard, recreates the bridge
#    and the forms service, and waits for the dashboard to answer. It runs with no terminal, so it never waits on a
#    question: if it would ask one (there is no owner yet), it fails instead and the deploy says so.

set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
P=/opt/postal
cd "$REPO"

[ "$(id -u)" = 0 ] || { echo "run as root (sudo $0)"; exit 1; }
[ -f .env ] || { echo "$REPO/.env is missing: this is not the checkout Xooteq Mail was set up from"; exit 1; }
[ -d "$P" ] || { echo "$P is missing: run setup.sh first"; exit 1; }

# ---- 1. the code: main, fast-forward only ----
git config --global --add safe.directory "$REPO" 2>/dev/null || true
before="$(git rev-parse --short HEAD)"
git fetch -q origin main
if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "the checkout on the server has edits of its own (git status in $REPO): not deploying over them"; exit 1
fi
git checkout -q main 2>/dev/null || git checkout -q -b main origin/main
git merge -q --ff-only origin/main || { echo "the server's main has commits GitHub's has not: not deploying over them (git log origin/main..main in $REPO)"; exit 1; }
echo "code: $before -> $(git rev-parse --short HEAD) $(git log -1 --format=%s)"

# ---- 2. the forms service ----
mkdir -p "$P/forms"
cp forms/server.mjs forms/lib.mjs forms/Dockerfile "$P/forms/"
(cd "$P" && docker compose build -q forms)
echo "forms: rebuilt"

# ---- 3. the rest, the documented way ----
./workspace-setup.sh < /dev/null
echo "shipped $(git rev-parse --short HEAD)"
