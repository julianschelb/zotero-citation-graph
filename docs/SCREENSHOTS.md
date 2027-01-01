# Citation Graph screenshots

[README](../README.md) · [Library panel](#library-panel) · [PDF reader](#pdf-reader) · [Sidebar](#sidebar-graphs) · [Items](#items) · [Graph layouts](#graph-layouts) · [Timeline and Canvas](#timeline-and-canvas) · [Large collections](#large-collections) · [Follow a paper](#follow-a-paper) · [Shortcuts](#keyboard-shortcuts)

Most screenshots and recordings use the [sample collection](../dev/sample-library.json) in Zotero 10 on macOS. [One command retakes the main views](DEVELOPMENT.md#retake-the-pictures). The Items list and Overview were captured with 0.6.0. Click any screenshot to open it at full size.

## Library panel

Click Citation Graph in Zotero’s toolbar. The panel opens beside your item list. Its Citation Graph tab shows the listed papers as a Graph or a Timeline. Its Canvas tab holds a [canvas](#canvas) of the library. The Citation Graph and PDF buttons stay highlighted while their panes are open.

| Light | Dark |
| --- | --- |
| [![Graph in the panel beside the item list, with the selected paper’s citations in the sidebar, in light mode](screenshot-library-graph.png)](screenshot-library-graph.png) | [![Graph in the panel beside the item list, with the selected paper’s citations in the sidebar, in dark mode](screenshot-library-graph-dark.png)](screenshot-library-graph-dark.png) |

The two icons in the panel header place it beside the list or below it. Below the list, a PDF has more room. Here the list, the graph, the PDF of the selected paper and its sidebar graph are open together.

| Light | Dark |
| --- | --- |
| [![Graph in the panel below the item list, the PDF of the selected paper in the middle and its citations in the sidebar, in light mode](screenshot-library-graph-below.png)](screenshot-library-graph-below.png) | [![Graph in the panel below the item list, the PDF of the selected paper in the middle and its citations in the sidebar, in dark mode](citation-graph.png)](citation-graph.png) |

The recordings step through one action per frame. An orange ring marks the control that the next frame uses. Click a picture to play its recording.

[![Still from the recording: FELIX is selected in the list, its links are highlighted in Graph, and the PDF and the sidebar show the same paper](demo-follow.png)](demo-follow.webp)

Select FELIX in the list, then click Levenshtein Transformer among its references in Graph. The PDF and sidebar follow each paper. Click the background to clear the selection. Both panes stay on Levenshtein Transformer.

[![Still from the recording: Timeline in the panel below the item list, scrolled to its last years](demo-layouts.png)](demo-layouts.webp)

Move the panel below the list, switch to Timeline, scroll sideways to its last year, switch back to Graph, open the graph in a tab of its own and return to the library.

## PDF reader

Double-click a paper in the library, or choose PDF in a graph or canvas tab. Click the pin to keep the PDF open while you select another paper. Click it again to read the selected paper. [Read about annotations and opening a separate tab](PDF-READER.md).

| Light | Dark |
| --- | --- |
| [![PDF of the selected paper between the item list and Info, in light mode](screenshot-library.png)](screenshot-library.png) | [![PDF of the selected paper between the item list and Info, in dark mode](screenshot-library-dark.png)](screenshot-library-dark.png) |

A paper without a PDF on this computer takes the place of the last PDF. The pane is headed with its title and says why there is nothing to read. Zotero’s item pane shows the same paper.

| Light | Dark |
| --- | --- |
| [![A paper without a PDF is selected. The PDF pane is headed with its title and reads “This paper has no PDF attachment”, in light mode](screenshot-pdf-notice.png)](screenshot-pdf-notice.png) | [![A paper without a PDF is selected. The PDF pane is headed with its title and reads “This paper has no PDF attachment”, in dark mode](screenshot-pdf-notice-dark.png)](screenshot-pdf-notice-dark.png) |

In a graph tab, the PDF opens between the graph and Zotero’s item pane. Its own sidebar lists your annotations.

| Light | Dark |
| --- | --- |
| [![Graph tab with a PDF, a highlight with a comment in the PDF’s sidebar and the Citations pane, in light mode](screenshot-annotations.png)](screenshot-annotations.png) | [![Graph tab with a PDF, a highlight with a comment in the PDF’s sidebar and the Citations pane, in dark mode](screenshot-annotations-dark.png)](screenshot-annotations-dark.png) |

## Sidebar graphs

The preview shows the selected paper with up to five references and five citing papers from your library. Click a neighbour to follow it. Choose Open full graph to see all the direct links.

| Light | Dark |
| --- | --- |
| [![Sidebar graph of GECToR with three references on the left and five of six citing papers on the right, in light mode](screenshot-paper-preview.png)](screenshot-paper-preview.png) | [![Sidebar graph of GECToR with three references on the left and five of six citing papers on the right, in dark mode](screenshot-paper-preview-dark.png)](screenshot-paper-preview-dark.png) |

If there are more than five papers on either side, click the remaining count on that side to open the full graph. Select several items to return to Zotero’s item count. So does clearing the selection while no PDF is open.

Clearing the selection leaves the panel and the PDF open. The item pane stays on the paper of that PDF, with its small graph.

| Light | Dark |
| --- | --- |
| [![Library with no selected paper: the graph and the PDF stay, and the item pane stays on the paper of that PDF, in light mode](screenshot-collection-preview.png)](screenshot-collection-preview.png) | [![Library with no selected paper: the graph and the PDF stay, and the item pane stays on the paper of that PDF, in dark mode](screenshot-collection-preview-dark.png)](screenshot-collection-preview-dark.png) |

## Items

The default list puts the title above the author and year. The number on the right counts citations from papers in this tab. Look for the same Zotero item icons across views. For example, the lectern marks a conference paper.

| Light | Dark |
| --- | --- |
| [![Titles above authors in the Items list in light mode](screenshot-items.png)](screenshot-items.png) | [![Titles above authors in the Items list in dark mode](screenshot-items-dark.png)](screenshot-items-dark.png) |

To put authors first, click the list icon beside Most Cited Here and choose Author First. You can also show a single line, hide years or hide citation counts. Graph and Timeline share this setting.

| Light | Dark |
| --- | --- |
| [![Author and year above the title in light mode](screenshot-items-author-first.png)](screenshot-items-author-first.png) | [![Author and year above the title in dark mode](screenshot-items-author-first-dark.png)](screenshot-items-author-first-dark.png) |

## Graph layouts

These four layouts show 32 papers and 70 citation links from the [sample collection](../dev/sample-library.json), in a graph tab. To open one, click the icon beside × in the panel header, or right-click a collection and choose Show Citation Graph. Choose Layout in Graph to switch between them. Under Colour, choose collections or topics. Click a group to hide it and click again to bring it back.

### Constellation

Drag papers into place. Your arrangement is still there when you return from another layout.

| Light | Dark |
| --- | --- |
| [![Constellation showing connected papers and isolated items in light mode](screenshot-graph.png)](screenshot-graph.png) | [![Constellation showing connected papers and isolated items in dark mode](screenshot-graph-dark.png)](screenshot-graph-dark.png) |

### Research Neighborhoods

Each circle contains one group. Here the colours match the seven subcollections on the left.

| Light | Dark |
| --- | --- |
| [![Research Neighborhoods grouped by subcollection in light mode](screenshot-neighborhoods.png)](screenshot-neighborhoods.png) | [![Research Neighborhoods grouped by subcollection in dark mode](screenshot-neighborhoods-dark.png)](screenshot-neighborhoods-dark.png) |

### Bundled Citation Wheel

Follow the curves to see which groups cite each other. Papers within a group run in publication order.

| Light | Dark |
| --- | --- |
| [![Bundled Citation Wheel with coloured arcs for each collection in light mode](screenshot-wheel.png)](screenshot-wheel.png) | [![Bundled Citation Wheel with coloured arcs for each collection in dark mode](screenshot-wheel-dark.png)](screenshot-wheel-dark.png) |

### Citation Pathways

Malmi 2019 is the focal paper on the left. The next column holds directly connected papers. To start from a different paper, right-click it and choose Use as Focal Paper.

| Light | Dark |
| --- | --- |
| [![Citation Pathways for Malmi 2019 in light mode](screenshot-pathways.png)](screenshot-pathways.png) | [![Citation Pathways for Malmi 2019 in dark mode](screenshot-pathways-dark.png)](screenshot-pathways-dark.png) |

## Timeline and Canvas

### Timeline

In the panel, Timeline keeps Zotero’s row height and scrolls sideways through the years. Beside the list it has the height for one lane per subcollection. Select a paper to see its references in orange and the papers that cite it in blue.

| Light | Dark |
| --- | --- |
| [![Timeline in the panel beside the item list with one lane per subcollection and the links of the selected paper, in light mode](screenshot-timeline.png)](screenshot-timeline.png) | [![Timeline in the panel beside the item list with one lane per subcollection and the links of the selected paper, in dark mode](screenshot-timeline-dark.png)](screenshot-timeline-dark.png) |

A lower pane fills each year from top to bottom and keeps the group colours.

| Light | Dark |
| --- | --- |
| [![Timeline in the panel below the item list with the papers of each year in rows, in light mode](screenshot-timeline-below.png)](screenshot-timeline-below.png) | [![Timeline in the panel below the item list with the papers of each year in rows, in dark mode](screenshot-timeline-below-dark.png)](screenshot-timeline-below-dark.png) |

The icon beside × opens Timeline in a graph tab with pan and zoom. [See it with a selected paper](#follow-a-paper).

### Canvas

A [canvas](CANVAS.md) is a named board for papers, single pages, notes and images. Find the canvases of a library under Canvases below the collection tree, and click one to open it in the Canvas tab of the panel.

| Light | Dark |
| --- | --- |
| [![Canvases list below Zotero’s collection tree with two canvases, the open one marked, in light mode](screenshot-canvases.png)](screenshot-canvases.png) | [![Canvases list below Zotero’s collection tree with two canvases, the open one marked, in dark mode](screenshot-canvases-dark.png)](screenshot-canvases-dark.png) |

Here three papers sit beside the first page of one of them and a note that two papers are connected to.

| Light | Dark |
| --- | --- |
| [![Canvas in the panel beside the item list with three papers, a pinned page and a connected note, in light mode](screenshot-canvas.png)](screenshot-canvas.png) | [![Canvas in the panel beside the item list with three papers, a pinned page and a connected note, in dark mode](screenshot-canvas-dark.png)](screenshot-canvas-dark.png) |
| [![The same canvas in the panel below the item list, in light mode](screenshot-canvas-below.png)](screenshot-canvas-below.png) | [![The same canvas in the panel below the item list, in dark mode](screenshot-canvas-below-dark.png)](screenshot-canvas-below-dark.png) |

Drag papers from Zotero’s list, or select them and choose Add Paper. Drag the lower right corner of a card to resize it. Choose Pin on the card to keep a page in view while you turn to another one. Drag a round handle to connect two cards.

[![Still from the recording: the canvas Literature review in the panel with three papers, a pinned page and a note](demo-canvas.png)](demo-canvas.webp)

Open the canvas Literature review from the Canvases list, select Levenshtein Transformer in the item list and choose Add Paper, pin its first page, write a note and connect two papers to it, open the canvas in a tab beside the graph tab, switch between the two tabs and return to the library, where the panel shows the same canvas.

### Canvas and graph tabs

The icon beside × in the panel header opens what the panel shows in a Zotero tab of its own. A graph tab and a canvas tab stay open side by side. Each has its own icon and is named after its collection or canvas.

| Light | Dark |
| --- | --- |
| [![Zotero’s tab bar with the library, a graph tab and a canvas tab, in light mode](screenshot-tabs.png)](screenshot-tabs.png) | [![Zotero’s tab bar with the library, a graph tab and a canvas tab, in dark mode](screenshot-tabs-dark.png)](screenshot-tabs-dark.png) |
| [![Canvas tab with its papers listed on the left and the Citations pane of the selected paper on the right, in light mode](screenshot-canvas-tab.png)](screenshot-canvas-tab.png) | [![Canvas tab with its papers listed on the left and the Citations pane of the selected paper on the right, in dark mode](screenshot-canvas-tab-dark.png)](screenshot-canvas-tab-dark.png) |

### Notes on a canvas

Press N to write a note. Double-click the text to edit it, select a passage to format it and use the note’s menu to change its colour or text size. For a shortcut back to a paper, select it and choose Go To → Add Linked Note.

To display a note from your library, select its paper and choose Go To → Add Zotero Note to Canvas. Click Zotero note on the card to edit the original.

## Large collections

Collections open directly. In crowded graphs, [Landmarks](GRAPH-DENSITY.md) reveals more papers and links as you zoom in. [Watch the graph in Zotero](landmarks.webp).

To pick a smaller set, choose Display → Overview and Filters. The example uses a generated library of 625 papers.

| Light | Dark |
| --- | --- |
| [![Overview of 625 papers by collection, decade and item type in light mode](screenshot-overview-full.png)](screenshot-overview-full.png) | [![Overview of 625 papers by collection, decade and item type in dark mode](screenshot-overview-full-dark.png)](screenshot-overview-full-dark.png) |

Select the 2000s and the collection “02 Neural Inference” to narrow the results to 29 papers. Click Open Matches (29) to view them in their own tab.

| Light | Dark |
| --- | --- |
| [![Filtered overview of 29 papers from the 2000s in light mode](screenshot-overview.png)](screenshot-overview.png) | [![Filtered overview of 29 papers from the 2000s in dark mode](screenshot-overview-dark.png)](screenshot-overview-dark.png) |

You can combine collection, year and item type filters with a search by title, creator, year, DOI or Zotero item key. A paper filed in several branches counts once, under the first matching branch alphabetically. With more than ten branches, use Find a collection to narrow the list of collections.

Checked papers stay selected as you change filters or pages. Reset clears the filters. Clear Selection clears the checks. Open Selection and Open Matches each accept up to 500 papers.

Show All opens the full set in the current tab. For [very large collections](LARGE-COLLECTIONS.md#when-a-collection-exceeds-10000-papers), choose Return to Graph to go back to the papers shown in the graph.

## Follow a paper

In a graph tab, Timeline has pan and zoom. Selecting Omelianchuk 2020 highlights three references in orange and six citing papers in blue. Use Go To at the bottom left to follow a reference or open a note.

| Light | Dark |
| --- | --- |
| [![Timeline in a graph tab focused on Omelianchuk 2020 with the Citations pane open in light mode](screenshot-timeline-selected.png)](screenshot-timeline-selected.png) | [![Timeline in a graph tab focused on Omelianchuk 2020 with the Citations pane open in dark mode](screenshot-timeline-selected-dark.png)](screenshot-timeline-selected-dark.png) |

The Citations section covers the whole library. Under References you’ll find the papers Omelianchuk et al. cited. Under Cited by you’ll find papers that cite their work. The totals below the divider come from the catalogue.

The menu beside References sorts both lists by year, author or title. Here it’s set to Oldest first. Long lists show 150 papers at a time.

Click a paper to follow it in the current tab. A paper outside the graph opens in the library. Right-click and choose Open in New Tab to open an attached PDF, EPUB or snapshot. If there’s no readable attachment, Zotero 11 opens a library tab. Zotero 8 through 10 open a graph tab for that paper.

| Light | Dark |
| --- | --- |
| [![Citations for Omelianchuk 2020 in the Zotero item pane in light mode](screenshot-item-pane.png)](screenshot-item-pane.png) | [![Citations for Omelianchuk 2020 in the Zotero item pane in dark mode](screenshot-item-pane-dark.png)](screenshot-item-pane-dark.png) |

Under “References not in your library”, click Show all. Use the + beside a paper to add it to the library or a collection, even without a DOI. To file it in a parent collection, choose Add to This Collection. Check the imported details in Zotero.

The two entries under that heading, Boyd 2005 and Park 2023, are [sample records](../dev/scenarios/reading-journeys.js) added for this walkthrough.

| Light | Dark |
| --- | --- |
| [![References available to add in light mode](screenshot-references.png)](screenshot-references.png) | [![References available to add in dark mode](screenshot-references-dark.png)](screenshot-references-dark.png) |

To find works cited by several papers in this collection, open Often Cited, Not Here in the graph’s left sidebar. Choose Show Them, then click a work to see which papers cite it. If the work has a DOI, right-click it and choose Add to This Collection.

## Reference extraction

Click the progress bar or start a lookup from a paper’s context menu. Closing the window keeps the lookup running.

The [offline demo](DEVELOPMENT.md#try-reference-extraction) replays seven Semantic Scholar records. Five have references and two show No references. The seventh row has no match in either sample catalogue, so it keeps the local PDF result.

| Light | Dark |
| --- | --- |
| [![Reference Extraction in light mode](screenshot-extraction-light.png)](screenshot-extraction-light.png) | [![Reference Extraction in dark mode](screenshot-extraction-dark.png)](screenshot-extraction-dark.png) |

## Keyboard shortcuts

Press 1 or 2 for Graph or Timeline. Use the arrow keys to select a paper and M to open its menu. Alt+Left and Alt+Right go back and forward. For the full list, choose Display → Keyboard Shortcuts.
