#!/usr/bin/env bash
# Installs the emulator build of the Android app, starts it, and opens a sample CSV through the phone's file chooser.
# Pictures and the log go to smoke/. Fails if the app is not running at the end. Run by .github/workflows/apps.yml.
set -u
app=io.github.theia77.opendataexplorer
mkdir -p smoke
shot() { adb exec-out screencap -p > "smoke/$1.png"; }
# Presses the first thing on the screen whose text or description contains $1.
press() {
  adb shell uiautomator dump /sdcard/ui.xml > /dev/null 2>&1
  adb pull /sdcard/ui.xml "smoke/ui.xml" > /dev/null 2>&1
  local at
  at=$(python3 - "$1" <<'P'
import re, sys, xml.etree.ElementTree as E
for n in E.parse('smoke/ui.xml').iter('node'):
    if sys.argv[1].lower() in (n.get('text', '') + ' ' + n.get('content-desc', '')).lower():
        a, b, c, d = map(int, re.findall(r'\d+', n.get('bounds')))
        if c > a and d > b:
            print((a + c) // 2, (b + d) // 2)
            break
P
)
  if [ -z "$at" ]; then echo "not on the screen: $1"; return 1; fi
  echo "press $1 at $at"
  adb shell input tap $at
}
adb logcat -c
adb install out/*x86_64.apk || exit 1
printf 'region,sales\nNorth,100\nSouth,50\nNorth,25\n' > sample.csv
adb push sample.csv /sdcard/Download/sample.csv
adb shell am start -W -n "$app/.MainActivity"
sleep 15; shot 1-start
press "CSV file"; sleep 6; shot 2-chooser
press "sample.csv"; sleep 20; shot 3-imported
press "Suggest charts"; sleep 8; shot 4-charts
adb shell dumpsys package "$app" | grep -A3 "opendata-explorer" > smoke/link.txt
adb logcat -d > smoke/log.txt
grep -iE "chromium|RustStdoutStderr|FATAL|tauri" smoke/log.txt | tail -60
adb shell pidof "$app" || { echo "the app is not running"; exit 1; }
