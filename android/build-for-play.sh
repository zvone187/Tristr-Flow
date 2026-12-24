#!/bin/sh
set -eu
cd "$(dirname "$0")"

: "${TRISTR_UPLOAD_STORE_FILE:?Set TRISTR_UPLOAD_STORE_FILE to the absolute path of the Play upload keystore}"
: "${TRISTR_UPLOAD_STORE_PASSWORD:?Provide the keystore password securely}"
: "${TRISTR_UPLOAD_KEY_ALIAS:?Set the upload key alias}"
: "${TRISTR_UPLOAD_KEY_PASSWORD:?Provide the upload key password securely}"
: "${TRISTR_VERSION_CODE:?Select a new Play version code}"

case "$TRISTR_UPLOAD_STORE_FILE" in
    /*) test -f "$TRISTR_UPLOAD_STORE_FILE" ;;
    *) echo 'Use an absolute keystore path.' >&2; exit 1 ;;
esac
test "$TRISTR_VERSION_CODE" -gt 0
test "$TRISTR_VERSION_CODE" -le 2100000000

./gradlew --no-daemon testDebugUnitTest lintRelease bundleRelease
bundle=app/build/outputs/bundle/release/app-release.aab
export LC_ALL=C
jarsigner -verify "$bundle"
fingerprint() {
    keytool -J-Duser.language=en -J-Duser.country=US "$@" | awk '/SHA256: / && !found {print $2; found=1}'
}
expected=$(fingerprint -list -v -keystore "$TRISTR_UPLOAD_STORE_FILE" \
    -storepass:env TRISTR_UPLOAD_STORE_PASSWORD -alias "$TRISTR_UPLOAD_KEY_ALIAS")
signed=$(fingerprint -printcert -jarfile "$bundle")
test -n "$expected" && test "$expected" = "$signed" || {
    echo 'The release certificate does not match the configured upload key.' >&2
    exit 1
}
printf 'Verified %s with upload certificate SHA-256 %s\n' "$bundle" "$signed"
