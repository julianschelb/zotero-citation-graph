# Citation Graph for Zotero

Citation Graph shows which papers in your Zotero library cite each other. In the same tab, you can trace citations over time or read PDFs side by side with your notes.

[Download 0.7.0 for Zotero 8–11](https://github.com/julianschelb/zotero-citation-graph/releases/download/v0.7.0/citation-graph-0.7.0.xpi) · [Screenshots](docs/SCREENSHOTS.md) · [Changelog](CHANGELOG.md)

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-wheel-dark.png">
  <img src="docs/screenshot-wheel.png" alt="The citation wheel connects 32 papers across seven Zotero subcollections. Each colour represents a subcollection.">
</picture>

## Install

1. Download the `.xpi` file from the [latest release](https://github.com/julianschelb/zotero-citation-graph/releases/latest).
2. In Zotero, open Tools → Plugins. Click the gear, choose Install Plugin From File… and select the file.
3. Right-click a collection and choose Show Citation Graph. To start with just a few papers, select them, right-click and choose Show Citation Graph of Selected Items.

Choose Look Up Citations to fetch reference lists, or press Escape to browse locally. You can run the lookup later from the toolbar. [What does a lookup send?](#privacy)

## Read a PDF beside the list or graph

Double-click a paper in the library to read its PDF beside the list. Click another row once to check its details without losing your place. Double-click to switch papers. In Graph, Timeline or Desk, turn on PDF and select a paper.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-library-dark.png">
  <img src="docs/screenshot-library.png" alt="Zotero’s item list, the selected paper in the PDF reader and its Info pane on the right.">
</picture>

Highlights and comments are shared with Zotero’s regular reader. Choose Open in Tab to continue on the same page, or click × to close the PDF.

To keep opening PDFs in a tab by default, clear “Open PDFs beside the library list on double-click” in Settings → Citation Graph. If you already use an external PDF app or a separate reader window, Zotero keeps that preference. [Reader guide and screenshots](docs/PDF-READER.md)

## Graph

If you see A → B, B cites A. By default, the most cited papers in the collection have the largest dots. A hollow dot means citation data is missing.

The graph opens in Constellation, where you can drag papers into place. To see the wheel pictured above, choose Layout → Bundled Citation Wheel. Each coloured arc represents a subcollection, with papers arranged by year. [Compare all four layouts](docs/SCREENSHOTS.md#graph-layouts).

## Timeline

The timeline runs from left to right by publication year. Select a paper to highlight its references in orange and the papers that cite it in blue.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-timeline-selected-dark.png">
  <img src="docs/screenshot-timeline-selected.png" alt="Omelianchuk 2020 selected on the timeline, with three references and six citing papers listed in Zotero’s sidebar.">
</picture>

In this collection, six papers cite Omelianchuk et al. (2020). The sidebar lists matches across your Zotero library. The OpenAlex total of 514 citations also includes papers outside your library.

## Desk

Drag papers together to compare them. Select a card to turn the pages of its PDF, or double-click to open the reader. If a paper has no PDF, the card shows its bibliographic details.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-desk-selected-dark.png">
  <img src="docs/screenshot-desk-selected.png" alt="PDFs and notes grouped on the Desk. The selected paper, Bhagat 2013, has page controls and a citation link to Alvi 2021.">
</picture>

Select a paper and press N to write a note. Double-click the text to format it. To show an existing note, right-click its paper and choose Add Zotero Note to Desk. Removing the preview leaves the original in Zotero. [See both kinds of notes](docs/SCREENSHOTS.md#notes-on-the-desk).

Use [Card Details](docs/SCREENSHOTS.md#card-details) to choose what appears below a PDF. You can change the [Items list](docs/SCREENSHOTS.md#items) separately with the list icon beside the sort menu.

## Follow a paper

To find a paper on the graph, right-click the paper, its PDF or one of its notes in Zotero and choose Show in Citation Graph.

For a quick look, select the paper and open [Citation Graph in the sidebar](docs/SCREENSHOTS.md#sidebar-graphs). Its references appear on the left and papers that cite it on the right. Click a neighbour to follow it, or choose Open full graph to see every direct link in your library.

In any view, select a paper and open Go To at the bottom left to find its references, citing papers, notes and collections. If you leave the graph, click the back arrow above Zotero’s item list to return.

In the [Citations list](docs/SCREENSHOTS.md#follow-a-paper), right-click a paper and choose Open in New Tab to keep your place. To add a missing reference, click Show all under “Not in your library”, then use the + beside the title to choose a collection.

## Work with a large library

Collections with more than 100 papers open in an overview. In the example below, choosing the 2000s and the Neural Inference subcollection narrows 625 papers to 29.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/screenshot-overview-dark.png">
  <img src="docs/screenshot-overview.png" alt="The overview shows 29 matching papers and a bar for each publication year in the 2000s.">
</picture>

Choose Open Matches to see those 29 papers in a new tab. To make your own reading list, check papers across pages and choose Open Selection. Either way, you can open up to 500 papers at once. [More about filters and limits](docs/SCREENSHOTS.md#large-collections).

## Search and export

Press Cmd+F on Mac or Ctrl+F on Windows and Linux to filter papers by title, author, year, publication, DOI or tag. Use Relations to show shared authors, shared references or links you’ve added yourself.

An image export shows what’s on screen. The CSV files include all papers or links in the open collection or selection, even those hidden by a filter.

## Where the citations come from

Citation Graph matches reference lists from [OpenAlex](https://openalex.org) and [Semantic Scholar](https://www.semanticscholar.org) to items in your library. Coverage varies, especially for books and older papers. To add a missing link, select both papers on the Desk and press L.

In Settings → Citation Graph, you can turn off Semantic Scholar or add optional API keys for [OpenAlex](https://openalex.org/settings/api) and [Semantic Scholar](https://www.semanticscholar.org/product/api). If a service limits requests, run the lookup again later. The plugin keeps the results it already has.

## Privacy

A collection or library lookup includes every paper in it, even when the list is filtered. To limit a lookup, select the papers first and choose Look Up Citations of Selected Items.

Lookups can send both titles and DOIs to OpenAlex and, by default, Semantic Scholar. Showing missing references sends uncached work IDs to OpenAlex. Adding a paper may fetch its full author list. The plugin sends optional email addresses and API keys only to the service you entered them for.

Citation Graph renders PDFs locally and never uploads them. Zotero manages PDF annotations and syncs them according to your library settings. The plugin stores citation data, PDF thumbnails and saved Desks in the `citation-graph` folder inside your Zotero data directory.

## Recover a Desk

If a save fails, choose Retry or Save a Copy before quitting Zotero. If you already closed the tab, reopen it in the same session to recover the pending edit.

To restore a file, quit Zotero and back up `citation-graph/desks` first. The `.json.bak` file holds the previous good save. Conflicting edits from another window are saved separately in a `.conflict-*.json` file. Copy the version you want over the matching `.json` file, keep its original name and restart Zotero.

## Development

[Build and test the plugin](docs/DEVELOPMENT.md) · [Architecture](docs/ARCHITECTURE.md) · [Reader tests](docs/PDF-READER.md#tests)

## License

[MIT](LICENSE). D3 is © Mike Bostock and distributed under the [ISC license](content/lib/LICENSE-d3.txt).
