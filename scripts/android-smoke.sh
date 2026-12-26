#!/usr/bin/env bash
# Tries the emulator build of the Android app as a person would: opens a CSV through the phone's file chooser, makes
# charts and saves the report. Pictures and the log go to smoke/. Fails if any step can't be done.
# Run by .github/workflows/apps.yml.
set -u
. scripts/android-screen.sh

adb logcat -c
adb shell settings put global hide_error_dialogs 1
adb install out/*x86_64.apk || exit 1
printf 'region,sales\nNorth,100\nSouth,50\nNorth,25\n' > sample.csv
adb push sample.csv /sdcard/Download/sample.csv
# The file chooser shows only what Android has listed, which just after a start can take a while.
for _ in $(seq 1 30); do
  adb shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/sample.csv > /dev/null
  adb shell content query --uri content://media/external/file --projection _display_name | grep -q "sample.csv" && break
  sleep 2
done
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
