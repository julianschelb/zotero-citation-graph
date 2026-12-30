# Library pane refinements

Draft for review on `feature/library-graph-pane`, with the 0.9.2 release as its base. This revises the [first experiment](LIBRARY-GRAPH-PLAN.md), particularly what happens when someone selects a different paper. The work stays local and separate from the main checkout.

## Review status

The local branch includes the library panel in both layouts, the selected-paper sidebar in section 7 and the 0.9.2 merge. The other refinements below are proposals. In particular, the current build still shows Graph, Timeline and Desk together. The two panel tabs, separate full-size tabs, theme changes and documentation refresh are pending review.

## A reading session

Open a PDF beside the list and move down the rows with the arrow keys. The reader follows the selected paper without taking keyboard focus. Choose Timeline in the Citation Graph tab below the list. Its rows occupy the height of the pane, and scrolling takes you through the years. Select a paper there to update the list, item details and PDF. Clear the selection and continue reading the same page. Open Timeline in its own tab for more space.

## Requirements

### 1. Two tabs in the library panel

The existing panel has exactly two top-level tabs in both layouts. These are local to the panel. Selecting either keeps the user in Zotero’s library tab.

| Panel tab | Controls and content |
| --- | --- |
| Citation Graph | A Graph / Timeline switch changes how the current list of papers is displayed. Keep colour, relation and layout controls here. |
| Canvas | Show the active canvas by name, with a chooser for other canvases, a New Canvas action and editing tools. |

```text
┌─────────────────────────────────────┐   ┌─────────────────────────────────────┐
│ [Citation Graph]  Canvas   ◫ ⊟ ↗ ×  │   │  Citation Graph  [Canvas]  ◫ ⊟ ↗ ×  │
├─────────────────────────────────────┤   ├─────────────────────────────────────┤
│ [Graph] Timeline  Colour  Relations │   │ Literature review ▾    + New Canvas │
└─────────────────────────────────────┘   └─────────────────────────────────────┘
```

Open Citation Graph first on a new installation. Returning to Citation Graph restores Graph or Timeline and its settings. Returning to Canvas restores the open board and its position. Switching tabs preserves the native list, search, PDF, right sidebar and divider positions. Each panel tab has its own Open in Tab destination. The PDF header still opens the document separately.

#### Separate full-size tabs

Open a collection’s graph in a Zotero tab, return to the library and open a canvas for the same papers. Both tabs remain open together. Each uses the full space of a regular Zotero tab and has its own title, icon and close button.

```text
[ Library ]  [ Citation Graph · Text editing  × ]  [ Canvas · Literature review  × ]
```

| Open in Tab from | Destination | What stays in place |
| --- | --- | --- |
| Citation Graph | A graph tab for the current collection or selection. Timeline opens in this tab when active. | Filters, selected papers, layout, zoom and position. |
| Canvas | A canvas tab identified by its library and saved board. | Cards, connections, note edits, selection and viewport. |
| PDF | Zotero’s reader tab for the current attachment. | Page, zoom and annotations. |

- Reuse the matching tab in the current window when the user expands the same view again. Opening a canvas must never replace a graph tab, even for the same collection. A different named canvas can open independently.
- Keep Graph and Timeline together in the graph tab. Keep the canvas tab dedicated to its board. Use the same board in the library panel and the full tab, with one active editor and no stale saves from the hidden copy.
- Switching, closing or reopening either tab leaves the other tab’s contents and position intact. Restore both destinations separately on restart. Renaming a canvas updates its tab title without changing which board is open.
- Open full graph from a paper’s sidebar always targets a graph tab. It leaves every open canvas in place.

### 2. Canvases in the library tree

Give each library a collapsible **Canvases** section alongside its collections. Each entry opens a named board in the panel’s Canvas tab. The tree and the panel chooser open the same saved boards. Opening a board leaves the current collection and paper list available as sources.

```text
▾ My Library
    ▾ Research
        Text editing
        Evaluation
    ▾ Canvases
        Literature review
        Method comparison
    Duplicate Items
    Unfiled Items
    Trash
```

