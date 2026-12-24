#!/usr/bin/env bash
# Tries the emulator build of the Android app as a person would: opens a CSV through the phone's file chooser, makes
# charts and saves the report. Pictures and the log go to smoke/. Fails if any step can't be done.
# Run by .github/workflows/apps.yml.
set -u
app=io.github.theia77.opendataexplorer
mkdir -p smoke
failed=0
n=0
shot() { n=$((n + 1)); adb exec-out screencap -p > "smoke/$n-$1.png"; }
cat > find.py <<'P'
# Prints the middle of the first thing on the screen with the wanted text ("=text": exactly that text).
import re, sys, xml.etree.ElementTree as E
want = sys.argv[1].lower()
for node in E.parse('smoke/ui.xml').iter('node'):
    for text in (node.get('text', '').strip().lower(), node.get('content-desc', '').strip().lower()):
        if text == want[1:] if want.startswith('=') else want in text:
            a, b, c, d = map(int, re.findall(r'\d+', node.get('bounds')))
            if c > a and d > b:
                print((a + c) // 2, (b + d) // 2)
                sys.exit()
P
# find <text> [tries]: Android fills in what is on a web page only after the first look, so it looks again.
find() {
  local i at
  for i in $(seq 1 "${2:-8}"); do
    adb shell uiautomator dump /sdcard/ui.xml > /dev/null 2>&1 && adb pull /sdcard/ui.xml smoke/ui.xml > /dev/null 2>&1
    # A slow emulator says its own home screen "isn't responding", on top of the app. Never waved away for the app itself.
    if grep -q "isn't responding\|isn&apos;t responding" smoke/ui.xml && ! grep -q "OpenData Explorer isn" smoke/ui.xml; then
      at=$(python3 find.py "=Wait"); [ -n "$at" ] && adb shell input tap $at; sleep 2; continue
    fi
    # The welcome tour covers the page, and comes up whenever the phone gets to it.
    if [ "$1" != "=Skip" ]; then
      at=$(python3 find.py "=Skip"); if [ -n "$at" ]; then adb shell input tap $at; sleep 1; continue; fi
    fi
    at=$(python3 find.py "$1")
    if [ -n "$at" ]; then echo "$at"; return 0; fi
    sleep 2
  done
  return 1
}
press() {
  local at
  if at=$(find "$1"); then echo "press $1 at $at"; adb shell input tap $at; sleep 3; return 0; fi
  echo "FAILED: not on the screen: $1"; failed=1; shot "missing"; cp smoke/ui.xml "smoke/$n-missing.xml"; return 1
}
# Picks a file in the phone's chooser: from what it shows first, or else from the Downloads folder.
pick() {
  if ! find "$1" 3 > /dev/null; then press "Show roots" && press "=Downloads"; fi
  press "$1"
}
skip_tour() { local at; if at=$(find "=Skip" 2); then adb shell input tap $at; sleep 1; fi; }

adb logcat -c
adb shell settings put global hide_error_dialogs 1
adb install out/*x86_64.apk || exit 1
printf 'region,sales\nNorth,100\nSouth,50\nNorth,25\n' > sample.csv
adb push sample.csv /sdcard/Download/sample.csv
adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/sample.csv > /dev/null
adb shell am start -W -n "$app/.MainActivity"
find "=Skip" 12 > /dev/null; skip_tour; shot start
press "CSV file" && shot chooser
pick "=sample.csv"; sleep 5; skip_tour; shot imported # exactly: the preview icon's label has the name in it too
press "Suggest charts" || { adb logcat -d > smoke/log.txt; exit 1; }
sleep 4; skip_tour; shot charts
if find "175" > /dev/null; then echo "the total is right"; else echo "FAILED: no total of 175"; failed=1; fi
adb shell input keyevent BACK; sleep 2; shot back # unsaved work: Back asks first
press "=Stay"
adb shell input keyevent BACK; sleep 2 # and asks again: the second Back once closed the app
press "=Stay"
press "=File"; press "=Save" && shot save # on a phone the ribbon is folded, so Save is under File
press "=Save"; sleep 3; shot saved
adb shell "find /sdcard/ -name '*.odx' -exec ls -l {} +" | tee smoke/saved.txt
grep -q "odx" smoke/saved.txt || { echo "FAILED: no saved report"; failed=1; }
# Back to the start page (nothing unsaved now), and open the saved report.
adb shell input keyevent BACK; sleep 3
press "Open a saved report" && shot chooser
pick "=sample.odx"; sleep 6; skip_tour; shot reopened
if find "175" > /dev/null; then echo "the saved report opens"; else echo "FAILED: the saved report did not open"; failed=1; fi
adb logcat -d > smoke/log.txt
grep -E "$(adb shell pidof $app) .*(chromium|Console|AndroidRuntime|panicked)" smoke/log.txt | tail -20
adb shell pidof "$app" > /dev/null || { echo "FAILED: the app is not running"; failed=1; }
exit $failed
