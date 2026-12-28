#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Jean
# SPDX-License-Identifier: MIT
set -euo pipefail
root="$(cd "$(dirname "$0")/.." && pwd)"
test_dir="$(mktemp -d)"
trap 'rm -rf "$test_dir"' EXIT
mkdir -p "$test_dir/bin"
cat > "$test_dir/bin/docker" <<'SCRIPT'
#!/bin/sh
touch "$HOME/docker-was-run"
exit 1
SCRIPT
chmod +x "$test_dir/bin/docker"
if HOME="$test_dir" PATH="$test_dir/bin:/usr/bin:/bin" bash "$root/tools/release-runner/install.sh" >/dev/null 2>&1; then
  echo 'missing agy was accepted' >&2
  exit 1
fi
[ ! -e "$test_dir/docker-was-run" ] || { echo 'docker ran before agy validation' >&2; exit 1; }
printf '#!/bin/sh\nexit 0\n' > "$test_dir/bin/agy"
chmod +x "$test_dir/bin/agy"
HOME="$test_dir" PATH="$test_dir/bin:/usr/bin:/bin" bash "$root/tools/release-runner/install.sh" >/dev/null 2>&1 || true
[ -e "$test_dir/docker-was-run" ] || { echo 'installed agy was refused' >&2; exit 1; }
echo 'release runner CLI validation tests passed'
