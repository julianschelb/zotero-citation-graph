# Citation Graph for Zotero

See which papers in your Zotero library cite each other, follow a line of research through time, or spread PDFs and notes out on a reading desk. All three views open in the same Zotero tab.

**Zotero 8 through 11** · [Download 0.6.0 (.xpi)](https://github.com/julianschelb/zotero-citation-graph/releases/download/v0.6.0/citation-graph-0.6.0.xpi) · [Light and dark screenshots](docs/SCREENSHOTS.md) · [Changelog](CHANGELOG.md)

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

Look for Zotero’s item type icon beside a paper’s name. A conference paper has the same lectern icon in the Items list, Graph, Timeline, Desk and sidebar previews. The coloured dots still show the paper’s collection or topic.

### Graph

If you see **A → B**, B cites A. Click a paper to highlight its references in orange and the papers that cite it in blue. Larger dots indicate more citations within this collection by default. Hollow dots indicate missing citation data.

Choose **Layout** to switch between the [four graph layouts](docs/SCREENSHOTS.md#graph-layouts).

| Layout | When to use it |
| --- | --- |
| [Constellation](docs/screenshot-graph.png) | Start here to see clusters. Drag papers into place and return to your arrangement after trying other layouts. |
| [Research Neighborhoods](docs/screenshot-neighborhoods.png) | Compare groups in labelled circles. Use **Colour** to switch between collections and topics. |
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

- Open [**Card Details**](docs/SCREENSHOTS.md#card-details) beside **Arrange** to choose the order of the title and author, show just one of them, or add the year, publication, citation count, reference count and number of Zotero notes. Zoom in to see every line. The Items list has its own settings.
- Hold Shift while dragging to select several cards. Moving a named group moves the papers inside it.
- Select papers and click **Add Desk Note** to write a [local note](docs/SCREENSHOTS.md#notes-on-the-desk). Double-click the text to format it. Use **⋯** to change the colour or text size. Click a paper name to jump back to it. To link an existing note, select a paper and choose **Link to Selected Paper** from the note’s menu.
- To put an existing Zotero note on the canvas, right-click its paper and choose **Add Zotero Note to Desk…**. Pick the note you want. A tick marks a note already on the Desk. Choose it again to jump to it. Click **Zotero note** to edit the original in Zotero. **Remove from Desk** removes only the preview.
- Drag a card's round handle onto another card to link them, then add a label. You can also select two papers in any view and press **L** or click **Link Papers**.
- Use **Arrange** to sort by subcollection, topic, year or line of descent. Choose **Back to My Own Arrangement** to restore your layout. Press Cmd/Ctrl+Z to undo a step.

The tab remembers its view, options, paper positions and Desk. Open tabs return when Zotero restarts. If you use several Zotero windows, graph tabs may reopen together in one window.

### Follow a paper

In Zotero’s right sidebar, open [**Citation Graph**](docs/SCREENSHOTS.md#sidebar-graphs). The selected paper sits in the middle. References are on the left and papers that cite it are on the right. Click a neighbour to follow it. The preview shows up to five papers per side, spread across publication years. **Open full graph** includes every direct link found in your library.

Select a collection and clear the paper selection to see a preview below Zotero’s item count. It centres on the paper with the most citation links in that collection, including its subcollections. Above 2,500 papers or 30,000 citation links, the sidebar prompts you to narrow the collection in the overview. **Open full graph** opens the whole collection, starting with the overview for large sets.

Click a dot, label or Desk card to select a paper. Open **Go To** at the bottom left for references, citing papers, Zotero notes, linked Desk notes and collections. You can also click a citation or note count in the status bar. If that count has just one destination, it opens directly.

“Here” counts papers in the current graph. The [Citations section in Zotero's item pane](docs/SCREENSHOTS.md#follow-a-paper) covers your whole library. **References** lists the papers the selected work cites. **Cited by** lists the papers that cite it.

Click a paper in **Citations** to follow it in the current tab. In a graph, a paper outside the view opens in the library. Right-click and choose **Open in New Tab** to keep your place. Zotero opens the attached PDF, EPUB or snapshot. For a paper without a readable attachment, Zotero 11 opens a library tab. Zotero 8 through 10 open a graph tab for that paper.

The sort menu beside **References** orders each list by year, author or title. Long lists show 150 papers at a time. Click **Show next** to see more.

Under **Not in your library**, click **Show all** to look up titles. Click **+** beside a paper and choose **Add to Library** or **Add to Collection**. Choose **Add to This Collection** to file it in a parent collection. You can import references without a DOI. Check the metadata in Zotero after adding a paper.

Below the divider, **Total References** and **Total Citations** include papers outside your library. **Source** and **Last Checked** show where the counts came from and when Zotero last looked them up.

Use **Back** and **Forward** to retrace your steps inside the tab. In Graph and Timeline, Alt+Left and Alt+Right do the same. If you jump to a Zotero note, collection or paper outside this graph, click the arrow beside the three-circle button above the item list to return.

### Search, filters and exports

- In [**Items**](docs/SCREENSHOTS.md#items), the title appears above the author and year. Click the list icon beside the sort menu to put the author first, show only the title or author, or hide years and citation counts. Graph, Timeline and Desk share this choice for the current collection or selection.
- Use **Filter Items** (Cmd/Ctrl+F) to search titles, authors, years, venues and tags. Sort by citation count, year, author or title.
- **Colour** groups papers by subcollection or topic. Click a group to hide it. **Relations** lets you show citations, shared authors, shared references, Zotero's *Related* links and your own links.
- Under **Often Cited, Not Here**, click **Show Them** to look up titles in OpenAlex. Click a work to see which papers cite it. If it has a DOI, right-click it and choose **Add to This Collection**.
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

Citation lookups can send both titles and DOIs to api.openalex.org and api.semanticscholar.org, even for papers with a DOI. Showing missing references in **Citations** or **Often Cited, Not Here** sends uncached work IDs to api.openalex.org. Adding a paper can request the complete list of authors. Optional email and API keys are sent only to their respective service.

The collection or library command looks up the entire collection or library, even when the item list is filtered. To look up just a few papers, select them and choose *Look Up Citations of Selected Items*.

Desk renders PDF pages locally using Zotero's PDF engine and caches previews in `<Zotero data directory>/citation-graph/thumbnails/`. The PDFs stay on your computer during citation lookup. The plugin changes your library only when you ask it to, such as when you add a work or edit an item.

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
node scripts/zotero-test.mjs "$ZOTERO" citations --xpi
node scripts/zotero-test.mjs "$ZOTERO" navigation --xpi
node scripts/zotero-test.mjs "$ZOTERO" readiness --xpi
node scripts/zotero-test.mjs "$ZOTERO" structure --xpi
node scripts/zotero-test.mjs "$ZOTERO" pdf-edges --xpi
CG_BENCH_SIZE=1500 node scripts/zotero-test.mjs "$ZOTERO" benchmark --xpi
```

The self-test runs from the checkout. With `--xpi`, a separate driver runs the scenario against the archive in `build/`. The release contains no test code. The [0.6.0 review](docs/REVIEW-0.6.0.md) covers the upgrade, simulated user tasks and performance checks. See also the [large library tests](docs/LARGE-COLLECTIONS.md#how-to-check-it), [0.4.0 review](docs/PRODUCTION-REVIEW.md), [production readiness plan](docs/PRODUCTION-READINESS.md) and [test matrix](docs/READINESS-TEST-MATRIX.md).

### Layout

```
bootstrap.js                Zotero entry point (startup / shutdown / window hooks)
manifest.json, prefs.js     plugin metadata, default preferences
src/plugin.js               menus, toolbar button, the tab with Zotero's item pane, the item-pane section, the host API
src/model.js                papers, groups and relations of a scope (citations, shared authors, similar references, missing works)
src/citations.js            Citations in the item pane, sorting, navigation and collection menus
src/preview.js              local citation graphs for a paper or collection
src/resolver.js             OpenAlex + Semantic Scholar lookups, the cache, matching references to items
src/desk.js                 what a view keeps between sessions; PDF bytes and page thumbnails
content/graph.html          the page of a tab
content/app.js|css          toolbar, sidebar, status bar, commands, state
content/scopepicker.js      overview charts, filters and paper selection
content/graphview.js        graph and timeline
content/graphlayouts.js     neighborhoods, bundled wheel and citation pathways
content/deskview.js         the desk
content/desknotes.js        editing and formatting Desk notes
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
