# Citation Graph for Zotero

A Zotero plugin for seeing how the papers of a collection relate to each other. It opens a tab next to your library with three views of the same papers:

- **Graph** — every paper a dot, an arrow from each paper to the papers that build on it.
- **Timeline** — the same, laid out by year, one lane per subcollection.
- **Desk** — every paper a sheet showing a page of its PDF, to be arranged, grouped, linked and annotated by hand.

The paper you select is shown in **Zotero's own item pane** beside the canvas, editable as in the library, opening on what it builds on and what builds on it. Everything looks and behaves like the rest of Zotero: its toolbar and sidebar style, its menus, its item icons, light and dark.

![The graph of a collection, one paper selected](docs/screenshot-graph.png)

![The desk: the first pages of the papers, grouped by subcollection](docs/screenshot-desk.png)

> Status: **0.2.1.** Built and end-to-end tested against Zotero 10 (the self-test drives the plugin in a throwaway profile, see below); needs Zotero 8 or later. Please report what breaks.

## What you get

**One tab per collection.** Click the three-circle button in the toolbar above the item list, or right-click a collection → *Show Citation Graph*. The tab is named after the collection, comes back after a restart, and remembers its view, the positions of the papers, the options and everything on the desk.

**A sidebar that answers the first questions.**

- *Items* — a list of the papers, sorted by how many papers of the collection build on them (or by citations overall, year, author, title). Type in *Filter Items* (Cmd/Ctrl+F) to narrow it by title, author, year, venue or tag; the canvas dims everything else.
- *Colour* — what the colours mean: the subcollections, **topics** (clusters found from who cites whom and who cites the same works, named by the terms that set them apart) or your status tag. Click a row to hide that group.
- *Relations* — which lines are drawn: citations, **shared authors**, **shared references** (papers that cite many of the same works even if not each other), Zotero's *Related*, and the links you drew yourself.
- *Often Cited, Not Here* — works that several papers of the collection cite and that are not in it, most cited first. Right-click one to add it to the collection.

**The graph and the timeline.** Dots are sized by how many papers of the collection build on them. Selecting a paper lights its links — orange to what it builds on, blue to what builds on it — and fades the rest. Labels say *Author Year*; when zoomed out, the most cited papers keep their labels. The graph is laid out once and then stays as it is: a paper remains where it is, or where you dragged it. A hollow dot is a paper the catalogues do not know; the status line says for how many papers a reference list is known.

![The timeline](docs/screenshot-timeline.png)

**The desk.** A card per paper with a page of its PDF (a paper without a PDF gets a first page set from its metadata). On a card you can turn the pages; double-click opens the PDF in Zotero's reader at that page.

- Move cards freely; Shift+drag selects several.
- Drag the round handle of a card onto another card to **link** the two — a pencil line that lies on the sheets — and type a label for it. (Two selected papers can be linked in any view: *L*.)
- Add **notes** and named **groups**; a group moves with the papers in it.
- *Arrange* sorts the desk by subcollection, by topic, by year or by line of descent (what builds on what, step by step). Your own arrangement is put aside and comes back with *Back to My Own Arrangement*; Cmd/Ctrl+Z undoes a step.
- The relations the data knows are drawn for the papers you select, over your own arrangement — or for all papers, if you tick that.

![The desk in dark mode, one paper selected](docs/screenshot-desk-dark.png)

**In the library.** The item pane has a *Citations* section for the selected item: the items of your library it builds on and those that build on it, as rows like the ones of *Related*, and on request the titles of its references that are not in your library.

<img src="docs/screenshot-item-pane.png" alt="The Citations section of the item pane" width="360">

**Also:** a status per paper, stored as a Zotero tag — *to read, reading, read* or your own words (Settings → Citation Graph), set from the status line or a paper's menu; export of the view as an image and of the papers and links as CSV; keyboard operation throughout (arrow keys walk from paper to paper, *M* opens the menu of the selection, *1 2 3* switch the view, Alt+arrow keys move sheets on the desk; the full list is in the display menu).

