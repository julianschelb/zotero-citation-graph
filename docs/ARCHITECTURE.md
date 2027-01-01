# Architecture

The plugin has two parts. Zotero hosts the library, native Reader and item pane. A separate page draws Graph and Timeline. For a task-by-task guide to the source files and their tests, see [Where to start a change](DEVELOPMENT.md#where-to-start-a-change).

## Opening a graph tab

1. [bootstrap.js](../bootstrap.js) registers `resource://citationgraph/` and loads the scripts in `src/` in dependency order. They share one privileged scope. `plugin.js` registers menus, preferences, item sections and a library observer.
2. `plugin.js` opens a `citationgraph` tab in the originating window. `graphPane.js` puts a content browser beside Zotero's own item pane. The optional PDF reader sits between them.
3. [content/graph.html](../content/graph.html) loads the page scripts. `app.js` coordinates the toolbar, sidebar and active view. The page asks the host for data and saved settings through `pageBridge.js`.
4. The host gives each tab its own `CitationGraphTabSession`. The session tracks the current graph request, permitted paper IDs, overview query and save history. One tab changing its selection cannot grant another tab access to a paper.

## Why the page is unprivileged

Graph and Timeline run in a `<browser type="content">` with ordinary web page permissions. Only the host can read Zotero data, make catalogue requests, open native menus and work with files. The page asks for an item by ID. The native reader opens the PDF without exposing its file path to the page.

## Views in the library

The library toolbar has two buttons for the originating item tree. One toggles the [graph panel](../src/libraryPane.js). The other opens or closes the [PDF of the selected paper](#pdf-reader). Zotero still owns search, sorting, selection, the collections and the item details. [Library layout](../src/libraryLayout.js) positions the list, view and optional PDF without moving any of them to another DOM parent. This matters because reparenting a browser can destroy a focused annotation editor.

The pane intersects Zotero’s current results with the scope before building each graph. Attachments and notes point to their parent paper. Selection changes travel as item IDs without starting another layout. The [embedded page](../content/libraryView.js) supplies the graph’s colour and relation menus. [Library colours](../src/libraryColours.js) paints the optional column in the correct tree, including rows that appear during scrolling.

The panel and a full tab both load [graph.html](../content/graph.html). Changing collections replaces the panel’s page. Opening a filtered list in a tab takes a snapshot of its results. The snapshot changes when you expand the panel again. Opening the collection from its own menu restores the full set of papers.

### Editing a saved view in several windows

A collection, library or set of papers defines a scope. A tab uses the scope as its key and stores the view in `desks/<scope key>.json`. [The editor coordinator](../src/editors.js) lets one page at a time update that file. When the user changes tabs or windows, the page giving up control takes its last snapshot before the new editor can save. This also protects against a late unload or a tab restored behind the library.

A page taking over reloads only when the file contains changes it hasn’t read. Selections, panel sizes and cameras normally don’t count as competing edits. The library Timeline scrolls without a camera of its own. It also reloads after a tab saves a new Timeline camera, so the next panel save preserves the tab’s zoom and position.

## Paper Canvas integration

[The companion adapter](../src/companion.js) exposes protocol version 1 as `Zotero.CitationGraph.companion`. It looks for the same version on `Zotero.PaperCanvas.companion`. Each plugin loads its own code. Startup and shutdown notifications update open pages through `{cg:"companion", available}`. With no compatible peer, Citation Graph handles its own panel and PDF reader and omits the handover command.

| Operation | Agreement between the plugins |
| --- | --- |
| Send papers | `receive(ids, win)` accepts Zotero item IDs and the originating window. Citation Graph checks membership in the current view before sending. On receipt, it checks that the items are still regular papers and opens the first one in a graph. A drag from the graph’s item list carries an item ID under `application/x-zotero-paper-v1`. |
| Switch panels | `yieldPanel(view)` closes the previous panel and returns its orientation and divider positions. The next panel takes the same space. The PDF browser stays attached. |
| Open a PDF | The first plugin sets `ownsPDF` and installs the button, click handler and item pane override. The other forwards `openPaper(view, item, page)` and `showElsewhere(view, item)`. The owner uses `activeLayout(view)` and `useLayout(view, layout)` to resize the visible grid. |
| Disable the owner | The owner releases its reader, button and event handlers. `changed(resume)` lets the remaining plugin take over and reopen the same paper and attachment, including the pin state. |

### Earlier saved work

On the first panel opening, [the saved-view store](../src/desk.js) checks the old index and collection files for work to import. A hidden entry, an empty layout or a manual graph link alone doesn’t trigger the notice. Concurrent panels share one check. The first panel still open after the read shows a link to Paper Canvas and sets `migrationNoticeShown`.

[Paper Canvas](https://github.com/julianschelb/zotero-paper-canvas) handles import. Citation Graph leaves the old `boards/` folder in place and preserves earlier layout fields when saving a graph. Its own hand-drawn paper links continue to use `desk.links`. A saved view left on an unavailable layout opens in Graph.

## The host API

The page posts to its own window. The plugin listens on the page's `<browser>` element in the capture phase so it receives events across reloads. When the page sends `{cg:"ready"}`, the plugin waits for a host and replies with `{cg:"start"}`. Each `{cg:"call", id, method, args}` gets a `{cgReply:id, ok, result|error}` reply. The plugin sends `{cg:"refresh"}` after lookups and library changes. A lookup tells the page in front how far it is with `{cg:"lookup", phase}`: `start` with the number of items, `progress` with a fraction and a text, and `done` with the summary or `failed` with a message. [The page shows it as one line in its status bar](../content/notice.js). A lookup started from Zotero’s menus with no graph in front [uses Zotero’s small progress window](../src/lookupReport.js). Selecting a paper in the tab's *Citations* section sends `{cg:"select", ids}` if the paper is in the view.

`src/graphBridge.js` checks the source window and document URI. If the page reloads during a request, the old reply is discarded. Only the methods returned by `src/graphHost.js` are callable. `src/graphTabSession.js` checks paper IDs against the tab. Graph responses carry a sequence number so late results cannot replace a newer view. Changes received during startup cause a fresh request after the first render.

| method | does |
|---|---|
| `getGraph(mode)` | the papers and relations, or the reason to show an overview, as a JSON string. Superseded requests return JSON null |
| `searchScope(query, offset, limit, filters, summaryRevision)` and `openSubset(ids, focus)` | count collections, years and item types, page through matches and validate a selection before opening its own tab |
| `getSettings()` | font, density, platform, pane and Reader settings, Zotero’s colours and any initial paper to focus |
| `getState()`, `recoveryWarning()`, `saveState(json, edit)` | load the view, report recovery options or queue a save. The final snapshot of a closing tab goes to the host directly, not through this call |
| `fetch(force)` / `fetchItems(ids)` | looks up citations and returns the summary and the new graph. The host reports the progress to the page as `{cg:"lookup"}` messages |
| `openExtraction()` | Show the native progress window for this page’s reference extraction. Closing the window leaves the worker running. |
| `readPDFs(ids, force)` / `stopReading()` | Extract references from local PDFs for the selected IDs or current graph. A forced run rebuilds the findings. Stop cancels active and queued runs and keeps completed papers. |
| `libraryReady(view)` | report the active view to the native library header |
| `libraryColours(json)` | update group markers in the owning library tree for the current graph |
| `select(ids)` | shows the selection in the tab's item pane |
| `cancelLookup()` | stops the current lookup of this page, reports `cancelled` and keeps completed batches |
| `navigation(id, section)` | lists references, citing papers, child notes and collection paths for a paper in the tab. The notes shortcut skips citation lookup |
| `addToCanvas(ids)` | pass the selected papers to Paper Canvas when its companion interface is available |
| `navigate(sourceID, kind, targetID, preferLocal)` | checks the relationship again before following it in the current graph or library |
| `showInLibrary(id)`, `openPDF(id, pageIndex)`, `openURL(url)` | leave the tab (only `http(s)` links are opened) |
| `menu(items, x, y)` | opens a native menu over the page and returns the chosen ID |
| `togglePane(open)` | shows or hides the item pane |
| `setReader(open)` | toggles the native reader alongside the current graph |
| `openSettings()`, `showText(title, text)`, `log(message)` | opens preferences, displays a message or writes to the plugin log |
| `itemIcons(types)` | Zotero's item-type icons as data URLs |
| `suggestions()`, `addWork(doi)` | list frequently cited works missing from the collection and add one with Zotero’s lookup. A work the library already holds is filed in the collection instead |
| `makeCollection(name, ids)` | a subcollection from a topic |
| `exportImage(name)`, `exportText(name, text)` | save a picture of the page or a CSV through a file dialog |

The page cannot read Zotero’s styles. `src/nativeColours.js` resolves a fixed list in the window: background, side pane, toolbar, pane divider, the five text and fill levels, accent, focus ring, and the search field’s background and border. It sends them as plain `rgb()` values with the settings, and again as `{cg:"colours", scheme, colours}` when the window changes between light and dark. The page accepts only those names with a plain colour and sets them as custom properties, so a theme change repaints the view where it is. `content/app.css` keeps a copy of each value for the moment before they arrive. The `native-colours` scenario compares the page with Zotero’s own panes and lists each copy that differs from Zotero.

Menus are built by the plugin as native `<menupopup>`s from a plain description, so the page never draws a menu itself. The item pane is the same `<item-details>` element Zotero uses in the library and next to the reader. The plugin sets its `item` and calls `render()`.

## Native panels

### Sidebar previews

The native Citation Graph and Citations sections share a pending neighbour lookup for the selected paper. Zotero controls when the item pane is visible. With several rows selected, or with nothing selected and no PDF open, the library shows Zotero’s own message. The plugin skips the collection lookup then. Beside an open PDF the pane shows [the paper of that PDF](#pdf-reader) where the list names no row for it.

`src/preview.js` samples up to five papers on each side across publication years. The SVG paths and the HTML buttons share a coordinate system so the lines stay attached to their dots as the sidebar resizes. Each side reports its own remaining count. The count buttons, centre paper and Open full graph action open the selected paper with all its direct neighbours.

### PDF reader

`libraryReader.js` listens for double-clicks on each library tree, and the PDF button of the toolbar toggles its pane. For a double-click it leaves Zotero’s own handlers in place for modified clicks, external readers and Duplicate Items. The button opens the pane whatever a double-click is set to do. The library passes the chosen attachment to `graphReader.js`. A graph tab passes its selection and lets Zotero choose the best attachment.

While its reader is open, `libraryReader.js` also follows the selection of its tree. One paper or one PDF row moves the reader; anything else leaves the document alone. A selection differs from an explicit open in four ways, all in `graphReader.js`:

- It waits 200 ms, longer than the repeat of a held arrow key, and the PDF on screen stays until its successor is ready. An explicit open waits 90 ms.
- It only shows a file that is on this computer. It never reaches `ZoteroPane.viewItems`, which is the fallback of an explicit open and may download, open a tab or start another program.
- It does not undo a pending explicit open of the same paper, such as a pinned page.
- It reports the file to Zotero as opened only after three seconds or the first scroll, click or key press in it. Zotero answers that notice by saving a last-read time on the attachment.

A paper without a local PDF takes the place of the last one. The pane releases the document, is headed with the paper’s title and says why there is nothing to read. So the pane always has one subject: the paper it shows or explains. Keep This PDF makes the reader ignore selections until an explicit open or until the file leaves Zotero.

Zotero’s item pane shows the selected row. While a PDF pane is open, `libraryReader.js` puts a `render` method of its own on that one `<item-pane>` element. It hands Zotero the subject of the PDF pane in place of an empty selection, and in place of the selected rows after a paper was chosen where the list has no row for it, for example a paper from another collection. Zotero still draws the pane, and the element gets its own method back when the PDF closes. This relies on `data` and `render()` of that element, which Zotero 8 to 11 share. The `current-paper` scenario walks through every case in each of them. A graph tab has its own `<item-details>`, which stays on the subject of its PDF pane in the same way. `nativeReader.js` remembers the page of each PDF when a document that was seen leaves the pane, for the session only. It does not write Zotero’s saved reader state, which also holds the zoom of a full tab.

`libraryChanges.js` does not refresh the graphs when an attachment is saved and looks to the views as it did before: same parent, same file, still there. That is what Zotero’s last-read time amounts to.

`nativeReader.js` checks whether the attachment is available locally or needs a download. It adapts a single temporary Zotero reader instance to show the usual annotation tools with Zotero's own permission checks. These internal interfaces can change between versions. Exercise both `library-reader` and `graph-reader` when updating Zotero.

Embedded readers do not appear in Zotero’s list of reader tabs. The plugin forwards annotation changes in order, ignores edits from the same reader and flushes pending comments and deletions before changing documents. A closing tab removes the reader’s frame within the same turn, so the pane copies the edits still unsaved and writes them itself. Closing the host window releases the instance and its observers.

## Navigation and notes

`content/navigation.js` keeps up to 60 previous selections in memory per tab. Each entry captures the active view, search, hidden groups and viewport. Returning to a selection keeps the current graph layout and only reapplies the saved framing when the layout and grouping still match. The host resolves library destinations on demand using local citation data.

A citation search can outlive a selection. Before following a result, `src/graphNavigation.js` rechecks the active tab, selection, request and relationship. When a destination opens in the library, it associates a return button with that library view and the original graph tab. The association ends when the user returns or either view closes.

## Graph data

```jsonc
{
  "name": "…", "key": "1-CABCD1234", "scope": { "type": "collection" | "library" | "items", … },
  "groups": ["20 Tagging and Insertion", …],                 // the subcollections, in order
  "nodes": [{ "id": "1234", "key": "ABCD1234", "type": "conferencePaper", "title": "…", "authors": ["Last, First"],
              "first_author": "Last", "year": 2020, "venue": "…", "doi": "…", "abstract": "…", "group": "…",
              "tags": ["…"], "resolved": true, "incomplete": false,
              "cited": 404, "refs": 28, "pdf": { "id": "1300", "key": "…" } }],
  "relations": {
    "citation": [{ "s": "1234", "t": "5678", "via": ["openalex", "semanticscholar"] }],   // 5678 cites 1234
    "coauthor": [{ "s": "…", "t": "…", "n": 2, "names": ["Malmi", "Severyn"] }],
    "related":  [{ "s": "…", "t": "…" }],
    "coupling": [{ "s": "…", "t": "…", "n": 7, "w": 0.31 }]                              // 7 shared references, cosine 0.31
  },
  "unresolved": 3, "incomplete": 0, "missing": 30
}
```

The page compares new data with what it shows. A change to a title or a relation can affect the layout or topic names. Ordinary Zotero tag edits refresh search results without changing the layout. Older saved tabs with an unavailable colour mode use collection colours and clear the incompatible group filter.

The Constellation layout reads and writes `graph.positions` by Zotero item key. The other layouts calculate temporary coordinates from visible papers and relations. The graph remembers the active `layout`, an optional `anchor` item key for Pathways, and a separate pan and zoom for each layout. Existing saves without a layout open in Constellation and keep their original `graph.transform`.

## Citation lookups and indexing

`src/citationProviders.js` calls OpenAlex and Semantic Scholar outside the write queue. `src/resolver.js` records the title, normalized DOI and year before lookup. Once the batch reaches the queue, it rechecks all three fields and skips changed papers. An older response cannot replace a newer committed answer for the same paper. Reading an existing answer has a different rule. A matching DOI can still identify a work after a title correction. A long lookup is stored every 200 papers. A paper that no catalogue knows is asked for again after 30 days, after a corrected title, DOI or year, or by a forced lookup.

`src/citationCache.js` serializes changes from all tabs. Each write starts from the last committed data. The resolver publishes the revision only after the file write succeeds, so a failed update leaves the previous answers visible.

`src/citationIndex.js` builds an identity index in batches. Concurrent readers share the build for one library revision. Above 500,000 stored references, the index keeps the most recent paper's neighbours on demand. The preview, Citations section and navigation menu can reuse that result. A new revision invalidates the old index. A changed highlight, attachment or note does not.

## Extracting references from PDFs

`src/pdfActions.js` starts the same operation from Zotero’s menus, the item pane or the graph. A graph command resolves selected IDs through its tab session. Both sources are available by default. Only an explicit lookup can contact a provider. The PDF reader has no provider callback.

`src/extraction.js` observes the existing reader and resolver. Each `extractionTask.js` instance owns the item and source states. The footer and the native progress queue dialog in `extractionWindow.js` render the same object. Only this session’s active runs and the most recent result are available. Closing a dialog drops the table and listeners. It never stops a task.

An explicit API rerun uses the resolver’s new, committed answers. The PDF queue checks each result again before clearing its matches. A record keeps its file versions so opening the same collection respects the replacement until a file changes or the user reruns local extraction.

The host manages automatic extraction because it knows which graph the user sees. A completed graph build or a switch to an already loaded graph schedules local extraction after 600 ms. Only a visible collection is eligible. Leaving it cancels the timer or pauses extraction. Stop, clearing the cache and disabling automatic extraction prevent a refresh from starting it again. Changes to links refresh the library’s graphs. An inventory of missing files updates the item pane without rearranging the graph. Background reports stay in their own page and yield to explicit lookup messages.

`src/pdfReading.js` serializes changes across reads and deletion. It sends a library index to one worker in batches of 250 and waits for each attachment before sending the next. Stop finishes the current file, saves completed work and leaves the rest for the next run. Periodic saves limit lost work if Zotero exits unexpectedly.

`src/pdfText.js` checks the local attachment version and the number of indexed pages. When Zotero’s index is absent, stale or short, its PDF worker reads the whole attachment. A known replacement or explicit rebuild always goes back to the file, since a replacement can have an older timestamp than the index. This leaves Zotero’s index and page limit alone.

`content/pdfMatcher.js` runs as a worker. The [evaluation](PDF-CITATIONS.md) loads that same script in Node. Each finding holds the target key, method, grade and surrounding text. The graph receives only the source names on each directed link. The native Citations section displays methods and providers on demand. Possible matches stay separate. `src/citationEvidence.js` indexes incoming matches once per saved snapshot. A PDF never populates the catalogue’s work IDs or counts.

## Scopes, groups and topics

A scope is a collection including its descendants, a library's top-level regular items or a list of item IDs. `src/scopeMembership.js` visits the tree iteratively, resolves overlapping memberships and distinguishes repeated names. In a collection, groups are the immediate subcollections. Papers filed directly in the parent get the parent's name. In a library or selection, groups are the top-level collections.

`content/analysis.js` uses Louvain community detection on a weighted graph of citations, similar references, shared authors and manual links. A topic takes its name from two terms that occur frequently in its titles and abstracts and rarely elsewhere. The calculation counts each term's document frequency once across all papers and reuses those totals when ranking terms in each group.

## Large scopes

The host builds the graph of a scope directly. Overview and Filters is an explicit request: only then does the model answer with a `limited` response, which the page shows as the picker. A paper jump, an opened subset or Show All requests the graph again.

`src/model.js` limits a detailed view to 2,500 papers, 30,000 computed relations and five million shared-reference pair visits. Beyond any of these it builds a compact graph from the papers it has already read: every directed citation, shorter records, no attachments. The compact graph holds up to 10,000 papers and 200,000 citations. A denser set is halved by rank instead of returning partial links. For a graph that fits, the model loads papers in batches of 16. A closed tab or a newer request can stop further batches without interrupting other tabs' shared citation lookups.

`content/scopepicker.js` requests 100 results per page. `src/scopeSearch.js` counts the text matches in each chart that pass the other two filters. Collection membership follows the same primary branch as Graph. The host retains numeric IDs and counts for the last query per tab. It sends visible rows and at most 500 matching IDs. Once the picker acknowledges a summary revision, later pages can omit unchanged chart counts.

`src/libraryChanges.js` invalidates the affected tabs' search indexes immediately. If it cannot identify the library, it invalidates all tabs. A pending page from a replaced index is discarded. Graph refreshes wait for a burst of changes to settle, while Reader notifications continue in order.

Opening a subset checks the selected IDs against the current scope and opens a separate graph tab. In a detailed graph, `content/paperList.js` mounts a moving window of rows above 250 papers.

## What is stored

The plugin stores these files in `<Zotero data directory>/citation-graph/`.

- `cache.json` stores each item's OpenAlex work and Semantic Scholar paper under `"<libraryID>/<itemKey>"`. The records include identifiers, citation counts and references. OpenAlex can also supply the year, abstract, venue and topic. The `failed` field identifies services to retry without losing earlier results. The `works` field stores metadata for references outside the library.
- `pdf-citations/<library ID>/findings.json` holds the target signatures and each attachment’s version, status, last searched revision and findings. An unchanged file needs only the new or edited targets. A changed attachment starts over. `src/pdfRecords.js` saves through a temporary file before pruning obsolete text copies. The adjacent versioned text files cover whole-file extraction. Nothing here is synced.
- `desks/<scope key>.json` stores the chosen view, display options, manual links and graph positions by item key. The filename is unchanged across upgrades.
- Saves normally wait half a second. When a tab closes, it hands the host the final snapshot before the browser goes away. Reads and writes share a queue per file. The previous valid revision becomes a backup. Two pages of one file take turns, so they never write against each other. Should a file still change under a page, that page’s edits go to a separate file. If the last save fails, the plugin keeps the draft in memory for the rest of the session.
- `status.json` records what the plugin registered at startup.
- `dev/` contains reports and screenshots from test scenarios.

## Closing a tab and restarting Zotero

1. `plugin.js` marks the tab closed and requests a final snapshot before releasing the browser and Reader. An ordinary asynchronous message could be lost when Zotero detaches the page.
2. `content/viewState.js` tries to capture the camera. A missing or damaged camera must never prevent an edit from reaching the host. If there are unsaved changes, the page dispatches `citation-graph-snapshot` synchronously.
3. `src/graphBridge.js` hands the snapshot to the tab session. The session rejects autosaves with an older edit number. `src/deskState.js` validates the document and resolves conflicting revisions. `src/desk.js` queues reads and writes by filename so an immediate reopen waits for the save.
4. On plugin shutdown, `plugin.js` cancels lookups, unregisters controls and waits for pending Reader, saved-view and citation writes. If Zotero reuses the same scope on re-enable, `bootstrap.js` waits for that shutdown to finish before loading scripts again.

Zotero restores its own tabs at startup. An unknown plugin tab type can interrupt that process. The plugin removes its tabs from Zotero's saved session and registers a no-op restore hook in each main window. It remembers its own open scopes in a preference and reopens them in the background once the UI is ready. The `selectionDesks` preference preserves the original key of a selection. Deleting one paper from the library must leave the saved view separate from that of a smaller selection.

## Tests and conventions

`npm test` runs the offline suites in `scripts/`, including a check that the host API table above matches the public commands. The [development guide](DEVELOPMENT.md#test-in-zotero) covers native scenarios, disposable profiles and upgrade testing.

Use tabs, double quotes, semicolons and braces around multi-line control flow. Prefer `const` for bindings that stay fixed and `let` for reassignment. The top-level `var` declarations in privileged scripts are intentional because Zotero loads them into a shared scope.

Choose names that explain what a value represents or what a method does. Keep related steps together, with a short comment where the reason for the grouping or order matters. Use a class when an instance owns a lifetime, such as a tab or a queue. Keep calculations that need no state in plain functions. The [idiomatic.js guide](https://github.com/rwaldron/idiomatic.js) offers more examples of readable JavaScript. Follow the project's modern syntax when older examples differ.
