#!/usr/bin/env bash
# Puts the two installers, and what the Windows app reads to update itself (latest.json), in a draft release named after the version in package.json. Nobody but the repository's
# owners sees a draft; publishing it is a button on GitHub. A version that is already published is left alone, so a
# new one needs a new version number.
# Usage: draft-release.sh <folder with the windows installer> <folder with the android apk>
set -euo pipefail
version="$(node -p "require('./package.json').version")"
tag="v$version"

# Exactly one file of this version, or nothing is released.
shopt -s nullglob
installers=("$1"/*_"$version"_*.exe)
apks=("$2"/*.apk)
if [ ${#installers[@]} -ne 1 ] || [ ${#apks[@]} -ne 1 ]; then
  echo "Expected one installer of $version and one APK, found ${#installers[@]} and ${#apks[@]}:"
  ls "$1" "$2"
  exit 1
fi
windows="${installers[0]}"
android="${apks[0]}"

if [[ "$android" != *-release-* ]]; then
  echo "The APK has only a throwaway key, so there is no release."
  exit 0
fi
if [ ! -s "$windows.sig" ]; then
  echo "The Windows installer is not signed for updates, so there is no release."
  exit 0
fi
state="$(gh release list --limit 100 --json tagName,isDraft --jq ".[] | select(.tagName == \"$tag\") | .isDraft")"
if [ "$state" = false ]; then
  echo "$tag is already published. Raise the version in package.json for a new release."
  exit 0
fi

# The same names every time, so that .../releases/latest/download/<name> is a lasting link.
mkdir -p release
cp "$windows" release/OpenData-Explorer-Windows.exe
cp "$android" release/OpenData-Explorer-Android.apk
SIG="$windows.sig" node -e '
  const version = require("./package.json").version;
  const signature = require("fs").readFileSync(process.env.SIG, "utf8");
  // The number of the key, in the second line of a signature and of a public key: the app must know the key that signed.
  const key = (text) => Buffer.from(Buffer.from(text, "base64").toString().split("\n")[1] ?? "", "base64").subarray(2, 10).toString("hex");
  const { pubkey } = require("./src-tauri/tauri.windows.conf.json").plugins.updater;
  if (!key(pubkey) || key(pubkey) !== key(signature)) throw new Error("The installer is signed with another key than the pubkey in tauri.windows.conf.json");
  const url = `https://github.com/${process.env.GITHUB_REPOSITORY}/releases/download/v${version}/OpenData-Explorer-Windows.exe`;
  console.log(JSON.stringify({ version, platforms: { "windows-x86_64": { signature, url } } }, null, 2));
' > release/latest.json
if [ "$state" = true ]; then
  # Keeps what was written on the draft; only the files and the commit are new.
  gh release upload "$tag" release/* --clobber
  gh release edit "$tag" --target "$GITHUB_SHA" --draft
else
  gh release create "$tag" release/* --draft --target "$GITHUB_SHA" --title "OpenData Explorer $version" --notes-file docs/release-notes.md
fi
echo "Draft $tag is ready."