- Create and rename multiple canvases in one library. If none exists, show New Canvas. Opening an empty tab alone creates no saved board.
- Keep the chosen canvas open while browsing other collections, applying filters or switching to Citation Graph. Users can drag papers from several collections in the same library onto one board. Changing the list never removes cards.
- If a card’s paper is outside the current results, keep its card usable and offer Show in Library. Only an explicit navigation action can change the current collection or clear a filter.
- Save edits automatically. Switching libraries restores each library’s own canvas. The embedded panel and its expanded tab share one board. Avoid duplicate saves and preserve focused note edits.
- Rename Desk to Canvas in menus, titles, tooltips, accessibility labels and documentation. Keep existing library, collection and selection boards accessible under their original storage keys. Give them recognisable names and preserve their cards, notes, connections and positions.
- For this iteration, the plugin manages the boards. No new bibliographic item type, standalone attachment, external file format or sync mechanism is required.

### 3. Dividers and headers

- Match the single thin rule beside Zotero’s item details. Use Zotero’s native pane divider colour and one CSS pixel in both orientations. Remove the filled gutter and parallel borders. Keep at least six CSS pixels of invisible drag area, a resize cursor, keyboard arrows and a visible focus indication.
- Replace the Open in Tab text in the view and PDF headers with Zotero’s new-tab icon beside Close. Give both buttons the same size, alignment, colour and hover treatment. Keep descriptive tooltips and accessible names such as “Open Timeline in a new tab” and “Open PDF in a new tab”.
- Retain the two layout controls, saved divider positions, narrow-window fallback and rightmost item details. Opening a full tab keeps the current view and selection, or the document and page for the PDF action.

### 4. PDF follows selection

The proposed default is to follow selection while the library reader is open, including when the graph pane is closed. Double-click still opens a closed reader. Closing it keeps it closed until an explicit open action.

| User action | Expected result |
| --- | --- |
| Select one paper in the list, Graph, Timeline or Canvas | Display its local PDF and restore its reading position. Keep the current collection, filters and keyboard focus. |
| Select a specific PDF attachment or open a pinned page | Use that attachment or page, including page one. A later selection notification must not undo the jump. |
| Select the same paper again | Keep the current page, zoom and annotation editor. |
| Clear the selection, select several items or select a note | Retain the displayed PDF. Cancel any pending automatic switch. |
| Select a paper with no readable local PDF | Retain the last readable PDF under its own title. Show a short explanation so the old document cannot be mistaken for the new selection. Do not start a download or open an external window. |
| Move rapidly through the list | Coalesce brief changes. Only the latest eligible selection can replace the document. |
| Edit an annotation and select a different paper | Finish pending writes before replacing the reader. A failed save keeps the original editor available and reports the error. |

An explicit open still honours Zotero’s reader preferences. Deleting the displayed attachment must release it. Each library tab follows its own selection.

### 5. Timeline behaves like a panel

- Apply the new behaviour to embedded Timeline in both layouts. Keep the existing zoomable Timeline in the full tab. Graph and Canvas retain their current pan and zoom controls.
- Keep the year axis at the top. Allocate the remaining height to paper rows and group headings. Recompute on window, divider, sidebar, PDF and font-size changes. Keep labels readable at Zotero’s text size.
- Provide horizontal scrolling only, using the native scrollbar, trackpad, mouse wheel and keyboard. Clamp movement at the first and last column. Hide the scrollbar if all years fit. Disable free panning, wheel zoom, zoom buttons and the zoom percentage in the embedded Timeline.
- Preserve the visible year when the pane changes size. Bring a newly selected paper into view with the smallest necessary horizontal movement. Do not move focus out of the item list.
- Keep group lanes when they fit. In a short or dense pane, use additional columns within each year and retain the group colour on each item. In the densest cases show a count with a keyboard-accessible paper list for that year or group. Do not discard papers or shrink labels to illegibility. Keep undated papers reachable at the end.
- For an empty result, show a simple empty message. For one paper or one year, use the available width without stretching the dot or leaving a scrollable blank area.

### 6. Match Zotero in the library and full-size tabs

