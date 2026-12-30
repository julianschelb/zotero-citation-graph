# Library pane refinements

Plan and record for `feature/library-graph-pane`, with the 0.9.2 release as its base. This revises the [first experiment](LIBRARY-GRAPH-PLAN.md), particularly what happens when someone selects a different paper. The branch was merged into `main` and released as 0.10.0 on 2026-12-30.

0.11.0 changed decision 3 after use: a paper without a local PDF now takes the place of the last PDF and says why, so that the PDF and Zotero’s item pane always show the same paper. With nothing selected, the item pane stays on the paper of the open PDF. The sections below record 0.10.0 as it was built.

## Status

| Part | State |
| --- | --- |
| Branch in the main repository | Done. The standalone repository is removed. Its git data and local logs are archived in the worktree under `build/from-standalone/`. |
| Safety net | Done. `library-pane` runs in CI. `upgrade` starts from 0.8.0 and from 0.9.2 and returns to the earlier release. The check for decision 1 passed. |
| A. Dividers and headers, PDF follows selection, Zotero colours (3, 4, 6) | Built. |
| B. Timeline as a panel (5) | Built. |
| C. Two panel tabs, named canvases, separate full-size tabs (1, 2) | Built. |
| D. Canvases list in the left pane | Built as the plugin’s own section below the collection tree. |
| 7. Sidebar graph for a single paper | Built. |
| E. Documentation and media (8) | Done. The guides are written. `npm run docs:media` retakes every picture and the three stepped loops from the sample library, in the light and the dark theme. |

All five decisions were taken as recommended.

## Two sessions

**Reading.** Open a PDF beside the list and move down the rows with the arrow keys. The reader follows the selected paper without taking keyboard focus. Choose Timeline in the Citation Graph tab below the list. Its rows occupy the height of the pane, and scrolling takes you through the years. Select a paper there to update the list, item details and PDF. Clear the selection and continue reading the same page. Open Timeline in its own tab for more space.

**Collecting.** Choose Canvas in the panel and pick Literature review. Drag two papers from the list onto the board. Switch to another collection and drag a third. The board stays as it is while the list changes. Open it in its own tab next to the graph tab of the first collection and connect a note to two cards. Back in the library, the panel shows the same board with the new note.

## Decisions to confirm

The requirements below assume the recommendation in each row.

| # | Decision | Recommendation | Reason |
| --- | --- | --- | --- |
| 1 | Where the Canvases list lives | The plugin draws its own collapsible Canvases section directly below the collection tree. Use rows inside the tree only if the feasibility check shows that no Zotero method has to be replaced. | Zotero has no interface for adding rows to the collection tree. Its tree builds a fixed set of row types, and selecting any row replaces the paper list. A canvas must leave the list alone. |
| 2 | Does the PDF follow selection by default | Yes, with a Keep This PDF toggle in the PDF header. | Following suits reading down a list. Someone checking one text against other papers’ details needs a way to hold it. |
| 3 | A selected paper has no local PDF | Keep the last PDF and explain, in the library and beside a full graph. | Beside a full graph the reader currently replaces the PDF with a message. Two rules for one reader would surprise. |
| 4 | One Timeline or two | Build the scrolling Timeline for the panel. Decide about the full tab once it holds up with large collections. | Two behaviours for one view double the tests and the guide. |
| 5 | Release in parts or at once | In parts. Each part in the build order can be merged alone. | Parts A and B change no saved data. Part C does. A problem in C should not hold back the rest. |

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

- Changing the collection, search or filter must not reload the Canvas. Give Canvas its own frame, created on first use and bound to one board. The Citation Graph frame stays bound to the current list. The hidden frame saves when it is hidden and then does nothing.
- The header fits on one line at the narrowest panel width of 320 pixels: two tabs and four icon buttons. In the second row, move the less used controls into a menu before anything wraps or is cut off.
- The two tabs work as a tab list for the keyboard and screen readers. Left and Right move between them. Tab moves on to the controls.
- Remember the last panel tab together with the layout and divider positions.

#### Separate full-size tabs

Open a collection’s graph in a Zotero tab, return to the library and open a canvas for the same papers. Both tabs remain open together. Each uses the full space of a regular Zotero tab and has its own title, icon and close button.

```text
[ Library ]  [ ◉ Text editing  × ]  [ ▦ Literature review  × ]
```

| Open in Tab from | Destination | What stays in place |
| --- | --- | --- |
| Citation Graph | A graph tab for the current collection or selection. Timeline opens in this tab when active. | Filters, selected papers, layout, zoom and position. |
| Canvas | A canvas tab identified by its library and saved board. | Cards, connections, note edits, selection and viewport. |
| PDF | Zotero’s reader tab for the current attachment. | Page, zoom and annotations. |

