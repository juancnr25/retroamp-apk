#!/usr/bin/env bash
# Prueba temporal en emulador. No se fusiona.
OUT=$PWD/ci/salida-android; mkdir -p $OUT; A=com.jc.retroamp
adb root; sleep 6; adb wait-for-device
for k in $(seq 1 30); do adb shell mkdir -p /sdcard/Music && adb push ci/media/c1.mp3 /sdcard/Music/ >/dev/null 2>&1 && break; sleep 4; done
for f in ci/media/*.mp3; do adb push "$f" /sdcard/Music/ >/dev/null; done
adb shell content call --uri content://media --method scan_volume --arg external_primary
curl -sL -o vieja.apk https://github.com/juancnr25/retroamp-apk/releases/download/v3.0.0/JcMUsiC.apk; ls -la vieja.apk
adb install -r -g vieja.apk; adb shell am start -W -n $A/.MainActivity; sleep 18
FASE=1 node ci/prueba.mjs 2>&1 | tee $OUT/prueba.txt
adb shell am force-stop $A; adb install -r -g JcMUsiC.apk 2>&1 | tee -a $OUT/prueba.txt
adb logcat -c; adb shell am start -W -n $A/.MainActivity; sleep 15
FASE=2 node ci/prueba.mjs 2>&1 | tee -a $OUT/prueba.txt
adb logcat -d -b crash > $OUT/crash.txt
adb logcat -d | grep -iE "retroamp|jcmusic|chromium|AndroidRuntime|Capacitor" | tail -300 > $OUT/logcat.txt
exit 0
