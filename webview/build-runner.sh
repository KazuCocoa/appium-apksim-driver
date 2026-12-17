#!/usr/bin/env bash
# Build a standalone instrumentation APK signed with the application's test key.
set -euo pipefail
: "${ANDROID_HOME:?}" "${TEST_KEYSTORE:?}" "${TEST_STORE_PASS:?}"
target=${1:?Pass the target application ID}
[[ $target =~ ^[a-zA-Z_][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$ ]] || exit 2
src=$(cd "$(dirname "$0")" && pwd)
bt="$ANDROID_HOME/build-tools/${BUILD_TOOLS:-36.0.0}"
platform="$ANDROID_HOME/platforms/${ANDROID_PLATFORM:-android-35}/android.jar"
out=$(mktemp -d)
sed "s/dev[.]example[.]simcheck/$target/" "$src/AndroidManifest.xml" > "$out/AndroidManifest.xml"
javac --release 8 -cp "$platform" -d "$out" "$src/ApkSimWebView.java" "$src/WebViewRunner.java"
"$bt/d8" --lib "$platform" --min-api 26 --output "$out" "$out"/io/appium/apksim/*.class
"$bt/aapt2" link -I "$platform" --manifest "$out/AndroidManifest.xml" -o "$out/unsigned.apk"
(cd "$out" && "$bt/aapt" add unsigned.apk classes.dex)
"$bt/apksigner" sign --ks "$TEST_KEYSTORE" --ks-pass env:TEST_STORE_PASS \
  --out "$out/runner.apk" "$out/unsigned.apk"
"$bt/apksigner" verify "$out/runner.apk"
echo "$out/runner.apk"