- Reuse the matching tab in the current window when the user expands the same view again. Opening a canvas must never replace a graph tab, even for the same collection. A different named canvas can open independently.
- Keep Graph and Timeline together in the graph tab and remove Desk from its view switch. Keep the canvas tab dedicated to its board. Use the same board in the library panel and the full tab, with one active editor and no stale saves from the hidden copy.
- Title each tab with the collection or canvas name and give each kind its own icon, as Zotero does for reader tabs. Zotero shortens long titles from the end, so a prefix such as “Citation Graph ·” would make several graph tabs look alike. Put the kind in the tooltip and the accessible name.
- Switching, closing or reopening either tab leaves the other tab’s contents and position intact. Restore both destinations separately on restart. Renaming a canvas updates its tab title without changing which board is open.
- Save open canvas tabs in a preference of their own. `openTabs` keeps its present format, so 0.9.x still reads it after a downgrade and ignores the canvases. A graph tab that was last left on Desk reopens as the canvas tab of that board.
- Open full graph from a paper’s sidebar always targets a graph tab. It leaves every open canvas in place.
- Commands that add to a canvas (Add Linked Note, Add Zotero Note, Pin Page) go to the canvas shown in this window’s panel. Otherwise they go to the most recently used canvas tab of that library. With no canvas open, show the chooser.

### 2. Named canvases

Give each library a collapsible **Canvases** list in the left pane. Each entry opens a named board in the panel’s Canvas tab. The list and the panel chooser show the same saved boards. Opening a board leaves the current collection and paper list available as sources. The panel chooser is the primary way in. The feature must work without the left pane list.

```text
Own section below the tree (recommended)      Rows inside the tree

▾ My Library                                  ▾ My Library
    ▾ Research                                    ▾ Research
        Text editing                                  Text editing
        Evaluation                                    Evaluation
    Duplicate Items                               ▾ Canvases
    Unfiled Items                                     Literature review
    Trash                                             Method comparison
──────────────────────────────                    Duplicate Items
▾ Canvases                   +                    Unfiled Items
    Literature review                             Trash
    Method comparison
──────────────────────────────
  Tags
```

The section below the tree lists the canvases of the selected library. It is the plugin’s own element, so it is removed cleanly when the plugin is disabled.

- Create, rename and delete canvases. If none exists, show New Canvas. Opening an empty tab alone creates no saved board. Deleting asks first, closes the board where it is open and keeps the file as a dated copy in the plugin’s folder.
- Names are unique within a library, ignoring case. An empty name is rejected. Sort the list by name.
- Keep the chosen canvas open while browsing other collections, applying filters or switching to Citation Graph. Users can drag papers from several collections in the same library onto one board. Changing the list never removes cards.
- If a card’s paper is outside the current results, keep its card usable and offer Show in Library. Selecting such a card moves the PDF to it. The list and item details keep their own selection. Only an explicit navigation action can change the current collection or clear a filter.
- Draw citation and author links between the cards of a board from the saved citation data, whichever collections the papers are in. Opening a board starts no lookup.
- Save edits automatically. Switching libraries restores each library’s own canvas. The embedded panel and its expanded tab share one board. Avoid duplicate saves and preserve focused note edits.
- Rename Desk to Canvas in menus, titles, tooltips, accessibility labels and documentation. Leave file names, preference names and identifiers in the code as they are.
- Canvases are files on this computer. They do not sync and cost no Zotero storage. They also work in a group library the user cannot edit. Say so in the guide.
- For this iteration, the plugin manages the boards. No new bibliographic item type, standalone attachment, external file format or sync mechanism is required.

#### How boards are saved

- A board is identified by its library and a board ID. Each board has a file of its own that holds only the canvas. A graph tab and a canvas never write the same file.
- Earlier boards stay where they are. Today one file per collection, library or selection holds the graph view, the Timeline position and the Desk together. Read an earlier board from that file until its first edit in the new version, then save it to its own file. The original file keeps the Desk as it was, so 0.9.x still opens it after a downgrade.
- List an earlier board only if it holds at least one card. Name a collection’s board after the collection, the library’s after the library and a selection’s after its first cards. A board whose collection no longer exists keeps its contents and is listed as coming from a removed collection.
- Build the list of earlier boards in the background and cache it with each file’s modification time. A saved view can be up to 8 MB, so reading them all at startup is not acceptable.
- A canvas may show any paper of its own library. Papers get onto it only through an action on the Zotero side: a drop from the native list or an add command with the native selection. The page still cannot name a paper it was never given. Today the drop is limited to papers in the current graph.
- The host supplies title, creators, year and PDF pages for the papers on a board, independent of the current list.

