# Using Citation Graph

[Installation](../README.md#install) · [Screenshots and shortcuts](SCREENSHOTS.md) · [Citation sources](#citation-sources) · [PDF reader](PDF-READER.md) · [Canvases](CANVAS.md) · [Privacy](#privacy) · [Canvas recovery](#recover-a-canvas)

## Work in the library

Click the Citation Graph button in Zotero’s toolbar, beside New Note. A panel opens next to your item list. Zotero’s list stays in charge: its collection, search, tags and sort decide which papers the panel shows, and selecting a paper in either place selects it in the other.

The panel has two tabs.

| Tab | What it shows |
| --- | --- |
| Citation Graph | The papers of the current list as a Graph or a Timeline. Colour, Relations and Layout are in its toolbar. |
| Canvas | One [canvas](CANVAS.md) of this library. It stays as it is while you browse other collections. |

The two icons in the panel header place it beside the list or below it. Drag a divider to resize, or focus it and use the arrow keys. In a narrow window the panel moves below the list by itself. The icon beside × opens what the tab shows in a Zotero tab of its own, with the same papers, selection and settings. Click × or the toolbar button again to close the panel.

Click the PDF button beside it, or double-click a paper, to read its PDF between the list and Zotero’s item details. [The PDF then follows the paper you select](#read-and-annotate-a-pdf).

Open a collection in Graph or Timeline and the plugin checks local PDFs for citations. Saved links appear immediately. Choose Look Up Online if you also want catalogue links and citation counts. The status bar shows progress and Details lists papers the plugin could not read.

A graph or a canvas can be open in the panel and in a tab at once, also in two windows. The one in front edits. The others show the change when you return to them.

## Start with a collection

To open a graph in a tab directly, right-click a Zotero collection and choose Show Citation Graph. To compare a few papers instead, select them, right-click and choose Show Citation Graph of Selected Items.

A collection starts with [local reading](#citation-sources). For a hand-picked selection or a whole library, choose Read PDFs when you’re ready. [What does a lookup send?](#privacy)

The collection opens directly. [Very large collections](LARGE-COLLECTIONS.md#when-a-collection-exceeds-10000-papers) start with up to 10,000 papers. To search the entire collection, choose Display → Overview and Filters.

Narrow the list by collection, year or item type and choose Open Matches. You can also check papers across pages and choose Open Selection. Both commands open up to 500 papers in a new tab. [See the filters in Zotero](SCREENSHOTS.md#large-collections).

## Read the graph

An arrow from A to B means B cites A. By default, larger dots represent papers cited more often by the papers in this tab. A dashed citation arrow means the PDF is the only source for that link.

Start in Constellation and drag papers into place. The Layout menu also offers Research Neighborhoods, Bundled Citation Wheel and Citation Pathways. [Compare the four layouts](SCREENSHOTS.md#graph-layouts).

When Constellation gets crowded, [Landmarks](GRAPH-DENSITY.md) shows some papers as small dots. Zoom in near a dot to reveal more detail, or click the paper in the Items list. Selecting a paper highlights its connections, including lines that continue beyond the window.

Choose Timeline to see the same papers by publication year. Select a paper to highlight its references in orange and the papers citing it in blue.

In the library pane, Timeline keeps Zotero’s row height and text size and scrolls sideways through the years. Use the scrollbar, the trackpad or the mouse wheel. Home and End show the first and the last year. Page Up and Page Down move by one pane. The arrow keys move from paper to paper. A tall pane shows one lane per group. A lower pane fills each year from top to bottom and keeps the group colours. A year with more papers than fit across the pane shows their number instead. Click the number, or move to it with the arrow keys and press Enter, to list its papers. When you select a paper in Zotero’s list, Timeline brings it into view. The lines of a selected paper run between the rows and reach each paper along a free strip before its year, so they don’t cross a label. References arrive in orange and the papers citing it leave in blue. Each colour has a lane of its own, and every arrow ends on a straight piece before its paper. Open in Tab shows Timeline with pan and zoom. Zoom to Fit there shows every lane, as long as the labels stay readable at that size.

Press Cmd+F on Mac or Ctrl+F on Windows and Linux to filter papers by title, author, year, publication, DOI or tag. Use Relations to show shared authors, shared references or links you’ve drawn yourself. In Graph or Timeline, select two papers and press L to link them. Select the same pair and choose Unlink Papers to remove the link. These links do not count as citations.

## Follow a paper

In the Zotero library, right-click a paper, its PDF or a child note and choose Show in Citation Graph. For a quick look, open the [sidebar graph](SCREENSHOTS.md#sidebar-graphs). References appear on the left and papers that cite the selected work on the right. Click a neighbour to follow it or choose Open full graph.

In Graph, Timeline or on a canvas, select a paper and open Go To at the bottom left for references, citing papers, notes and collections. If you leave the graph, click the back arrow above Zotero’s item list to return.

The Citations pane lists matches across your library. The provider total also includes papers outside it. To keep your place, right-click a listed paper and choose Open in New Tab. To add a missing reference, click Show all under “Not in your library”, then use the + beside its title to choose a destination.

## Read and annotate a PDF

In a graph tab or a canvas tab, choose PDF and select a paper with a local PDF. The PDF and the item pane stay on that paper until you select another one. In a [large collection](LARGE-COLLECTIONS.md#when-only-citations-are-loaded), Zotero finds the PDF when you select the paper.

In the library, click the PDF button in the toolbar, or double-click a paper or a particular PDF attachment. The PDF opens beside the list and then follows the paper you select in the list, in the graph or on a canvas. Zotero’s item pane shows the paper whose PDF is open. When you clear the selection, both stay on that paper until you select another one. A paper without a PDF on this computer takes the place of the last PDF, and the pane says why there is nothing to read. Click the pin in the PDF header to keep one document while you select other papers. The item pane then follows your selection.

Highlights and comments are shared with Zotero’s regular reader. The new-tab icon continues at the same page in a Zotero reader tab. Click × to close the panel. To change the double-click behavior or try the sample library, see the [reader guide](PDF-READER.md).

## Arrange a canvas

A canvas is a board for papers, single pages, notes and images. Each library can have several, and each has a name. Find them under Canvases below the collection tree, or in the Canvas tab of the panel.

Click + beside Canvases, or New Canvas in an empty Canvas tab, and give the canvas a name. Drag papers onto it from Zotero’s list, from any collection of the library. You can also select papers and choose Add Paper, or right-click them and choose Add to Canvas. Changing the collection never removes a card.

Drag a corner to resize a card. You can turn pages on each paper and pin a passage to keep it in sight. Drag a round handle between cards to connect them. Press N to write a note, or select a paper and choose Go To → Add Linked Note. To show a note already attached in Zotero, choose Go To → Add Zotero Note to Canvas. Removing a card leaves the paper and the note in your library.

A canvas saves automatically. The name in its toolbar opens a menu with the other canvases of the library and with New Canvas, Rename Canvas and Delete Canvas. [See how to compare passages, add images and format notes](CANVAS.md).

## Export

The PNG shows the current view. The CSV exports include the papers or links loaded for the whole tab, including papers hidden by a filter and links hidden at the current zoom. [Large collections](LARGE-COLLECTIONS.md#when-only-citations-are-loaded) may have fewer bibliographic fields and relation types available.

## Citation sources

By default, the graph uses local PDFs and any catalogue results already on this computer. Opening a collection never starts an online lookup. In Settings → Citation Graph you can show links from both sources, PDFs only or online catalogues only. Switching sources keeps your saved results.

### Read PDFs

Reading starts once the collection is visible in Graph or Timeline. You can move through the collection tree without starting a scan for every folder. Leaving a graph pauses its automatic read. Returning to it reuses completed work. Background tabs and Canvas leave PDFs alone.

To read on demand, turn off Read PDFs automatically when I open a collection in Citation Graph in Settings → Citation Graph. Choose Read PDFs in the graph or right-click a collection and choose Read Citations from PDFs. To read just a few papers, select them in Zotero, right-click and choose Read Citations from Selected PDFs. You can also read one paper in its Citations section.

The plugin looks for references to papers anywhere in the same library. Only links between papers in the current view appear in the graph. The count inside your library combines the enabled sources and counts each link once. Reading PDFs leaves the catalogues’ published counts alone.

Open a paper’s Citations section in the right pane to check a match. Focus the PDF disclosure and press Enter or Space to see the passage. Certain and likely matches appear as links. Possible matches stay in the details for review. A missing attachment, a scan without text or an incomplete read each have their own message. A scan needs searchable text before the plugin can read it.

Use Stop in the graph or Tools → Citation Graph → Stop Reading PDFs. The current attachment can finish. Choose Read PDFs again to resume. When you add a paper, repeat the read to check earlier PDFs for the new paper. Use Rebuild Links from PDFs to discard the saved matches for the current scope and read again.

### Look Up Online

If a paper is missing a PDF or a scan has no searchable text, choose Look Up Online to check for additional links. You can do this from the graph or from Details after automatic reading finishes. A match from both sources counts once. The Citations section keeps the PDF passage alongside the catalogue evidence.

Citation Graph matches reference lists from [OpenAlex](https://openalex.org) and [Semantic Scholar](https://www.semanticscholar.org) to items in your library. Coverage varies, especially for books and older papers. If a service limits requests, retry later. The plugin keeps the results it already has.

In Settings → Citation Graph, you can turn off Semantic Scholar or add optional API keys for [OpenAlex](https://openalex.org/settings/api) and [Semantic Scholar](https://www.semanticscholar.org/product/api).

## Privacy

A lookup started in a graph tab covers papers loaded in that tab, including papers hidden by the current filter or zoom. A lookup started from a collection or library menu in Zotero covers the whole collection or library. To limit a lookup, select the papers in Zotero and choose Look Up Citations Online.

Lookups can send titles and DOIs to OpenAlex and, by default, Semantic Scholar. Showing missing references sends uncached work IDs to OpenAlex. Adding a paper may fetch its full author list. Optional email addresses and API keys go only to the service you entered them for.

Read PDFs makes no network requests. Matches, excerpts and any extra text needed for long, unindexed or rebuilt PDFs stay on this computer. Zotero does not sync them. To remove them along with saved catalogue results and page thumbnails, choose Settings → Citation Graph → Delete Stored Citation Data. Your PDFs, annotations and canvases are kept.

Citation Graph renders PDFs locally and never uploads them. Zotero manages PDF annotations and syncs them according to your library settings. The plugin stores citation data, saved views and canvases in the `citation-graph` folder inside your Zotero data directory. Canvases stay on this computer. Zotero does not sync them, and they take none of your Zotero storage. Notes on a canvas and copies of images you add are saved locally. A linked Zotero note stays in your library and the canvas saves a reference to it.

## Recover a canvas

If a save fails, choose Retry or Save a Copy before quitting Zotero. If you already closed the tab, reopen it in the same session to recover the pending edit.

To restore a file, quit Zotero and back up `citation-graph/boards` first. Each canvas is one `.json` file there. The `.json.bak` file beside it holds the previous good save. Should the file change while a page edits it, that page’s edits are saved separately in a `.conflict-*.json` file, and a canvas you deleted is kept as a `.deleted-*.json` file. Copy the version you want over the matching `.json` file, keep its original name and restart Zotero.

Graph positions and the Desks of versions before 0.10 are in `citation-graph/desks`. A Desk from an earlier version appears in the list of canvases under the name of its collection. Its original file stays as it was, so an earlier version still opens it.

## License

Citation Graph uses the [MIT license](../LICENSE). D3 is © Mike Bostock and distributed under the [ISC license](../content/lib/LICENSE-d3.txt).
