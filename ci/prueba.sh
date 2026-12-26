#!/usr/bin/env bash
# Prueba temporal en emulador. No se fusiona.
set -x
OUT=$PWD/ci/salida; mkdir -p $OUT
A=com.jc.retroamp
adb shell getprop ro.product.cpu.abilist | tee $OUT/abi.txt
adb root; sleep 6; adb wait-for-device
for k in $(seq 1 30); do adb shell mkdir -p /sdcard/Music && adb push ci/media/cancion1.mp3 /sdcard/Music/ >/dev/null 2>&1 && break; sleep 4; done
for f in ci/media/*.mp3; do adb push "$f" /sdcard/Music/; done
adb shell ls -la /sdcard/Music | tee $OUT/musica.txt
adb shell content call --uri content://media --method scan_volume --arg external_primary
curl -sL -o vieja.apk https://github.com/juancnr25/retroamp-apk/releases/download/v2.3.0/JcMUsiC.apk; ls -la vieja.apk
adb install -r -g JcMUsiC.apk 2>&1 | tee $OUT/install.txt
adb logcat -c
adb shell am start -W -n $A/.MainActivity | tee $OUT/start.txt
sleep 20
adb exec-out screencap -p > $OUT/1-inicio.png
adb shell am force-stop com.google.android.apps.nexuslauncher
node ci/prueba.mjs 2>&1 | tee $OUT/prueba.txt
adb logcat -d -b crash > $OUT/crash.txt
adb logcat -d | grep -iE "retroamp|jcmusic|chromium|AndroidRuntime|Capacitor" | tail -300 > $OUT/logcat.txt
exit 0
