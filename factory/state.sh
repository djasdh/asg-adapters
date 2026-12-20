#!/usr/bin/env bash
set -euo pipefail
store="$RUNNER_TEMP/asg-state"
if [[ $1 == load ]]; then
  mkdir -p .state
  if git ls-remote --exit-code origin refs/heads/data >/dev/null; then
    git fetch --depth=1 origin refs/heads/data
    git worktree add --detach "$store" FETCH_HEAD
    cat "$store"/snapshot-* | tar -xzf - -C .state
  else
    git worktree add --detach "$store" HEAD
    git -C "$store" switch --orphan data
  fi
elif [[ $1 == save && -f .state/registry.json ]]; then
  rm -f "$store"/snapshot-*
  tar -czf - -C .state --exclude=candidates.jsonl --exclude='*.tmp' . | split -b 32M - "$store/snapshot-"
  git -C "$store" add -A
  if ! git -C "$store" diff --cached --quiet; then
    git -C "$store" -c user.name=github-actions[bot] -c user.email=41898282+github-actions[bot]@users.noreply.github.com commit -m 'data: 同步候选快照和断点'
    git -C "$store" push origin HEAD:refs/heads/data
  fi
fi