Use Zotero’s actual background, toolbar, text, border, selection and focus colours in both themes. Remove the tinted gradients in the embedded views. Keep Graph’s collection colours, reduce decorative shadows, and leave a subtle dot grid on Canvas. Keep the native PDF content and annotation colours intact. Honour Zotero’s text size, density and reduced-motion preferences. No changes to the saved Canvas format or paper positions.

In both full-size tabs, match the neighbouring Zotero library or reader window. Use native toolbar and sidebar surfaces, neutral backgrounds, thin separators and the same hover, selected, disabled and keyboard-focus colours. Match the search field to Zotero’s search field, especially in dark mode. Keep collection colours on the papers, the existing note colours on Canvas and sufficient contrast for graph labels and connectors. Switching themes should repaint open tabs without reloading the document or resetting the viewport.

### 7. Show the sidebar graph for a single paper

Leave the right sidebar’s native message and item count alone when the selection is empty or contains multiple items. Keep the main library panel available. Selecting a paper brings back its Citation Graph section.

Show the paper title above the author, year and item icon. Connect references on the left and citing papers on the right with thicker lines that meet each dot horizontally. Sample up to five papers per side. Show a separate “and N more” link on each side that has additional papers. Each link opens the full graph for the selected paper.

### 8. Documentation, screenshots and videos

Update the README and guides once the interface passes its acceptance checks. Capture the working plugin in Zotero using a disposable library with realistic, shareable sample papers. Keep draft media on this branch until release.

| File | Changes |
| --- | --- |
| `README.md` | Keep the icon, badges, single-sentence introduction and short installation steps. Use a dark-mode screenshot of the native list, graph, PDF and right sidebar. Explain the two panel tabs in one line and show Graph, Timeline and Canvas in the feature table. Keep a short zoom demonstration just above it. Link each thumbnail to a larger example. |
| `docs/USER-GUIDE.md` and `docs/PDF-READER.md` | Walk through opening the panel, changing the layout, following a selection, keeping the last PDF, clearing the sidebar and opening each view in a separate tab. |
| `docs/CANVAS.md` | Explain named canvases, adding papers from different collections, autosave, restoring previous Desk boards and switching between the panel and full tab. |
| `docs/SCREENSHOTS.md` | Collect paired light and dark screenshots for both library layouts, all three views, full-size Graph and Canvas tabs, and the selected-paper sidebar. Include the cleared selection and show both full-size tabs open together. |
| `docs/ARCHITECTURE.md` and `docs/DEVELOPMENT.md` | Describe tab identity, save ownership and theme updates. Record the sample data, window size and capture steps so another developer can refresh the media. |

Record three short demonstrations with the actual controls visible.

1. Select a paper in the list, follow a citation in Graph and see the PDF and sidebar update. Clear the selection to show what stays open.
2. Switch between the two layouts, scroll horizontally through Timeline and open the graph in a full-size tab.
3. Add a paper to a named canvas, pin a page, connect a note, then open Canvas beside the existing graph tab. Switch between them and return to the saved board.

Use a still preview with a link to each video. Give screenshots descriptive alt text and each video a short written description of the actions. Keep files small, remove identifying account details and check that text remains legible at README width. Keep documentation media out of the plugin package.

## What the review found

- The library currently reserves six pixels for each divider and draws a border on both sides. Zotero’s own divider is one CSS pixel. Its installed icon set includes a 16-pixel new-tab icon. The visible rule can be narrower while the pointer target stays easy to grab.
- The current native test explicitly requires the reader to stay on the old PDF when a new row is selected. This requirement changes. The reader needs its own selection listener because the graph suppresses some events to prevent selection loops.
- In a layout simulation using the 32 sample papers, seven groups, 94-pixel labels and a seven-pixel dot radius, the current Timeline occupied 468 pixels of height in a 594 × 426 pane. The same layout in a 650 × 162 pane still used 468 pixels. Forcing it into the shorter pane by scaling alone would make a 13-pixel label about two pixels tall. These are layout estimates using fixed text metrics.
- Calculate how many full-size rows fit under the year axis. Allow each year to widen as needed. Keep its heading visible as the year scrolls by. In dense results, render the visible columns and a small margin on either side to keep scrolling responsive.

## Completed integration of the 0.9.2 review