## Install

1. Download `citation-graph-<version>.xpi` from the [releases](https://github.com/julianschelb/zotero-citation-graph/releases) (or build it, see below).
2. In Zotero: *Tools → Plugins → ⚙ → Install Plugin From File…* and pick the `.xpi`.
3. Select a collection and click the three-circle button in the toolbar. The first time, the view offers to look up the citations of the collection.

## Where the citations come from

Reference lists are looked up in [OpenAlex](https://openalex.org) and [Semantic Scholar](https://www.semanticscholar.org), two open catalogues of scholarly works, when you ask for it (*Look Up Citations*). A paper is found by its DOI or its title; every reference that points at another item of your library becomes a link. The results are kept in `<Zotero data directory>/citation-graph/`, so only new items are looked up later.

A missing link can mean a missing reference list rather than a missing citation: books, older articles and works without a DOI are often not in these catalogues. Such papers stay in the view (the status line says how many have no citation data), and you can still link them by hand on the desk.

**API keys are optional but worth it.** Without a key, OpenAlex gives all users behind one IP address a small shared daily budget (about 100 title searches), and Semantic Scholar often answers "too many requests". The plugin retries a throttled request a few times, then leaves that service alone for the rest of the run, tells you so, and looks the affected items up again next time — nothing already stored is lost. Free keys for [OpenAlex](https://openalex.org/settings/api) and [Semantic Scholar](https://www.semanticscholar.org/product/api) go into *Settings → Citation Graph*.

## Privacy

Looking up citations sends the titles and DOIs of the items to api.openalex.org and api.semanticscholar.org; *Often Cited, Not Here* sends OpenAlex work IDs to api.openalex.org. The optional e-mail and API keys are sent only to the respective service. PDFs never leave your computer: their pages are rendered locally with the PDF engine that ships with Zotero. Nothing in your library is changed unless you do it (a status tag, an added work, an edit in the item pane).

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

**End-to-end self-test.** `dev/runner.js` runs scenarios inside a real Zotero: it creates a sample library (49 papers with their reference lists, `dev/sample-library.json`), drives the plugin and its pages, takes screenshots and writes a report to `<data dir>/citation-graph/dev/`. Use a **throwaway profile**, never your own library — scenarios create collections and items:

```
mkdir -p /tmp/cg/profile/extensions /tmp/cg/data && printf '%s' "$PWD/" > "/tmp/cg/profile/extensions/citation-graph@julianschelb.github.io"
printf 'user_pref("extensions.autoDisableScopes", 0);\nuser_pref("extensions.startupScanScopes", 15);\nuser_pref("extensions.zotero.httpServer.enabled", false);\nuser_pref("extensions.zotero.citationgraph.selfTest", true);\nuser_pref("extensions.zotero.citationgraph.devQuit", true);\n' > /tmp/cg/profile/prefs.js
/Applications/Zotero.app/Contents/MacOS/zotero -profile /tmp/cg/profile -datadir /tmp/cg/data -no-remote -purgecaches
cat /tmp/cg/data/citation-graph/dev/report.json
```

The self-test (`dev/scenarios/selftest.js`) needs no network. Set `extensions.zotero.citationgraph.devPDFs` to a folder with `<index>.pdf` files to give the sample papers PDFs, and `…devScenario` to another scenario file, for example `dev/scenarios/lookup.js`, which looks three real papers up online. The released `.xpi` contains no `dev/` folder, so these prefs do nothing there.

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

Bump `version` in `manifest.json` and `package.json`, update `CHANGELOG.md`, tag `vX.Y.Z` and push the tag: the workflow builds the `.xpi` and attaches it together with `updates.json` to the GitHub release, which is what Zotero polls for updates.

## License

MIT. D3 is © Mike Bostock, ISC.
