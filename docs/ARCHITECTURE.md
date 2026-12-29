# Architecture

Two sides: privileged code inside Zotero, and an unprivileged page that draws.

```
┌──────────────────────────── Zotero (privileged) ─────────────────────────────┐
│ bootstrap.js ──loadSubScript──▶ src/resolver.js, model.js, desk.js, plugin.js │
│                                                                               │
│ plugin.js    registers  menus (Zotero.MenuManager), a toolbar button,         │
│                         the "Citations" section (Zotero.ItemPaneManager),     │
│                         the settings pane (Zotero.PreferencePanes),           │
│                         a Notifier observer (the views follow the library)    │
│              opens      a tab of type "citationgraph" (Zotero_Tabs) holding   │
│                         ┌──────────────────────┬───┬────────────────────────┐ │
│                         │ <browser> the page   │ ┃ │ <item-details> +       │ │
│                         │ (canvas, unprivileged)│ ┃ │ <item-pane-sidenav>:   │ │
│                         │                      │ ┃ │ Zotero's own item pane │ │
│                         └──────────────────────┴───┴────────────────────────┘ │
│ model.js     papers, groups and relations of a scope, from Zotero items and   │
│              the cache: citations, shared authors, Related, similar references│
│ resolver.js  OpenAlex / Semantic Scholar lookups (Zotero.HTTP), cache.json,   │
│              matching references to items                                     │
│ desk.js      one JSON file of view state per scope; PDF bytes; page thumbnails│
└───────────────────────────────────┬───────────────────────────────────────────┘
                                    │ postMessage (the "host" API)
             ┌──────────────────────▼───────────────────────┐
             │ content/graph.html    resource://citationgraph │
             │ app.js       toolbar, sidebar, status, state   │
             │ graphview.js graph and timeline (SVG, d3-force)│
             │ graphlayouts.js structured graph geometry       │
             │ deskview.js  the desk (HTML cards, pdf.js)     │
             │ analysis.js  clusters, names, arrangements     │
             └────────────────────────────────────────────────┘
```

## Why the page is unprivileged

The page is served from `resource://citationgraph/` (registered in `bootstrap.js`) and shown in a `<browser type="content">`, so it runs with an ordinary content principal: it cannot touch Zotero, files or the network on its own. That matters because it parses PDFs. It is given the PDF bytes of an attachment and the source of the pdf.js that ships with Zotero (a content page cannot import across `resource:` origins, so it imports the source from a blob), renders the pages itself, and hands back JPEG thumbnails, which the plugin checks before writing them to disk.

## The host API

The page posts to its own window. The plugin listens on the page's `<browser>` element in the capture phase so it receives events across reloads. When the page sends `{cg:"ready"}`, the plugin waits for a host and replies with `{cg:"start"}`. Each `{cg:"call", id, method, args}` gets a `{cgReply:id, ok, result|error}` reply. The plugin sends `{cg:"refresh"}` after lookups and library changes. Selecting a paper in the tab's *Citations* section sends `{cg:"select", ids}` if the paper is in the view.

Calls must come from the current plugin document. The host checks its own method list and validates paper IDs against the tab. Graph responses carry a sequence number so late results cannot replace a newer view. Changes received during startup cause a fresh request after the first render.

