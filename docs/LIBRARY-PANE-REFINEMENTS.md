# Library pane refinements

Draft for review on `feature/library-graph-pane`, based on local commit `14a98a3`. This revises the [first experiment](LIBRARY-GRAPH-PLAN.md), particularly what happens when someone selects a different paper. The work stays local and separate from the main checkout.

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

Open Citation Graph first on a new installation. Returning to Citation Graph restores Graph or Timeline and its settings. Returning to Canvas restores the open board and its position. Switching tabs preserves the native list, search, PDF, right sidebar and divider positions. The shared Open in Tab action expands whichever view is active. The PDF header still opens the document separately.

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

### 6. Match the surrounding library

Use Zotero’s actual background, toolbar, text, border, selection and focus colours in both themes. Remove the tinted gradients in the embedded views. Keep Graph’s collection colours, reduce decorative shadows, and leave a subtle dot grid on Canvas. Keep the native PDF content and annotation colours intact. Honour Zotero’s text size, density and reduced-motion preferences. No changes to the saved Canvas format or paper positions.

### 7. Show the sidebar graph for a single paper

Leave the right sidebar’s native message and item count alone when the selection is empty or contains multiple items. Keep the main library panel available. Selecting a paper brings back its Citation Graph section.

Show the paper title above the author, year and item icon. Connect references on the left and citing papers on the right with thicker lines that meet each dot horizontally. Sample up to five papers per side. Show a separate “and N more” link on each side that has additional papers. Each link opens the full graph for the selected paper.

## What the review found

- The library currently reserves six pixels for each divider and draws a border on both sides. Zotero’s own divider is one CSS pixel. Its installed icon set includes a 16-pixel new-tab icon. The visible rule can be narrower while the pointer target stays easy to grab.
- The current native test explicitly requires the reader to stay on the old PDF when a new row is selected. This requirement changes. The reader needs its own selection listener because the graph suppresses some events to prevent selection loops.
- In a layout simulation using the 32 sample papers, seven groups, 94-pixel labels and a seven-pixel dot radius, the current Timeline occupied 468 pixels of height in a 594 × 426 pane. The same layout in a 650 × 162 pane still used 468 pixels. Forcing it into the shorter pane by scaling alone would make a 13-pixel label about two pixels tall. These are layout estimates using fixed text metrics.
- Calculate how many full-size rows fit under the year axis. Allow each year to widen as needed. Keep its heading visible as the year scrolls by. In dense results, render the visible columns and a small margin on either side to keep scrolling responsive.

## Integrate the 0.9.2 review first

1. Merge the released main branch into the isolated library panel branch. The tag v0.9.2 and main point to the same commit, 884e7e0. Keep the experiment local.
2. Keep the review’s fixes for returning to an item, restoring tabs, saving annotations, loading scanned pages, validating graph requests and avoiding unnecessary refreshes. Apply those safeguards to the embedded views as well as full tabs.
3. Preserve the native list, both layouts, the PDF and the selected-paper preview. The release’s cancellation check for a collection preview has no work to cancel here. Leave the automatic collection preview removed.
4. Check the combined package with the release’s stricter lint and test suites. In disposable Zotero profiles, verify empty and multiple selection, returning to the same paper, both panel layouts, PDF annotation saves, scanned documents on Canvas and plugin restart. Capture the sidebar in both themes.

## Implementation order

1. Give each named canvas a stable identity within its library. Index existing boards without moving or overwriting them. Keep canvas identity separate from the graph’s current collection and search results.
2. Connect the Canvases section and the Canvas chooser to the same list of boards. Check native tree integration on supported Zotero versions. Keep the two panel tabs keyboard accessible and remember their state independently.
3. Share header controls and replace visible gutters in `src/libraryLayout.js`, `src/graphReader.js` and `content/zotero.css`. Pass a small set of native theme values to the embedded page and update them when the theme changes.
4. Follow the native tree from `src/libraryReader.js` for the lifetime of the reader. Route automatic changes through a cancellable local-file path. Reuse the save and annotation checks in `src/graphReader.js`. Keep explicit opens and page jumps higher priority.
5. Give embedded Timeline its own bounded horizontal scrolling and height-aware layout in `content/timelineLayout.js` and `content/graphview.js`. Reuse selection and drawing code. Keep the free camera and its saved transform separate.
6. Update the old tests that deliberately kept the PDF fixed on row selection. Add regression tests, verify the local package and compare screenshots in a disposable Zotero profile.

## Acceptance checks

- Select one paper, clear the selection, select several papers and reselect one. Verify the small graph appears only for one paper and that each side’s count includes just the papers omitted on that side.
- Verify exactly two panel tabs. Select Timeline, open Canvas, edit a note and return. Confirm that Timeline and the edited canvas each retain their state, including after opening either in a full tab.
- Create two canvases. Open one from the tree and the other from the panel chooser. Add papers from two collections to one canvas, rename it and restart Zotero. Check that the other canvas is unchanged and previous Desk boards still open.
- Inspect Graph, Timeline and Canvas beside and below the list, with and without a PDF, in light and dark themes. Verify resizing, icon labels, tab expansion, keyboard navigation and right sidebar actions.
- Exercise mouse and keyboard selection, clearing, multiple selection, rapid A to B to C changes, missing attachments, explicit page jumps, failed annotation saves and closing during a pending load. Confirm that selection never opens a closed reader.
- Exercise empty, single-paper, undated, same-year, many-group, 32-paper and 3,000-paper timelines. Check the first and last scroll positions, resize at each end, and select an off-screen paper. Confirm there is no vertical movement or blank overscroll.
- Verify filters, row colours, Canvas edits, full-tab return, independent library tabs and plugin restart. Run syntax, lint, structural review, automated suites, package verification and native scenarios. Keep the branch unpublished.
