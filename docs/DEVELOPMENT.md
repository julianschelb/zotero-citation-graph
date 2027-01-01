# Developing Citation Graph

[Back to the README](../README.md)

## Build from source

The GitHub workflow uses Node.js 24. Install `zip` and `unzip` to build and verify the XPI.

```sh
git clone https://github.com/julianschelb/zotero-citation-graph
cd zotero-citation-graph
npm ci --ignore-scripts
npm run check      # syntax checks
npm test           # unit tests against a mock of the Zotero API (no Zotero needed)
npm run lint       # ESLint
npm run review     # flag functions worth a closer look
npm run build      # build/citation-graph-<version>.xpi + updates.json (needs `zip`)
npm run verify     # compare the archive, checksum and update feed (needs `unzip`)
```

`npm run review` checks the runtime scripts. It flags functions longer than 60 lines of code, signatures with more than five parameters, nesting deeper than four levels and complexity scores above 20. Warnings invite a review of the function's responsibilities. Only errors fail the command.

To load the checkout directly in a development profile, create `extensions/citation-graph@julianschelb.github.io` inside that profile. The file should contain the absolute path to the checkout with a trailing slash. Set `extensions.autoDisableScopes` to `0` and `extensions.startupScanScopes` to `15` in the same profile. Start Zotero with `-purgecaches`.

## Test in Zotero

Run these commands from the repository root. Set ZOTERO to your local executable. The example uses its default path on macOS.

Each command creates a new profile and an empty data directory with sync disabled. It prints the temporary path so you can inspect `data/citation-graph/dev/report.json` and the screenshots. After a passing run only that `data/citation-graph` folder remains. A failed run keeps its profile and library. Set `CG_TEST_KEEP=1` to keep them every time. An ordinary scenario that hangs ends after ten minutes with a failed step and a screenshot. The scale and soak scenarios get longer. These scenarios create items and change tags. Keep them separate from everyday libraries.

```sh
ZOTERO=/Applications/Zotero.app/Contents/MacOS/zotero
node scripts/zotero-test.mjs "$ZOTERO" selftest
node scripts/zotero-test.mjs "$ZOTERO" menu-access --xpi
node scripts/zotero-test.mjs "$ZOTERO" lookup-actions --xpi
node scripts/zotero-test.mjs "$ZOTERO" library-actions --xpi
node scripts/zotero-test.mjs "$ZOTERO" graph-actions --xpi
node scripts/zotero-test.mjs "$ZOTERO" graph-limits --xpi
node scripts/zotero-test.mjs "$ZOTERO" canvas-actions --xpi
node scripts/zotero-test.mjs "$ZOTERO" canvas-sources --xpi
node scripts/zotero-test.mjs "$ZOTERO" graph-details --xpi
node scripts/zotero-test.mjs "$ZOTERO" canvas-details --xpi
node scripts/zotero-test.mjs "$ZOTERO" sidebar-details --xpi
CG_TEST_THEME=dark node scripts/zotero-test.mjs "$ZOTERO" library-pane --xpi
node scripts/zotero-test.mjs "$ZOTERO" library-load --xpi
CG_TEST_THEME=dark node scripts/zotero-test.mjs "$ZOTERO" library-reader --xpi
node scripts/zotero-test.mjs "$ZOTERO" graph-reader --xpi
node scripts/zotero-test.mjs "$ZOTERO" interaction --xpi
node scripts/zotero-test.mjs "$ZOTERO" sidenav --xpi
node scripts/zotero-test.mjs "$ZOTERO" overview --xpi
node scripts/zotero-test.mjs "$ZOTERO" desk-canvas --xpi
node scripts/zotero-test.mjs "$ZOTERO" desk-scopes --xpi
node scripts/zotero-test.mjs "$ZOTERO" small-motion --xpi
CG_TEST_THEME=light node scripts/zotero-test.mjs "$ZOTERO" landmark-comparison --xpi
CG_TEST_THEME=dark node scripts/zotero-test.mjs "$ZOTERO" landmark-motion --xpi
node scripts/zotero-test.mjs "$ZOTERO" scale --xpi
node scripts/zotero-test.mjs "$ZOTERO" library-scale --xpi
node scripts/zotero-test.mjs "$ZOTERO" edgecases --xpi
node scripts/zotero-test.mjs "$ZOTERO" citations --xpi
node scripts/zotero-test.mjs "$ZOTERO" navigation --xpi
node scripts/zotero-test.mjs "$ZOTERO" readiness --xpi
node scripts/zotero-test.mjs "$ZOTERO" lifecycle --xpi
node scripts/zotero-test.mjs "$ZOTERO" retention --xpi
node scripts/zotero-test.mjs "$ZOTERO" structure --xpi
node scripts/zotero-test.mjs "$ZOTERO" pdf-edges --xpi
CG_BENCH_SIZE=1500 node scripts/zotero-test.mjs "$ZOTERO" benchmark --xpi
```