| method | does |
|---|---|
| `getGraph(mode)` | the papers and relations, or the reason to show an overview, as a JSON string |
| `searchScope(query, offset, limit, filters)` and `openSubset(ids)` | count collections, years and item types, page through matches and validate a selection before opening its own tab |
| `getSettings()` | font, density, platform of the main window; an item to focus |
| `getState()`, `recoveryWarning()`, `saveState(json, edit)` | the view state of the scope (see below) |
| `fetch(force)` / `fetchItems(ids)` | looks citations up with a progress window; returns the summary and the new graph |
| `select(ids)` | shows the selection in the tab's item pane |
| `navigation(id, section)` | lists references, citing papers, child notes and collection paths for a paper in the tab. The notes shortcut skips citation lookup |
| `deskNote(id, noteKey)` | returns a single attached note as plain text after checking the parent, library and current graph membership |
| `navigate(sourceID, kind, targetID, preferLocal)` | checks the relationship again before following it in the current graph or library |
| `showInLibrary(id)`, `openPDF(id, pageIndex)`, `openURL(url)` | leave the tab (only `http(s)` links are opened) |
| `menu(items, x, y)` | opens a native menu over the page; resolves with the chosen id |
| `togglePane(open)` | shows or hides the item pane |
| `itemIcons(types)` | Zotero's item-type icons as data URLs |
| `pdfVersion(id)`, `thumb(id, page, version)`, `saveThumb(id, page, bytes, version)`, `pdf(id)`, `pdfLib()` | the desk's page images; PDF bytes carry a file version so an old render cannot overwrite a newer thumbnail |
| `suggestions()`, `addWork(doi)` | works cited often and not in the collection; add one with Zotero's own lookup |
| `makeCollection(name, ids)` | a subcollection from a topic |
| `exportImage(name)`, `exportText(name, text)` | save a picture of the page or a CSV through a file dialog |

Menus are built by the plugin as native `<menupopup>`s from a plain description, so the page never draws a menu itself. The item pane is the same `<item-details>` element Zotero uses in the library and next to the reader; the plugin sets its `item` and calls `render()`.

### Sidebar previews

The native **Citation Graph** and **Citations** sections share a pending neighbour lookup for the same item. `src/preview.js` draws a fixed SVG with HTML buttons for up to five references and five citing papers, sampled across publication years. Expanding reads all direct links again and opens the corresponding selection in Graph.

Collections without a selected paper use Zotero’s message pane. Each library view observes its own item count and adds a collapsible preview beside it when that element is available. The preview uses the collection’s citation edges to find the paper with the highest combined incoming and outgoing count. It skips PDF loading, the force simulation and the other relation layers. Oversized collections get a link to the overview. Changes of selection invalidate pending work, and closing the library view disconnects its observer.

### PDF reader

`libraryReader.js` listens for double-clicks on each library tree. It leaves Zotero’s own handlers in place for modified clicks, external readers and Duplicate Items. The library passes the chosen attachment to `graphReader.js`. A graph tab passes its selection and lets the reader find the same PDF as Desk.

The PDF lives in a separate browser between the list or graph and the item pane. The panel uses a transient Zotero reader instance with the native permission checks and annotation tools. It does not patch Zotero’s global reader classes. The reader depends on internal Zotero interfaces, so check the library and graph scenarios when updating Zotero.

Embedded readers do not appear in Zotero’s list of reader tabs. The plugin forwards annotation changes in order, ignores edits from the same reader and flushes pending comments and deletions before changing documents. Closing the host window releases the instance and its observers.

### Navigation

`content/navigation.js` keeps up to 60 previous selections in memory per tab. Each entry captures the active view, search, hidden groups and viewport. Returning to a selection keeps the current graph layout and only reapplies the saved framing when the layout and grouping still match. Desk notes store linked paper keys in the optional `paperKeys` array. The host resolves library destinations on demand using local citation data.

`content/desknotes.js` stores local notes as text with optional formatting ranges in `marks`. Offsets use UTF-16 code units. The renderer accepts only bold, italic, underline and strikethrough. A Zotero preview stores the parent paper key, `zoteroKey` and display settings. The Desk reads its text into memory on demand and refreshes it when Zotero reports changes. Removing the preview changes only the saved layout.

When a destination opens in Zotero's library, `src/plugin.js` associates a return button with that library view and the original graph tab. It drops the association when the user returns or either view closes.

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

## Scopes, groups, topics

