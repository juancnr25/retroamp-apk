#!/usr/bin/env bash
# Prueba temporal en emulador. No se fusiona.
set -x
OUT=$PWD/ci/salida; mkdir -p $OUT
A=com.jc.retroamp
adb shell getprop ro.product.cpu.abilist | tee $OUT/abi.txt
adb shell mkdir -p /sdcard/Music
for f in ci/media/*.mp3; do adb push "$f" /sdcard/Music/; done
adb shell content call --uri content://media --method scan_volume --arg external_primary
adb install -r -g JcMUsiC.apk 2>&1 | tee $OUT/install.txt
adb logcat -c
adb shell am start -W -n $A/.MainActivity | tee $OUT/start.txt
sleep 20
adb exec-out screencap -p > $OUT/1-inicio.png
node ci/prueba.mjs 2>&1 | tee $OUT/prueba.txt
adb logcat -d -b crash > $OUT/crash.txt
adb logcat -d | grep -iE "retroamp|jcmusic|chromium|AndroidRuntime|Capacitor" | tail -300 > $OUT/logcat.txt
exit 0
