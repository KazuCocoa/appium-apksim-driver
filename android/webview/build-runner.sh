#!/usr/bin/env bash
# Build a standalone instrumentation APK signed with the application's test key.
set -euo pipefail
target=${1:?Pass the target application ID}
[[ $target =~ ^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$ ]] || exit 2
src=$(cd "$(dirname "$0")" && pwd)
out=${2:-$(mktemp -d)}
sed "s/dev[.]example[.]simcheck/$target/" "$src/AndroidManifest.xml" > "$out/AndroidManifest.xml"
bash "$src/build-apk.sh" "$out/runner.apk" "$out/AndroidManifest.xml" \
  "$src/ApkSimWebView.java" "$src/WebViewRunner.java"
echo "$out/runner.apk"