### 3. Dividers and headers

- Match the single thin rule beside Zotero’s item details. Use Zotero’s native pane divider colour and one CSS pixel in both orientations. Remove the filled gutter and parallel borders. Keep at least six CSS pixels of invisible drag area, a resize cursor, keyboard arrows and a visible focus indication.
- Replace the Open in Tab text in the view and PDF headers with Zotero’s new-tab icon beside Close. Give both buttons the same size, alignment, colour and hover treatment as Zotero’s toolbar buttons. Keep descriptive tooltips and accessible names such as “Open Timeline in a new tab” and “Open PDF in a new tab”.
- Both headers belong to Zotero’s own window, so they can use `chrome://zotero/skin/16/universal/new-tab.svg` directly. Zotero 10.0.11 has it. Check Zotero 8, 9 and 11 and ship a copy if one of them lacks it.
- Retain the two layout controls, saved divider positions, narrow-window fallback and rightmost item details. Opening a full tab keeps the current view and selection, or the document and page for the PDF action.

### 4. PDF follows selection

The PDF follows selection while the library reader is open, including when the graph pane is closed. Double-click still opens a closed reader. Closing it keeps it closed until an explicit open action. Selection never opens a closed reader.

| User action | Expected result |
| --- | --- |
| Select one paper in the list, Graph, Timeline or Canvas | Display its local PDF. Keep the current collection, filters and keyboard focus. |
| Return to a paper read earlier in this session | Resume at the page where it was left in the pane. Otherwise start at the position Zotero has saved for it. |
| Select a specific PDF attachment or open a pinned page | Use that attachment or page, including page one. A later selection notification must not undo the jump. |
| Select the same paper again | Keep the current page, zoom and annotation editor. |
| Clear the selection, select several items, or select a note or another kind of attachment | Retain the displayed PDF. Cancel any pending automatic switch. |
| Select a paper with no readable local PDF | Retain the last readable PDF under its own title. Show one line that names the selected paper and says it has no PDF on this computer. Do not start a download or open an external window. |
| Move rapidly through the list or hold an arrow key | Load nothing until the selection rests. Only the latest eligible selection can replace the document. |
| Pass over a paper without stopping | It is not marked as read and does not appear in Recently Read. |
| Turn on Keep This PDF | Selection no longer changes the document. An explicit open still does and turns the toggle off. |
| Edit an annotation and select a different paper | Finish pending writes before replacing the reader. A failed save keeps the original editor available and reports the error. |

- An automatic switch only ever shows a local file in the pane. It must never reach `ZoteroPane.viewItems`, which is the fallback of an explicit open and may download, open a tab or start another program.
- Wait long enough that a held arrow key never starts a load between repeats. Propose 200 ms. The reader waits 90 ms today.
- The pane tells Zotero that a file was opened as soon as it displays one. Zotero then stores a last-read time on the attachment, which is a library write and a sync upload per paper. For an automatic switch, send that notice only after the document has stayed for three seconds or the user has scrolled or clicked in it.
- Remember the reading position per attachment for the session. Do not write Zotero’s saved reader state from the pane. It also holds zoom and sidebar settings, and a narrow pane would change how the PDF opens in its own tab.
- Announce only the missing-PDF line to screen readers. “Loading PDF…” for every row passed with the arrow keys is noise.
- When Zotero’s own settings send PDFs elsewhere (another program, a new window, no viewing on double-click), the pane reader is off and so is following.
- An explicit open still honours Zotero’s reader preferences. Deleting the displayed attachment must release it. Each library tab follows its own selection.

### 5. Timeline behaves like a panel

- Apply the new behaviour to embedded Timeline in both layouts. Keep the existing zoomable Timeline in the full tab for now (decision 4). Graph and Canvas retain their current pan and zoom controls.
- Keep the year axis at the top. Allocate the remaining height to paper rows and group headings. Recompute on window, divider, sidebar, PDF and font-size changes. Keep labels at Zotero’s text size and rows at Zotero’s row height for the current density.
- Provide horizontal scrolling only, using the native scrollbar, trackpad, mouse wheel and keyboard. A vertical wheel scrolls horizontally, since nothing scrolls vertically. Home and End jump to the first and last year. Page Up and Page Down move one pane width. Clamp movement at the first and last column. Hide the scrollbar if all years fit. Disable free panning, wheel zoom, zoom buttons and the zoom percentage in the embedded Timeline.
- Preserve the visible year when the pane changes size. Bring a newly selected paper into view with the smallest necessary horizontal movement, after the selection rests. Do not move focus out of the item list.
- For an empty result, show a simple empty message. For one paper or one year, use the available width without stretching the dot or leaving a scrollable blank area. Keep undated papers reachable in a last column group.
- Do not discard papers or shrink labels to illegibility.

