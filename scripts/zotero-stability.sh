#!/usr/bin/env bash
# Each batch gets a managed desktop, a fresh XPI installation and an offline library.
# Keep the measured state and launcher output, never the temporary profiles.
set -eu
binary=$1
batch=$2
mkdir -p stability
failed=0

run_scenario() {
  local scenario=$1 theme=$2
  local name=$scenario-$theme-$CG_ZOTERO_MAJOR-$CG_SEED_START
  local result=stability/$name
  mkdir -p "$result"
  export CG_TEST_THEME=$theme
  local TMPDIR
  TMPDIR=$(mktemp -d "$RUNNER_TEMP/stability.XXXXXXXX")
  export TMPDIR
  if ! xvfb-run -a -s '-screen 0 1600x1000x24' bash scripts/zotero-xvfb.sh "$binary" "$scenario" >"$result/launcher.log" 2>&1; then
    failed=1
    tail -40 "$result/launcher.log"
  fi
  grep 'passed all' "$result/launcher.log" || true
  local folder
  for folder in "$TMPDIR"/citation-graph-*/data/citation-graph; do
    if [[ -f "$folder/dev/report.json" ]]; then
      cp "$folder/dev/report.json" "$result/"
      cp "$folder/status.json" "$result/"
    else
      echo "Missing report for $name"
      failed=1
    fi
  done
}

export CG_SEED_START=1
if [[ $batch == journeys ]]; then
  for theme in light dark; do
    for scenario in first-steps settings-journeys workspace-checks reading-journeys editor-journeys library-faults library-actions; do
      run_scenario "$scenario" "$theme"
    done
  done
else
  export CG_SEED_COUNT=5
  for ((start=batch; start<batch+25; start+=CG_SEED_COUNT)); do
    CG_SEED_START=$start
    run_scenario sequences dark
  done
fi
exit "$failed"
