#!/usr/bin/env bash
# Run from the repository root against a managed ApkSim server.
set -euo pipefail
export DROIDSIM_WEBVIEW=1
fixture=test/fixtures/webview
src=android/webview
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT

echo "Testing hybrid WebView with the in-app helper"
bash "$src/build-apk.sh" "$out/hybrid.apk" "$fixture/AndroidManifest.xml" \
  "$fixture/MainActivity.java" "$src/ApkSimWebView.java"
APKSIM_APP="$out/hybrid.apk" ruby examples/webview.rb
if [[ "${AUTOMATION_NAME:-ApkSim}" != ApkSim ]]; then
  exit 0
fi
node test/webview/smoke.mjs "$out/hybrid.apk"

echo "Testing WebView instrumentation with a helper-free app"
sed '/ApkSimWebView/d' "$fixture/MainActivity.java" > "$out/MainActivity.java"
bash "$src/build-apk.sh" "$out/plain.apk" "$fixture/AndroidManifest.xml" "$out/MainActivity.java"
bash "$src/build-runner.sh" dev.example.webcheck "$out"
instance="web-runner-${out##*.}"
provider="${WEBVIEW_PROVIDER:-$HOME/.android/cli/packs/1.1.17205650/apksim/lib/apksim/webview/webview.apk}"
APKSIM_WEB_RUNNER="$instance" node test/webview/smoke.mjs "$out/plain.apk" "$out/runner.apk" "$provider"
