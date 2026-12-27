# Citation Graph for Zotero

See which papers in your Zotero library cite each other, follow a line of research through time, or spread PDFs and notes out on a reading desk. All three views open in the same Zotero tab.

**Zotero 8 through 11** · [Download 0.5.0 (.xpi)](https://github.com/julianschelb/zotero-citation-graph/releases/download/v0.5.0/citation-graph-0.5.0.xpi) · [Light and dark screenshots](docs/SCREENSHOTS.md) · [Changelog](CHANGELOG.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-wheel-dark.png">
  <img src="docs/screenshot-wheel.png" alt="Bundled Citation Wheel in Zotero, with 32 papers grouped by collection and 70 citation links">
</picture>

## Install

1. Download the `.xpi` file from the [latest release](https://github.com/julianschelb/zotero-citation-graph/releases/latest).
2. In Zotero, open **Tools → Plugins**. Click the gear, choose **Install Plugin From File…** and select the file.
3. Right-click a collection and choose **Show Citation Graph**, or click the three-circle button above the item list.

For a smaller reading list, select a few papers, right-click and choose **Show Citation Graph of Selected Items**. To find one paper in context, right-click it, its PDF or a child note and choose **Show in Citation Graph**.

If you see a lookup prompt, choose **Continue Without Lookup** or press Escape to browse locally. Graph and Timeline remember that choice for the collection. When you're ready to fetch reference lists, click **Look Up Citations**. [What gets sent to the catalogues?](#privacy)

## Work with a large library

When you open a collection with more than **100 papers**, you'll start with an overview. [Why 100 papers?](docs/LARGE-COLLECTIONS.md)

Click a collection, an item type or a bar in the year chart to filter the list. Click a decade to see individual years. You can combine those filters with a search for a title, creator, year, DOI or Zotero item key.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-overview-dark.png">
  <img src="docs/screenshot-overview.png" alt="The 2000s and Neural Inference filters narrow 625 papers to 29 in Zotero">
</picture>

In the [example above](docs/SCREENSHOTS.md#large-collections), choosing **2000s** and **02 Neural Inference** narrows 625 papers to 29. Click **Open Matches (29)** to open them in their own tab.

To build a list by hand, check papers across pages and click **Open Selection**. Your checks survive filter changes. **Reset** clears the filters and **Clear Selection** clears the checks.

- **Open Matches** and **Open Selection** each open up to 500 papers. The new tab has its own Graph, Timeline and Desk. Your original Desk stays in place.
- **Show All** opens the full set in the current tab. To get back to the filters, click **Overview** in the toolbar. For smaller sets, choose **Display → Overview and Filters**.
- Above 2,500 papers, or when there are too many connections to draw safely, narrow the list first.

The overview uses local Zotero metadata. A paper filed in several branches counts once, under the first matching branch alphabetically. **Find a collection** appears when there are more than ten branches. Typing there narrows the list of collection buttons. Click a button to filter the papers.

Each chart keeps the other filters in effect so you can compare alternatives. For example, after selecting a year, you can still see how many papers from the same collection appeared in other years. Papers with no date appear under **Undated**.

## Explore a collection

### Graph

If you see **A → B**, B cites A. Click a paper to highlight its references in orange and the papers that cite it in blue. Larger dots indicate more citations within this collection by default. Hollow dots indicate missing citation data.

Choose **Layout** to switch between the [four graph layouts](docs/SCREENSHOTS.md#graph-layouts).

| Layout | When to use it |
| --- | --- |
| [Constellation](docs/screenshot-graph.png) | Start here to see clusters. Drag papers into place and return to your arrangement after trying other layouts. |
| [Research Neighborhoods](docs/screenshot-neighborhoods.png) | Compare groups in labelled circles. Use **Colour** to switch between collections, topics and reading status. |
| [Bundled Citation Wheel](docs/screenshot-wheel.png) | Trace connections between groups around a circle. Papers within each group appear in year order. |
| [Citation Pathways](docs/screenshot-pathways.png) | Select a paper first to see its direct connections in the next column. Right-click another paper and choose **Use as Focal Paper** to start there instead. |

### Timeline

Read from left to right by publication year. Each band follows the grouping you chose under **Colour**. A dotted gap marks years with no papers. Undated papers appear below the bands under **No year**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-timeline-dark.png">
  <img src="docs/screenshot-timeline.png" alt="Timeline showing publication years and citation links across seven subcollections">
</picture>

### Desk

Drag cards into groups and keep reading notes beside them. Turn the pages of an attached PDF on its card or double-click to open it in Zotero's reader. Papers without PDFs have cards made from their metadata.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-desk-dark.png">
  <img src="docs/screenshot-desk.png" alt="A reading desk with four groups of PDF cards and two notes linked to papers">
</picture>

- Hold Shift while dragging to select several cards. Moving a named group moves the papers inside it.
- Select papers before clicking **Add Desk Note** to link the note to them. Click the paper name on the note to jump back. To link an existing note, select the paper, right-click the note and choose **Link to Selected Paper**. Desk notes are local to the Desk and separate from Zotero notes.
- Drag a card's round handle onto another card to link them, then add a label. You can also select two papers in any view and press **L** or click **Link Papers**.
- Use **Arrange** to sort by subcollection, topic, year or line of descent. Choose **Back to My Own Arrangement** to restore your layout. Press Cmd/Ctrl+Z to undo a step.

The tab remembers its view, options, paper positions and Desk. Open tabs return when Zotero restarts. If you use several Zotero windows, graph tabs may reopen together in one window.

### Follow a paper

Click a dot, label or Desk card to select a paper. Open **Go To** at the bottom left for references, citing papers, Zotero notes, linked Desk notes and collections. You can also click a citation or note count in the status bar. If that count has just one destination, it opens directly.

“Here” counts the papers in the current graph. The [Citations section in Zotero's item pane](docs/SCREENSHOTS.md#follow-a-paper) covers your whole library. **Builds on** lists papers the selected work cites. **Built on by** lists papers that cite it.

Use **Back** and **Forward** to retrace your steps inside the tab. In Graph and Timeline, Alt+Left and Alt+Right do the same. If you jump to a Zotero note, collection or paper outside this graph, click the arrow beside the three-circle button above the item list to return.

### Search, reading status and exports

- Use **Filter Items** (Cmd/Ctrl+F) to search titles, authors, years, venues and tags. Sort by citation count, year, author or title.
- **Colour** groups papers by subcollection, topic or reading status. Click a group to hide it. **Relations** lets you show citations, shared authors, shared references, Zotero's *Related* links and your own links.
- Under **Often Cited, Not Here**, click **Show Them** to look up titles in OpenAlex. Click a work to see which papers cite it. If it has a DOI, right-click it and choose **Add to This Collection**.
- Set reading status from a paper's menu or the status line. Select several papers to update them together. The plugin replaces tags with the configured prefix on editable papers and skips read-only items. Change the default prefix (`status:`) and values (*to read*, *reading*, *read*) in **Settings → Citation Graph**.
- Image export captures the visible view. The two CSV exports include every paper or link in the open collection or selection, even if a filter hides it or a layer is off. A CSV cell that could be interpreted as a spreadsheet formula starts with an apostrophe.

Press **1**, **2** or **3** to switch between Graph, Timeline and Desk. Use the arrow keys to select papers and **M** to open the selection's menu. **Display → Keyboard Shortcuts** lists the other shortcuts.

### Recover a Desk

The plugin saves the Desk locally, including notes, manual links and page positions. If a save fails, use **Retry** or **Save a Copy** before quitting Zotero. If a tab closes during a failed write, reopen it in the same session to recover the pending edit. If several windows failed to save, **Retry** saves the latest draft and writes the others as separate conflict copies.

With Zotero closed, back up the `citation-graph/desks` folder inside your Zotero data directory before restoring any files. Each Desk has its own `.json` file. A `.json.bak` holds the previous good save. If two windows made conflicting changes, the second window's edits go into a separate `.conflict-…json` file. To use that copy, replace the matching Desk file with a copy of it, keeping the original filename. Restart Zotero. The plugin does not merge conflicting copies.

## Where the citations come from

When you select *Look Up Citations*, the plugin searches [OpenAlex](https://openalex.org) by DOI or title. It also checks [Semantic Scholar](https://www.semanticscholar.org) by default. You can turn that service off in **Settings → Citation Graph**. References that match other items in your library become links. Results are cached in `<Zotero data directory>/citation-graph/`.

A missing link does not necessarily mean there is no citation. The catalogues may lack a reference list, particularly for books, older articles and works without a DOI. These papers remain in the view, and you can link them by hand on the desk.

API keys are optional. Both services limit requests, and a key can help when you encounter those limits. If a service throttles a request, the plugin retries it, then stops asking that service for the rest of the run and reports the incomplete items. A later lookup retries them without discarding cached results. Enter free [OpenAlex](https://openalex.org/settings/api) and [Semantic Scholar](https://www.semanticscholar.org/product/api) keys under *Settings → Citation Graph*.

## Privacy

Citation lookups can send both titles and DOIs to api.openalex.org and api.semanticscholar.org, even for papers with a DOI. *Often Cited, Not Here* sends OpenAlex work IDs to api.openalex.org. Optional email and API keys are sent only to their respective service.

The collection or library command looks up the entire collection or library, even when the item list is filtered. To look up just a few papers, select them and choose *Look Up Citations of Selected Items*.

Desk renders PDF pages locally using Zotero's PDF engine and caches previews in `<Zotero data directory>/citation-graph/thumbnails/`. The PDFs stay on your computer during citation lookup. The plugin changes your library only when you ask it to, such as when you set a status tag, add a work or edit an item.

## Development

```
git clone https://github.com/julianschelb/zotero-citation-graph
cd zotero-citation-graph
npm ci --ignore-scripts
npm run check      # syntax checks
npm test           # unit tests against a mock of the Zotero API (no Zotero needed)
npm run lint       # ESLint
npm run build      # build/citation-graph-<version>.xpi + updates.json (needs `zip`)
npm run verify     # compare the archive, checksum and update feed (needs `unzip`)
```

To run the plugin from the checkout, put a file named after the plugin ID (`citation-graph@julianschelb.github.io`) containing the absolute path of the checkout (with a trailing slash) into `<Zotero profile>/extensions/`, set `extensions.autoDisableScopes` to `0` and `extensions.startupScanScopes` to `15` in that profile, and start Zotero with `-purgecaches`.

### Test in Zotero

The test command creates a new profile and an empty data directory with sync disabled. It prints the temporary path so you can inspect `data/citation-graph/dev/report.json` and the screenshots. These scenarios create items and change tags. Keep them separate from everyday libraries.

```sh
ZOTERO=/Applications/Zotero.app/Contents/MacOS/zotero
node scripts/zotero-test.mjs "$ZOTERO" selftest
node scripts/zotero-test.mjs "$ZOTERO" overview --xpi
node scripts/zotero-test.mjs "$ZOTERO" scale --xpi
node scripts/zotero-test.mjs "$ZOTERO" library-scale --xpi
node scripts/zotero-test.mjs "$ZOTERO" edgecases --xpi
node scripts/zotero-test.mjs "$ZOTERO" navigation --xpi
node scripts/zotero-test.mjs "$ZOTERO" readiness --xpi
node scripts/zotero-test.mjs "$ZOTERO" structure --xpi
node scripts/zotero-test.mjs "$ZOTERO" pdf-edges --xpi
CG_BENCH_SIZE=1500 node scripts/zotero-test.mjs "$ZOTERO" benchmark --xpi
```

The self-test runs from the checkout. With `--xpi`, a separate driver runs the scenario against the archive in `build/`. The release contains no test code. See the [0.5.0 overview tests](docs/LARGE-COLLECTIONS.md#how-to-check-it) for large libraries. The [0.4.0 review](docs/PRODUCTION-REVIEW.md) covers the test results, performance measurements and remaining limits. See the [production readiness plan](docs/PRODUCTION-READINESS.md) and [test matrix](docs/READINESS-TEST-MATRIX.md) for the other scenarios.

### Layout

```
bootstrap.js                Zotero entry point (startup / shutdown / window hooks)
manifest.json, prefs.js     plugin metadata, default preferences
src/plugin.js               menus, toolbar button, the tab with Zotero's item pane, the item-pane section, the host API
src/model.js                papers, groups and relations of a scope (citations, shared authors, similar references, missing works)
src/resolver.js             OpenAlex + Semantic Scholar lookups, the cache, matching references to items
src/desk.js                 what a view keeps between sessions; PDF bytes and page thumbnails
content/graph.html          the page of a tab
content/app.js|css          toolbar, sidebar, status bar, commands, state
content/scopepicker.js      overview charts, filters and paper selection
content/graphview.js        graph and timeline
content/graphlayouts.js     neighborhoods, bundled wheel and citation pathways
content/deskview.js         the desk
content/analysis.js         topic clusters and their names, line of descent, arrangements (pure functions)
content/viewport.js         pan and zoom
content/zotero.css          what the plugin adds to Zotero's own window
content/preferences.*       the settings pane
locale/en-US/*.ftl          strings of everything in Zotero's window
dev/                        scenario runner, self-test, sample library (not part of the .xpi)
scripts/                    build and unit tests
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the pieces talk to each other.

### Releasing

Update `manifest.json`, `package.json`, `package-lock.json` and `CHANGELOG.md`. Build and verify the XPI, then include the generated `updates.json` in the commit. Run the build workflow manually for the additional Windows and Linux tests. A `vX.Y.Z` tag publishes the verified build artifact, update feed and `SHA256SUMS`. Zotero checks the latest release for updates.

## License

MIT. D3 is © Mike Bostock, ISC.
