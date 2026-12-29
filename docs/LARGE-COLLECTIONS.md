# Working with large collections

[User guide](USER-GUIDE.md) · [Landmarks](GRAPH-DENSITY.md) · [Overview screenshots](SCREENSHOTS.md#large-collections)

Right-click a collection in Zotero and choose Show Citation Graph. You can start exploring right away. There’s no need to choose papers first.

In a crowded Constellation graph, [Landmarks](GRAPH-DENSITY.md) shows some papers as small dots. Zoom in to see more detail. If a paper is in the Items list, you can select it there even when its label is hidden.

## Find a paper or open a smaller set

Choose Display → Overview and Filters to search the entire collection, including papers outside the current graph.

1. Choose a collection, publication year or item type. You can combine filters with a search for a title, creator, year, DOI or Zotero item key.
2. Open Matches appears when the filters narrow the list to a smaller set of at most 500 papers. To pick your own set, check up to 500 papers across pages and choose Open Selection. Both commands open a new tab with its own Desk.
3. In the original tab, choose Show All to return to the collection. If the collection is too large to show in full, the button reads Return to Graph.

For example, the [overview screenshots](SCREENSHOTS.md#large-collections) show how choosing the 2000s and one subcollection narrows 625 papers to 29.

A paper filed in several branches counts once, under the first matching branch alphabetically. Reset clears the filters. Clear Selection removes the checks.

## When only citations are loaded

Above 2,500 papers, Citation Graph loads a shorter record for each paper. It also does this for smaller collections when calculating other relations would require more than 30,000 links or 5 million comparisons of paper pairs.

You can still follow citations, open a local PDF beside the graph, draw your own links and export the papers and links in the tab. Zotero finds the PDF when you select a paper with the reader open.

Right-click a paper to open its attached notes. For full author lists, tags, Desk and Canvas PDF previews and note counts, open a smaller set. The smaller set also lets the plugin check for shared authors, shared references, Zotero Related items and frequently cited works missing from the collection.

## When a collection exceeds 10,000 papers

The graph opens with up to 10,000 papers. It gives priority to the paper you came from in Zotero, or to selected papers when refreshing the tab. It fills the remaining places using overall citation counts already saved from the catalogues. Ties go to papers with longer reference lists, then follow Zotero’s order.

If the set still contains more than 200,000 citations, the plugin reduces the number of papers until it can keep every known citation between them. The same limit applies to a smaller, unusually dense collection. Local citation counts and CSV exports cover the papers loaded in the tab.

If you can’t find a paper in Items, open Overview and Filters. The overview searches the whole collection regardless of how many papers the graph displays.

## How to check it

The [developer guide](DEVELOPMENT.md#test-in-zotero) explains how to run these checks in temporary Zotero profiles.

- `overview` checks the filters, counts and selections across pages.
- `structure` checks nested collections, a long list of sibling collections and papers filed in several branches.
- `landmark-comparison` records positions and directed citations for 300 papers.
- `landmark-motion` checks zooming and panning while labels and links change.

The [baseline measurements](GRAPH-DENSITY.md#why-reduce-the-number-of-arrows) show how the available space affects readability.