Choose the arrangement from the number of full rows that fit under the axis:

| Arrangement | When | What the user sees |
| --- | --- | --- |
| Lanes | Every group’s lane fits in the height. | One lane per group with its heading, as today. |
| Packed | The lanes do not fit. | Each year fills the rows top to bottom and takes as many columns as it needs. Items keep their group colour. Group names stay in the Colour menu. |
| Count | A year would be wider than the pane itself. | That year shows its number of papers. Opening it gives a keyboard-accessible list. A selected paper inside it highlights the count. |

No year then needs more than one pane width of scrolling. Draw only the visible columns and a margin on either side.

### 6. Match Zotero in the library and full-size tabs

Use Zotero’s actual background, toolbar, text, border, selection and focus colours in both themes. Remove the tinted gradients in the embedded views. Keep Graph’s collection colours, reduce decorative shadows, and leave a subtle dot grid on Canvas. Keep the native PDF content and annotation colours intact. Honour Zotero’s text size, density and reduced-motion preferences. No changes to the saved Canvas format or paper positions.

In both full-size tabs, match the neighbouring Zotero library or reader window. Use native toolbar and sidebar surfaces, neutral backgrounds, thin separators and the same hover, selected, disabled and keyboard-focus colours. Match the search field to Zotero’s search field, especially in dark mode. Keep collection colours on the papers, the existing note colours on Canvas and sufficient contrast for graph labels and connectors. Switching themes should repaint open tabs without reloading the document or resetting the viewport.

- The graph page cannot read Zotero’s styles. `content/app.css` carries its own copies of the colour values, and those have drifted. The host reads a fixed list of values from the window and sends them when the page loads and when the theme changes. The copies in the stylesheet stay as the fallback.
- The list is short: background, side pane, toolbar, pane divider, the five text and fill levels, accent, focus ring, and the search field’s background and border.
- Graph labels keep a contrast of at least 4.5 to 1 against the new neutral backgrounds in both themes. The lines that carry a selection, hand-drawn links and Canvas connectors keep at least 3 to 1. Lines at rest stay as light as before, so that a dense collection remains readable. Bringing every line to 4.5 to 1 was tried and made the graph visibly heavier.

### 7. Show the sidebar graph for a single paper

Built on this branch. Leave the right sidebar’s native message and item count alone when the selection is empty or contains multiple items. Keep the main library panel available. Selecting a paper brings back its Citation Graph section.

Show the paper title above the author, year and item icon. Connect references on the left and citing papers on the right with thicker lines that meet each dot horizontally. Sample up to five papers per side. Show a separate “and N more” link on each side that has additional papers. Each link opens the full graph for the selected paper.

### 8. Documentation, screenshots and videos

Update the guide text inside each part of the build order, so that every part can be merged with matching documentation. Refresh the README and the media once at the end. Capture the working plugin in Zotero using a disposable library with realistic, shareable sample papers. Keep draft media on this branch until release.

| File | Changes |
| --- | --- |
| `README.md` | Keep the icon, badges, single-sentence introduction and short installation steps. Use a dark-mode screenshot of the native list, graph, PDF and right sidebar. Explain the two panel tabs in one line and show Graph, Timeline and Canvas in the feature table. Keep a short zoom demonstration just above it. Link each thumbnail to a larger example. |
| `docs/USER-GUIDE.md` and `docs/PDF-READER.md` | Walk through opening the panel, changing the layout, following a selection, Keep This PDF, keeping the last PDF, clearing the sidebar and opening each view in a separate tab. |
| `docs/CANVAS.md` | Explain named canvases, adding papers from different collections, autosave, deleting, restoring previous Desk boards, switching between the panel and full tab, and that canvases stay on this computer. |
| `docs/SCREENSHOTS.md` | Collect paired light and dark screenshots for both library layouts, all three views, full-size Graph and Canvas tabs, and the selected-paper sidebar. Include the cleared selection and show both full-size tabs open together. |
| `docs/ARCHITECTURE.md` and `docs/DEVELOPMENT.md` | Describe tab identity, save ownership, the new host calls and theme updates. Record the sample data, window size and the capture command. |

- Take the screenshots with a scenario, as `library-pane` already does for some. One command per theme then regenerates every still from the tested build, and no screenshot can show an older interface.
- `docs/` already holds 47 images with 28.5 MB. Replace superseded screenshots instead of adding to them. Keep each still under 400 KB.
- GitHub does not play a video file from the repository inside a README. Use short animated WebP loops, as with `constellation.webp`, of at most 2 MB each. Attach longer recordings to the release and link to them.

Record three short demonstrations with the actual controls visible.

