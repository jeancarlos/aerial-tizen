#!/usr/bin/env bash
# SPDX-FileCopyrightText: 2026 Jean
# SPDX-License-Identifier: MIT
# Runs every suite. No network, no TV, no dependencies beyond node.
set -uo pipefail

DIR="$(cd "$(dirname "$0")" && pwd)"
failed=0

echo "== player =="
if node "$DIR/player.test.js"; then :; else failed=1; fi

echo
echo "== relay =="
if node "$DIR/relay.test.js"; then :; else failed=1; fi
if node "$DIR/service.test.js"; then :; else failed=1; fi

echo
echo "== worker =="
if node "$DIR/worker.test.mjs"; then :; else failed=1; fi

echo
echo "== storage =="
if node "$DIR/storage.test.js"; then :; else failed=1; fi

echo
echo "== i18n =="
if node "$DIR/i18n.test.js"; then :; else failed=1; fi

echo
echo "== demo mocks =="
if node "$DIR/avplay.test.js"; then :; else failed=1; fi

echo
echo "== demo list =="
if node "$DIR/list.test.js"; then :; else failed=1; fi

echo
echo "== catalog data =="
if bash "$DIR/catalog-sync.test.sh"; then :; else failed=1; fi

echo
echo "== version =="
if bash "$DIR/version.test.sh"; then :; else failed=1; fi

echo
echo "== promotion release =="
if node "$DIR/promotion-release.test.js"; then :; else failed=1; fi
if node "$DIR/refresh-promotion-changelog.test.js"; then :; else failed=1; fi

echo
echo "== thumbnails =="
if bash "$DIR/thumbs.test.sh"; then :; else failed=1; fi

echo
echo "== deploy scripts =="
if bash "$DIR/deploy.test.sh"; then :; else failed=1; fi

echo
echo "== workflows =="
if bash "$DIR/workflows.test.sh"; then :; else failed=1; fi

echo
echo "== promotion merge =="
if bash "$DIR/promotion-merge.test.sh"; then :; else failed=1; fi
if bash "$DIR/resume-promotion-release.test.sh"; then :; else failed=1; fi

echo
echo "== dco =="
if bash "$DIR/dco.test.sh"; then :; else failed=1; fi

echo
echo "== fixes have tests =="
if bash "$DIR/tests-policy.test.sh"; then :; else failed=1; fi

echo
echo "== ci-local =="
if bash "$DIR/ci-local.test.sh"; then :; else failed=1; fi

echo
echo "== release notes =="
if bash "$DIR/release-notes.test.sh"; then :; else failed=1; fi
if node "$DIR/release-message.test.js"; then :; else failed=1; fi
if bash "$DIR/release-runner.test.sh"; then :; else failed=1; fi

echo
echo "== reproducible release =="
if bash "$DIR/reproducible.test.sh"; then :; else failed=1; fi

echo
echo "== licence headers =="
if bash "$DIR/spdx.test.sh"; then :; else failed=1; fi

echo
echo "== demo =="
if bash "$DIR/demo.test.sh"; then :; else failed=1; fi

echo
if [ "$failed" -eq 0 ]; then
  echo "all suites passed"
else
  echo "FAILURES above" >&2
fi
exit "$failed"
