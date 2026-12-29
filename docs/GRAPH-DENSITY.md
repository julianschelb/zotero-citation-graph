# Landmarks in Constellation

Open a collection and choose Graph → Layout → Constellation. If the graph is crowded, Landmarks automatically leaves some papers as small dots. Each dot stands for one paper. The papers stay where you put them.

[Watch a zoom from 3,000 papers to one article and back](landmarks.webp) · [Choose a smaller set of papers](LARGE-COLLECTIONS.md)

## Follow a citation

1. Zoom in near a dot. As space opens up, you’ll see more paper icons, labels and arrows. To find a particular paper, search the Items list and click its title.
2. Select a paper to highlight its references in orange and the papers citing it in blue. A line that runs off the screen points towards a paper outside the current view.
3. Choose Go To to follow a reference by name. Use Zoom to Fit to see the whole graph again.

The link count on the graph tells you how many lines are visible. The collection can contain more citations. An arrow from A to B always means B cites A, even when both papers have other neighbours whose arrows are hidden.

## What changes as you zoom

Constellation gives priority to the selected paper and its neighbours. Elsewhere, it favours papers cited often within the current collection and looks for a connected paper nearby. In tight spaces, a label can disappear before its dot does.

Ordinary graphs zoom from 8% to 400%. Landmarks extends this range to 0.1% through 1,200%. The graph moves as soon as you zoom. After a short pause, Constellation checks which labels fit. Changes fade in or out over 280 milliseconds. Small graphs use the same fades. If you prefer instant changes, turn on reduced motion in your operating system.

Landmarks applies only to Constellation. Switching to another layout, Timeline or Desk keeps the same set of papers.

## When Landmarks turns on

With 100 papers or fewer, Constellation always draws the individual papers and their links. Above 300 it always uses Landmarks. In between, the decision depends on the drawing area and how many links the enabled relation types produce.

For example, with two links per paper, a 755 × 790 pixel graph starts using Landmarks at 134 papers. In a narrower 650 × 610 pixel graph it starts at 101. The graph checks again when you change the papers or relation types. Opening the item pane alone won’t switch the display.

The [threshold calculation](../content/graphDensity.js) divides the graph area in CSS pixels by `3000 + 750 × min(6, links per paper)`. It rounds the result to the nearest whole paper and keeps it between 100 and 300. Landmarks starts above that number.

## Why reduce the number of arrows?

In tests of Citation Graph 0.8.0, arrows became hard to trace well before the dots began to touch. At 250 papers, the wider graph still had space between every pair of dots, but each arrow crossed about 20 other lines.

| Papers | Labels visible at 755 × 790 | Labels visible at 650 × 610 | Crossings per line at 755 × 790 | Overlapping dots at 755 × 790 |
| ---: | ---: | ---: | ---: | ---: |
| 50 | 76% | 64% | 4.8 | 0% |
| 100 | 40% | 34% | 6.9 | 0% |
| 150 | 25% | 22% | 12.5 | 0% |
| 250 | 17% | 13% | 20.0 | 0% |
| 500 | 8% | 6% | 42.4 | 0% |
| 700 | 6% | 3% | 61.6 | 1% |
| 999 | 3% | 2% | 110.6 | 29% |
| 1,250 | 3% | 2% | 139.8 | 39% |

The [baseline test](../dev/scenarios/density-baseline.js) opened progressively larger selections from the same generated library in Zotero 10.0.11 on macOS. It counted fully visible labels at Zoom to Fit. It estimated crossings by dividing each citation curve into six segments and ignoring pairs that shared an endpoint. These measurements describe the drawing. Reading speed and comprehension weren’t tested.

The original sample repeated so many author initials that 700 papers produced 31,292 shared author pairs and exceeded the old limit. Varying the second authors’ initials kept the citations intact. All ten other sizes gave the same measurements. [Download the full results](graph-density-baseline.csv).

## Checking positions

The [comparison test](../dev/scenarios/landmark-comparison.js) opens 300 generated papers in eight collections. In the comparison with 0.8.0, all 300 papers kept the same layout coordinates and screen positions. Both builds contained the same 587 directed citations.

See [Testing in Zotero](DEVELOPMENT.md#test-in-zotero) for the comparison and motion checks.