The local merge 144c8b2 includes main at release v0.9.2 (884e7e0). It retains the fixes for restoring tabs, saving annotations, loading scanned pages, returning to an item and avoiding unnecessary refreshes. The automatic collection preview stays removed. The graph in the main panel is independent of the paper preview in the right sidebar.

All 42 automated suites passed. Tests in disposable Zotero 10.0.11 profiles covered the two layouts, empty and multiple selection, returning to a paper, both colour themes, PDF annotations, scanned pages, plugin restart and a 3,000-paper collection. These results cover the current branch. Repeat the checks as the proposed features land.

## Implementation order

1. Give each named canvas a stable identity within its library. Index existing boards without moving or overwriting them. Keep canvas identity separate from the graph’s current collection and search results.
2. Connect the Canvases section and the Canvas chooser to the same list of boards. Check native tree integration on supported Zotero versions. Keep the two panel tabs keyboard accessible and remember their state independently.
3. Separate full-tab lookup, pending opens and session restoration by view type in `src/plugin.js`. Key graph tabs by scope and canvas tabs by library and board ID. Read existing saved graph tabs as graphs. Use `src/libraryTabs.js` to coordinate editors of the same board. Preserve the release’s close and restore behaviour.
4. Share header controls and replace visible gutters in `src/libraryLayout.js`, `src/graphReader.js` and `content/zotero.css`. Pass a small set of native theme values to both embedded and full-size pages. Refresh these values on theme changes.
5. Follow the native tree from `src/libraryReader.js` for the lifetime of the reader. Route automatic changes through a cancellable local-file path. Reuse the save and annotation checks in `src/graphReader.js`. Keep explicit opens and page jumps higher priority.
6. Give embedded Timeline its own bounded horizontal scrolling and height-aware layout in `content/timelineLayout.js` and `content/graphview.js`. Reuse selection and drawing code. Keep the free camera and its saved transform separate.
7. Update the old tests that deliberately kept the PDF fixed on row selection. Add regression tests, verify the local package and compare screenshots in a disposable Zotero profile.
8. Update the README and guides with screenshots and short videos from the verified build. Review the rendered pages and retest the documented steps on a clean installation.

## Acceptance checks

- Select one paper, clear the selection, select several papers and reselect one. Verify the small graph appears only for one paper and that each side’s count includes just the papers omitted on that side.
- Verify exactly two panel tabs. Select Timeline, open Canvas, edit a note and return. Confirm that Timeline and the edited canvas each retain their state, including after opening either in a full tab.
- Expand Graph and Canvas for the same collection, in both orders. Verify two distinct tabs. Repeat each action and check that it focuses the correct existing tab. Edit a note, change the graph filters, expand from the sidebar, close one tab and confirm that the other keeps its state. Reopen both and restart Zotero.
- Compare full-size Graph, Timeline and Canvas with the native library in light and dark themes. Toggle the theme while both tabs are open. Check the toolbar, search field, backgrounds, dividers, focus, selection, text contrast and preservation of the current view.
- Create two canvases. Open one from the tree and the other from the panel chooser. Add papers from two collections to one canvas, rename it and restart Zotero. Check that the other canvas is unchanged and previous Desk boards still open.
- Inspect Graph, Timeline and Canvas beside and below the list, with and without a PDF, in light and dark themes. Verify resizing, icon labels, tab expansion, keyboard navigation and right sidebar actions.
- Exercise mouse and keyboard selection, clearing, multiple selection, rapid A to B to C changes, missing attachments, explicit page jumps, failed annotation saves and closing during a pending load. Confirm that selection never opens a closed reader.
- Exercise empty, single-paper, undated, same-year, many-group, 32-paper and 3,000-paper timelines. Check the first and last scroll positions, resize at each end, and select an off-screen paper. Confirm there is no vertical movement or blank overscroll.
- Follow the README on a clean profile. Check every image, section link and video in the rendered documentation. Confirm the screenshots and recordings match the tested version, include no personal library data and accurately distinguish published features from experiments.
- Verify filters, row colours, Canvas edits, full-tab return, independent library tabs and plugin restart. Run syntax, lint, structural review, automated suites, package verification and native scenarios. Keep the branch unpublished.
