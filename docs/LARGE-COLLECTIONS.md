# Choosing the overview threshold

Citation Graph 0.5.0 opens the overview above 100 papers. The cutoff is a starting point for exploration. A direct jump to a paper or a request for a specific subset still opens the individual papers when possible.

## What fit in a Zotero window

I measured the previous release, 0.4.1, in Zotero 10.0.11 on macOS at 1440 × 900. With the sidebar and the item pane open, the graph had 755 × 790 pixels. The runs used generated papers in one or twelve subcollections and a separate 49-paper sample. The table shows the runs with twelve subcollections. Each graph column counts visible main label boxes fully inside the graph after layout.

| Papers | Constellation | Wheel | Neighborhoods | Pathways | Desk card width |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 100 | 35 | 45 | 61 | 62 | 43 px |
| 150 | 45 | 68 | 48 | 43 | 32 px |
| 200 | 38 | 60 | 58 | 30 | 31 px |
| 300 | 42 | 63 | 49 | 41 | 26 px |
| 500 | 46 | 70 | 58 | 46 | 20 px |
| 1,500 | 42 | 70 | 45 | 50 | 12 px |

At 150 papers every graph layout showed fewer than half the labels in both collection structures. Desk captions disappeared by 200 papers in the single collection and by 300 in the twelve-collection case. Timeline also depends on the span of years. Fitting about four decades into the window reduced its nominal 12 px labels to about 5.4 px at 100 papers. Even a small collection can benefit from narrowing the years.

These are screen measurements. They do not measure reading speed, comprehension or what will fit on another display. The overview starts at 101 so that one page of 100 papers still opens directly. **Show All** lets people decide when extra context is worth zooming and panning.

## How to check it

The [before and after screenshots](SCREENSHOTS.md#large-collections) show how choosing the 2000s and one collection narrows 625 papers to 29. They were captured in Zotero 11 using a generated library in light and dark mode.

The [test commands](DEVELOPMENT.md#test-in-zotero) create temporary profiles with sync disabled. Run the following scenarios against the packaged XPI.

- `overview` checks the chart totals, undated items, the intersection of several filters, opening all matches across two pages, switching views, navigation and Desk recovery.
- `structure` exercises the collection finder with 1,000 sibling collections, 200 levels and a paper belonging to 20 branches.
- `scale` searches a 10,000-paper collection, changes pages and opens a selection. It also checks the detailed layouts on 1,500 papers.
- `library-scale` grows the library from 20 to 100,000 items. It reports timings for the first interaction, filtering, changing pages, searching by key and opening the selected paper. Each size runs five times.
