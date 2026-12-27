# Citation Graph for Zotero

Citation Graph helps you explore how the papers in a Zotero collection relate to one another. The tab has three views.

- **Graph** connects papers by citations and other relationships.
- **Timeline** arranges papers by year, with a lane for each subcollection.
- **Desk** gives you paper cards you can move, group, link and annotate. Each card can show a page from its PDF.

Select a paper to see and edit it in Zotero's item pane, including a *Citations* section showing its connections to other papers in your library. The plugin uses Zotero's menus, item icons and interface styles, including dark mode.

![A collection in the Constellation layout](docs/screenshot-graph.png)

![A desk with reading notes and groups of papers](docs/screenshot-desk.png)

Citation Graph 0.5.0 supports Zotero 8 through 11.

## What you can do

### Explore a collection

Click the three-circle button above the item list, or right-click a collection and choose *Show Citation Graph*. The tab remembers its view, paper positions, options and desk. Open tabs return when Zotero restarts. If you use several Zotero windows, graph tabs may reopen together in one window.

The sidebar contains:

- *Items*: sort papers by local or overall citation count, year, author or title. Use *Filter Items* (Cmd/Ctrl+F) to search titles, authors, years, venues and tags.
- *Colour*: colour papers by subcollection, topic or status. Topics are clusters based on citation and reference relationships. Click a group to hide it.
- *Relations*: show citations, shared authors, shared references, Zotero *Related* links and links you have drawn yourself.
- *Often Cited, Not Here*: find works cited by several papers in the collection. Right-click one to add it.

### Work with a large library

When you open [more than 100 papers](docs/LARGE-COLLECTIONS.md), the tab starts with an overview. Click a collection, a publication year or an item type to narrow the list. If the chart shows decades, click one to see the individual years. You can also search by title, creator, year, DOI or Zotero item key.

![Filtering 625 papers down to 29 by collection and decade in Zotero](docs/screenshot-overview.png)

- **Open Matches** opens the whole filtered set, including matches on other pages. **Open Selection** opens the papers you checked, even if you changed filters along the way. Both open up to 500 papers in a separate tab with its own Graph, Timeline and Desk.
- **Show All** returns to the full set and its saved Desk. Use **Overview** in the toolbar to narrow it again. In smaller collections, choose **Display → Overview and Filters**.
- If the set exceeds 2,500 papers or has too many connections to draw safely, use the filters to open a smaller set. No papers are sampled or deleted.

Counts use local Zotero metadata. Each paper counts once, under its first matching branch alphabetically. Items without a date appear under **Undated**. To compare alternatives, each chart shows the counts that would result from choosing another bar with the other filters still applied.

### Follow a paper

Click a dot, label or Desk card to select a paper. Open **Go To** at the bottom left to see its references, papers that cite it, Zotero notes, linked Desk notes and collections. You can also click a citation or note count in the status bar. “Here” counts papers in the current graph. Even if that count is zero, the menu can have matches elsewhere in the library. If there is only one match, it opens straight away.

Papers in the current view stay in the tab. Use the **Back** and **Forward** arrows to retrace your steps, including trips to linked Desk notes. In Graph and Timeline, Alt+Left and Alt+Right do the same.

If a paper is elsewhere in your library, Zotero selects it there. Choosing a Zotero note selects the note under its parent paper. Choosing a collection selects the paper in that collection. Click the arrow beside the three-circle button above the item list to return to the tab you came from.

You can also start in the library. Right-click a paper, child note or attachment and choose **Show in Citation Graph** to focus the paper. To open a whole collection, right-click the collection and choose **Show Citation Graph**.

### Graph and timeline

In **Graph**, open **Layout** to choose how the papers are arranged. Zotero remembers your choice for each collection.

- **Constellation** is the default. Drag papers where you want them. You can try another layout and come back to the same arrangement.
- [**Research Neighborhoods**](docs/screenshot-neighborhoods.png) places each group in a labelled circle. Change *Colour* in the sidebar to group papers by collection, topic or reading status.
- [**Bundled Citation Wheel**](docs/screenshot-wheel.png) places the groups around a circle, with papers in each group ordered by year. Curved lines show connections within and between groups.
- [**Citation Pathways**](docs/screenshot-pathways.png) puts one paper on the left, its direct connections next to it and the remaining papers on the right. Select a paper before choosing this layout or let the plugin start with the most connected paper. Right-click another paper and choose *Use as Focal Paper* to change the starting point.

By default, larger dots have more citations in this collection. Hollow dots indicate papers without citation data. Select a paper to highlight its connections. Orange lines lead back to papers it cites, and blue lines lead to papers that cite it.

