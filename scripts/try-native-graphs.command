#!/bin/bash
# Open one generated library with three options in the ordinary Graph tab.
set -eu
cd "$(dirname "$0")/.."
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
export CG_DEMO_SIZE="${CG_DEMO_SIZE:-3000}"
binary="${ZOTERO:-/Applications/Zotero.app/Contents/MacOS/zotero}"
exec node scripts/zotero-test.mjs "$binary" demo --interactive
