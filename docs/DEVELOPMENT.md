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
npm run build      # build/citation-graph-<version>.xpi + updates.json (needs `zip`)
npm run verify     # compare the archive, checksum and update feed (needs `unzip`)
```

To load the checkout directly in a development profile, create `extensions/citation-graph@julianschelb.github.io` inside that profile. The file should contain the absolute path to the checkout with a trailing slash. Set `extensions.autoDisableScopes` to `0` and `extensions.startupScanScopes` to `15` in the same profile. Start Zotero with `-purgecaches`.

## Test in Zotero

Run these commands from the repository root. Set ZOTERO to your local executable. The example uses its default path on macOS.

Each command creates a new profile and an empty data directory with sync disabled. It prints the temporary path so you can inspect `data/citation-graph/dev/report.json` and the screenshots. These scenarios create items and change tags. Keep them separate from everyday libraries.

```sh
ZOTERO=/Applications/Zotero.app/Contents/MacOS/zotero
node scripts/zotero-test.mjs "$ZOTERO" selftest
CG_TEST_THEME=dark node scripts/zotero-test.mjs "$ZOTERO" library-reader --xpi
node scripts/zotero-test.mjs "$ZOTERO" graph-reader --xpi
node scripts/zotero-test.mjs "$ZOTERO" interaction --xpi
node scripts/zotero-test.mjs "$ZOTERO" sidenav --xpi
node scripts/zotero-test.mjs "$ZOTERO" overview --xpi
node scripts/zotero-test.mjs "$ZOTERO" scale --xpi
node scripts/zotero-test.mjs "$ZOTERO" library-scale --xpi
node scripts/zotero-test.mjs "$ZOTERO" edgecases --xpi
node scripts/zotero-test.mjs "$ZOTERO" citations --xpi
node scripts/zotero-test.mjs "$ZOTERO" navigation --xpi
node scripts/zotero-test.mjs "$ZOTERO" readiness --xpi
node scripts/zotero-test.mjs "$ZOTERO" retention --xpi
node scripts/zotero-test.mjs "$ZOTERO" structure --xpi
node scripts/zotero-test.mjs "$ZOTERO" pdf-edges --xpi
CG_BENCH_SIZE=1500 node scripts/zotero-test.mjs "$ZOTERO" benchmark --xpi
```

The self-test runs from the checkout. With `--xpi`, a separate driver runs the scenario against the archive in `build/`. The release contains no test code.

The [0.6.0 review](REVIEW-0.6.0.md) covers the upgrade, simulated user tasks and performance checks. See also the [large library tests](LARGE-COLLECTIONS.md#how-to-check-it), [0.4.0 review](PRODUCTION-REVIEW.md), [production readiness plan](PRODUCTION-READINESS.md) and [test matrix](READINESS-TEST-MATRIX.md).

## Source files

```
bootstrap.js                Zotero entry point (startup / shutdown / window hooks)
manifest.json, prefs.js     plugin metadata, default preferences
src/plugin.js               menus, toolbar, tabs, item pane and host API
src/libraryReader.js        library double-click handling and attachment selection
src/graphReader.js          shared PDF panel, annotation saves and reader cleanup
src/model.js                papers, groups, citation links and related works
src/citations.js            Citations in the item pane, sorting, navigation and collection menus
src/preview.js              local citation graphs for a paper or collection
src/resolver.js             OpenAlex + Semantic Scholar lookups, the cache, matching references to items
src/desk.js                 saved views, PDF files and page thumbnails
content/graph.html          the page of a tab
content/app.js and app.css  toolbar, sidebar, status bar, commands, state
content/scopepicker.js      overview charts, filters and paper selection
content/graphview.js        graph and timeline
content/graphlayouts.js     neighborhoods, bundled wheel and citation pathways
content/deskview.js         the desk
content/desknotes.js        editing and formatting Desk notes
content/navigation.js       paper, note and collection navigation
content/analysis.js         topic clusters and their names, line of descent, arrangements (pure functions)
content/viewport.js         pan and zoom
content/zotero.css          what the plugin adds to Zotero's own window
content/preferences.*       the settings pane
locale/en-US/*.ftl          strings of everything in Zotero's window
dev/                        scenario runner, self-test, sample library (not part of the .xpi)
scripts/                    build and unit tests
```

See [the architecture guide](ARCHITECTURE.md) for how the pieces talk to each other.

## Releasing

1. Update the version in `manifest.json`, `package.json` and `package-lock.json`. Update the download link in [README.md](../README.md) and add a [changelog](../CHANGELOG.md) entry.
2. Build and verify the XPI. Include the generated `updates.json` in the commit.
3. Run the [build workflow](../.github/workflows/build.yml) manually for the Windows and Linux tests.
4. Tag the tested commit `vX.Y.Z` and push the tag. The workflow publishes the XPI, update feed and `SHA256SUMS`. Zotero checks the latest release for updates.
