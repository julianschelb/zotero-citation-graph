# Citation Graph screenshots

[Back to the README](../README.md) · [Graph layouts](#graph-layouts) · [Timeline and Desk](#timeline-and-desk) · [Large collections](#large-collections) · [Follow a paper](#follow-a-paper)

These screenshots show [Citation Graph 0.6.0](https://github.com/julianschelb/zotero-citation-graph/releases/tag/v0.6.0) in Zotero 11 on macOS. Click any screenshot to open it at full size.

## Sidebar graphs

The paper preview shows the selected paper with up to five references and five citing papers from your library. Click any neighbour to follow it. **Open full graph** includes the other links.

| Light | Dark |
| --- | --- |
| [![Paper citation preview in light mode](screenshot-paper-preview.png)](screenshot-paper-preview.png) | [![Paper citation preview in dark mode](screenshot-paper-preview-dark.png)](screenshot-paper-preview-dark.png) |

With no paper selected, the collection preview shows its most connected paper. You can collapse it below the item count.

| Light | Dark |
| --- | --- |
| [![Collection citation preview in light mode](screenshot-collection-preview.png)](screenshot-collection-preview.png) | [![Collection citation preview in dark mode](screenshot-collection-preview-dark.png)](screenshot-collection-preview-dark.png) |

## Items

The list shows each title above the author and year. Click the list icon beside **Most Cited Here** to put authors first or switch to a single line. You can hide years and citation counts independently of the sort order.

| Light | Dark |
| --- | --- |
| [![Titles above authors in the Items list in light mode](screenshot-items.png)](screenshot-items.png) | [![Titles above authors in the Items list in dark mode](screenshot-items-dark.png)](screenshot-items-dark.png) |

## Graph layouts

All four layouts show the same 32 papers and 70 citation links from the [sample collection](../dev/sample-library.json). Change layouts from **Graph → Layout**.

### Constellation

Drag papers into place. The graph remembers their positions when you switch layouts.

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

Malmi 2019 is the focal paper on the left. The next column holds directly connected papers.

| Light | Dark |
| --- | --- |
| [![Citation Pathways for Malmi 2019 in light mode](screenshot-pathways.png)](screenshot-pathways.png) | [![Citation Pathways for Malmi 2019 in dark mode](screenshot-pathways-dark.png)](screenshot-pathways-dark.png) |

## Timeline and Desk

### Timeline

The same papers appear in year columns. Each horizontal band represents one subcollection.

| Light | Dark |
| --- | --- |
| [![Timeline with seven subcollections grouped by year in light mode](screenshot-timeline.png)](screenshot-timeline.png) | [![Timeline with seven subcollections grouped by year in dark mode](screenshot-timeline-dark.png)](screenshot-timeline-dark.png) |

### Desk

The cards show sample reading sheets attached as PDFs. The two notes link back to Liang 2006 and Bhagat 2013.

| Light | Dark |
| --- | --- |
| [![Desk with grouped PDF cards and two linked notes in light mode](screenshot-desk.png)](screenshot-desk.png) | [![Desk with grouped PDF cards and two linked notes in dark mode](screenshot-desk-dark.png)](screenshot-desk-dark.png) |

Select a card to reveal page controls and its links. Here the blue arrow leads from Bhagat 2013 to a paper that cites it.

| Light | Dark |
| --- | --- |
| [![Bhagat 2013 selected on the Desk with an arrow to Alvi 2021 in light mode](screenshot-desk-selected.png)](screenshot-desk-selected.png) | [![Bhagat 2013 selected on the Desk with an arrow to Alvi 2021 in dark mode](screenshot-desk-selected-dark.png)](screenshot-desk-selected-dark.png) |

### Card Details

Open **Card Details** beside **Arrange** to choose the lines below each page. These cards show the author and year, title, publication, citations, references and Zotero note count.

| Light | Dark |
| --- | --- |
| [![Desk cards with publication and counts in light mode](screenshot-card-details.png)](screenshot-card-details.png) | [![Desk cards with publication and counts in dark mode](screenshot-card-details-dark.png)](screenshot-card-details-dark.png) |

### Notes on the Desk

The yellow note was written on the Desk. Double-click its text to use bold, italic, underline or strikethrough. The blue note is a plain-text preview of a Zotero note chosen from Liang 2006. Both notes link back to the paper.

| Light | Dark |
| --- | --- |
| [![Formatting a Desk note beside a paper and its Zotero note in light mode](screenshot-desk-notes.png)](screenshot-desk-notes.png) | [![Formatting a Desk note beside a paper and its Zotero note in dark mode](screenshot-desk-notes-dark.png)](screenshot-desk-notes-dark.png) |

## Large collections

The overview opens automatically above 100 papers. This example uses a generated library of 625 papers.

| Light | Dark |
| --- | --- |
| [![Overview of 625 papers by collection, decade and item type in light mode](screenshot-overview-full.png)](screenshot-overview-full.png) | [![Overview of 625 papers by collection, decade and item type in dark mode](screenshot-overview-full-dark.png)](screenshot-overview-full-dark.png) |

Choose **2000s** and **02 Neural Inference** to narrow the results to 29 papers. **Open Matches (29)** opens them in their own tab.

| Light | Dark |
| --- | --- |
| [![Filtered overview of 29 papers from the 2000s in light mode](screenshot-overview.png)](screenshot-overview.png) | [![Filtered overview of 29 papers from the 2000s in dark mode](screenshot-overview-dark.png)](screenshot-overview-dark.png) |

## Follow a paper

Selecting Omelianchuk 2020 highlights three references in orange and six papers that cite it in blue. Use **Go To** in the status bar to follow a reference or open a note.

| Light | Dark |
| --- | --- |
| [![Timeline focused on Omelianchuk 2020 with the Citations pane open in light mode](screenshot-timeline-selected.png)](screenshot-timeline-selected.png) | [![Timeline focused on Omelianchuk 2020 with the Citations pane open in dark mode](screenshot-timeline-selected-dark.png)](screenshot-timeline-selected-dark.png) |

Zotero’s **Citations** pane lists matches from the whole library. **References** shows papers Omelianchuk 2020 cites. **Cited by** shows papers that cite Omelianchuk 2020.

Use **Oldest first** to change the sort order. Right-click a paper and choose **Open in New Tab** to keep your place.

| Light | Dark |
| --- | --- |
| [![Citations for Omelianchuk 2020 in the Zotero item pane in light mode](screenshot-item-pane.png)](screenshot-item-pane.png) | [![Citations for Omelianchuk 2020 in the Zotero item pane in dark mode](screenshot-item-pane-dark.png)](screenshot-item-pane-dark.png) |

Click **Show all** to see the other 20 references. Use **+** beside a paper to add it to the library or choose a collection.

| Light | Dark |
| --- | --- |
| [![References available to add in light mode](screenshot-references.png)](screenshot-references.png) | [![References available to add in dark mode](screenshot-references-dark.png)](screenshot-references-dark.png) |