1. Select a paper in the list, follow a citation in Graph and see the PDF and sidebar update. Clear the selection to show what stays open.
2. Switch between the two layouts, scroll horizontally through Timeline and open the graph in a full-size tab.
3. Add a paper to a named canvas, pin a page, connect a note, then open Canvas beside the existing graph tab. Switch between them and return to the saved board.

Use a still preview with a link to each recording. Give screenshots descriptive alt text and each recording a short written description of the actions. Remove identifying account details and check that text remains legible at README width. Keep documentation media out of the plugin package.

## What the review found

From the layout review:

- The library currently reserves six pixels for each divider and draws a border on both sides. Zotero’s own divider is one CSS pixel. Its installed icon set includes a 16-pixel new-tab icon. The visible rule can be narrower while the pointer target stays easy to grab.
- The current native test explicitly requires the reader to stay on the old PDF when a new row is selected. This requirement changes. The reader needs its own selection listener because the graph suppresses some events to prevent selection loops.
- In a layout simulation using the 32 sample papers, seven groups, 94-pixel labels and a seven-pixel dot radius, the current Timeline occupied 468 pixels of height in a 594 × 426 pane. The same layout in a 650 × 162 pane still used 468 pixels. Forcing it into the shorter pane by scaling alone would make a 13-pixel label about two pixels tall. These are layout estimates using fixed text metrics.
- Calculate how many full-size rows fit under the year axis. Allow each year to widen as needed. Keep its heading visible as the year scrolls by. In dense results, render the visible columns and a small margin on either side to keep scrolling responsive.

From checking this plan against the code on the branch and against Zotero 10.0.11:

- **Collection tree.** Zotero’s plugin interfaces cover menus, item pane sections and item list columns. Nothing covers the collection tree. Its rows come from one private method with a fixed set of row types. Selecting a row loads the paper list from that row and stores it as the last viewed source. Rows inside the tree would mean replacing that method, the selection handler and the drag, menu and restore code around them, on four Zotero versions. The plugin has so far replaced no Zotero method.
- **One file, several views.** `src/desk.js` saves one file per collection, library or selection. It holds the graph view, the Timeline position and the Desk, and it is saved whole with one revision counter. A graph tab and a canvas tab on the same file would overwrite or block each other. Hence one file per board.
- **Panel reload.** `refresh()` in `src/libraryPane.js` removes the page and mounts a new one whenever the collection changes. A canvas that stays open across collections cannot live in that page.
- **Papers allowed on a board.** `handleDrag()` in `src/libraryPane.js` accepts only papers of the current graph. The host’s checks use the same set. A board with papers from several collections needs its own allowed set.
- **Read tracking.** `displayPDF()` in `src/graphReader.js` sends Zotero an “open” notice for each file the library reader shows, and a “close” notice afterwards. Zotero’s read observer answers each with a saved last-read time on the attachment. Arrowing through thirty papers would write to thirty attachments and fill Recently Read.
- **Reading position.** The embedded reader starts at Zotero’s saved position and never saves its own (`_setState` in `src/nativeReader.js` does nothing, on purpose). Without session memory, coming back to a paper loses the page.
- **No local PDF.** `loadSelection()` in `src/graphReader.js` releases the displayed PDF before it shows “This paper has no PDF attachment.” Section 4 asks for the opposite, so the order changes there for both readers.
- **Explicit-open fallback.** `open()` in `src/libraryReader.js` falls back to `ZoteroPane.viewItems`. That is right for a double-click and wrong for a selection.
- **Colours.** `content/app.css` defines its own values for Zotero’s colour names and two gradient backgrounds. Nothing updates them from Zotero.
- **CI.** The scenario list in `.github/workflows/build.yml` does not include `library-pane`. The pane rearranges Zotero’s own window, and no CI job runs it on Zotero 8, 9 or 11, or on Windows and Linux.
- **Upgrade test.** The `upgrade` scenario can only start from 0.8.0, because its first phase drives the Desk of that version. Part C changes saved boards and restored tabs and needs an upgrade test that starts from 0.9.2.

## Completed integration of the 0.9.2 review

The local merge 144c8b2 includes main at release v0.9.2 (884e7e0). It retains the fixes for restoring tabs, saving annotations, loading scanned pages, returning to an item and avoiding unnecessary refreshes. The automatic collection preview stays removed. The graph in the main panel is independent of the paper preview in the right sidebar.

All 42 automated suites passed. Tests in disposable Zotero 10.0.11 profiles covered the two layouts, empty and multiple selection, returning to a paper, both colour themes, PDF annotations, scanned pages, plugin restart and a 3,000-paper collection. These results cover the current branch. Repeat the checks as the proposed features land.

