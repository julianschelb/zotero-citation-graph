# Changelog

## 0.13.0 - 2027-01-01

- Canvas has moved to [Paper Canvas](https://github.com/julianschelb/zotero-paper-canvas/releases/latest). Install it to copy your saved boards. The originals stay in the Zotero data folder.
- Graph and Timeline keep their saved views. If you have canvases, the library panel shows a link to Paper Canvas once.
- With both plugins installed, choose Add to Canvas on a paper or drag it from the graph's list. A paper card can take you back to Citation Graph. Both panels use the same space and PDF reader.

## 0.12.2 - 2027-01-01

- The graph button now uses the three connected dots from the Citations sidebar. The PDF button shows the letters PDF.
- Choose Extract References to find links in local PDFs or Look Up References Online to check the catalogues.
- In narrow graph panels, the reference actions sit above the item count and zoom controls.

## 0.12.1 - 2027-01-01

- If you look up papers with Semantic Scholar turned off, you can now check those papers after turning it on. The lookup count updates in open graphs. Changing the setting sends no requests.
- The offline extraction demo now shows Semantic Scholar matches, papers without reference lists and an unmatched paper that keeps its local results.

## 0.12.0 - 2027-01-01

- Opening a collection in Graph or Timeline now finds citations in local PDFs automatically. You can stop the read, resume it or turn off automatic reading in Settings.
- Choose Look Up Online for additional links and citation counts. A reference found by both sources counts once.
- Dashed arrows mark links found only in PDFs. Use the info button beside a citation to see which sources and matching methods confirmed it.
- A new progress window shows each paper and source. Close it to keep working and click the footer to reopen it. You can reread PDFs or replace local matches with usable API results.
- Reopening a graph displays the selected paper’s details even if Zotero is still closing the previous tab.
- Adding a reference to the library still works if the Citations list refreshes while the menu closes.
- A background check for missing PDFs keeps the Timeline in place while you scroll.
- Reading a long PDF checks the pages beyond Zotero’s indexing limit. Findings stay on this computer and can be rebuilt or deleted.

## 0.11.1 - 2026-12-31

- The Citation Graph and PDF buttons stay highlighted while their panes are open. Tab reaches both buttons. Keyboard focus is easier to see on dividers. Links in the status bar and sidebar have more contrast in both themes.
- An empty graph or Timeline suggests how to find papers. Tooltips identify controls, long titles and canvas names. The status line, item pane and progress window use singular wording for one item.
- On Zotero 8 and 9, Show Citation Graph and Look Up Citations in a collection’s menu now use that collection. Previously they could select the entire personal library.
- Hover over Look Up or use Tab to see what the lookup sends and where. Open graphs reflect changes to the Semantic Scholar setting straight away. Turning it on applies to the next lookup. Results name only the catalogues checked.
- Citation Pathways keeps neighbouring dots separate when you zoom out or fit a large collection into a narrow tab. Refreshing the graph no longer flashes a title over nearby papers.
- In a narrow panel, Look Up and the result stay visible above the navigation and zoom buttons.
- Cancel stops a lookup from the status line and keeps completed batches. Unanswered or unusable replies leave papers available to retry. Disabling the plugin closes its lookup window.
- Zotero’s progress window separates papers to retry from papers with no match. Request limits, service outages and long errors now fit in a short message. A ✕ marks failures in both themes.
- Settings → Citation Graph shows the stored item count again. Confirm or cancel deletion beside the count. If deletion fails, Settings shows how many items remain and lets you try again.
- A graph tab keeps its selected papers when another window changes the same graph. Resizing the panel no longer looks like an edit to the saved graph.
- Turning off Keep This PDF shows the selected paper immediately. Returning from Attachments to Citations keeps the chosen section in view while the PDF preview loads.
- Small Canvas cards show complete lines of a long title. Hover over the heading, title or publication name to read the full text.
- Narrow graphs make more room for paper labels. Returning from Canvas to Graph brings the selected paper into view if it belongs to the graph.
- The Citations section has a clearer heading for references missing from your library. Hiding citation lines also hides their colour key. Both counts remain available.
- In read-only groups, Link in This View changes only the saved view. The topic menu disables New Subcollection from These Items.
- Canvas connections bend around cards that are too close for the label. On a restored Desk, a label can move to the side when another card covers it. Tab reaches connections with or without a label. Deleting the focused canvas leaves the Canvases list reachable by keyboard. A paper and its pinned pages count as one item in the tab’s sidebar.
- A save warning leaves the Canvas tools accessible. Closing a tab during a save or while it restores a selection no longer causes an error.

## 0.11.0 - 2026-12-31

- A PDF button beside the Citation Graph button shows or hides the PDF of the selected paper in the library.
- Zotero’s item pane stays on the paper whose PDF is open. When you clear the selection in the graph or in the list, the PDF and the item pane stay where they are until you select another paper. A canvas card of a paper that the list does not hold moves both.
- A paper without a PDF on this computer takes the place of the last PDF. The pane is headed with its title and says why there is nothing to read.
- Graph moves to a paper that you select in Zotero’s list when it does not show it, as Timeline already did.
- A citation lookup reports in the status bar of the graph: its progress, what it found and, under Details, what is left. Zotero’s progress window appears only without a graph in front, and keeps its size. A failed lookup is one line and no longer a dialog. The panel offers the lookup in its status line.
- A graph or a canvas that is open in the panel and in a tab, or in two windows, no longer reports that another window saved. The page in front edits, and the others show the change. A graph tab that Zotero had restored in the background caused that message without any edit.
- A lookup no longer says that papers are in neither catalogue when a service did not answer for them.
- The panel groups its papers by the collection whose list it shows, also when it is opened while Zotero is still changing the collection.

## 0.10.2 - 2026-12-30

- Zoom to Fit in a Timeline tab shows every lane, as long as the labels stay readable at that size. A much longer Timeline still starts at the top at full size.
- Beside an open PDF, the status line of a selected paper gets a row of its own under the zoom controls. A narrow graph leaves out the overall citation count there, so the line seldom needs a second row.
- In the sidebar graph, a long first word of a title ends in an ellipsis and is no longer cut in two.

## 0.10.1 - 2026-12-30

- In the panel’s Timeline, every arrow ends on a straight piece along its row, with a larger head whose tip stays clear of the paper. Each year keeps a strip free for these lines before its papers, and its heading stands over them.
- The lines that arrive at a selected paper and the lines that leave it have a lane each. Orange and blue no longer lie on each other, also with several papers selected.

## 0.10.0 - 2026-12-30

- Citation Graph opens inside Zotero’s library. The toolbar button shows a panel beside or below your item list, which follows the list’s collection, search and selection. Its two tabs are Citation Graph, with Graph and Timeline, and Canvas.
- The Desk is now called Canvas, and a library can have several. Canvases are listed below the collection tree. A canvas keeps its cards while you browse, takes papers from any collection of the library and opens in a tab of its own beside a graph tab. Desks from earlier versions appear as canvases named after their collection, with everything in place. Their original files are not changed.
- With the PDF open beside the library list, it follows the paper you select. It waits until the selection rests, so holding an arrow key loads one PDF and marks none of the papers on the way as read. Double-click still opens a closed reader.
- A paper without a PDF on this computer leaves the last PDF in place and says why, in the library and beside a graph. Keep This PDF in the PDF header holds a document while you select other papers. The pane remembers the page of each PDF until you quit Zotero.
- Timeline in the panel keeps Zotero’s row height and text size and scrolls sideways through the years. A low panel packs each year into the rows that fit, and a very full year shows its number of papers with a list. The lines of a selected paper run between the rows, so they don’t cross a label.
- Graph, Timeline and Canvas are drawn on Zotero’s plain background with its toolbar, sidebar, search field and focus colours, in the library and in full tabs. The tinted gradients are gone. Switching between light and dark repaints open views in place.
- The headers use Zotero’s own icons and tab style, and the dividers are one thin rule as beside Zotero’s item details.
- Reading a PDF no longer rebuilds the open graphs when Zotero stores that it was read.

## 0.9.2 - 2026-12-30

- Graph tabs come back after you quit and restart Zotero.
- The PDF beside a graph stays open when you clear the selection or select several papers. A comment typed just before you close the tab is saved.
- Scanned PDFs show their pages on Desk cards.
- The Citations section no longer stays empty when you return to a paper. Adding a suggested work that your library already holds files it in the collection instead of importing a second copy.
- Highlighting in a PDF no longer rebuilds the open graphs. A long citation lookup keeps its results when you cancel it or quit. Papers that no catalogue knows are asked for again after a month, or sooner once you correct their title, DOI or year.
- Large Desks open and undo faster. Delete pressed in the sidebar no longer removes the selected card, and a second window no longer blocks saving.
- The Items list is a single tab stop, suggested works open with Enter, and every button shows its focus ring. A graph tab follows a renamed collection and closes when its collection is deleted.
- The Layout button has its icon again. With more than ten topics, the rest are grouped as Other Topics.
- The [0.9.2 review](docs/REVIEW-0.9.2.md) lists every finding, its test and what is left open.

## 0.9.1 - 2026-12-29

- Paper labels stay on the same side of each dot as you pan and zoom in Constellation. When a label needs to move, its text and icon slide together. With reduced motion enabled, the move is immediate.
- The selected paper’s title stays visible during zoom. In smaller graphs, labels fade back in as papers return to view.
- Fading labels in large graphs no longer block clicks on the papers underneath.

## 0.9.0 - 2026-12-29

- Collections open directly, including those with more than 100 papers. Choose Display → Overview and Filters to open a smaller set in a new tab.
- Landmarks takes effect automatically when Constellation gets crowded. Zoom in to see more paper labels and arrows. Papers keep their positions, including any you moved by hand.
- Labels and links fade in and out as you explore a Constellation, even in small graphs. The fades respect your system’s reduced motion setting.
- Above 2,500 papers, or when a collection has too many relations, the plugin loads shorter records and finds PDFs as you need them.
- [Very large collections](docs/LARGE-COLLECTIONS.md) open with up to 10,000 papers. Overview and Filters searches the entire collection.
- Desk now opens directly on a canvas that saves automatically for each collection. Resize papers, turn and pin pages, add formatted notes and images, and draw connections.
- Existing Desks keep their papers, notes, groups and links. New Desks start empty. Drag a paper from Items or select one and choose Add Paper.

## 0.8.0 - 2026-12-29

- Look for the new Paper trail icon in Zotero’s plugin list, toolbar and graph tabs.
- Zoom to Fit includes every card on a large Desk. Dragging a card updates the lines attached to it.
- Graph and Desk share topic names. Opening a paper in a large library reuses recent citation results, and paging through a filtered list carries less data.
- Changing tabs or selecting a different paper cancels an unfinished citation jump. Closing a tab stops unnecessary work on its attachments.
- Protect unsaved Desk edits when a saved zoom setting is damaged. Keep the last saved citations if a lookup cannot write to disk.
- Split the code for citation lookups, saved views, the PDF reader and page controls into smaller modules. Added upgrade and failure tests.

## 0.7.0 - 2026-12-29

- Double-click a paper or a PDF attachment to read and annotate it beside the library list. Turn this off in Settings → Citation Graph. Zotero keeps your choice of an external PDF app or a separate reader window.
- Choose PDF in Graph, Timeline or Desk to follow the selected paper. The item pane and section buttons stay on the right.
- Open in Tab takes you to the current page in Zotero’s regular reader. Highlights, notes and comments follow the paper across views.
- In narrow windows, the PDF fits below the list. In dark mode, the library search toolbar keeps its background when the window loses focus.
- Fixed the section buttons in graph tabs so they open the selected paper’s details even when the sidebar is collapsed.

## 0.6.0 - 2026-12-27

- Reused Zotero’s item type icons in graph labels, Timeline, Desk captions, linked notes, sidebar previews and the large collection overview.
- Added compact citation graphs to the paper and collection sidebars. Click a neighbour to follow it or choose **Open full graph** to see all direct links for a paper or the entire collection.
- Desk notes have a new look, six colours, three text sizes and a formatting toolbar. Double-click to edit a note.
- Choose **Add Zotero Note to Desk…** on a paper to show a linked preview of an attached note. The preview follows edits in Zotero.
- Removed the coloured strip from Desk previews. Use **Card Details** to choose what appears below each paper. The Desk remembers these settings separately from the Items list.
- The Items list now puts the title above the author and year. Use **Item List Display** next to the sort menu to change the order or hide fields.
- Removed the plugin’s reading status controls, preferences, colour mode and CSV column. Existing Zotero tags are unchanged. Saved views that used these colours reopen grouped by collection.
- The Citations pane groups papers under **References** and **Cited by**. Sort by date, author or title. The totals, source and lookup date appear below a divider in the same layout as Zotero’s Info fields.
- Missing references have item icons and a **+** menu. Save them to the library or a specific collection, including nested collections.
- Right-click a paper in the library lists and choose **Open in New Tab** to keep the current selection.
- Long citation lists open in batches of 150 papers. Switching between Graph, Timeline and Desk keeps the selected paper visible in the Items list.
- Fixed lost line breaks in notes saved from a background tab and missing citation data when a lookup finishes during an import.

## 0.5.0 - 2026-12-27

- Start with an overview when opening more than 100 papers. Filter by collection, decade, year and item type, or search for individual papers.
- Open up to 500 matches or checked papers across pages in a separate tab. Use Show All to return to the original Graph, Timeline or Desk when the full set fits the rendering limits.
- Reuse the current results when paging. Refresh the counts when the library changes and preserve the last camera position when leaving a view.

## 0.4.1 - 2026-12-27

- Dismiss the first citation lookup prompt with **Continue Without Lookup** or Escape. Graph and Timeline remember your choice for that collection, and you can still look up citations later from the toolbar.
- Keep the prompt and buttons accessible in short or narrow windows.

## 0.4.0 - 2026-12-27

- Follow references and citing papers from Graph, Timeline and Desk. Use Go To for Zotero notes, linked Desk notes and collection paths. Return with Back or the arrow in the library toolbar.
- Keep the last edit when closing a tab. Recover a previous save, retry failed writes and keep separate copies if two windows edit the same Desk.
- Start using large graphs while they settle. Choose a smaller set when a library or its relationships are too large to draw safely.
- Keep citation matches consistent across collections and the library. Ignore stale evidence after a paper's identity changes and preserve useful results if a catalogue throttles a lookup.
- Set reading status for several papers at once. A failed change rolls back the batch. CSV export labels now say which papers and links are included.
- Verify each release against its published update checksum.

## 0.3.0 - 2026-12-26

- Choose Research Neighborhoods, Bundled Citation Wheel or Citation Pathways from the new Layout menu in Graph. Return to Constellation to recover your own paper positions.
- Pick a focal paper for Citation Pathways and change it from a paper’s context menu.
- Refresh the toolbar, sidebar and graph in light and dark mode. The timeline has tinted group bands, and the desk has a dotted whiteboard surface with raised pages and notes.
- Update visible papers when a reading status changes while grouping by status.

## 0.2.2 - 2026-12-26

- Support Zotero 11 library tabs and windows, including toolbar buttons, item selection and PDF opening.
- Update window and script-loading APIs for Zotero 11 while retaining compatibility with Zotero 10.
- Rewrite the README for clarity.

## 0.2.1 - 2026-12-21

- Improved code readability and structure across the plugin and its views without intentionally changing features.
- Updated architecture and code conventions for contributors.

## 0.2.0 - 2026-12-20

The view was rebuilt to look and behave like a part of Zotero, and gained a third view, the desk. The changes follow two rounds of a simulated usability study with six personas (first-time user, large-library user, systematic reviewer, humanities scholar, spatial thinker, keyboard and small-screen user); see docs/USER-STUDY.md.

Release review: hardened cache and desk writes against overlapping operations, retained failed lookups for retry, corrected stale graph and search updates, and fixed selection and tab-opening races. Zotero Related links no longer appear as citations in the item pane. Added regression tests and an upper Zotero version limit to the update feed.

Looks like Zotero

- The tab shows **Zotero's own item pane** beside the canvas. It opens on *Citations* and lets you edit the selected paper. Use the usual button on the right to show or hide it.
- One toolbar in Zotero's style (Graph · Timeline · Desk), native menus, a sidebar, a status line. The headline, the legend rows, the hint box, the help panel and the footer paragraph are gone.
- The *Citations* section of the item pane is drawn into the pane with the rows and item icons of Zotero's *Related* section instead of an embedded page.
- A button in the toolbar above the item list; the tab is named after the collection and has its own icon.
- Colours, type and density follow Zotero's style tokens, in light and dark.

Understanding a collection

- The sidebar lists papers by citation count within the collection. Sort by total citations, year, author or title, and filter the list to see how many papers match.
- **Relations** as layers: citations, shared authors, shared references (bibliographic coupling), Zotero's *Related*, links drawn by hand (in any view).
- **Topics**: clusters from those relations, named by the terms that set them apart; colour or arrange by them, or turn one into a subcollection.
- **Often Cited, Not Here**: works that several papers cite and the collection lacks, with their titles, to add with one command. The *Citations* section lists, on request, the references of an item that are not in the library.
- Coverage is said, not implied: a paper the catalogues do not know is a hollow dot and marked in the list; the status line counts what was not looked up, what was not found and for how many papers a reference list is known.
- Status in the user's words: *to read, reading, read* by default, any word the items already carry is offered too; set from the status line or the menu, shown in the list and on the desk, a colour and a filter (*Colour: Status*).
- Labels show *Author Year* at a fixed size. The most cited papers keep their labels as you zoom out. The status line explains the selected paper's orange links to references and blue links to citing papers.
- Timeline: laid out for the width of the window; runs of years without a paper are left out and marked.
- A collection without citation data says so in plain words and offers the lookup; the lookup reports what was not found.

The desk

- Every paper a card with a page of its PDF, rendered locally by the PDF engine that ships with Zotero and cached; pages can be turned on the card; a paper without a PDF gets a first page set from its metadata.
- Cards are moved freely, linked by hand (pencil lines with labels, on top of the sheets), grouped in named frames, annotated with notes; *Arrange* by subcollection, topic, year or line of descent. Arranging puts an arrangement made by hand aside instead of destroying it; notes and own groups step aside; undo.
- The relations the data knows are drawn for the selected papers over the arrangement.

Kept and connected

- The view, the options, the positions in the graph and everything on the desk are kept per collection; open tabs come back after a restart; the views follow changes of the library.
- Export of the view as an image and of the papers and links as CSV.
- Keyboard: Cmd/Ctrl+F, arrow keys from paper to paper (Shift adds), Enter, Escape, + − 0, 1 2 3 for the views, M for the menu of the selection, L to link two papers; on the desk Alt+arrows move sheets, Page Up/Down turn pages, N and G add a note and a group.
- In a narrow window the sidebar and the item pane step aside by themselves.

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

## 0.1.0 - 2026-09-12

- Citation graph of a collection, a subcollection, a whole library or a selection of items in a Zotero tab: force layout and year × group timeline, colour by subcollection, size by in-graph or global citations, status-tag rings, search, detail panel with abstract and notes.
- "Citations" section in the item pane: the selected paper with the library items it cites and the items citing it; click to navigate.
- Fetching from inside Zotero (Tools menu, collection and item context menus, section and page buttons): OpenAlex (batched DOI lookup + title search) and Semantic Scholar (batch endpoint), cached in the data directory.
- Developer self-test (`citationgraph.selfTest` pref) and `status.json` in the cache directory.
- Settings pane: Semantic Scholar on/off and API key, OpenAlex polite-pool e-mail, status tag prefix and values, related-item edges, section height, clear cache.