A *scope* names the items of a view: a collection (all descendants), a library (all top-level regular items) or a list of item IDs. Groups are the immediate subcollections of the collection (items placed directly in it get the collection's own name) and, for a library or a selection, the top-level collections. Topics are computed in the page (`analysis.js`): Louvain community detection on the citations, the similar-reference pairs, shared authors and hand-drawn links, each with its own weight; a cluster is named by the two terms that are frequent in its titles and abstracts and rare in the others.

The model visits the collection tree iteratively, resolves overlapping memberships once and distinguishes repeated names. Lookups prefer unique provider identities and check weaker matches against the rest of the library. Changed identifiers invalidate stale evidence. The library index is built in batches, invalidated on item and cache changes, and switches to a single-paper calculation when retaining every relation would cost too much memory.

The host opens a scope in automatic mode. Above 100 regular papers, the model returns an overview before computing relations or loading attachments. A paper jump, an explicitly opened subset or **Show All** requests detail. A tab that already shows detail keeps it if an import crosses the threshold. A full view is limited to 2,500 papers, 30,000 computed relations and five million shared-reference pair visits. Exceeding any budget returns a `limited` response without a partial graph.

`scopepicker.js` requests 100 results per page. Each chart counts the text matches that pass the other two filters. Collection membership follows the same primary branch as Graph. The host keeps numeric IDs and counts for the last search in each tab, invalidated on a library notification or graph refresh. Only the visible rows and at most 500 matching IDs cross into the page. Opening a subset validates the IDs against the current scope and uses a separate Desk. The item list in a detailed graph mounts a moving window of rows above 250 papers.

## What is stored

The plugin stores these files in `<Zotero data directory>/citation-graph/`.

- `cache.json` stores each item's OpenAlex work and Semantic Scholar paper under `"<libraryID>/<itemKey>"`. The records include identifiers, citation counts and references. OpenAlex can also supply the year, abstract, venue and topic. The `failed` field identifies services to retry without losing earlier results. The `works` field stores metadata for references outside the library.
- `desks/<scope key>.json` stores the active view, display options, graph positions by item key and Desk contents. These include card positions, pages, notes, groups, column headings and manual links. Saves normally wait half a second. When a tab closes, it hands the host the final snapshot before the browser goes away. Reads and writes share a queue per file. The previous valid revision becomes a backup. Conflicting edits in separate windows get separate files. If the last save fails, the plugin keeps the draft in memory for the rest of the session.
- `thumbnails/` holds page images keyed by attachment, page and PDF file version. You can remove old versions in the thumbnail cache settings.
- `status.json` records what the plugin registered at startup.
- `dev/` contains reports and screenshots from test scenarios.

## Session restore

Zotero persists open tabs and restores them at startup, but has no restore hook for plugin tab types; an unknown type would abort the restoration of the remaining tabs. The plugin therefore removes its tabs from the saved session state after Zotero initialises (and registers a no-op restore hook in every main window as a second line of defence), keeps its own list of open scopes in a preference, and reopens them, unselected, once the UI is ready. A separate preference stores selection Desk identities, so deleting one item does not orphan a restored Desk or overwrite the Desk of a smaller selection.

## Tests

`npm test` runs the resolver, the model and the analysis against a mock of the Zotero API. `dev/runner.js` runs scenarios in a real Zotero with a throwaway profile: `dev/scenarios/selftest.js` (offline, on the sample library) and `dev/scenarios/lookup.js` (three real papers, needs the network).

## Code conventions

Follow the existing tab indentation, double quotes and semicolons. Use descriptive names, small functions with a clear purpose, and braces around multi-line control flow. Prefer `const` for bindings that are not reassigned; use `let` when they are. Comments should explain constraints and decisions that are not obvious from the code. Run `npm run check`, `npm run lint` and `npm test` before submitting changes.

The [idiomatic.js guide](https://github.com/rwaldron/idiomatic.js) is a reference for consistency and readability. Its older examples use `var` and other historical conventions; keep the modern syntax and existing style used in this project. The top-level `var` declarations in the privileged scripts are intentional: Zotero loads these scripts into a shared scope.
