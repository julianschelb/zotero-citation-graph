# Citation graph in the Zotero library

For the next iteration, see [Library pane refinements](LIBRARY-PANE-REFINEMENTS.md). It specifies the Canvases section, the Citation Graph and Canvas tabs, and how the PDF follows selection. The original experiment is described below.

Local experiment for the library tab, based on Citation Graph 0.9.1. The branch includes Graph, Timeline and Desk in both arrangements. [Try the demo or run the checks](DEVELOPMENT.md#try-the-library-pane). [Compare the two layouts in a browser](library-graph-layout.html). The sketch uses the five papers in the example and illustrates how selection would work.

## One list, two layouts

Zotero’s item list stays in charge of selection, sorting, quick search and tag filters. A Graph button beside the library tools opens a resizable pane. The existing collection tree, tags, search bar, item details and section icons stay in their usual places.

```text
Beside list                                  Below list

┌────────┬───────┬─────────┬────────┐        ┌────────────────┬─────────┬────────┐
│ Papers │ Graph │   PDF   │  Info  │        │     Papers     │         │        │
│        │       │         │        │        ├────────────────┤   PDF   │  Info  │
│        │       │         │        │        │     Graph      │         │        │
└────────┴───────┴─────────┴────────┘        └────────────────┴─────────┴────────┘
```

Use **Beside list** when there is enough room. **Below list** gives long titles the whole left column and puts the graph in the empty space below short lists. The PDF stays full height alongside them. The choice should be explicit and reversible. Remember the preferred layout and divider positions. If there is too little space, stack the list and graph temporarily, then restore the preference when the window widens. Base that decision on the available area after Zotero’s sidebars. Test the minimum widths with a real PDF toolbar, a long title and larger UI text. In a very narrow window keep the existing PDF fallback and let the graph collapse to its header.

## What happens when you click

| Action | Proposed result |
| --- | --- |
| Select Wahle 2023 in the list while reading Barrón-Cedeño 2013 | Highlight Wahle and its links in the graph and show Wahle’s details. Leave the PDF, page and annotations in place. |
| Click a graph dot or label | Select and reveal the same row in the originating Zotero list. Keep the current collection, search, tags and sort. |
| Double-click a paper or graph node | Use the library’s existing PDF action, including its local-file checks and user preferences. Double-clicking an attachment still opens that specific file. |
| Select an attached note or PDF | Highlight its parent paper. Leave the child selected and its details visible. |
| Select several papers or use the arrow keys | Mirror the selection without rebuilding the graph or moving keyboard focus away from the list. Clearing selection removes emphasis. |
| Change colour mode | Update dots and row markers together. Show the group name on hover and to screen readers. |
| Change relations or hide a group | Change the graph only. Keep the native results intact. Offer to reveal a selected hidden group without clearing unrelated filters. |
| Choose Open in Tab in the graph header | Open the existing full graph in the same window, preserving the paper set, selection, layout, colour, relations and point of interest. Fit the new viewport around that point. Return to the library with its list, pane and PDF intact. |
| Close one pane | Give its space back immediately. Leave the other pane and the native details sidebar usable. |

Both arrangements include Graph, Timeline and Desk. The full tab keeps its existing sidebar. A separate **Open in Tab** in the PDF header continues to open just the PDF. In the library, keep the graph compact with only the drawing and its controls.

## Controls and scope

- Start with the experiment off. In the experiment, clicking the existing graph toolbar button toggles the pane. Open in Tab expands the current view. Tools and collection menus still open a full tab directly. Preserve the existing context-menu commands.
- Put Colour, Relations and Layout in the graph header, with Open in Tab and Close at the right. Move less used choices into a menu at narrow widths. Leave the tag selector alone so the graph controls are available even when tags are hidden.
- Offer an optional **Graph colour** column in Zotero’s column picker. Use a small dot beside the title, with the same group and colour as the graph. Use the existing Collections and Topics modes. Honouring a user’s column order and visibility takes priority over automatically showing or hiding the column. Clear stale values when the graph closes.
- Use all matching top-level papers in the current result set, including rows scrolled out of view. Respect library, collection, subcollection settings, saved search, quick search and tag filters. Deduplicate parents. A sort change does not change membership. Exclude unsupported views such as Trash and Duplicate Items from the experiment and leave their native controls alone.
- Keep the existing graph limits and Landmarks. In a capped graph, show the displayed and matching counts, give a selected paper priority within the cap and leave unrepresented rows uncoloured. Never shorten the library list. Use cached citations on open and keep network lookup explicit.

## Build in this order

1. **Test integration points first.** On isolated Zotero 8 through 11 profiles, test whether the same item in two windows or library tabs can display different graph colours. [Zotero’s column API](https://www.zotero.org/support/dev/zotero_7_for_developers#custom_columns) registers a column globally. The installed version gives its data provider the item and column key, so verify how the cell renderer identifies the owning view and how to invalidate only its cells. Also verify the events that signal completed quick searches, tag changes and list refreshes. If the owner cannot be resolved, leave the cell blank and document the limitation.
2. **Prove the two splits.** Add a small controller for each library view alongside `src/libraryReader.js`. Connect it to the window and library-view hooks in `src/plugin.js`. Coordinate the insertion points used by `src/graphReader.js` and the responsive rules in `content/zotero.css`. Check both opening orders and move dividers without replacing Zotero’s virtualized tree or remounting a live PDF. The graph must also work when the reader is disabled.
3. **Mount the existing graph.** Reuse the unprivileged graph page, renderer, layout algorithms and label motion. Give `content/app.js` a library mode that skips the plugin’s item list, search and duplicate panes. Adapt `src/graphBridge.js`, `src/graphHost.js` and `src/graphTabSession.js` for one validated session per library view. Keep the existing host permission checks and reject replies from an old collection or a closed pane.
4. **Connect data and selection.** Use the item tree’s results, never the rendered row elements. Compare membership by item ID, coalesce rapid changes and discard stale work. Use the originating tree’s selection methods, with an echo guard so selecting a node does not trigger a second selection. Do not call a global library navigation command. Test that changing only the selection leaves the camera and paper positions stable.
5. **Connect colours and full-tab handoff.** Publish a small per-view map of item IDs to group names and palette entries from the graph’s existing group calculation. The native cell renderer only reads the map. No citation queries, clustering or tag edits during scrolling. Pass a snapshot to the full tab and reuse an existing tab only when its scope matches. Avoid overwriting saved collection layouts, an open Desk or another window’s filters.
6. **Check cleanup and usability.** Unregister listeners, clear colours and restore original sizes on close, tab removal and plugin disable. Use a fresh profile for each native test. Keep this branch local and separate from the ongoing review.

## How to decide whether to keep it

- Compare both layouts in light and dark mode, with and without a PDF. Record the example above, a collection with long titles and a larger library. Test rapid changes while editing a PDF annotation. Check that the open page and unsaved comment survive.
- Test zero, one, five, 32, 300 and more than 10,000 papers. Include nested collections, overlapping saved searches, missing PDFs, selection of child items and rapid filter changes. Compare scrolling and keyboard navigation with Graph closed. Selection alone should trigger zero new graph builds.
- Run two windows and two Zotero 11 library tabs with different groupings. Check recycled rows, column visibility, keyboard navigation, section icons, reduced motion and disabling the plugin. Extend `library-reader`, `small-motion`, `landmark-motion` and `zotero11-tabs` with these cases.
- Before a merge decision, show both arrangements in a real Zotero demo and a short recording of list → graph → PDF → full tab → library. Keep the experiment unpublished.
