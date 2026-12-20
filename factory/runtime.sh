#!/usr/bin/env bash
set -euo pipefail
root="$RUNNER_TEMP/asg-0.6.2"
mkdir -p "$root"
curl -fsSL --retry 2 https://github.com/djasdh/agent_search_gateway/releases/download/v0.6.2/agent-search-gateway-0.6.2-linux-x64.tar.gz -o "$root/asg.tar.gz"
echo "02ffd7050fcd4b9a867bc79f37925fdf08df70e00ccf6169a4504591d9f6605f  $root/asg.tar.gz" | sha256sum -c -
tar xzf "$root/asg.tar.gz" -C "$root" --strip-components=1
echo "ASG_ROOT=$root" >> "$GITHUB_ENV"
echo "ASG_PYTHON=$root/runtime/python/interpreter/bin/python3" >> "$GITHUB_ENV"
