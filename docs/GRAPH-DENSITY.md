# Reading large citation graphs in Zotero

This is a local design study on `experiment/native-graph-density`, based on version 0.8.0. All three options use Constellation in the existing Graph tab. Opening a collection goes straight to the papers, with the usual item list, search, collection colours and Zotero item pane. A menu beside Desk switches between the experiments.

## Recommendation

Start with Landmarks to keep a familiar layout, including papers you moved by hand. Citation communities shows which groups cite each other and how many papers each circle contains. Reading lens works best when following references from a particular paper.

I would keep the ordinary graph through 100 papers, then start reducing clutter according to the space available and the number of links. The evidence supports testing a transition near 100 to 150 papers in a typical split window. Waiting for 1,000 would leave much of the problem in place. In these samples, the lines became crowded well before the dots began to overlap.

## Why these three approaches

A shortest-path study found substantial difficulty above 50 nodes for dense networks and above 100 for sparse ones. Following a chain of citations is related to that task. Finding one familiar author or recognising a field is different, so these results do not define a universal paper limit. [Yoghourdjian et al., Scalability of Network Visualisation from a Cognitive Load Perspective](https://arxiv.org/abs/2008.07944).

### 1. Landmarks

Which papers can I recognise without losing my place?

GraphMaps keeps positions stable across magnifications and limits how many objects occupy the screen. I adapted that idea to the original force layout. [Nachmanson et al., GraphMaps](https://www.microsoft.com/en-us/research/publication/graphmaps-browsing-large-graphs-interactive-maps/).

Prominent papers get their usual icon, dot and label when there is room. For each landmark, the graph also tries to show a connected paper nearby. Muted colours distinguish collections. Small grey dots show the positions of other papers on a shared drawing layer. Zooming promotes them to ordinary interactive paper nodes. Only actual connections between displayed papers become arrows. Select a paper and the graph also shows links heading offscreen.

This is the most conservative change. It preserves saved paper positions and makes no claims that a cluster of dots forms a research topic. The cost is that distant links can be hard to follow, and a sparsely drawn area can still contain many citations. Faint dots can be reached by zooming or using the item list.

#### Checking the camera and transitions

The [comparison scenario](../dev/scenarios/landmark-comparison.js) opens 300 generated papers in eight collections. Under Zotero 10.0.11, the released 0.8.0 plugin and Landmarks produced identical layout coordinates, camera and screen projections for all 300 papers. The 587 directed citations also matched. At 1,070 × 790 pixels, Landmarks drew 100 prominent papers, 200 smaller dots, 36 labels and 90 arrows. The original drew 47 labels and all 587 arrows. The number of landmarks depends on the available space.

To repeat the check, run the same scenario with each build. Pass the two output folders to `node scripts/compare-landmarks.mjs <before> <after>`.

A wheel event moves the existing drawing immediately. Each frame corrects the dot sizes, label offsets and arrow endpoints. When zooming out, the closest papers and their links fade first. After a 115 ms pause the graph checks which labels fit and fades changed marks over 280 ms. Reduced motion skips the timed fade.

The [gesture test](../dev/scenarios/landmark-motion.js) checks the position of a real SVG circle before the next animation frame. It checks that links survive each gesture, samples opacity during the transition and checks cleanup after reversing direction. The [README tour](../dev/scenarios/landmark-tour.js) steps the native camera and fade animations at fixed intervals for export. Use the gesture test for responsiveness measurements. Both the 3,000-paper and 10,000-paper tours reached 1,200% zoom and returned to their starting views in Zotero 10.0.11.

### 2. Citation communities

Which groups cite each other, and which papers connect them?

Bibliometric mapping can expose structure at both the publication and the aggregate level. The existing Louvain implementation provides a starting partition based on the citation network. Its result is a heuristic and depends on the available citations. [Van Eck and Waltman, Citation-based clustering of publications](https://arxiv.org/abs/1702.03411), [Blondel et al., Fast unfolding of communities in large networks](https://arxiv.org/abs/0803.0476).

Each paper belongs to one displayed group. The first pass uses citation proximity in either direction. A second pass attaches small fragments, separates oversized clusters, and falls back on collection membership and title order where necessary. The dominant collection suggests a label. A repeated collection name with a number means several groups shared that label. You can use the labels as hints about the topics.

The distant view shows paper counts and a selection of weighted arrows between groups. Opposing directions are counted separately. Lines are ranked for readability and do not exhaust the underlying bibliography. Zooming opens stable spatial subdivisions and then individual papers. Only the first partition represents citation communities. The smaller subdivisions are for navigation. A click on a circle zooms the same camera. The arrangement is temporary and leaves saved paper coordinates alone.

The distinction between an aggregate and a single paper matters. Displaying cardinality follows the guidance on summaries for hidden detail. Keeping directions separate also addresses a known problem with indiscriminate geometric bundling. [Elmqvist and Fekete, Hierarchical Aggregation](https://pubmed.ncbi.nlm.nih.gov/20224139/), [Selassie et al., Divided Edge Bundling](https://pubmed.ncbi.nlm.nih.gov/22034356/).

In the generated 3,000-paper library, 3,540 of 5,942 citation links fell within the 18 groups, compared with 2,497 inside the 12 folders. At 10,000 papers the counts were 11,679 and 8,452. This is a useful check on connectivity. The two partitions have different sizes, so this alone cannot establish that the group names are meaningful.

### 3. Reading lens

What did this paper cite, and who cited it?

Focus and context techniques give nearby evidence more space while leaving the larger network available for orientation. The prototype uses a selected paper and its immediate neighbours. [Van Ham and Perer, Search, Show Context, Expand on Demand](https://research.ibm.com/publications/search-show-context-expand-on-demand-supporting-large-graph-exploration-with-degree-of-interest), [Gansner et al., Topological Fisheye Views](https://pubmed.ncbi.nlm.nih.gov/16138555/).

The default focus is a locally well-connected paper. Selecting another paper moves it to the centre. References appear on the left and papers that cite it on the right. Muted dots retain the larger library as context. When only a subset fits, the headings give the visible and total counts. The item pane provides the longer list. This option is designed for reading one step at a time. It does less to explain the global organisation of a field.

## Where the original graph becomes crowded

I measured the released 0.8.0 Constellation layout on macOS in Zotero 10.0.11, with the original detail view requested directly. The windows measured 1,440 × 900 and 980 × 720. After Zotero's own panels, the plots measured 755 × 790 and 650 × 610 CSS pixels. The percentages below show complete labels at Fit, before zooming. Crossing counts approximate the mean number of unrelated lines crossed per drawn citation curve.

| Papers | Visible labels, wider plot | Visible labels, narrower plot | Crossings per line, wider plot | Overlapping dots, wider plot |
| ---: | ---: | ---: | ---: | ---: |
| 1 | 100% | 100% | 0 | 0% |
| 4 | 100% | 100% | 0 | 0% |
| 50 | 76% | 64% | 4.8 | 0% |
| 100 | 40% | 34% | 6.9 | 0% |
| 150 | 25% | 22% | 12.5 | 0% |
| 250 | 17% | 13% | 20.0 | 0% |
| 350 | 11% | 9% | 28.7 | 0% |
| 500 | 8% | 6% | 42.4 | 0% |
| 700 | 6% | 3% | 61.6 | 1% |
| 999 | 3% | 2% | 110.6 | 29% |
| 1,250 | 3% | 2% | 139.8 | 39% |

The [baseline driver](../dev/scenarios/density-baseline.js) used increasingly large prefixes of the same generated library. Each curve was approximated by six segments. The first run encountered an unrelated limit at 700 papers. Reused author initials produced 31,292 coauthor pairs, exceeding the old 30,000-relation limit. Distributing the second authors' initials across four values preserved the citation data and produced identical measurements at all ten other sizes. [Full baseline results](graph-density-baseline.csv).

The prototype uses the formula `plot area / (3000 + 750 × min(6, visible links per paper))`. The result is rounded and constrained to 100 through 300 papers. At two links per paper the two panes above start simplifying at 134 and 101 papers respectively. This is a design judgement informed by the measurements. The choice is made when the data or active layers change so a temporary pane resize cannot unexpectedly switch behaviour.

## Test results and scope

The following timings describe the initial three prototypes. The [native scenario](../dev/scenarios/graph-options.js) used the same camera and SVG throughout each comparison. It checked the native item pane against a selected paper, zoomed back out, changed options and opened ordinary graphs of 1, 4, 50 and 100 papers. The figures below include the initial force layout on this machine and exclude library generation.

| Generated library | Cached citation links | Time to settled graph | Landmarks at Fit | Communities at Fit |
| ---: | ---: | ---: | ---: | ---: |
| 3,000, light | 5,942 | 2.35 s | 70 | 18 |
| 10,000, dark | 19,683 | 8.00 s | 73 | 20 |

The screen recordings show automated gestures in real Zotero windows with the 3,000-paper fixture. The test data is synthetic. No human participants rated the options. The measurements cover Constellation. Other layouts, Desk and Timeline do not gain large-graph aggregation from this prototype.

Above 2,500 papers or when the optional relation calculation exceeds its budget, the demo keeps the whole citation graph and skips extra relation layers, PDF and note scans, full author and tag data, and missing-work suggestions. This is a prototype trade-off. A production version should load details for selected or visible papers on demand, cache community membership across edits and avoid a full force simulation on first open. Stress tests of the data model alone are insufficient evidence of usable interaction at 100,000 papers.

## Try it

On macOS open [try-native-graphs.command](../scripts/try-native-graphs.command). The script creates an isolated Zotero profile with sync and catalogue lookups off. In the Graph experiments tab, use the menu next to Desk. Try finding a familiar paper, following one reference, zooming back out and recognising the same region. The best comparison is how often you lose track of the paper or have to use Fit.
