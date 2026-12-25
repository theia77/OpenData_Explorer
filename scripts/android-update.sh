#!/usr/bin/env bash
# Tries an update as a person would: starts an old build of the app (old/), presses Update, allows it in Android's
# settings, and checks that the version published on GitHub is then installed. Run by .github/workflows/apps.yml.
set -u
. scripts/android-screen.sh
n=20

installed() { adb shell dumpsys package "$app" | sed -n 's/.*versionName=//p' | head -1 | tr -d '\r'; }
newest="$(curl -fsS -H "Authorization: Bearer $GH_TOKEN" https://api.github.com/repos/theia77/OpenData_Explorer/releases/latest | python3 -c 'import json,sys; print(json.load(sys.stdin)["tag_name"].lstrip("v"))')"
adb uninstall "$app" > /dev/null
adb install old/*.apk || exit 1
before="$(installed)"
echo "installed $before, published $newest"
adb logcat -c
adb shell am start -W -n "$app/.MainActivity"
find "=Skip" 12 > /dev/null; skip_tour
find "Version $newest is available" 10 > /dev/null || { echo "FAILED: the update is not offered"; failed=1; }
shot offered
press "=Update"
# Android's own screens from here on: first it wants to be told that this app may install apps.
if find "=Settings" 20 > /dev/null; then
  shot not-allowed; press "=Settings"; press "Allow from this source"; shot allowed
  # Some versions of Android go back to the question by themselves; Back would then close it.
  if ! find "=Update" 2 > /dev/null; then adb shell input keyevent BACK; sleep 3; fi
  shot back
  # The question is gone: the app still has the download, and asks again.
  if ! find "=Update" 3 > /dev/null; then press "=Install"; fi
fi
shot asks
press "=Update"
for _ in $(seq 1 30); do [ "$(installed)" = "$newest" ] && break; sleep 2; done
shot installed
if [ "$(installed)" = "$newest" ]; then echo "updated from $before to $newest"; else echo "FAILED: still $(installed)"; failed=1; fi
adb logcat -d > smoke/update-log.txt
exit $failed