## Build order

Each part ends with the syntax, lint, structural review, suite and package checks, the native scenarios in both themes, a packaged install and its guide text. Each can be merged without the next.

**First, move the branch into the main repository.** Nothing below starts before this is done.

The work so far lives in a standalone repository under `/private/tmp`. It has no remote, and macOS empties that folder on restart. It shares its history with the main repository: the branch is eight commits ahead of v0.9.2 (884e7e0), and the main repository holds none of them.

1. Commit the open changes in the standalone repository, including this plan.
2. In the main repository, fetch the branch under the same name: `git fetch <standalone folder> feature/library-graph-pane:feature/library-graph-pane`. Only the new commits come over.
3. Check that the branch head has the same commit ID in both repositories and that `git log v0.9.2..feature/library-graph-pane` lists every commit of the experiment.
4. Check the branch out in a worktree of the main repository, beside the other experiments in `build/experiments/`. Run `npm ci` there, then the syntax, lint, structural review, suite, build and package checks once. The results must match the standalone repository: 42 suites.
5. Copy what is still wanted from the standalone `build/` folder. It is ignored by git and holds local logs and screenshots that a fetch does not carry.
6. Work only in the main repository from here on. Remove the standalone folder once step 4 has passed, so that no second copy drifts.
7. The CI runs below need the branch on GitHub. Pushing a branch releases nothing. Only a version tag publishes, and that comes after the last part that is to ship has passed its checks.

**Then, the safety net.**

1. Add `library-pane` to the CI scenario list and fix what Zotero 8, 9 and 11 or Windows and Linux turn up.
2. Let the `upgrade` scenario start from 0.9.2 with a saved Desk, an open graph tab and a graph tab left on Desk.
3. Run the feasibility check for decision 1 with a fixed time limit. It decides only part D.

**Part A. Native look and PDF follows selection (sections 3, 4 and 6).** No saved data changes.

1. Share header controls and replace visible gutters in `src/libraryLayout.js`, `src/graphReader.js` and `content/zotero.css`.
2. Send the list of native colour values to embedded and full-size pages and refresh it on theme changes. Remove the gradients.
3. Follow the native tree from `src/libraryReader.js` for the lifetime of the reader. Route automatic changes through a cancellable local-file path. Reuse the save and annotation checks in `src/graphReader.js`. Keep explicit opens and page jumps higher priority.
4. In `src/graphReader.js`, keep the last PDF when the new paper has none, delay the “open” notice and remember positions for the session. Add Keep This PDF.
5. Update the old tests that deliberately kept the PDF fixed on row selection.

**Part B. Timeline panel (section 5).** Layout only.

1. Give embedded Timeline its own bounded horizontal scrolling and height-aware layout in `content/timelineLayout.js` and `content/graphview.js`. Reuse selection and drawing code. Keep the free camera and its saved transform separate.
2. Add the three arrangements with layout tests for each boundary: lanes just fit, lanes just fail, a year exactly one pane wide.

**Part C. Panel tabs, named canvases and separate tabs (sections 1 and 2).** Changes saved data.

1. Board store: one file per board, a stable ID within its library, the cached list of earlier boards, copy on first edit. Unit tests for every earlier format, including a 0.8 Desk.
2. Host calls to list, create, rename, delete, load and save a board, and to supply its papers. Document them in `docs/ARCHITECTURE.md` and extend the contract test.
3. The Canvas frame and chooser in the panel, with the two tabs keyboard accessible and their state remembered independently.
4. Separate full-tab lookup, pending opens and session restoration by kind in `src/plugin.js`. Key graph tabs by scope and canvas tabs by library and board ID. Read existing saved graph tabs as graphs. Use `src/libraryTabs.js` to coordinate editors of the same board. Preserve the release’s close and restore behaviour.
5. Rename Desk to Canvas in visible text.

**Part D. Canvases in the left pane.** Build what the feasibility check chose. Both variants read the same list as the chooser.

**Part E. Media and final documentation pass (section 8).**

## Acceptance checks

The numbers are proposed budgets. Adjust them after the first measurement and record the result here.

Part A:

