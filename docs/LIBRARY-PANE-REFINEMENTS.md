# Library pane refinements

Draft for review on `feature/library-graph-pane`, based on local commit `14a98a3`. This revises the [first experiment](LIBRARY-GRAPH-PLAN.md), particularly what happens when someone selects a different paper. The work stays local and separate from the main checkout.

## A reading session

Open a PDF beside the list and move down the rows with the arrow keys. The reader follows the selected paper without taking keyboard focus. Switch to Timeline below the list. Its rows occupy the height of the pane, and scrolling takes you through the years. Select a paper there to update the list, item details and PDF. Clear the selection and continue reading the same page. Open Timeline in its own tab for more space.

## Requirements

### View name and existing boards

Rename the user-facing view from Desk to Canvas. The switcher reads Graph, Timeline, Canvas. Update the pane title, menus, tooltips, accessibility labels and user documentation. Keep existing storage keys and filenames so previously saved cards, notes, connections and positions reopen automatically.

Today My Library has its own canvas, as does each group library. Every collection and subcollection also has an independent canvas. A full tab opened specifically for a set of selected papers has a canvas for that set. Selecting rows or filtering the current list keeps the current canvas. The embedded pane and its expanded tab share the same saved work. The rename alone preserves these rules.

### 1. Dividers and headers

- Match the single thin rule beside Zotero’s item details. Use Zotero’s native pane divider colour and one CSS pixel in both orientations. Remove the filled gutter and parallel borders. Keep at least six CSS pixels of invisible drag area, a resize cursor, keyboard arrows and a visible focus indication.
- Replace the Open in Tab text in the view and PDF headers with Zotero’s new-tab icon beside Close. Give both buttons the same size, alignment, colour and hover treatment. Keep descriptive tooltips and accessible names such as “Open Timeline in a new tab” and “Open PDF in a new tab”.
- Retain the two layout controls, saved divider positions, narrow-window fallback and rightmost item details. Opening a full tab keeps the current view and selection, or the document and page for the PDF action.

### 2. PDF follows selection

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

### 3. Timeline behaves like a panel

- Apply the new behaviour to embedded Timeline in both layouts. Keep the existing zoomable Timeline in the full tab. Graph and Canvas retain their current pan and zoom controls.
- Keep the year axis at the top. Allocate the remaining height to paper rows and group headings. Recompute on window, divider, sidebar, PDF and font-size changes. Keep labels readable at Zotero’s text size.
- Provide horizontal scrolling only, using the native scrollbar, trackpad, mouse wheel and keyboard. Clamp movement at the first and last column. Hide the scrollbar if all years fit. Disable free panning, wheel zoom, zoom buttons and the zoom percentage in the embedded Timeline.
- Preserve the visible year when the pane changes size. Bring a newly selected paper into view with the smallest necessary horizontal movement. Do not move focus out of the item list.
- Keep group lanes when they fit. In a short or dense pane, use additional columns within each year and retain the group colour on each item. In the densest cases show a count with a keyboard-accessible paper list for that year or group. Do not discard papers or shrink labels to illegibility. Keep undated papers reachable at the end.
- For an empty result, show a simple empty message. For one paper or one year, use the available width without stretching the dot or leaving a scrollable blank area.

### 4. Match the surrounding library

Use Zotero’s actual background, toolbar, text, border, selection and focus colours in both themes. Remove the tinted gradients in the embedded views. Keep Graph’s collection colours, reduce decorative shadows, and leave a subtle dot grid on Canvas. Keep the native PDF content and annotation colours intact. Honour Zotero’s text size, density and reduced-motion preferences. No changes to the saved Canvas format or paper positions.

## What the review found

- The library currently reserves six pixels for each divider and draws a border on both sides. Zotero’s own divider is one CSS pixel. Its installed icon set includes a 16-pixel new-tab icon. The visible rule can be narrower while the pointer target stays easy to grab.
- The current native test explicitly requires the reader to stay on the old PDF when a new row is selected. This requirement changes. The reader needs its own selection listener because the graph suppresses some events to prevent selection loops.
- In a layout simulation using the 32 sample papers, seven groups, 94-pixel labels and a seven-pixel dot radius, the current Timeline occupied 468 pixels of height in a 594 × 426 pane. The same layout in a 650 × 162 pane still used 468 pixels. Forcing it into the shorter pane by scaling alone would make a 13-pixel label about two pixels tall. These are layout estimates using fixed text metrics.
- Calculate how many full-size rows fit under the year axis. Allow each year to widen as needed. Keep its heading visible as the year scrolls by. In dense results, render the visible columns and a small margin on either side to keep scrolling responsive.

## Implementation order

1. Share header controls and replace visible gutters in `src/libraryLayout.js`, `src/graphReader.js` and `content/zotero.css`. Pass a small set of native theme values to the embedded page and update them when the theme changes.
2. Follow the native tree from `src/libraryReader.js` for the lifetime of the reader. Route automatic changes through a cancellable local-file path. Reuse the save and annotation checks in `src/graphReader.js`. Keep explicit opens and page jumps higher priority.
3. Give embedded Timeline its own bounded horizontal scrolling and height-aware layout in `content/timelineLayout.js` and `content/graphview.js`. Reuse selection and drawing code. Keep the free camera and its saved transform separate.
4. Update the old tests that deliberately kept the PDF fixed on row selection. Add regression tests, verify the local package and compare screenshots in a disposable Zotero profile.

## Acceptance checks

- Inspect Graph, Timeline and Canvas beside and below the list, with and without a PDF, in light and dark themes. Verify resizing, icon labels, tab expansion, keyboard navigation and right sidebar actions.
- Exercise mouse and keyboard selection, clearing, multiple selection, rapid A to B to C changes, missing attachments, explicit page jumps, failed annotation saves and closing during a pending load. Confirm that selection never opens a closed reader.
- Exercise empty, single-paper, undated, same-year, many-group, 32-paper and 3,000-paper timelines. Check the first and last scroll positions, resize at each end, and select an off-screen paper. Confirm there is no vertical movement or blank overscroll.
- Verify filters, row colours, Canvas edits, full-tab return, independent library tabs and plugin restart. Run syntax, lint, structural review, automated suites, package verification and native scenarios. Keep the branch unpublished.
