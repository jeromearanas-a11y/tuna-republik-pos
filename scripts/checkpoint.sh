#!/bin/sh
# Make a recovery point of the source: commit everything, tag it, push it to GitHub.
# Run it BEFORE every production deploy (and again after, with the new deployment id).
#   sh scripts/checkpoint.sh "patch190: what changed"                 -> commit + tag cp-YYYYMMDD-HHMM
#   sh scripts/checkpoint.sh "patch190 live" dpl_XXXXXXXX             -> also tag prod-p190 with the deployment id
set -e
cd "$(dirname "$0")/.."
msg=${1:-"checkpoint"}; dpl=$2
python3 scripts/build_full.py --verify >/dev/null || { echo "STOP: the patch chain does not rebuild to the loader's checksum. Fix before deploying."; exit 1; }
git add -A
git diff --cached --quiet || git commit -q -m "$msg"
stamp=$(date +%Y%m%d-%H%M)
git tag -a "cp-$stamp" -m "$msg" 2>/dev/null || true
if [ -n "$dpl" ]; then
  lvl=$(ls app | sed -n 's/^patch\([0-9]*\)\.txt$/\1/p' | sort -n | tail -1)
  git tag -a "prod-p$lvl" -m "Production $dpl ($msg)" -f
  printf '%s  prod-p%s  %s  %s\n' "$(date +%Y-%m-%d)" "$lvl" "$dpl" "$msg" >> docs/RELEASES.log
  git add docs/RELEASES.log && git commit -q -m "Record production deploy $dpl" || true
fi
git push -q origin HEAD --tags
echo "Recovery point saved: $(git rev-parse --short HEAD) (tag cp-$stamp${dpl:+, prod-p$lvl})"
