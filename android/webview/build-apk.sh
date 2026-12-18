#!/usr/bin/env bash
# Compile and sign a resource-free APK from a manifest and Java sources.
set -euo pipefail
: "${ANDROID_HOME:?}" "${TEST_KEYSTORE:?}" "${TEST_STORE_PASS:?}"
apk=$1
manifest=$2
shift 2
bt="$ANDROID_HOME/build-tools/${BUILD_TOOLS:-36.0.0}"
platform="$ANDROID_HOME/platforms/${ANDROID_PLATFORM:-android-35}/android.jar"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
javac --release 8 -cp "$platform" -d "$out/classes" "$@"
jar cf "$out/classes.jar" -C "$out/classes" .
"$bt/d8" --lib "$platform" --min-api 26 --output "$out" "$out/classes.jar"
"$bt/aapt2" link -I "$platform" --manifest "$manifest" -o "$out/unsigned.apk"
(cd "$out" && "$bt/aapt" add unsigned.apk classes.dex)
"$bt/apksigner" sign --ks "$TEST_KEYSTORE" --ks-pass env:TEST_STORE_PASS --out "$apk" "$out/unsigned.apk"
"$bt/apksigner" verify "$apk"
