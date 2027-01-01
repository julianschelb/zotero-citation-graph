# Architecture

The plugin has two parts. Zotero hosts the library, native Reader and item pane. A separate page draws Graph and Timeline, or a canvas. For a task-by-task guide to the source files and their tests, see [Where to start a change](DEVELOPMENT.md#where-to-start-a-change).

## Opening a graph tab

1. [bootstrap.js](../bootstrap.js) registers `resource://citationgraph/` and loads the scripts in `src/` in dependency order. They share one privileged scope. `plugin.js` registers menus, preferences, item sections and a library observer.
2. `plugin.js` opens a `citationgraph` tab in the originating window. `graphPane.js` puts a content browser beside Zotero's own item pane. The optional PDF reader sits between them.
3. [content/graph.html](../content/graph.html) loads the page scripts. `app.js` coordinates the toolbar, sidebar and active view. The page asks the host for data and saved settings through `pageBridge.js`.
4. The host gives each tab its own `CitationGraphTabSession`. The session tracks the current graph request, permitted paper IDs, overview query and save history. One tab changing its selection cannot grant another tab access to a paper.

## Why the page is unprivileged

The graph runs in a `<browser type="content">` with ordinary web page permissions. It has no direct access to Zotero or local files. The host handles catalogue requests, file operations and native menus. The page can parse a PDF for a canvas card without gaining access to its path. See [Canvas page rendering](#canvas-page-rendering) for how this differs from the native Reader.

## Views in the library

The library toolbar has two buttons for the originating item tree. One toggles the [pane](../src/libraryPane.js) with the graph and the canvas, the other the [PDF of the selected paper](#pdf-reader). Zotero still owns search, sorting, selection, the collections and the item details. [Library layout](../src/libraryLayout.js) positions the list, view and optional PDF without moving any of them to another DOM parent. This matters because reparenting a browser can destroy a focused annotation editor.

The pane intersects Zotero’s current results with the scope before building each graph. Attachments and notes point to their parent paper. Selection changes travel as item IDs without starting another layout. The [embedded page](../content/libraryView.js) supplies the graph’s colour and relation menus. [Library colours](../src/libraryColours.js) paints the optional column in the correct tree, including rows that appear during scrolling.

The pane has two tabs and one page per tab. The graph page is bound to the current list and is replaced when the collection changes. The canvas page is bound to one board of the library and stays while the list changes. A graph or a canvas can be open in the pane, in a tab and in another window at once. [One page edits a file at a time](../src/editors.js): the page in front of the window in use. A page that reads its file while another page edits it rests, and the host drops what it saves. That includes a tab that Zotero restores behind the library. When a page comes to the front, the editor hands over its last edit and rests, so a late unload cannot overwrite what the other page saved. The page that takes over loads again only if the file holds work it has not read. Selections, panel sizes and cameras do not count as competing edits. The library Timeline scrolls without a camera of its own. Its page also reloads when a tab saves a new Timeline camera, so the next panel save preserves the tab’s zoom and position. A resting page that another window shows loads again shortly after the editor has stored a change. Papers that Zotero hands to a canvas wait on the host until the page of that canvas shows it and edits. A filtered result stays a snapshot in the expanded tab until the user expands again. Opening the collection from the standard menu clears that restriction.

## Graph pages and canvas pages

Both kinds of page load the same `content/graph.html`. The host tells each page which views it has: `views` in its settings is `["graph", "timeline"]` or `["desk"]`, and a canvas page also gets `board` with the ID and name of its board. The page removes the other views at start. Identifiers in the code still say desk. Canvas is the name in the interface.

| | Graph | Canvas |
| --- | --- | --- |
| Identity | the scope: a collection, a library or a set of papers | a library and a board ID |
| Tab key | the scope as JSON | `board:<library ID>:<board ID>` |
| Papers | those of the scope, within the list’s results in the pane | those on the board, plus those added since the last save |
| Saved in | `desks/<scope key>.json` | `boards/<library ID>-<board ID>.json` |
| Restored from | the `openTabs` preference | the `openCanvasTabs` preference |

A graph and a canvas never write the same file. `openTabs` keeps the format that 0.9 reads, so an earlier version restores the graphs and ignores the canvases.

[`src/boards.js`](../src/boards.js) is the store of boards. It delegates disk access, validation, the save queue and revisions to the store of saved views in `src/desk.js`, so one flush and one conflict check cover both folders. `boards/index.json` holds the list: library, ID, name, and for a board of an earlier version the scope key it came from. The list is the only place that knows a board’s name.

A canvas page may show any paper of its library, but it can name only papers the host has allowed. The allowed set is the papers on the saved board and those added through an action on the Zotero side: a drop from the native list, Add Paper with the native selection, or Add to Canvas in the item menu ([`src/canvasTabs.js`](../src/canvasTabs.js)). Before each graph request the host reads the board’s current file and rebuilds that set, then builds the same model as for a set of selected papers. Citation and author links between cards therefore come from cached data, whichever collections the papers are in.

### Boards of earlier versions

Versions before 0.10 kept one Desk inside each saved view. `boards.js` scans `desks/` in the background, reads only files whose modification time changed since the last scan, and lists a Desk as a board when it holds something. Such a board is read from the file of its saved view until its first save, which goes to the board’s own file. The original is never written, so an earlier version still opens the Desk as it was. Deleting such a board hides it in the list and leaves the original alone.

In the first session of this version, a graph tab whose saved view was left on its Desk is restored as the canvas tab of that board. The session is the first one while `openCanvasTabs` has never been written.

### The list below the collection tree

[`src/canvasList.js`](../src/canvasList.js) adds one section per library view inside the container of Zotero’s collection tree, after the tree. It is the plugin’s own element. Zotero has no interface for rows in that tree, and selecting a row there would replace the paper list. The section follows the tree’s selection to know the library and is removed when the view unloads or the plugin shuts down.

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
| `deskNote(id, noteKey)` | returns a single attached note as plain text after checking the parent, library and current graph membership |
| `navigate(sourceID, kind, targetID, preferLocal)` | checks the relationship again before following it in the current graph or library |
| `showInLibrary(id)`, `openPDF(id, pageIndex)`, `openURL(url)` | leave the tab (only `http(s)` links are opened) |
| `menu(items, x, y)` | opens a native menu over the page and returns the chosen ID |
| `togglePane(open)` | shows or hides the item pane |
| `setReader(open)` | toggles the native reader alongside the current graph |
| `openSettings()`, `showText(title, text)`, `log(message)` | opens preferences, displays a message or writes to the plugin log |
| `itemIcons(types)` | Zotero's item-type icons as data URLs |
| `pdfVersion(id)`, `thumb(id, page, version)`, `saveThumb(id, page, bytes, version)`, `pdf(id)`, `pdfLib()`, `pdfFile(kind, name)` | read PDF bytes, the renderer, one of its decoders, character maps or fonts by name, and the Desk’s page images. A file version prevents an old render from overwriting a newer thumbnail |
| `suggestions()`, `addWork(doi)` | list frequently cited works missing from the collection and add one with Zotero’s lookup. A work the library already holds is filed in the collection instead |
| `boards()`, `chooseBoard(id)`, `newBoard()`, `renameBoard()`, `deleteBoard()`, `addSelection()` | only on the page of a canvas: list the boards of its library, show another one in its place, and create, rename or delete a board after a native prompt. `addSelection()` lets the canvas in the library pane show the papers that are selected in Zotero’s list and returns their IDs |
| `makeCollection(name, ids)` | a subcollection from a topic |
| `exportImage(name)`, `exportText(name, text)` | save a picture of the page or a CSV through a file dialog |

The page cannot read Zotero’s styles. `src/nativeColours.js` resolves a fixed list in the window: background, side pane, toolbar, pane divider, the five text and fill levels, accent, focus ring, and the search field’s background and border. It sends them as plain `rgb()` values with the settings, and again as `{cg:"colours", scheme, colours}` when the window changes between light and dark. The page accepts only those names with a plain colour and sets them as custom properties, so a theme change repaints the view where it is. `content/app.css` keeps a copy of each value for the moment before they arrive. The `native-colours` scenario compares the page with Zotero’s own panes and lists each copy that differs from Zotero.

Menus are built by the plugin as native `<menupopup>`s from a plain description, so the page never draws a menu itself. The item pane is the same `<item-details>` element Zotero uses in the library and next to the reader. The plugin sets its `item` and calls `render()`.

## Native panels

### Sidebar previews

The native Citation Graph and Citations sections share a pending neighbour lookup for the selected paper. Zotero controls when the item pane is visible. With several rows selected, or with nothing selected and no PDF open, the library shows Zotero’s own message. The plugin skips the collection lookup then. Beside an open PDF the pane shows [the paper of that PDF](#pdf-reader) where the list names no row for it.

`src/preview.js` samples up to five papers on each side across publication years. The SVG paths and the HTML buttons share a coordinate system so the lines stay attached to their dots as the sidebar resizes. Each side reports its own remaining count. The count buttons, centre paper and Open full graph action open the selected paper with all its direct neighbours.

### PDF reader

`libraryReader.js` listens for double-clicks on each library tree, and the PDF button of the toolbar toggles its pane. For a double-click it leaves Zotero’s own handlers in place for modified clicks, external readers and Duplicate Items. The button opens the pane whatever a double-click is set to do. The library passes the chosen attachment to `graphReader.js`. A graph tab passes its selection and lets the reader find the same PDF as a canvas card.

While its reader is open, `libraryReader.js` also follows the selection of its tree. One paper or one PDF row moves the reader; anything else leaves the document alone. A selection differs from an explicit open in four ways, all in `graphReader.js`:

- It waits 200 ms, longer than the repeat of a held arrow key, and the PDF on screen stays until its successor is ready. An explicit open waits 90 ms.
- It only shows a file that is on this computer. It never reaches `ZoteroPane.viewItems`, which is the fallback of an explicit open and may download, open a tab or start another program.
- It does not undo a pending explicit open of the same paper, such as a pinned page.
- It reports the file to Zotero as opened only after three seconds or the first scroll, click or key press in it. Zotero answers that notice by saving a last-read time on the attachment.

A paper without a local PDF takes the place of the last one. The pane releases the document, is headed with the paper’s title and says why there is nothing to read. So the pane always has one subject: the paper it shows or explains. Keep This PDF makes the reader ignore selections until an explicit open or until the file leaves Zotero.

Zotero’s item pane shows the selected row. While a PDF pane is open, `libraryReader.js` puts a `render` method of its own on that one `<item-pane>` element. It hands Zotero the subject of the PDF pane in place of an empty selection, and in place of the selected rows after a paper was chosen where the list has no row for it, such as a canvas card of another collection. Zotero still draws the pane, and the element gets its own method back when the PDF closes. This relies on `data` and `render()` of that element, which Zotero 8 to 11 share. The `current-paper` scenario walks through every case in each of them. A graph tab has its own `<item-details>`, which stays on the subject of its PDF pane in the same way. `nativeReader.js` remembers the page of each PDF when a document that was seen leaves the pane, for the session only. It does not write Zotero’s saved reader state, which also holds the zoom of a full tab.

`libraryChanges.js` does not refresh the graphs when an attachment is saved and looks to the views as it did before: same parent, same file, still there. That is what Zotero’s last-read time amounts to.

`nativeReader.js` checks whether the attachment is available locally or needs a download. It adapts a single temporary Zotero reader instance to show the usual annotation tools with Zotero's own permission checks. These internal interfaces can change between versions. Exercise both `library-reader` and `graph-reader` when updating Zotero.

Embedded readers do not appear in Zotero’s list of reader tabs. The plugin forwards annotation changes in order, ignores edits from the same reader and flushes pending comments and deletions before changing documents. A closing tab removes the reader’s frame within the same turn, so the pane copies the edits still unsaved and writes them itself. Closing the host window releases the instance and its observers.

## Navigation and notes

`content/navigation.js` keeps up to 60 previous selections in memory per tab. Each entry captures the active view, search, hidden groups and viewport. Returning to a selection keeps the current graph layout and only reapplies the saved framing when the layout and grouping still match. Desk notes store linked paper keys in the optional `paperKeys` array. The host resolves library destinations on demand using local citation data.

`content/desknotes.js` stores local notes as text with optional formatting ranges in `marks`. Offsets use UTF-16 code units. The renderer accepts only bold, italic, underline and strikethrough. A Zotero preview stores the parent paper key, `zoteroKey` and display settings. The Desk reads its text into memory on demand and refreshes it when Zotero reports changes. Removing the preview changes only the saved layout.

A citation search can outlive a selection. Before following a result, `src/graphNavigation.js` rechecks the active tab, selection, request and relationship. When a destination opens in the library, it associates a return button with that library view and the original graph tab. The association ends when the user returns or either view closes.

## Canvas page rendering

`src/deskFiles.js` supplies the bytes of a local attachment and the pdf.js code shipped with Zotero. The page imports the renderer from a blob because it cannot import the module across `resource:` origins. The host checks the JPEG and file version before writing a thumbnail.

On first open, `content/canvasState.js` copies existing cards, notes, frames and connections into the collection’s canvas. The original layout stays in the save file for recovery. A saved canvas takes precedence even when empty. Graph and Timeline use paper keys for manual links. Canvas connections use card IDs so that multiple pages from one paper can have different connections.

Each mounted canvas owns a `content/deskPages.js` queue. Jobs share open documents. A render can arrive after a page turn, so `canvaspdf.js` checks the current request, attachment, page and revision before displaying the result. Unmounting the Desk retires the queue, closes its PDFs and revokes image URLs.

The canvas computes the bounds of cards, notes, frames and headings for Fit. `viewport.js` lets it zoom out far enough to include those bounds even when that requires going below the usual minimum scale.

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
- `desks/<scope key>.json` stores the active view, display options and graph positions by item key. A file written by a version before 0.10 also holds that version’s Desk, which is read from here until the board is first saved.
- `boards/<library ID>-<board ID>.json` stores one canvas: card positions, pages, notes, connections, images and the camera. `boards/index.json` lists the boards with their names. A deleted board stays as `<name>.deleted-<time>.json`.
- Both kinds of file are saved the same way. Saves normally wait half a second. When a tab closes, it hands the host the final snapshot before the browser goes away. Reads and writes share a queue per file. The previous valid revision becomes a backup. Two pages of one file take turns, so they never write against each other. Should a file still change under a page, that page’s edits go to a separate file. If the last save fails, the plugin keeps the draft in memory for the rest of the session.
- `thumbnails/` holds page images keyed by attachment, page and PDF file version. You can remove old versions in the thumbnail cache settings.
- `status.json` records what the plugin registered at startup.
- `dev/` contains reports and screenshots from test scenarios.

## Closing a tab and restarting Zotero

1. `plugin.js` marks the tab closed and requests a final snapshot before releasing the browser and Reader. An ordinary asynchronous message could be lost when Zotero detaches the page.
2. `content/viewState.js` finishes the active note editor and tries to capture the camera. A missing or damaged camera must never prevent an edit from reaching the host. If there are unsaved changes, the page dispatches `citation-graph-snapshot` synchronously.
3. `src/graphBridge.js` hands the snapshot to the tab session. The session rejects autosaves with an older edit number. `src/deskState.js` validates the document and resolves conflicting revisions. `src/desk.js` queues reads and writes by filename so an immediate reopen waits for the save.
4. On plugin shutdown, `plugin.js` cancels lookups, unregisters controls and waits for pending Reader, saved-view, canvas and citation writes. If Zotero reuses the same scope on re-enable, `bootstrap.js` waits for that shutdown to finish before loading scripts again.

Zotero restores its own tabs at startup. An unknown plugin tab type can interrupt that process. The plugin removes its tabs from Zotero's saved session and registers a no-op restore hook in each main window. It remembers its own open scopes in a preference and reopens them in the background once the UI is ready. A separate preference stores selection Desk identities, so deleting one item does not orphan a restored Desk or overwrite the Desk of a smaller selection.

## Tests and conventions

`npm test` runs the offline suites in `scripts/`, including a check that the host API table above matches the public commands. The [development guide](DEVELOPMENT.md#test-in-zotero) covers native scenarios, disposable profiles and upgrade testing.

Use tabs, double quotes, semicolons and braces around multi-line control flow. Prefer `const` for bindings that stay fixed and `let` for reassignment. The top-level `var` declarations in privileged scripts are intentional because Zotero loads them into a shared scope.

Choose names that explain what a value represents or what a method does. Keep related steps together, with a short comment where the reason for the grouping or order matters. Use a class when an instance owns a lifetime, such as a tab or a queue. Keep calculations that need no state in plain functions. The [idiomatic.js guide](https://github.com/rwaldron/idiomatic.js) offers more examples of readable JavaScript. Follow the project's modern syntax when older examples differ.
