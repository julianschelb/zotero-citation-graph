#!/usr/bin/env bash
set -eu

# Xvfb provides the display. Wait for Openbox to manage it so that Zotero
# can focus its window and show native menus from the first keystroke.
openbox --sm-disable &
wm=$!
for ((attempt = 0; attempt < 100; attempt++)); do
	if ! kill -0 "$wm" 2>/dev/null; then
		echo "Openbox exited before managing the display" >&2
		exit 1
	fi
	if LC_ALL=C xprop -root _NET_SUPPORTING_WM_CHECK | grep -q 'window id #'; then
		exec node scripts/zotero-test.mjs "$1" "$2" --xpi
	fi
	sleep 0.1
done
echo "Timed out waiting for Openbox on $DISPLAY" >&2
exit 1