- Inspect Graph, Timeline and Canvas beside and below the list, with and without a PDF, in light and dark themes. Verify resizing, icon labels, tab expansion, keyboard navigation and right sidebar actions. In the screenshots, the panel background has the same colour as the item list and each divider is one pixel in Zotero’s divider colour.
- Compare full-size Graph, Timeline and Canvas with the native library in light and dark themes. Toggle the theme while both tabs are open. Check the toolbar, search field, backgrounds, dividers, focus, selection and text contrast. The viewport and selection are the same before and after the toggle, and the page did not reload.
- Exercise mouse and keyboard selection, clearing, multiple selection, rapid A to B to C changes, missing attachments, explicit page jumps, failed annotation saves and closing during a pending load. Confirm that selection never opens a closed reader.
- Hold the Down key through 30 rows with the reader open. At most one PDF loads, after the keys are released. No attachment’s last-read time changes and Recently Read is unchanged. Stay on one paper for three seconds and only that paper is marked.
- Select a paper and its first page shows within one second for the sample PDFs. Read to page 5, select another paper and come back: page 5.
- Turn on Keep This PDF, select five other papers and the document, page and annotation editor are untouched.
- Select a paper without a local PDF, in the library and beside a full graph. The previous PDF stays, the line names the selected paper and nothing is downloaded.
- Select one paper, clear the selection, select several papers and reselect one. Verify the small graph appears only for one paper and that each side’s count includes just the papers omitted on that side.

Part B:

- Exercise empty, single-paper, undated, same-year, many-group, 32-paper and 3,000-paper timelines. Check the first and last scroll positions, resize at each end, and select an off-screen paper. Confirm there is no vertical movement or blank overscroll.
- Each arrangement appears at its boundary and nowhere else. Every paper of the result is reachable in each one, by pointer and by keyboard.
- With 3,000 papers, the first layout takes under 300 ms and no frame takes longer than 50 ms while scrolling. Selection in the list triggers no new graph build.

Part C:

- Verify exactly two panel tabs. Select Timeline, open Canvas, edit a note and return. Confirm that Timeline and the edited canvas each retain their state, including after opening either in a full tab.
- With a canvas open in the panel, change the collection, type a search and clear it. The Canvas page does not reload and an unsaved note edit survives.
- Expand Graph and Canvas for the same collection, in both orders. Verify two distinct tabs. Repeat each action and check that it focuses the correct existing tab. Edit a note, change the graph filters, expand from the sidebar, close one tab and confirm that the other keeps its state. Reopen both and restart Zotero.
- Create two canvases. Open one from the left pane and the other from the panel chooser. Add papers from two collections to one canvas, rename it and restart Zotero. Check that the other canvas is unchanged and previous Desk boards still open. Delete one and find its dated copy in the plugin’s folder.
- Edit the same board in the panel and in its tab, switching between them ten times. Every edit is present at the end, with no conflict copy and no duplicate save.
- Upgrade from 0.9.2 with a saved Desk and a graph tab left on Desk. The Desk appears as a named canvas with every card, note and connection in place. Install 0.9.2 again: the graph tabs restore, and the Desk opens as it was before the upgrade.
- Start Zotero with 200 saved views in the plugin’s folder. Startup is no slower than without the plugin’s board list, and the chooser fills in afterwards.
- Verify filters, row colours, Canvas edits, full-tab return, independent library tabs and plugin restart.

Part D:

- Open, create, rename and delete from the left pane. The collection tree, its selection, drag and drop, the tag selector and its divider behave as without the plugin. Disable the plugin and the pane is as Zotero made it. Repeat on Zotero 8 through 11.

Part E:

- Follow the README on a clean profile. Check every image, section link and recording in the rendered documentation. Confirm the screenshots and recordings match the tested version, include no personal library data and accurately distinguish published features from experiments.

Before part A:

- `feature/library-graph-pane` exists in the main repository with the same head commit as in the standalone repository. All checks pass in a worktree of the main repository, and the standalone folder is gone.

Every part: run syntax, lint, structural review, automated suites, package verification and native scenarios. Tag no release until the parts that are to ship have passed.

## What was built and measured

The parts were built in the order above on 2026-12-30. This section records where the result differs from the plan and what the checks measured. The measurements are from Zotero 10.0.11 on macOS with the 32 sample papers, unless a line says otherwise.

### Where the result differs from the plan

