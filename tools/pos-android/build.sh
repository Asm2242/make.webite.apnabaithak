#!/bin/sh
set -eu
: "${ANDROID_JAR:?Path to the Android SDK android.jar}"
: "${ANDROID_BUILD_TOOLS:?Path to Android SDK build-tools}"
: "${ECJ_JAR:?Path to the Eclipse Java compiler JAR}"
: "${ANDROIDX_BROWSER_AAR:?Path to the AndroidX Browser AAR}"
: "${APK_KEYSTORE:?Android release keystore path}"
: "${APK_KEYSTORE_PASSWORD_FILE:?Keystore password file path}"

source_dir=$(CDPATH='' cd -- "$(dirname -- "$0")" && pwd)
site_dir=$(CDPATH='' cd -- "$source_dir/../.." && pwd)
artifact="$site_dir/studio/pos/downloads/ASMs-POS.apk"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
mkdir -p "$work/classes" "$work/dex" "$work/res/mipmap-xxxhdpi" "$work/res/values"
cp "$site_dir/assets/asm-logo-icon.png" "$work/res/mipmap-xxxhdpi/ic_launcher.png"
cp "$source_dir/strings.xml" "$work/res/values/strings.xml"
python - "$ANDROIDX_BROWSER_AAR" "$work" <<'PY'
import io, pathlib, sys, zipfile
source = pathlib.Path(sys.argv[2])
with zipfile.ZipFile(sys.argv[1]) as aar, zipfile.ZipFile(io.BytesIO(aar.read('classes.jar'))) as all_classes:
    with zipfile.ZipFile(source / 'custom-tabs.jar', 'w', zipfile.ZIP_DEFLATED) as binder:
        for name in all_classes.namelist():
            if name.startswith(('android/support/customtabs/ICustomTabsService', 'android/support/customtabs/ICustomTabsCallback')):
                binder.writestr(name, all_classes.read(name))
PY
java -jar "$ECJ_JAR" -1.8 -bootclasspath "$ANDROID_JAR" -classpath "$work/custom-tabs.jar" -d "$work/classes" "$source_dir/LauncherActivity.java"
python - "$work" <<'PY'
import pathlib, sys, zipfile
source = pathlib.Path(sys.argv[1])
with zipfile.ZipFile(source / 'launcher.jar', 'w', zipfile.ZIP_DEFLATED) as jar:
    for item in (source / 'classes').rglob('*.class'):
        jar.write(item, item.relative_to(source / 'classes'))
PY
"$ANDROID_BUILD_TOOLS/d8" --release --min-api 23 --lib "$ANDROID_JAR" --output "$work/dex" "$work/launcher.jar" "$work/custom-tabs.jar"
"$ANDROID_BUILD_TOOLS/aapt2" compile --dir "$work/res" -o "$work/resources.zip"
"$ANDROID_BUILD_TOOLS/aapt2" link -I "$ANDROID_JAR" --manifest "$source_dir/AndroidManifest.xml" -o "$work/base.apk" "$work/resources.zip"
python - "$work" "$source_dir" <<'PY'
import pathlib, sys, zipfile
source, tools = map(pathlib.Path, sys.argv[1:])
with zipfile.ZipFile(source / 'base.apk', 'a', zipfile.ZIP_DEFLATED) as apk:
    apk.write(source / 'dex/classes.dex', 'classes.dex')
    apk.write(tools / 'AndroidX-Browser-LICENSE.txt', 'assets/AndroidX-Browser-LICENSE.txt')
PY
"$ANDROID_BUILD_TOOLS/zipalign" -f 4 "$work/base.apk" "$work/aligned.apk"
"$ANDROID_BUILD_TOOLS/apksigner" sign --ks "$APK_KEYSTORE" --ks-key-alias asms-pos \
    --ks-pass "file:$APK_KEYSTORE_PASSWORD_FILE" --v4-signing-enabled false --out "$artifact" "$work/aligned.apk"
"$ANDROID_BUILD_TOOLS/apksigner" verify --verbose --print-certs "$artifact"