**Timeline** places papers in columns by year. Each coloured band corresponds to a group in the sidebar.

![The timeline](docs/screenshot-timeline.png)

### Desk

The desk shows each paper as a card. If a PDF is attached, you can turn its pages on the card or double-click to open it in Zotero's reader. Papers without a PDF get a page made from their metadata.

- Move cards freely. Hold Shift while dragging to select several.
- Drag a card's round handle onto another card to link them, then add a label. You can also select two papers in any view and click *Link Papers* or press *L*.
- Select one or more papers before clicking *Add Desk Note* to link the new Desk note to them. Click the paper name on the note to jump back. With no papers selected, the note stands on its own.
- To link an existing note, select the paper, then right-click the note and choose *Link to Selected Paper*. Desk notes belong to this desk and are separate from Zotero notes.
- Add named groups. Moving a group also moves the papers inside it.
- Use *Arrange* to sort by subcollection, topic, year or line of descent. Your own arrangement is saved and can be restored with *Back to My Own Arrangement*. Use Cmd/Ctrl+Z to undo a step.
- Show relationships for the selected papers, or turn on lines for all papers.

![The desk in dark mode](docs/screenshot-desk-dark.png)

### In the library

The item pane's *Citations* section lists papers in your library that the selected item cites, along with papers that cite it. You can also look up titles of references outside your library.

<img src="docs/screenshot-item-pane.png" alt="The Citations section of the item pane" width="360">

Set a reading status from a paper's menu or the status line. Select several papers to set their status together. Each change replaces all tags with the configured prefix on the selected editable papers. The default prefix is `status:` and the default values are *to read*, *reading* and *read*. You can change them in *Settings → Citation Graph*. Papers in read-only libraries keep their existing tags.

An image export shows the visible view. The two CSV exports include every paper or link in the open collection or selection, even if a filter hides it or a layer is off. A CSV cell that could be interpreted as a spreadsheet formula starts with an apostrophe.

Keyboard shortcuts include arrow keys to move between papers, *M* for the selected paper's menu, *1*, *2* and *3* to switch views, and Alt+arrow keys to move sheets on the desk. The display menu has the full list.

### Recover a Desk

The plugin saves the Desk locally, including notes, manual links and page positions. If a save fails, use **Retry** or **Save a Copy** before quitting Zotero. If a tab closes during a failed write, reopen it in the same session to recover the pending edit. If several windows failed to save, **Retry** saves the latest draft and writes the others as separate conflict copies.

With Zotero closed, back up the `citation-graph/desks` folder inside your Zotero data directory before restoring any files. Each Desk has its own `.json` file. A `.json.bak` holds the previous good save. If two windows made conflicting changes, the second window's edits go into a separate `.conflict-…json` file. To use that copy, replace the matching Desk file with a copy of it, keeping the original filename. Restart Zotero. The plugin does not merge conflicting copies.

## Install

1. Download `citation-graph-<version>.xpi` from the [releases](https://github.com/julianschelb/zotero-citation-graph/releases) page, or build it yourself as described below.
2. In Zotero, open *Tools → Plugins*, select the gear menu, and choose *Install Plugin From File…*. Select the downloaded `.xpi` file.
3. Select a collection and click the three-circle toolbar button. Choose **Continue Without Lookup** or press Escape to browse locally. Graph and Timeline remember that choice for this collection. **Look Up Citations** stays available in the toolbar.

## Where the citations come from

When you select *Look Up Citations*, the plugin searches [OpenAlex](https://openalex.org) and [Semantic Scholar](https://www.semanticscholar.org) by DOI or title. References that match other items in your library become links. Results are cached in `<Zotero data directory>/citation-graph/`.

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
node scripts/zotero-test.mjs "$ZOTERO" library-scale --xpi
node scripts/zotero-test.mjs "$ZOTERO" edgecases --xpi
node scripts/zotero-test.mjs "$ZOTERO" navigation --xpi
node scripts/zotero-test.mjs "$ZOTERO" readiness --xpi
node scripts/zotero-test.mjs "$ZOTERO" structure --xpi
node scripts/zotero-test.mjs "$ZOTERO" pdf-edges --xpi
CG_BENCH_SIZE=1500 node scripts/zotero-test.mjs "$ZOTERO" benchmark --xpi
```

The self-test runs from the checkout. With `--xpi`, a separate driver runs the scenario against the archive in `build/`. The release contains no test code. The [0.4.0 review](docs/PRODUCTION-REVIEW.md) covers the test results, performance measurements and remaining limits. See the [production readiness plan](docs/PRODUCTION-READINESS.md) and [test matrix](docs/READINESS-TEST-MATRIX.md) for the other scenarios.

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
