# Changelog

## Unreleased

Fixes

- Throttled lookups are no longer dropped silently. A request answered with "too many requests" or a server error is repeated a few times; a service that stays unavailable is left alone for the rest of the run, the progress window says so, and the items it still owes an answer for are looked up again by the next fetch. (The automatic retry of Zotero's HTTP layer was switched off by the options used, so every throttled Semantic Scholar request used to be lost, and an item found by OpenAlex alone was never asked for again.)
- A forced re-fetch that fails (offline, service down) keeps the cached data instead of emptying it.
- OpenAlex API key setting: OpenAlex now meters requests without a key against a small daily budget shared per IP address. Title searches for items the DOI lookup did not find run before the ones that only collect duplicate records. A DOI containing "," or "|" no longer breaks the DOI batch it is in.
- *Tools → Citation Graph → … Selected Items* threw an error while a graph tab was active, and did nothing in a reader tab. The entries are now disabled when there is no item, and an attachment or note stands for its parent item.
- Showing the graph of a collection that already has a tab selects that tab instead of opening a second one.
- Changing a status tag, or re-fetching without new results, no longer recomputes the layout and resets the zoom; resizing the window no longer discards positions set by dragging.
- The item-pane section follows a fetch, a cleared cache and a status change made elsewhere; it re-draws when the pane is resized, is exactly as tall as its content, and no longer shows the previous item's graph when items are selected in quick succession.
- The page and the plugin find each other through one listener on the page's `<browser>`; the 10-second polling for the page to load, which could leave a section stuck on "Loading…", is gone.
- Links of an item open in the browser only if they are web links. Buttons get their label back when a fetch fails.
- Groups without an item in the graph no longer take up a colour. Menu strings and the tab restore hook are removed from the window when the plugin is disabled.
- Minimum version raised to Zotero 8: the menus are registered with `Zotero.MenuManager`, which Zotero 7 does not have (the plugin installed there, but without any menu).
- `npm run lint` works (the ESLint configuration rejected every file); unit tests cover throttling, cache merging and selection handling; the self-test checks tab reuse and that a refresh keeps the layout.

## 0.1.0 — 2026-09-12

- Citation graph of a collection, a subcollection, a whole library or a selection of items in a Zotero tab: force layout and year × group timeline, colour by subcollection, size by in-graph or global citations, status-tag rings, search, detail panel with abstract and notes.
- "Citations" section in the item pane: the selected paper with the library items it cites and the items citing it; click to navigate.
- Fetching from inside Zotero (Tools menu, collection and item context menus, section and page buttons): OpenAlex (batched DOI lookup + title search) and Semantic Scholar (batch endpoint), cached in the data directory.
- Developer self-test (`citationgraph.selfTest` pref) and `status.json` in the cache directory.
- Settings pane: Semantic Scholar on/off and API key, OpenAlex polite-pool e-mail, status tag prefix and values, related-item edges, section height, clear cache.
