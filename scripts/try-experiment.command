#!/bin/bash
# Finder runs .command files from the user's home directory.
set -eu
cd "$(dirname "$0")/.."
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
binary="${ZOTERO:-/Applications/Zotero.app/Contents/MacOS/zotero}"
if [[ ! -x "$binary" ]]; then
  echo "Set ZOTERO to the Zotero executable and try again." >&2
  exit 1
fi
if [[ "${1:-}" = "--smoke" ]]; then
  exec node scripts/zotero-test.mjs "$binary" demo
fi
exec node scripts/zotero-test.mjs "$binary" demo --interactive
