#!/usr/bin/env bash
# Linux/CI 上等价于 build.ps1：编译 Java、生成 DEX、aapt2 打包、zipalign、apksigner 签名。
set -euo pipefail
cd "$(dirname "$0")"

JAVA_BIN=""
if [ -n "${JAVA_HOME:-}" ]; then JAVA_BIN="$JAVA_HOME/bin/"; fi
TOOLS="$PWD/tools"
PLATFORM_JAR="$TOOLS/android-36/android.jar"
if [ ! -f "$PLATFORM_JAR" ]; then
  echo "缺少 Android SDK，请先运行 python3 download-sdk-linux.py" >&2
  exit 1
fi
AAPT2="$(find "$TOOLS" -maxdepth 3 -type f -name aapt2 | head -1 || true)"
if [ -z "$AAPT2" ]; then echo "找不到 aapt2，请重新下载 build-tools。" >&2; exit 1; fi
BT="$(dirname "$AAPT2")"
echo "build-tools: $BT"
chmod +x "$AAPT2" 2>/dev/null || true
chmod +x "$BT/zipalign" 2>/dev/null || true

rm -rf build
mkdir -p build/classes build/dex signing ../dist

node build-web.mjs

"${JAVA_BIN}javac" --release 8 -Xlint:-options -encoding UTF-8 -classpath "$PLATFORM_JAR" -d build/classes \
  src/cn/between/companion/MainActivity.java \
  src/cn/between/companion/NativeBridge.java \
  src/cn/between/companion/ProactiveJob.java \
  src/cn/between/companion/LocalNotifications.java

"${JAVA_BIN}jar" --create --file build/classes.jar -C build/classes .

"${JAVA_BIN}java" -cp "$BT/lib/d8.jar" com.android.tools.r8.D8 --release --min-api 29 --lib "$PLATFORM_JAR" --output build/dex build/classes.jar

"$BT/aapt2" compile --dir res -o build/resources.zip
"$BT/aapt2" link -o build/base.apk -I "$PLATFORM_JAR" --manifest AndroidManifest.xml -A build/assets build/resources.zip --min-sdk-version 29 --target-sdk-version 35

python3 - <<'PY'
import zipfile
z = zipfile.ZipFile('build/base.apk', 'a')
z.write('build/dex/classes.dex', 'classes.dex')
z.close()
PY

"$BT/zipalign" -P 16 -f 4 build/base.apk build/aligned.apk

if [ ! -f signing/between.jks ]; then
  python3 -c "from pathlib import Path; import secrets; Path('signing/password.txt').write_text(secrets.token_hex(32),encoding='ascii')"
  "${JAVA_BIN}keytool" -genkeypair -keystore signing/between.jks -storetype JKS \
    -storepass:file signing/password.txt -keypass:file signing/password.txt \
    -alias between -keyalg RSA -keysize 3072 -validity 10000 \
    -dname "CN=Between Local App, OU=Personal, O=Between, C=CN"
fi

VERSION="$(python3 -c "import json;print(json.load(open('../package.json'))['version'])")"
MANIFEST_VERSION="$(python3 -c "import re,sys;print(re.search(r'versionName=\"([^\"]+)\"',open('AndroidManifest.xml',encoding='utf-8').read()).group(1))")"
if [ "$VERSION" != "$MANIFEST_VERSION" ]; then
  echo "Android versionName ($MANIFEST_VERSION) 必须等于 package.json ($VERSION)。" >&2
  exit 1
fi
NAME="between-$VERSION-android.apk"
"${JAVA_BIN}java" -jar "$BT/lib/apksigner.jar" sign --ks signing/between.jks --ks-key-alias between \
  --ks-pass file:signing/password.txt --out "../dist/$NAME" build/aligned.apk
"${JAVA_BIN}java" -jar "$BT/lib/apksigner.jar" verify --verbose "../dist/$NAME"
(cd ../dist && sha256sum "$NAME" > "$NAME.sha256")
echo "APK ready: dist/$NAME"
