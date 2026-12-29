#!/bin/bash
# Explore Landmarks with a generated collection in a separate Zotero profile.
set -eu
cd "$(dirname "$0")/.."
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"
export CG_DEMO_SIZE="${CG_DEMO_SIZE:-3000}"
binary="${ZOTERO:-/Applications/Zotero.app/Contents/MacOS/zotero}"
exec node scripts/zotero-test.mjs "$binary" demo --interactive