- **Tabs in the panel.** The two tabs are drawn as Zotero draws the tabs of its tab bar: an icon and a name, the chosen one raised in the button colour. A first version with underlined names was rejected in review.
- **Connector contrast.** Section 6 first asked for 4.5 to 1 on connectors. That made every line of a graph as dark as its labels. The rule is now 4.5 to 1 for labels and 3 to 1 for the lines that carry a selection, hand-drawn links and canvas connectors. Lines at rest are as light as in 0.9.2.
- **Adding from Zotero.** Zotero’s menu interface has no submenu whose entries can change. Add to Canvas in the item menu therefore opens a second menu at the selected row with the canvases of the library and New Canvas.
- **Commands on notes and pages.** Add Linked Note, Add Zotero Note to Canvas and Pin Page exist only on a canvas page, so they need no rule for which canvas they go to. A graph page does not offer them.
- **Earlier boards.** An earlier Desk is copied to its own file at the first save of its page. That is normally the first edit.
- **Reading position.** The pane remembers the page of each PDF, not the place within the page.
- **Version.** The branch became 0.10.0 before it was finished, so that an upgrade from the released 0.9.2 could be tested. CI requires `updates.json` to name the build it tests, so the branch committed it for each run.
- **Videos.** The demonstrations are stepped loops made from screenshots, one frame per action. Zotero’s test window cannot be recorded as video from a scenario.
- **Lines in the panel Timeline.** A straight line from the selected paper ran through the labels of the rows between, like a strike-through. The lines now leave a paper through the gap under its row, follow that gap and turn in just before the column of the other paper. Timeline in a full tab keeps its curves. In 0.10.0 each arrowhead sat on the last corner of its line and was hard to read. Since 0.10.1 a column keeps a strip of 30 px free before its dots, so an arrow runs at least 6 px straight before a head of 8 px, and its tip stays clear of the dot or of the ring of a selected paper. Arriving and leaving lines have a lane each in the gaps and in that strip.

### Defects found on the way

- Restoring a graph tab wrote the list of open canvas tabs before it was read, so canvas tabs were lost at the next start. Found by the canvas scenario and again by the lifecycle scenario.
- The pane called a Zotero getter that was removed in Zotero 10 and throws while several collections are selected. The same getter crashed 0.1 on Zotero 10 ([pull request 1](https://github.com/julianschelb/zotero-citation-graph/pull/1)), where it was fixed in 0.2.2.
- Reading a PDF made Zotero save the attachment, and every such save rebuilt the open graphs. With a PDF that follows the selection this happened for each paper read.
- From a canvas tab, the return arrow after Show in Library opened a graph of the board’s papers, and Show in Citation Graph took the canvas tab for the paper’s graph.
- The embedded reader reports the first page of every document before it has gone to its place. Page memory therefore reads the page when a document that was seen leaves the pane.
- A collection chosen before the page of the previous one was ready lost the view of the panel, which fell back from Timeline to Graph. Found by CI on Windows with Zotero 8, where the 3,000-paper step timed out in two of three runs.
- A PDF opened from a dot or a card while another row was selected was replaced when Zotero announced the unchanged selection again. Found while taking the pictures.
- The citations scenario compared a row count that Zotero 8 and 9 do not have. `library-pane` had never run in CI.

### Measurements

| Check | Result |
| --- | --- |
| Narrowest panel | 320 px. Both tab names in full, the layout switch and both actions on one line. The graph toolbar fits. |
| Several selections in a row | Five selections load one PDF, after the selection rests. None of the papers passed is reported as read. |
| A paper counts as read | Within 1.5 s of scrolling its PDF, or after three seconds on it. Not before 1.5 s without input. |
| Page memory | Back on a paper, the pane shows the page it was left on. |
| Timeline, 3,000 papers | First layout 12 to 33 ms against a budget of 300. Slowest frame while scrolling 34 ms against 50. Between 136 and 431 of 3,000 papers are drawn at a time. Selecting in the list arranges nothing again. |
| Earlier saved views at startup | 200 files with 7.5 MB: the background scan takes 0.76 s and holds the window for at most 42 ms at a time. A second scan takes 0.09 s. After a restart the list is read in 1 ms. |
| One board in the panel and its tab | Ten changes of editor with an edit each: all ten notes present, no conflict copy. |
| Upgrade from 0.8.0 and from 0.9.2 | The tab left on its Desk returns as a canvas with every card, note and connection. The first edit goes to the board’s own file, and the earlier file is byte for byte as before. The earlier release then restores its graph and opens the Desk as it was. |

### What ran where

- Unit suites: 47, all passing, with the syntax, lint, structural review, build and package checks.
- Zotero 10.0.11 on macOS: every scenario named in this plan, in the light theme, and the pane, reader, colour and Timeline scenarios in the dark theme.
- Zotero 8.0, 9.0 and 11.0 on macOS, from local copies: `library-reader`, `library-pane`, `canvas-boards`, `timeline-panel`, `graph-reader` and `citations`.
- CI on Windows and Linux with Zotero 8 to 11: all eight jobs pass the thirteen scenarios of the workflow, in two runs in a row on 2026-12-30 after the last fix. Before it, Windows with Zotero 8 failed two runs of three.

## Not in this iteration

- Syncing canvases between computers or sharing them with a group.
- A canvas with papers from several libraries.
- A bibliographic item type, attachment or export format for canvases.
- Saving the pane’s reading position, zoom or sidebar into Zotero’s reader state.
- EPUB and web snapshots in the pane reader. It shows PDFs only.
- Changing the full-tab Timeline, until decision 4 is taken.
