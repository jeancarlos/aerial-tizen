#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Jean
# SPDX-License-Identifier: MIT
set -euo pipefail

runner_dir="$HOME/.local/share/aerial-release-runner"
agy_binary="$(command -v agy || true)"
agy_profile="$runner_dir/agy-profile"
image="aerial-release-runner:2.338.0"
name="aerial-release-runner"

[ -n "$agy_binary" ] && [ -x "$agy_binary" ] || { echo 'Install the official agy CLI first.' >&2; exit 1; }
if docker container inspect "$name" >/dev/null 2>&1; then
  echo "Container $name already exists; leaving it unchanged." >&2
  exit 1
fi
mkdir -p "$agy_profile"
chmod 700 "$agy_profile"
docker build -t "$image" "$(dirname "$0")"
umask 077
registration="$(mktemp "$runner_dir/.registration.XXXXXX")"
trap ': > "$registration"' EXIT
gh api --method POST repos/jeancarlos/aerial-tizen/actions/runners/registration-token --jq .token > "$registration"
docker run -d --name "$name" --restart unless-stopped --init \
  --cap-drop ALL --security-opt no-new-privileges --pids-limit 512 --memory 2g \
  --mount "type=bind,src=$agy_binary,dst=/usr/local/bin/agy,readonly" \
  --mount "type=bind,src=$agy_profile,dst=/home/node/agy-profile" \
  --mount "type=bind,src=$registration,dst=/run/secrets/runner-registration,readonly" \
  "$image" >/dev/null
timeout 60 python3 - "$name" <<'PY'
import subprocess, sys
process = subprocess.Popen(['docker', 'logs', '--follow', sys.argv[1]], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)
try:
    for line in process.stdout:
        if 'Listening for Jobs' in line:
            print('Runner is listening for jobs.')
            break
    else:
        sys.exit('Runner stopped before it was ready; inspect its logs.')
finally:
    process.terminate()
    process.wait(timeout=5)
PY
echo 'Authenticate agy in its dedicated profile: docker exec -it -e HOME=/home/node/agy-profile aerial-release-runner agy login --no-browser'
echo 'Enable the release-summary variable after confirming agy login and model availability.'
