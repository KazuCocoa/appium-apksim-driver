#!/usr/bin/env bash
# Run from the repository root against a managed ApkSim server.
set -euo pipefail
export DROIDSIM_WEBVIEW=1
out=${1:-}
if [[ -z "$out" ]]; then
  out=$(mktemp -d)
  trap 'rm -rf "$out"' EXIT
  bash test/webview/build.sh "$out"
fi

echo "Testing hybrid WebView with the in-app helper"
APKSIM_APP="$out/hybrid.apk" ruby examples/webview.rb
if [[ "${AUTOMATION_NAME:-ApkSim}" != ApkSim ]]; then
  exit 0
fi
node test/webview/smoke.mjs "$out/hybrid.apk"

echo "Testing WebView instrumentation with a helper-free app"
instance="web-runner-$$"
provider="${WEBVIEW_PROVIDER:-$HOME/.android/cli/packs/1.1.17205650/apksim/lib/apksim/webview/webview.apk}"
APKSIM_WEB_RUNNER="$instance" node test/webview/smoke.mjs "$out/plain.apk" "$out/runner.apk" "$provider"