The self-test runs from the checkout. The menu test opens the item and collection menus, intercepts both collection commands and checks their destinations before any lookup can start. With `--xpi`, a separate driver runs the scenario against the archive in `build/`. The release contains no test code.

### Replay the stability checks

Build the XPI first. The launcher supplies the disposable data directory on the command line and writes the same path to the temporary profile. The driver checks the paths and sync setting before seeding. Use a separate copy of the Zotero application for long runs, since a host update can restart the process. Set `ZOTERO` to the version to test and run one scenario at a time. On macOS, the library and window tests bring their own disposable instance to the front to test actual focus changes. Leave its windows alone until the launcher exits. The settings test uninstalls only the temporary copy.

```sh
for theme in light dark; do
  for scenario in first-steps settings-journeys workspace-checks reading-journeys editor-journeys library-faults; do
    CG_TEST_THEME=$theme node scripts/zotero-test.mjs "$ZOTERO" "$scenario" --xpi || exit 1
  done
done
```

[The 0.11.0 review](REVIEW-0.11.0.md#individual-cases) lists the goal and result of each case. Its identifiers belong to these six scenarios. The earlier [planning matrix](READINESS-TEST-MATRIX.md) uses its own numbering. In `report.json`, look up the first unsuccessful entry in `actions`. Its label identifies the gesture. Its state records paper IDs, the displayed attachment, controls, busy indicators and any discrepancies. Check `windows` for dimensions of popups that may already have closed. The lookup fixtures never need an API key.

To reproduce one generated sequence, set the starting seed and count. The following example repeats seed 3 from its first action.

```sh
CG_TEST_THEME=dark CG_SEED_START=3 CG_SEED_COUNT=1 node scripts/zotero-test.mjs "$ZOTERO" sequences --xpi
```

Each seed selects 40 actions. To reproduce a handoff between seeds, start at the beginning of the original batch. The review used batches of five for seeds 1 through 100 on Zotero 10 and 1 through 25 on each of 8, 9 and 11. The launcher checks seed order and the action count. A failed local sequence retains its profile for diagnosis.

To run the same checks on an isolated Linux desktop, dispatch the build workflow for the branch under test.

```sh
gh workflow run build.yml --ref "$(git branch --show-current)" -f stability=true
```

This adds the six scenarios above, `library-actions` and the seeded sequences to the usual platform checks. Each job uploads its launcher logs and measurements. The upgrade tests run separately with the earlier installers.

### Try reference extraction

Build the XPI, then run `CG_TEST_THEME=dark node scripts/zotero-test.mjs "$ZOTERO" extraction-demo --interactive`. This opens a fresh offline profile with ten papers and generated PDFs. Click Citation Graph to extract references from local PDFs. The demo slows extraction so you have time to open the progress window from the footer. When extraction finishes, choose Run Reference Extraction with APIs.

Both the demo and the automated `extraction --xpi` scenario use the same responses. OpenAlex results come from the sample library. The seven records in `dev/sample-semantic.json` come from a Semantic Scholar batch request for the nine public DOIs on 1 January 2027. The file keeps links within the sample, or one external reference when there are no internal links. Two records had no reference list. The demo simulates empty title searches for the remaining papers. These results illustrate the controls and do not measure catalogue coverage.

### Try the library pane

Run `CG_TEST_THEME=dark node scripts/zotero-test.mjs "$ZOTERO" demo --interactive` for a disposable library with 32 papers, 12 generated reading sheets, a highlight and a canvas named Method comparison with two papers. Use `CG_DEMO_TAB=1` for the older demo that starts in a separate graph tab.

Switch between the Citation Graph tab, with Graph and Timeline, and the Canvas tab. Use the two icons beside the new-tab icon to place the panel beside the list or below it. Drag a divider or focus it and use the arrow keys. The reader follows the paper you select. Drag selected rows onto the canvas or choose Add Paper.

The demo enables the Graph colour column. In another profile, right-click Zotero’s column headings to enable it. Colours appear while the pane is open. The toolbar button toggles the pane. The new-tab icon expands the current view with the current results. The library pane closes for Trash, Duplicate Items or selections across different libraries.

Run `native-colours` once with `CG_TEST_THEME=light` and once with `dark`. It compares the page’s background, toolbar, dividers and search field with Zotero’s own panes, embedded and in a full tab, and changes the theme under open pages. Run `timeline-panel` for Timeline in the pane: lanes, packed rows and counts at different pane sizes, scrolling through the years, following the list and 3,000 papers. Run `canvas-boards` for named canvases: the list below the collection tree, papers from two collections on one board, a canvas tab beside a graph tab, one board edited in the pane and in its tab, renaming, deleting and restoring. Run `library-pane` to test both layouts, the two panel tabs, the PDF, native filtering, selection and tab changes. With `--xpi` it also restarts the plugin. Run `library-load` for 3,000 synthetic papers without a PDF, including fast changes of search text and selection outside the first screen.

### Check a saved canvas

Run `desk-canvas` to place papers, pin two pages, format a note, add a local image, connect cards and resize them on a canvas tab. The scenario reads the board’s file independently, opens a graph tab beside it that must save to another file, then closes and reopens the board to check the cards, connections, zoom and pan. Run `desk-scopes` for two boards that keep separate cards for the same paper. Run `readiness` for edits made immediately before closing a canvas tab and `lifecycle` for changes made while disabling the plugin with a graph tab and a canvas tab open.

Run `current-paper` to check that the list, the graph, the PDF and the item pane agree on one paper: a row, a dot, a cleared selection, a paper without a PDF, several papers, a kept PDF, another collection, a canvas card that the list does not hold, the PDF button and a graph tab. Run `lookup-notice` to see what a lookup shows while it runs, for unknown papers, limited requests and a failure, in the status bar of a graph and in Zotero’s progress window. It makes no request and fails on a dialog or on a window that grows.

Run `shared-editing` to edit one graph, one Timeline and one canvas in the library pane and in a tab in turn, with a tab that opened behind the library and with papers that Zotero hands to the canvas. It fails when a page reports a failed save, shows an old view or leaves a conflict copy. On Zotero 11, `zotero11-tabs` does the same with two library tabs and two windows.

In scenarios, `dev.openCanvas(items, name)` makes a board, opens it in a tab and lets it show the given papers. `dev.paneCanvas(panel, board)` shows a board in the Canvas tab of the library pane.

The page keeps the board in `state.desk.canvas` with a version number, cards and links. Links refer to card IDs because a single paper can appear several times. A paper card points to a Zotero item by key. Each pinned page also identifies its attachment. For attached notes, save the source keys and fetch the preview from Zotero when rendering. Keep the camera in `state.desk.transform`.

### Compare Constellation builds

Run `landmark-comparison` against each package with the same window and theme settings. The scenario saves `constellation.png` and `positions.json` in the output folder. Compare the two runs with `node scripts/compare-landmarks.mjs <before> <after>`, using the temporary folders printed by the launcher. This checks every paper position, the direction of each citation and the zoom and pan settings. The number of visible labels and arrows can change.

Use `small-motion` to check label and link fades in a small graph and `landmark-motion` to check a crowded graph while the user zooms and pans. The [Landmarks guide](GRAPH-DENSITY.md) explains the threshold and the [baseline measurements](graph-density-baseline.csv).

### Retake the pictures

`npm run docs:media` takes the screenshots and recordings of the README and the [screenshot guide](SCREENSHOTS.md) again. It needs `img2webp` from the webp tools, for example from `brew install webp`. Pass the Zotero executable as an argument, or set `ZOTERO`, if Zotero is not in `/Applications`.

The command runs the `docs-media` scenario once in the light and once in the dark theme, then `landmark-tour` for the zoom through 3,000 papers in `landmarks.webp`. Each run uses a new profile with the 32 sample papers of `dev/sample-library.json`, 12 generated reading sheets, one highlight and two canvases, in a window of 1500 × 900 pixels. Screenshots are one and a half times that size. PDF pages are drawn at twice the density, so they stay sharp. The window is marked as active through the focus manager’s test mode, which takes no focus from the application you work in.

The pictures go to `docs/` as `screenshot-<name>.png` and `screenshot-<name>-dark.png`. The dark picture of the panel below the list is `citation-graph.png`, at the top of the README. The recordings `demo-*.webp` and `constellation.webp` come from the dark run, and each `demo-*.png` is one of their frames. The table at the top of `scripts/capture-docs.mjs` names every file.

The command reduces each screenshot to 256 colours. It stops before writing if a picture is missing or not in its table, and afterwards if a screenshot is over 400 KB or a recording over 2 MB. To add a picture, take it with `shots.still(name)` in `dev/scenarios/docs-media.js` and add the name to the table. To file earlier runs again, pass their folders with `--light`, `--dark` and `--tour`.

The pictures of the Items list, the Citations pane and Overview are older captures and not part of the command.

### Test an upgrade

Build the current XPI and put the [0.8.0 installer](https://github.com/julianschelb/zotero-citation-graph/releases/download/v0.8.0/citation-graph-0.8.0.xpi) beside it as `build/citation-graph-0.8.0.xpi`. Run this from the same shell where you set `ZOTERO`.

```sh
CG_UPGRADE_FROM=0.8.0 node scripts/zotero-test.mjs "$ZOTERO" upgrade --xpi
```

The scenario launches Zotero four times on one temporary profile.

1. Version 0.8 opens a collection and a selection, changes the Desk of the collection, leaves that tab on its Desk and checks the file on disk.
2. The new plugin is installed. The tab that was left on its Desk comes back as a canvas named after the collection, and the selection as a graph. The scenario checks the paper positions, link endpoints, tag and the original note shortcut. It then edits the imported note and confirms that the edit went to the board’s own file in `citation-graph/boards`, while the file of version 0.8 is byte for byte as before.
3. Version 0.8 is installed again. It restores the graph it can read and opens the Desk as it was before the upgrade.
4. The new plugin is installed again. It must restore the edited canvas and the graph’s Timeline along with the personal settings.

Run it a second time from the last release that had a Desk, with `CG_UPGRADE_FROM=0.9.2` and `build/citation-graph-0.9.2.xpi`. Releases from 0.9 on save the Desk as a canvas. For those the first launch puts two papers, a note and a labelled connection on the Desk.

Repeat with `CG_UPGRADE_FROM=0.10.2` and `CG_UPGRADE_FROM=0.11.0` using the matching installers. A release from 0.10 on has canvases of its own, so the first launch makes a canvas in a tab beside a graph tab. Both versions then read and write the same file in `citation-graph/boards`. The new plugin must restore both tabs with every card, and the earlier release must open the edit that the new one saved.

Only import the old layout when `desk.canvas` is absent. An empty saved Desk is intentional. Compare `dev/baseline.json`, `dev/upgraded.json`, `dev/rollback.json` and `dev/report.json` under the temporary `data/citation-graph/` directory.

Use the `soak` scenario with `--xpi` for the two-hour endurance test. On Zotero 11, `zotero11-tabs` exercises multiple library tabs and windows.

The [0.9.2 review](REVIEW-0.9.2.md) covers the function-by-function review of 0.9.1, the defects confirmed in Zotero and what is left open.

The [0.8.0 review](REVIEW-0.8.0.md) covers the refactor, the second code review and the comparisons with 0.7.0.

The [0.6.0 review](REVIEW-0.6.0.md) covers the upgrade, simulated user tasks and performance checks. See also the [large library tests](LARGE-COLLECTIONS.md#how-to-check-it), [0.4.0 review](PRODUCTION-REVIEW.md), [production readiness plan](PRODUCTION-READINESS.md) and [test matrix](READINESS-TEST-MATRIX.md).

## Where to start a change

The [architecture guide](ARCHITECTURE.md) explains how the page calls Zotero and how data survives a tab closing. The tables pair each task with a focused test. Run a test directly with `node scripts/test-desk-cache.mjs`, for example. Unit test filenames below are relative to `scripts/`. Native scenarios live in `dev/scenarios/`.

### Inside Zotero

| Task | Start in `src/` | Focused tests |
|---|---|---|
| Register controls, open tabs or disable the plugin | `plugin.js` and the window hooks in [bootstrap.js](../bootstrap.js) | `test-bootstrap.mjs`, `test-lifecycle-order.mjs`, `test-zotero11.mjs` |
| Bring graph and canvas tabs back after a restart | `plugin.js` remembers the open graphs, `canvasTabs.js` the open canvases in a list of their own | `test-tab-session.mjs`, `canvas-boards` in Zotero |
| Show the panel in the library, its two tabs or its layout | `libraryPane.js` owns the graph page and the canvas page, `libraryLayout.js` the header, tabs and dividers, `editors.js` which page of a saved file may save | `test-library-pane.mjs`, `test-editors.mjs`, `library-pane` and `shared-editing` in Zotero |
| List, create, rename or delete a canvas, or read a Desk of an earlier version | `boards.js` stores the boards, `canvasTabs.js` opens them and runs the chooser’s commands, `canvasList.js` draws the list below the collection tree | `test-boards.mjs`, `canvas-boards` and `upgrade` in Zotero |
| Take a colour from Zotero | `nativeColours.js` reads the window, `content/app.css` holds the fallbacks | `test-native-colours.mjs`, `test-colour-contrast.mjs`, `native-colours` in Zotero |
| Expose a host command | `graphBridge.js` checks messages, `graphHost.js` lists public calls | `test-module-contracts.mjs`, `test-bridge.mjs` |
| Cancel an old request or refresh after an edit | `graphTabSession.js` owns the tab's requests, `libraryChanges.js` invalidates affected libraries | `test-host-lifecycle.mjs`, `test-overview-host.mjs` |
| Check collection membership or filter a large library | `scopeMembership.js`, `scopeSearch.js` | `test-model-scale.mjs`, `test-data-scale.mjs` |
| Assemble a graph or change a relation | `model.js`, `citationIndex.js` for citations, `graphRelations.js` for other layers | `test-model-scale.mjs`, `test-native-density-model.mjs` |
| Match catalogue answers or diagnose a lost update | `citationProviders.js` requests matches, `resolver.js` reconciles them, `citationCache.js` serializes writes | `test-provider-batches.mjs`, `test-data-cache.mjs` |
| Import a missing reference | `referenceImport.js` checks duplicates and the destination | `test-reference-import.mjs` |
| Show the item pane, citation list or preview | `graphPane.js`, `citations.js`, `preview.js` | `test-citations.mjs`, `test-preview.mjs` |
| Follow a paper or return to the original graph | `graphNavigation.js` | `test-navigation.mjs`, `test-host-lifecycle.mjs` |
| Open a PDF, follow the selection or preserve annotations | `libraryReader.js` handles double-clicks and the PDF button, decides what follows a selection and what Zotero’s item pane shows beside the PDF, `graphReader.js` owns the panel, the kept PDF, the paper without one and when a file counts as read, `nativeReader.js` adapts Zotero's Reader | `test-library-reader.mjs`, `test-graph-reader.mjs`, `library-reader` and `current-paper` in Zotero |
| Say what a lookup does | `lookupReport.js` reports in the page in front or in Zotero’s progress window, `content/notice.js` draws the line in the status bar | `test.mjs`, `test-notice.mjs`, `lookup-notice` in Zotero |
| Recover a saved view or a canvas after closing or a failed save | `deskState.js` validates the snapshot, `desk.js` serializes file access for both folders | `test-desk-close.mjs`, `test-desk-cache.mjs` |

### Inside a graph or canvas page

| Task | Start in `content/` | Focused tests |
|---|---|---|
| Coordinate views or send host requests | `app.js`, `pageTools.js`, `pageBridge.js` | `test-page-contracts.mjs` |
| Change a command or keep shortcuts out of editors | `pageCommands.js`, `shortcuts.js` | `test-page-contracts.mjs`, `test-desk-notes.mjs` |
| Restore a view or keep the final edit | `viewState.js` handles saved settings and `flush()`, `deskview.js` finishes the active editor | `test-desk-close.mjs`, `test-page-contracts.mjs` |
| Filter the overview or change the list in detail | `scopepicker.js`, `paperList.js` | `test-overview.mjs`, `test-ui.mjs` |
| Navigate between selections | `navigation.js` keeps each tab's history | `test-navigation.mjs` |
| Change topic names or grouping | `analysis.js` | `test-views-scale.mjs`, `test.mjs` |
| Position papers and labels | `graphview.js`, `graphlayouts.js`, `timelineLayout.js`, `graphLabels.js` | `test-graph-layouts.mjs`, `test-views-scale.mjs` |
| Change Timeline in the library pane | `timelineLayout.js` chooses lanes, packed rows or counts and routes a line between the rows with a lane for each colour, `timelinePanel.js` scrolls and draws what is in view, `timelineYearList.js` lists a counted year | `test-timeline-panel.mjs`, `timeline-panel` in Zotero |
| Change which views a page has, or the canvas chooser | `boardView.js`, with the host’s `views` and `board` settings | `test-library-pane.mjs`, `test-navigation.mjs`, `canvas-boards` in Zotero |
| Change which papers or links appear in Landmarks | `graphDensity.js` chooses when to simplify, `graphDetail.js` chooses what to draw, `landmarkMotion.js` handles zoom and fades | `test-graph-detail.mjs` |
| Pan, zoom or fit the current view | `viewport.js` applies the bounds supplied by the view | `test-viewport-graph.mjs`, `test-views-scale.mjs` |
| Diagnose a late PDF page | `canvaspdf.js` manages each card’s page and rendering requests, `deskPages.js` queues renders, `src/deskFiles.js` reads files on the host | `test-desk-cache.mjs`, `pdf-edges` in Zotero |
| Move, resize, connect or undo changes on a [canvas](CANVAS.md) | `deskview.js` handles the tab lifecycle and selection, `deskcanvas.js` handles the cards and gestures | `test-desk-board.mjs`, `desk-canvas` in Zotero |
| Restore a saved canvas or import an older layout | `canvasState.js`, `viewState.js`, `src/deskState.js` | `test-canvas-state.mjs`, `upgrade` in Zotero |
| Format a note or display an attached Zotero note | `desknotes.js` handles text formatting, `canvasnotes.js` handles editing and previews | `test-desk-notes.mjs`, `interaction` in Zotero |

Keep the tab's markup in `content/graph.html` and its styles in `content/app.css`. Canvas styles live in `content/deskcanvas.css` and `content/canvasnotes.css`. File names and identifiers still say desk. Native window styles belong in `content/zotero.css`. Settings use `content/preferences.xhtml`, `content/preferences.js` and the defaults in `prefs.js`. Native labels live in `locale/en-US/citation-graph.ftl`.

When adding a script, place it before its first consumer in `bootstrap.js` or `content/graph.html`. Update [the package list and prerequisites](../scripts/package-files.mjs) and run `node scripts/test-module-contracts.mjs`. For a new host call, update the [host API table](ARCHITECTURE.md#the-host-api) too.

## Releasing

1. Update the version in `manifest.json`, `package.json` and `package-lock.json`. Update the download link in [README.md](../README.md) and add a [changelog](../CHANGELOG.md) entry.
2. Build and verify the XPI. Include the generated `updates.json` in the commit.
3. Run the [build workflow](../.github/workflows/build.yml) manually on the candidate branch. Check that the installer passes on Zotero 8 through 11 on Windows and Linux. Run the macOS and upgrade checks locally.
4. Tag the tested commit `vX.Y.Z` and push the tag. The tag workflow builds once, verifies the downloaded checksums on every platform and repeats the matrix. After all jobs pass, it publishes the tested XPI, update feed and `SHA256SUMS`. Zotero checks the latest release for updates.
