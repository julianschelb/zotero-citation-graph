# Citation Graph for Zotero

Citation Graph helps you explore how the papers in a Zotero collection relate to one another. It opens a tab with three views:

- **Graph:** papers as nodes, connected by citations and other relationships.
- **Timeline:** papers arranged by year, with a lane for each subcollection.
- **Desk:** paper cards you can move, group, link and annotate. Each card can show a page from its PDF.

Select a paper to see and edit it in Zotero's item pane, including a *Citations* section showing its connections to other papers in your library. The plugin uses Zotero's menus, item icons and interface styles, including dark mode.

![A collection in the Constellation layout](docs/screenshot-graph.png)

![A desk with reading notes and groups of papers](docs/screenshot-desk.png)

Version 0.3.0 supports Zotero 8 through 11. We tested this release in Zotero 10 and 11 using separate test profiles.

## What you can do

### Explore a collection

Click the three-circle button above the item list, or right-click a collection and choose *Show Citation Graph*. The tab remembers its view, paper positions, options and desk. Open tabs return when Zotero restarts. If you use several Zotero windows, graph tabs may reopen together in one window.

The sidebar contains:

- *Items*: sort papers by local or overall citation count, year, author or title. Use *Filter Items* (Cmd/Ctrl+F) to search titles, authors, years, venues and tags.
- *Colour*: colour papers by subcollection, topic or status. Topics are clusters based on citation and reference relationships. Click a group to hide it.
- *Relations*: show citations, shared authors, shared references, Zotero *Related* links and links you have drawn yourself.
- *Often Cited, Not Here*: find works cited by several papers in the collection. Right-click one to add it.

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
- Drag a card's round handle onto another card to link them, then add a label. You can also select two papers in any view and press *L* to link them.
- Add notes and named groups. Moving a group also moves the papers inside it.
- Use *Arrange* to sort by subcollection, topic, year or line of descent. Your own arrangement is saved and can be restored with *Back to My Own Arrangement*. Use Cmd/Ctrl+Z to undo a step.
- Show relationships for the selected papers, or turn on lines for all papers.

![The desk in dark mode](docs/screenshot-desk-dark.png)

### In the library

The item pane's *Citations* section lists papers in your library that the selected item cites, along with papers that cite it. You can also look up titles of references outside your library.

<img src="docs/screenshot-item-pane.png" alt="The Citations section of the item pane" width="360">

You can set a reading status from a paper's menu or the status line. Statuses are stored as Zotero tags; the defaults are *to read*, *reading* and *read*, and you can choose your own in *Settings → Citation Graph*. You can also export the view as an image and export papers and links as CSV.

Keyboard shortcuts include arrow keys to move between papers, *M* for the selected paper's menu, *1*, *2* and *3* to switch views, and Alt+arrow keys to move sheets on the desk. The display menu has the full list.

## Install

1. Download `citation-graph-<version>.xpi` from the [releases](https://github.com/julianschelb/zotero-citation-graph/releases) page, or build it yourself as described below.
2. In Zotero, open *Tools → Plugins*, select the gear menu, and choose *Install Plugin From File…*. Select the downloaded `.xpi` file.
3. Select a collection and click the three-circle toolbar button. The first time you open the view, you can choose to look up its citations.

## Where the citations come from

When you select *Look Up Citations*, the plugin searches [OpenAlex](https://openalex.org) and [Semantic Scholar](https://www.semanticscholar.org) by DOI or title. References that match other items in your library become links. Results are cached in `<Zotero data directory>/citation-graph/`.

A missing link does not necessarily mean there is no citation. The catalogues may lack a reference list, particularly for books, older articles and works without a DOI. These papers remain in the view, and you can link them by hand on the desk.

API keys are optional. Both services limit requests, and a key can help when you encounter those limits. If a service throttles a request, the plugin retries it, then stops asking that service for the rest of the run and reports the incomplete items. A later lookup retries them without discarding cached results. Enter free [OpenAlex](https://openalex.org/settings/api) and [Semantic Scholar](https://www.semanticscholar.org/product/api) keys under *Settings → Citation Graph*.

## Privacy

Citation lookups send item titles and DOIs to api.openalex.org and api.semanticscholar.org. *Often Cited, Not Here* sends OpenAlex work IDs to api.openalex.org. Optional email and API keys are sent only to their respective service.

PDF pages are rendered locally using Zotero's PDF engine; the PDFs are not sent to those services. The plugin changes your library only when you ask it to, such as when you set a status tag, add a work or edit an item.

## Development

```
git clone https://github.com/julianschelb/zotero-citation-graph
cd zotero-citation-graph
npm run check      # syntax check of every script
npm test           # unit tests against a mock of the Zotero API (no Zotero needed)
npm run lint       # ESLint (after `npm install`)
npm run build      # build/citation-graph-<version>.xpi + updates.json (needs the `zip` CLI)
```

To run the plugin from the checkout, put a file named after the plugin ID (`citation-graph@julianschelb.github.io`) containing the absolute path of the checkout (with a trailing slash) into `<Zotero profile>/extensions/`, set `extensions.autoDisableScopes` to `0` and `extensions.startupScanScopes` to `15` in that profile, and start Zotero with `-purgecaches`.

**End-to-end self-test.** `dev/runner.js` runs scenarios inside a real Zotero: it creates a sample library (49 papers with their reference lists, `dev/sample-library.json`), drives the plugin and its pages, takes screenshots and writes a report to `<data dir>/citation-graph/dev/`. Use a **throwaway profile**, never your own library, because the scenarios create collections and items:

```
mkdir -p /tmp/cg/profile/extensions /tmp/cg/data && printf '%s' "$PWD/" > "/tmp/cg/profile/extensions/citation-graph@julianschelb.github.io"
printf 'user_pref("extensions.autoDisableScopes", 0);\nuser_pref("extensions.startupScanScopes", 15);\nuser_pref("extensions.zotero.httpServer.enabled", false);\nuser_pref("extensions.zotero.citationgraph.selfTest", true);\nuser_pref("extensions.zotero.citationgraph.devQuit", true);\n' > /tmp/cg/profile/prefs.js
/Applications/Zotero.app/Contents/MacOS/zotero -profile /tmp/cg/profile -datadir /tmp/cg/data -no-remote -purgecaches
cat /tmp/cg/data/citation-graph/dev/report.json
```

The self-test (`dev/scenarios/selftest.js`) needs no network. Set `extensions.zotero.citationgraph.devPDFs` to a folder with `<index>.pdf` files to give the sample papers PDFs, and `…devScenario` to another scenario file, for example `dev/scenarios/lookup.js`, which looks up three real papers online. The released `.xpi` contains no `dev/` folder, so these prefs do nothing there.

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

Bump `version` in `manifest.json` and `package.json`, update `CHANGELOG.md`, tag `vX.Y.Z` and push the tag. The workflow builds the `.xpi` and attaches it together with `updates.json` to the GitHub release, which Zotero polls for updates.

## License

MIT. D3 is © Mike Bostock, ISC.
