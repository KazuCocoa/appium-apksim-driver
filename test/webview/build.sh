#!/usr/bin/env bash
set -euo pipefail
out=${1:?Pass the fixture output directory}
mkdir -p "$out"
fixture=test/fixtures/webview
src=android/webview
bash "$src/build-apk.sh" "$out/hybrid.apk" "$fixture/AndroidManifest.xml" \
  "$fixture/MainActivity.java" "$src/ApkSimWebView.java"
sed '/ApkSimWebView/d' "$fixture/MainActivity.java" > "$out/MainActivity.java"
bash "$src/build-apk.sh" "$out/plain.apk" "$fixture/AndroidManifest.xml" "$out/MainActivity.java"
bash "$src/build-runner.sh" dev.example.webcheck "$out"
