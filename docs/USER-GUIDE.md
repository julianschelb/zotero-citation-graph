# Using Citation Graph

[Installation](../README.md#install) · [Screenshots and shortcuts](SCREENSHOTS.md) · [Citation sources](#citation-sources) · [PDF reader](PDF-READER.md) · [Canvases](CANVAS.md) · [Privacy](#privacy) · [Canvas recovery](#recover-a-canvas)

## Work in the library

Click Citation Graph beside New Note in Zotero’s toolbar. The graph follows the collection, search and tags in Zotero’s item list. Select a paper in either place to select it in both. If the panel is empty, choose a collection with papers, clear the search or add an item to Zotero.

The panel has two tabs.

| Tab | What it shows |
| --- | --- |
| Citation Graph | The papers of the current list as a Graph or a Timeline. Colour, Relations and Layout are in its toolbar. |
| Canvas | One [canvas](CANVAS.md) of this library. It stays as it is while you browse other collections. |

The two icons in the panel header place it beside the list or below it. Drag a divider to resize, or focus it and use the arrow keys. In a narrow window the panel moves below the list by itself. The icon beside × opens what the tab shows in a Zotero tab of its own, with the same papers, selection and settings. Click × or the toolbar button again to close the panel.

Click PDF beside Citation Graph, or double-click a paper, to [read its PDF](#read-and-annotate-a-pdf). Each toolbar button stays highlighted while its pane is open. Use Tab to move between controls. Look for a blue outline on buttons and a blue line on dividers. Hover over an icon to see its action or a shortened title to read it in full.

Open a collection in Graph or Timeline and the plugin extracts references from local PDFs. Saved links appear immediately. Choose Look Up References Online if you also want catalogue links and citation counts. The status bar shows progress and Details lists papers the plugin could not read.

While a lookup runs, the status line shows progress and a Cancel button. Cancelling keeps the batches already saved. If a service is unavailable or you reach a request limit, choose Details. Dismiss the message and choose Look Up References Online later to retry the unfinished papers.

You can open the same graph or canvas in the panel, in a tab and in a second window. Edit in the window you’re using. The others pick up the saved changes when you return. Each tab keeps its own selected papers.

## Start with a collection

To open a graph in a tab directly, right-click a Zotero collection and choose Show Citation Graph. The collection menu’s Look Up References Online command uses that same collection, including on Zotero 8 and 9. To compare a few papers instead, select them, right-click and choose Show Citation Graph of Selected Items.

Collections start [local extraction](#extract-references) automatically. For a selection or an entire library, choose Extract References when you’re ready. [What does a lookup send?](#privacy)

The collection opens directly. [Very large collections](LARGE-COLLECTIONS.md#when-a-collection-exceeds-10000-papers) start with up to 10,000 papers. To search the entire collection, choose Display → Overview and Filters.

Narrow the list by collection, year or item type and choose Open Matches. You can also check papers across pages and choose Open Selection. Both commands open up to 500 papers in a new tab. [See the filters in Zotero](SCREENSHOTS.md#large-collections).

## Read the graph

An arrow from A to B means B cites A. By default, larger dots represent papers cited more often by the papers in this tab. A dashed citation arrow means the PDF is the only source for that link.

Start in Constellation and drag papers into place. In a narrow panel the dots shrink and some labels disappear to make room for the selected paper. Zoom in to see more labels. If the selected paper’s title would cover a neighbour, it stays hidden through refreshes until there is room. The Layout menu also offers Research Neighborhoods, Bundled Citation Wheel and Citation Pathways. In Pathways, dots shrink as you zoom out so that neighbouring papers stay separate in each column. [Compare the four layouts](SCREENSHOTS.md#graph-layouts).

When Constellation gets crowded, [Landmarks](GRAPH-DENSITY.md) shows some papers as small dots. Zoom in near a dot to reveal more detail, or click the paper in the Items list. Selecting a paper highlights its connections, including lines that continue beyond the window.

Choose Timeline to see the same papers by publication year. Select a paper to highlight its references in orange and the papers citing it in blue.

In the library pane, Timeline keeps Zotero’s row height and text size and scrolls sideways through the years. Use the scrollbar, the trackpad or the mouse wheel. Home and End show the first and the last year. Page Up and Page Down move by one pane. The arrow keys move from paper to paper. A tall pane shows one lane per group. A lower pane fills each year from top to bottom and keeps the group colours. A year with more papers than fit across the pane shows their number instead. Click the number, or move to it with the arrow keys and press Enter, to list its papers. When you select a paper in Zotero’s list, Timeline brings it into view. The lines of a selected paper run between the rows and reach each paper along a free strip before its year, so they don’t cross a label. References arrive in orange and the papers citing it leave in blue. Each colour has a lane of its own, and every arrow ends on a straight piece before its paper. Open in Tab shows Timeline with pan and zoom. Zoom to Fit there shows every lane, as long as the labels stay readable at that size.

Press Cmd+F on Mac or Ctrl+F on Windows and Linux to filter papers by title, author, year, publication, DOI or tag. Use Relations to show shared authors, shared references or your own links. If you hide Citations in a graph tab, the orange and blue markers disappear from the status line. The reference and citation counts still open their lists.

In Graph or Timeline, select two papers and press L to link them. Select the pair again and choose Unlink Papers to remove the link. These links belong to the saved view and leave Zotero’s records and citation counts unchanged. In a read-only group, the commands are Link in This View and Unlink in This View. You can browse topics there, but creating a subcollection requires permission to edit the library.

## Follow a paper

In the Zotero library, right-click a paper, its PDF or a child note and choose Show in Citation Graph. For a quick look, open the [sidebar graph](SCREENSHOTS.md#sidebar-graphs). References appear on the left and papers that cite the selected work on the right. Click a neighbour to follow it or choose Open full graph.

In Graph, Timeline or on a canvas, select a paper and open Go To at the bottom left for references, citing papers, notes and collections. If you leave the graph, click the back arrow above Zotero’s item list to return.

The Citations pane lists matches across your library. The catalogue total also includes papers outside it. To keep your place, right-click a paper and choose Open in New Tab. To add a missing reference, click Show all under “References not in your library”, then use the + beside its title to choose a destination. The blue links in the status line and the sidebar use a lighter shade in dark mode.

## Read and annotate a PDF

In a graph or canvas tab, choose PDF and select a paper. In the library, click PDF or double-click a paper or a particular PDF attachment. In a [large collection](LARGE-COLLECTIONS.md#when-only-citations-are-loaded), Zotero finds the PDF when you select the paper.

The PDF and Zotero’s item pane follow the paper you select. If the file is unavailable, the reader shows the selected paper’s title and explains why it can’t open the PDF. In a graph tab you can switch from Attachments to Citations while the preview loads. The pane keeps the section you chose in view.

- Clear the selection to keep both panes on the last paper.
- Select several papers to see the selection count while the PDF stays open.
- Click the pin in the PDF header (Keep This PDF) to compare one document with another paper’s details. Click it again to show the currently selected paper without having to select it twice.

Highlights and comments are shared with Zotero’s regular reader. The new-tab icon continues at the same page in a Zotero reader tab. Click × to close the panel. To change the double-click behavior or try the sample library, see the [reader guide](PDF-READER.md).

## Arrange a canvas

A canvas is a board for papers, single pages, notes and images. Each library can have several, and each has a name. Find them under Canvases below the collection tree, or in the Canvas tab of the panel.

Click + beside Canvases, or New Canvas in an empty Canvas tab, and give the canvas a name. Hover over a shortened name to see it in full. Use the arrow keys to move through the list and Enter to open a canvas. If you delete the focused canvas, focus moves to the first remaining canvas or the Canvases heading.

Drag papers onto a canvas from any collection in the library. You can also select papers and choose Add Paper, or right-click them and choose Add to Canvas. Changing the collection never removes a card.

Drag a corner to resize a card. If the author, title or publication name ends in an ellipsis, hover over that line to read it in full. Turn pages and pin a passage to keep it in sight. A paper and its pinned pages count as one item in the tab’s sidebar. When you switch from Canvas to Graph, the graph brings the selected paper into view if it belongs to the current list.

Drag a round handle between cards to connect them. When a label won’t fit between two cards, the line bends around them to show it. If another card covers the label, Canvas can place it on the right without moving the papers. Hover over an unlabelled line to see which cards it connects. To select a connection, press Tab until the line has focus, then press Enter or Space.

Press N to write a note, or select a paper and choose Go To → Add Linked Note. To show a note already attached in Zotero, choose Go To → Add Zotero Note to Canvas. Removing a card leaves the paper and the note in your library.

A canvas saves automatically. The name in its toolbar opens a menu with the other canvases of the library and with New Canvas, Rename Canvas and Delete Canvas. [See how to compare passages, add images and format notes](CANVAS.md).

## Export

The PNG shows the current view. The CSV exports include the papers or links loaded for the whole tab, including papers hidden by a filter and links hidden at the current zoom. [Large collections](LARGE-COLLECTIONS.md#when-only-citations-are-loaded) may have fewer bibliographic fields and relation types available.

## Citation sources

By default, the graph uses local PDFs and any catalogue results already on this computer. Opening a collection never starts an online lookup. In Settings → Citation Graph you can show links from both sources, PDFs only or online catalogues only. Switching sources keeps your saved results.

### Extract References

Extraction starts once the collection is visible in Graph or Timeline. You can move through the collection tree without starting a scan for every folder. Leaving a graph pauses automatic extraction. Returning to it reuses completed work. Background tabs and Canvas leave PDFs alone.

To start extraction yourself, go to Settings → Citation Graph and turn off Extract references automatically when I open a collection in Citation Graph.

- In a graph or a paper’s Citations section, choose Extract References.
- Right-click a collection and choose Extract References from PDFs.
- For a few papers, select them in Zotero, right-click and choose Extract References from Selected PDFs.

The plugin looks for references to papers anywhere in the same library. Only links between papers in the current view appear in the graph. The count inside your library combines the enabled sources and counts each link once. Local extraction leaves the catalogues’ published counts unchanged.

Open a paper’s Citations section and click the info button beside a citation to see which sources confirmed it. For PDFs you can also see whether the DOI or title matched. Press Escape to close the details. Possible matches have their own list. The plugin also flags missing attachments, scans without searchable text and incomplete extractions.

Use Stop in the graph or Tools → Citation Graph → Stop Extracting References. The plugin finishes the current attachment. Choose Extract References to resume or to check earlier PDFs for references to a newly added paper. Rebuild Links from PDFs discards saved matches for the current scope and starts over.

### Look Up References Online

If a paper is missing a PDF or a scan has no searchable text, choose Look Up References Online to check for additional links. You can do this from the graph or from Details after local extraction finishes. A match from both sources counts once. The info button lists both sources when they agree.

Citation Graph matches reference lists from [OpenAlex](https://openalex.org) and [Semantic Scholar](https://www.semanticscholar.org) to items in your library. Coverage varies, especially for books and older papers. If a service limits requests, retry later. The plugin keeps the results it already has.

In a narrow panel, Look Up References Online and its results have their own row above the zoom controls. Click Details to read a shortened message.

### Reference Extraction

Right-click papers or a collection and choose a [local extraction command](#extract-references) or [Look Up References Online](#look-up-references-online). Zotero opens a progress window with a row for each paper. The columns show the result for each enabled source. A checkmark means the source completed its work. Closing the window lets the task continue. Click the progress bar at the bottom of Zotero or choose Tools → Citation Graph → Reference Extraction to reopen it.

Both actions use the papers listed in the window, even if you change your selection in Zotero.

- Run Local Reference Extraction checks the PDFs again, including those whose local matches you previously replaced.
- Run Reference Extraction with APIs sends titles or DOIs to the enabled catalogues. It replaces a paper’s local matches when the lookup saves a usable reference list. Failed, incomplete or empty results leave that paper’s local matches intact. There is no confirmation prompt.

No references means the catalogue identified the paper but returned no usable reference list. No match means the lookup found no matching paper. Failed means the request did not complete successfully.

The graph’s Look Up References Online action adds catalogue results alongside local matches. It does not replace them. If you enable Semantic Scholar after a lookup with OpenAlex alone, the next lookup checks the skipped papers. Earlier versions saved skipped lookups and unsuccessful searches the same way. To recheck those older records, use Run Reference Extraction with APIs.

If a catalogue limits your requests, choose Details → Open Settings from the status line. You can also go to Settings → Citation Graph at any time. There you can turn off Semantic Scholar or enter optional API keys for [OpenAlex](https://openalex.org/settings/api) and [Semantic Scholar](https://www.semanticscholar.org/product/api).

Hover over Look Up References Online or use Tab to see what the lookup sends and where. Press Escape to close the hint or Enter to start. The hint updates as soon as you change the Semantic Scholar setting. Turning it on takes effect on your next lookup. When you use OpenAlex alone, the results describe only what OpenAlex found.

## Privacy

A lookup started in a graph tab covers papers loaded in that tab, including papers hidden by the current filter or zoom. A lookup started from a collection or library menu in Zotero covers the whole collection or library. To limit a lookup, select the papers in Zotero and choose Look Up References Online.

Lookups can send titles and DOIs to OpenAlex and, by default, Semantic Scholar. Showing missing references sends uncached work IDs to OpenAlex. Adding a paper may fetch its full author list. Optional email addresses and API keys go only to the service you entered them for.

Local extraction makes no network requests. Matches, excerpts and any extra text needed for long, unindexed or rebuilt PDFs stay on this computer. Zotero does not sync them.

Citation Graph renders PDFs locally and never uploads them. Zotero manages PDF annotations and syncs them according to your library settings. The plugin stores citation data, saved views and canvases in the `citation-graph` folder inside your Zotero data directory. Canvases stay on this computer. Zotero does not sync them, and they take none of your Zotero storage. Notes on a canvas and copies of images you add are saved locally. A linked Zotero note stays in your library and the canvas saves a reference to it.

Settings → Citation Graph shows how many items have stored catalogue data and where it is saved. Hover over the count to see the full path. Choose Delete Stored Citation Data to review what will be removed. The question appears below the count with Cancel selected. Press Escape to keep the data, or choose Delete Data to clear catalogue data, PDF matches, excerpts and page thumbnails. Your papers, PDFs, annotations and canvases stay in place. If deletion fails, check the remaining count and try again.

## Recover a canvas

If a save fails, a warning appears below the Canvas tools. You can still use Undo. Choose Retry or Save a Copy before quitting Zotero. If you already closed the tab, reopen it in the same session to recover the pending edit.

To restore a file, quit Zotero and back up `citation-graph/boards` first. Each canvas is one `.json` file there. The `.json.bak` file beside it holds the previous good save. Should the file change while a page edits it, that page’s edits are saved separately in a `.conflict-*.json` file, and a canvas you deleted is kept as a `.deleted-*.json` file. Copy the version you want over the matching `.json` file, keep its original name and restart Zotero.

Graph positions and the Desks of versions before 0.10 are in `citation-graph/desks`. After upgrading, look for your collection’s Desk under Canvases. If you go back to 0.9.2, you’ll see the original Desk. Reinstalling the newer version reopens the canvas with its newer edits.

## License

Citation Graph uses the [MIT license](../LICENSE). D3 is © Mike Bostock and distributed under the [ISC license](../content/lib/LICENSE-d3.txt).
