# How the emulator tests look at the screen and press things. Sourced by android-smoke.sh and android-update.sh.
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
  echo "FAILED: not on the screen: $1"; failed=1; shot "missing"; cp smoke/ui.xml "smoke/$n-missing.xml"
  echo "on the screen: $(grep -oE '(text|content-desc)="[^"]+"' smoke/ui.xml | cut -d'"' -f2 | head -40 | tr "\n" "|")"; return 1
}
# Picks a file in the phone's chooser: from what it shows first, or else from the Downloads folder.
pick() {
  if ! find "$1" 3 > /dev/null; then press "Show roots" && press "=Downloads"; fi
  press "$1"
}
skip_tour() { local at; if at=$(find "=Skip" 2); then adb shell input tap $at; sleep 1; fi; }
