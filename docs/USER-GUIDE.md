# Using Citation Graph

[Installation](../README.md#install) · [Screenshots and shortcuts](SCREENSHOTS.md) · [PDF reader](PDF-READER.md) · [Privacy](#privacy) · [Desk recovery](#recover-a-desk)

## Start with a collection

Right-click a Zotero collection and choose Show Citation Graph. To compare a few papers instead, select them, right-click and choose Show Citation Graph of Selected Items.

Choose Look Up Citations to fetch reference lists, or press Escape to work with local data. You can run a lookup later from the toolbar. [What does a lookup send?](#privacy)

The collection opens directly. [Very large collections](LARGE-COLLECTIONS.md#when-a-collection-exceeds-10000-papers) start with up to 10,000 papers. To search the entire collection, choose Display → Overview and Filters.

Narrow the list by collection, year or item type and choose Open Matches. You can also check papers across pages and choose Open Selection. Both commands open up to 500 papers in a new tab. [See the filters in Zotero](SCREENSHOTS.md#large-collections).

## Read the graph

An arrow from A to B means B cites A. By default, larger dots represent papers cited more often by the papers in this tab. A hollow dot means citation data is missing.

Start in Constellation and drag papers into place. The Layout menu also offers Research Neighborhoods, Bundled Citation Wheel and Citation Pathways. [Compare the four layouts](SCREENSHOTS.md#graph-layouts).

When Constellation gets crowded, [Landmarks](GRAPH-DENSITY.md) shows some papers as small dots. Zoom in near a dot to reveal more detail, or click the paper in the Items list. Selecting a paper highlights its connections, including lines that continue beyond the window.

Choose Timeline to see the same papers by publication year. Select a paper to highlight its references in orange and the papers citing it in blue.

Press Cmd+F on Mac or Ctrl+F on Windows and Linux to filter papers by title, author, year, publication, DOI or tag. Use Relations to show shared authors, shared references or links you’ve drawn yourself. These links do not count as citations.

## Follow a paper

In the Zotero library, right-click a paper, its PDF or a child note and choose Show in Citation Graph. For a quick look, open the [sidebar graph](SCREENSHOTS.md#sidebar-graphs). References appear on the left and papers that cite the selected work on the right. Click a neighbour to follow it or choose Open full graph.

In Graph, Desk or Timeline, select a paper and open Go To at the bottom left for references, citing papers, notes and collections. If you leave the graph, click the back arrow above Zotero’s item list to return.

The Citations pane lists matches across your library. The provider total also includes papers outside it. To keep your place, right-click a listed paper and choose Open in New Tab. To add a missing reference, click Show all under “Not in your library”, then use the + beside its title to choose a destination.

## Read and annotate a PDF

Choose PDF in Graph, Timeline or Desk and select a paper with a local PDF. In a [large collection](LARGE-COLLECTIONS.md#when-only-citations-are-loaded), Zotero finds the PDF when you select the paper.

In the library, double-click a paper or a particular PDF attachment to open it beside the list. Click another row once to check its details without changing the open PDF. Double-click to switch papers.

Highlights and comments are shared with Zotero’s regular reader. Open in Tab continues at the same page. Click × to close the panel. To change the double-click behavior or try the sample library, see the [reader guide](PDF-READER.md).

## Arrange a Desk

Drag cards together and select a card to turn the pages of its PDF. Double-click to open the reader. A paper without a local PDF shows its bibliographic details. To draw a personal connection, select two papers and press L.

Select a paper and press N to write a Desk note. Double-click the text to format it. To show a child note, right-click its paper and choose Add Zotero Note to Desk. Removing the preview leaves the original in Zotero. [Compare both kinds of notes](SCREENSHOTS.md#notes-on-the-desk).

Use [Card Details](SCREENSHOTS.md#card-details) to choose what appears below a PDF. Change the [Items list](SCREENSHOTS.md#items) independently with the list icon beside the sort menu.

To compare specific passages, choose [Canvas](CANVAS.md) on the Desk. Pin pages from different papers, add images or notes and connect them with arrows. The board clears when you close or reload the tab.

## Export

The PNG shows the current view. The CSV exports include the papers or links loaded for the whole tab, including papers hidden by a filter and links hidden at the current zoom. [Large collections](LARGE-COLLECTIONS.md#when-only-citations-are-loaded) may have fewer bibliographic fields and relation types available.

## Citation sources

Citation Graph matches reference lists from [OpenAlex](https://openalex.org) and [Semantic Scholar](https://www.semanticscholar.org) to items in your library. Coverage varies, especially for books and older papers. If a service limits requests, retry later. The plugin keeps the results it already has.

In Settings → Citation Graph, you can turn off Semantic Scholar or add optional API keys for [OpenAlex](https://openalex.org/settings/api) and [Semantic Scholar](https://www.semanticscholar.org/product/api).

## Privacy

A lookup started in a graph tab covers papers loaded in that tab, including papers hidden by the current filter or zoom. A lookup started from a collection or library menu in Zotero covers the whole collection or library. To limit a lookup, select the papers in Zotero and choose Look Up Citations of Selected Items.

Lookups can send titles and DOIs to OpenAlex and, by default, Semantic Scholar. Showing missing references sends uncached work IDs to OpenAlex. Adding a paper may fetch its full author list. Optional email addresses and API keys go only to the service you entered them for.

Citation Graph renders PDFs locally and never uploads them. Zotero manages PDF annotations and syncs them according to your library settings. The plugin stores citation data, PDF thumbnails and saved Desks in the `citation-graph` folder inside your Zotero data directory.

## Recover a Desk

If a save fails, choose Retry or Save a Copy before quitting Zotero. If you already closed the tab, reopen it in the same session to recover the pending edit.

To restore a file, quit Zotero and back up `citation-graph/desks` first. The `.json.bak` file holds the previous good save. Conflicting edits from another window are saved separately in a `.conflict-*.json` file. Copy the version you want over the matching `.json` file, keep its original name and restart Zotero.

## License

Citation Graph uses the [MIT license](../LICENSE). D3 is © Mike Bostock and distributed under the [ISC license](../content/lib/LICENSE-d3.txt).
