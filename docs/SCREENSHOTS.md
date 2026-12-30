# Citation Graph screenshots

[README](../README.md) · [Sidebar](#sidebar-graphs) · [Items](#items) · [Graph layouts](#graph-layouts) · [Timeline and Desk](#timeline-and-desk) · [Large collections](#large-collections) · [Follow a paper](#follow-a-paper) · [Shortcuts](#keyboard-shortcuts)

The reader screenshots show Citation Graph 0.7.0 in Zotero 10 and 11 on macOS. The other views were captured with 0.6.0. Click any screenshot to open it at full size.

## PDF reader

Double-click a paper in the library, or choose PDF in a graph tab. [Read about annotations and opening a separate tab](PDF-READER.md).

| Light | Dark |
| --- | --- |
| [![PDF beside the library list](screenshot-library.png)](screenshot-library.png) | [![PDF beside the list in dark mode](screenshot-library-dark.png)](screenshot-library-dark.png) |
| [![Graph with a PDF and annotation](screenshot-annotations.png)](screenshot-annotations.png) | [![Graph with a PDF and annotation in dark mode](screenshot-annotations-dark.png)](screenshot-annotations-dark.png) |

## Sidebar graphs

The preview shows the selected paper with up to five references and five citing papers from your library. Click a neighbour to follow it. Choose Open full graph to see all the direct links.

| Light | Dark |
| --- | --- |
| [![Paper citation preview in light mode](screenshot-paper-preview.png)](screenshot-paper-preview.png) | [![Paper citation preview in dark mode](screenshot-paper-preview-dark.png)](screenshot-paper-preview-dark.png) |

If there are more than five papers on either side, click the remaining count on that side to open the full graph. Clear the selection or select several items to return to Zotero’s item count.

In the experimental library panel, clearing the selection leaves the main graph and PDF open. Only the small graph in the right sidebar disappears.

| Light | Dark |
| --- | --- |
| [![Library with no selected paper in light mode](screenshot-collection-preview.png)](screenshot-collection-preview.png) | [![Library with no selected paper in dark mode](screenshot-collection-preview-dark.png)](screenshot-collection-preview-dark.png) |

## Items

The default list puts the title above the author and year. The number on the right counts citations from papers in this tab. Look for the same Zotero item icons across views. For example, the lectern marks a conference paper.

| Light | Dark |
| --- | --- |
| [![Titles above authors in the Items list in light mode](screenshot-items.png)](screenshot-items.png) | [![Titles above authors in the Items list in dark mode](screenshot-items-dark.png)](screenshot-items-dark.png) |

To put authors first, click the list icon beside Most Cited Here and choose Author First. You can also show a single line, hide years or hide citation counts. Graph, Timeline and Desk share this setting.

| Light | Dark |
| --- | --- |
| [![Author and year above the title in light mode](screenshot-items-author-first.png)](screenshot-items-author-first.png) | [![Author and year above the title in dark mode](screenshot-items-author-first-dark.png)](screenshot-items-author-first-dark.png) |

## Graph layouts

These four layouts show 32 papers and 70 citation links from the [sample collection](../dev/sample-library.json). Choose Layout in Graph to switch between them. Under Colour, choose collections or topics. Click a group to hide it and click again to bring it back.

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

## Timeline and Desk

### Timeline

Each band represents a subcollection. Dotted gaps mark years with no papers. Papers without dates appear under No year, below the bands.

| Light | Dark |
| --- | --- |
| [![Timeline with seven subcollections grouped by year in light mode](screenshot-timeline.png)](screenshot-timeline.png) | [![Timeline with seven subcollections grouped by year in dark mode](screenshot-timeline-dark.png)](screenshot-timeline-dark.png) |

### Desk

Desk opens a [canvas](CANVAS.md) that saves automatically for each collection. Here two pages of a sample PDF sit next to the paper, a note and an image.

| Light | Dark |
| --- | --- |
| [![Desk with pinned pages, a note and an image in light mode](screenshot-desk.png)](screenshot-desk.png) | [![Desk with pinned pages, a note and an image in dark mode](screenshot-desk-dark.png)](screenshot-desk-dark.png) |

Drag a paper from Items, or select it and choose Add Paper. Drag the lower right corner to resize it. Choose Pin on the card to keep a page in view while you turn to another one. Drag a round handle to connect two cards.

### Notes on the Desk

Press N to write a note. Double-click the text to edit it, select a passage to format it and use the note’s menu to change its colour or text size. For a shortcut back to a paper, select it and choose Go To → Add Linked Desk Note.

To display a note from your library, right-click its paper and choose Add Zotero Note to Desk. Click Zotero note on the card to edit the original.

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

Selecting Omelianchuk 2020 highlights three references in orange and six citing papers in blue. Use Go To at the bottom left to follow a reference or open a note.

| Light | Dark |
| --- | --- |
| [![Timeline focused on Omelianchuk 2020 with the Citations pane open in light mode](screenshot-timeline-selected.png)](screenshot-timeline-selected.png) | [![Timeline focused on Omelianchuk 2020 with the Citations pane open in dark mode](screenshot-timeline-selected-dark.png)](screenshot-timeline-selected-dark.png) |

The Citations section covers the whole library. Under References you’ll find the papers Omelianchuk et al. cited. Under Cited by you’ll find papers that cite their work. The totals below the divider come from the catalogue.

The menu beside References sorts both lists by year, author or title. Here it’s set to Oldest first. Long lists show 150 papers at a time.

Click a paper to follow it in the current tab. A paper outside the graph opens in the library. Right-click and choose Open in New Tab to open an attached PDF, EPUB or snapshot. If there’s no readable attachment, Zotero 11 opens a library tab. Zotero 8 through 10 open a graph tab for that paper.

| Light | Dark |
| --- | --- |
| [![Citations for Omelianchuk 2020 in the Zotero item pane in light mode](screenshot-item-pane.png)](screenshot-item-pane.png) | [![Citations for Omelianchuk 2020 in the Zotero item pane in dark mode](screenshot-item-pane-dark.png)](screenshot-item-pane-dark.png) |

Click Show all to see the other 20 references. Use the + beside a paper to add it to the library or a collection, even without a DOI. To file it in a parent collection, choose Add to This Collection. Check the imported details in Zotero.

| Light | Dark |
| --- | --- |
| [![References available to add in light mode](screenshot-references.png)](screenshot-references.png) | [![References available to add in dark mode](screenshot-references-dark.png)](screenshot-references-dark.png) |

To find works cited by several papers in this collection, open Often Cited, Not Here in the graph’s left sidebar. Choose Show Them, then click a work to see which papers cite it. If the work has a DOI, right-click it and choose Add to This Collection.

## Keyboard shortcuts

Press 1, 2 or 3 for Graph, Timeline or Desk. Use the arrow keys to select a paper and M to open its menu. Alt+Left and Alt+Right go back and forward. For the full list, choose Display → Keyboard Shortcuts.
