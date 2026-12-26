#!/usr/bin/env bash
# Inyecta el código nativo de JcMUsiC en el proyecto Android que genera "npx cap add android"
set -euo pipefail
cd "$(dirname "$0")/.."

PKG_DIR=android/app/src/main/java/com/jc/retroamp
RES=android/app/src/main/res
MANIFEST=android/app/src/main/AndroidManifest.xml

mkdir -p "$PKG_DIR"
cp native/*.java "$PKG_DIR/"

# QuickJS para ARM64: motor JavaScript que yt-dlp necesita para los desafíos de YouTube
mkdir -p android/app/src/main/jniLibs/arm64-v8a
cp native/jniLibs/arm64-v8a/libqjs.so android/app/src/main/jniLibs/arm64-v8a/

# youtubedl-android pide minSdk 24 (Android 7)
sed -i -E "s/minSdkVersion = [0-9]+/minSdkVersion = 24/" android/variables.gradle

# Íconos y splash propios (se quita el ícono adaptativo por defecto de Capacitor)
rm -rf "$RES/mipmap-anydpi-v26"
for d in android-res/*/; do d="${d%/}"
  mkdir -p "$RES/$(basename "$d")"
  cp "$d"/* "$RES/$(basename "$d")/"
done

python3 - "$MANIFEST" <<'PY'
import re, sys
p = sys.argv[1]
s = open(p, encoding='utf-8').read()
perms = [
    '<uses-permission android:name="android.permission.READ_MEDIA_AUDIO" />',
    '<uses-permission android:name="android.permission.READ_EXTERNAL_STORAGE" android:maxSdkVersion="32" />',
    '<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />',
    '<uses-permission android:name="android.permission.FOREGROUND_SERVICE_MEDIA_PLAYBACK" />',
    '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />',
    '<uses-permission android:name="android.permission.WAKE_LOCK" />',
    '<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE" />',
]
add = '\n    '.join(x for x in perms if x.split('"')[1] not in s)
if add:
    s = s.replace('</manifest>', '    ' + add + '\n</manifest>')
if 'usesCleartextTraffic' not in s:
    s = re.sub(r'<application\b', '<application\n        android:usesCleartextTraffic="true"', s, count=1)
if '.PlaybackService' not in s:
    svc = ('        <service android:name=".PlaybackService" android:exported="false" '
           'android:foregroundServiceType="mediaPlayback" />\n    </application>')
    s = s.replace('</application>', svc, 1)
# La app no usa los emojis descargables de Google: con ese enlace activo, Android cerraba la app
# cuando Servicios de Google Play se reiniciaba o se actualizaba
if 'EmojiCompatInitializer' not in s:
    if 'xmlns:tools' not in s:
        s = s.replace('<manifest ', '<manifest xmlns:tools="http://schemas.android.com/tools" ', 1)
    s = s.replace('</application>', '''        <provider android:name="androidx.startup.InitializationProvider" android:authorities="${applicationId}.androidx-startup" android:exported="false" tools:node="merge">
            <meta-data android:name="androidx.emoji2.text.EmojiCompatInitializer" tools:node="remove" />
        </provider>
    </application>''', 1)
open(p, 'w', encoding='utf-8').write(s)
print('AndroidManifest.xml listo')
PY
# Versión de la app (versionName desde package.json, versionCode creciente con cada compilación)
VNAME=$(python3 -c "import json;print(json.load(open('package.json'))['version'])")
VCODE=${VERSION_CODE:-110}
sed -i -E "s/versionCode [0-9]+/versionCode ${VCODE}/; s/versionName \"[^\"]*\"/versionName \"${VNAME}\"/" android/app/build.gradle
echo "Versión ${VNAME} (${VCODE})"

# Firma fija: todas las compilaciones usan la misma llave, así cada APK nueva se instala encima de la anterior
if ! grep -q "retroamp-signing" android/app/build.gradle; then
  python3 - <<'PY2'
p = 'android/app/build.gradle'
s = open(p, encoding='utf-8').read()
block = """android {
    // retroamp-signing
    signingConfigs {
        debug {
            storeFile file("../../signing/debug.keystore")
            storePassword "android"
            keyAlias "androiddebugkey"
            keyPassword "android"
        }
    }
"""
s = s.replace("android {\n", block, 1)
open(p, 'w', encoding='utf-8').write(s)
PY2
fi
# Motor yt-dlp (Python 3.12 + yt-dlp) solo para ARM64 y empaquetado para ejecutarse desde nativeLibraryDir
if ! grep -q "jcmusic-ytdlp" android/app/build.gradle; then
cat >> android/app/build.gradle <<'GRADLE'

// jcmusic-ytdlp
android {
    defaultConfig {
        ndk { abiFilters 'arm64-v8a' }
    }
    packagingOptions {
        jniLibs {
            useLegacyPackaging = true
            pickFirsts += ['**/libqjs.so']
        }
    }
}
dependencies {
    implementation platform('org.jetbrains.kotlin:kotlin-bom:1.9.24')
    implementation 'io.github.junkfood02.youtubedl-android:library:0.18.1'
}
GRADLE
fi
echo "Parche nativo aplicado"
