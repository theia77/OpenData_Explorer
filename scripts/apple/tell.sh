#!/usr/bin/env bash
# Runs a command. When it fails, the lines that say why become a note on the run, which is readable without signing in.
#   bash scripts/apple/tell.sh <name> <command...>
name="$1"; shift
log="$(mktemp)"
"$@" 2>&1 | tee "$log"
code=${PIPESTATUS[0]}
if [ "$code" -ne 0 ]; then
  why="$(grep -aiE -A8 '^ *(error|fatal)|error:|failed|panicked' "$log" | tail -60)"
  [ -n "$why" ] || why="$(tail -40 "$log")"
  echo "::error title=$name::$(printf '%s' "$why" | cut -c1-300 | tail -c 3500 | sed 's/%/%25/g' | awk '{printf "%s%%0A", $0}')"
fi
exit "$code"
