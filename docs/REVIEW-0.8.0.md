# Citation Graph 0.8.0 review

This release keeps the saved Desk format, graph layouts, citation direction and Zotero commands from [0.7.0](https://github.com/julianschelb/zotero-citation-graph/tree/v0.7.0). The full graph still has a limit of 2,500 papers. For large libraries the useful operation is to find a smaller set in the overview.

## What changed after review

| Finding | Change and regression test |
| --- | --- |
| Two failed writes could leave a citation visible only in memory. | [The cache](../src/citationCache.js) serializes commits and retains the last successful version. [Failure tests](../scripts/test-data-cache.mjs) cover overlapping writes, imports and stale provider answers. |
| A bad zoom setting could block the last Desk save. Shutdown could race a write. | Capture the editor text synchronously and validate the view independently. Exercise shutdown, recovery, backups and conflicting windows. [Save tests](../scripts/test-desk-cache.mjs) |
| A delayed jump could move a user who had already selected another paper or tab. | Recheck the originating tab and selection after waiting. [Navigation tests](../scripts/test-host-lifecycle.mjs) |
| Switching attachments or changing pages could allow a late image to replace the current one. | Check the card, page, request and document revision before using either resolution. [PDF tests](../scripts/test-desk-cache.mjs) |
| Large Desks could leave cards out of Zoom to Fit. | Include every card in the bounds. Recalculate only the links affected by a drag. [View tests](../scripts/test-views-scale.mjs) |
| A collection move during a search could leave an obsolete result on screen. | Invalidate the affected scope and discard late responses. [Scope tests](../scripts/test-overview-host.mjs) |

The second pass traced saves, citation imports, metadata edits, reader startup and shutdown, and stale responses across the page and host. It found additional races in delayed jumps, changes to a paper's identity during a queued write, collection changes during import, reader notifications and high resolution Desk renders. The fixes and their regression tests are included.

## Finding the code

The [developer guide](DEVELOPMENT.md#where-to-start-a-change) now pairs each task with a source file and test. [The host API](ARCHITECTURE.md#the-host-api) lists all 33 calls. Tests compare it with the interface loaded by the graph page.

| Runtime code excluding vendored libraries | 0.7.0 | 0.8.0 |
| --- | ---: | ---: |
| JavaScript files | 20 | 49 |
| Lines including comments and blank lines | 11,296 | 12,757 |
| Functions above complexity 20 | 28 | 0 |
| Functions above 60 lines of code | 20 | 0 |
| One-letter names used at least ten lines after declaration | 89 | 20 |

The split added files and lines. The remaining short names mostly represent geometry, indices and sort arguments. Two independent automated walkthroughs located the code and tests for a delayed PDF, a changed title, a moved paper, a note edited during close and a shortcut inside an editor. These were simulated maintenance tasks. We did not measure how quickly new contributors could do them.

## What ran in Zotero

The local comparison used an Apple M1 with 16 GB of RAM, macOS 15.8.1 and Zotero 10.0.11. Each launch used a new offline profile. A separate endurance session ran in the background. The driver requested a 1440 × 900 window. It seeded each fixture before timing the action, checked the selected item and waited two animation frames as a proxy for paint. Detailed graph readiness was polled every 150 ms, so small differences on first open are hard to distinguish.

For each size, five pairs of fresh launches alternated which version ran first. Each launch opened a detailed graph five times, once cold and four times warm. The graph fixtures had local citation data and no PDF rendering workload. The benchmark requested detail explicitly. In normal use the overview opens above 100 papers. Values in the first two tables are median / worst in milliseconds.

### Opening and switching views

| Papers | Citation links | First open in 0.7.0 | First open in 0.8.0 | Reopen in 0.7.0 | Reopen in 0.8.0 |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 49 | 135 | 248 / 271 | 245 / 275 | 231 / 258 | 223 / 250 |
| 1500 | 2987 | 1210 / 1366 | 1168 / 1287 | 587 / 655 | 407 / 545 |
| 2500 | 4943 | 1902 / 1981 | 1532 / 3015 | 778 / 845 | 605 / 704 |

Switching views in the open tab took the following times over 25 rounds. The tester selected a paper in each view before stopping the clock.

| Papers | Timeline 0.7.0 | Timeline 0.8.0 | Desk 0.7.0 | Desk 0.8.0 | Graph 0.7.0 | Graph 0.8.0 |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 49 | 53 / 68 | 53 / 82 | 62 / 107 | 66 / 95 | 46 / 67 | 47 / 62 |
| 1500 | 226 / 325 | 213 / 303 | 364 / 419 | 354 / 509 | 243 / 304 | 223 / 339 |
| 2500 | 311 / 382 | 339 / 747 | 575 / 651 | 572 / 852 | 362 / 453 | 384 / 427 |

### Interaction

Each cell shows the 95th percentile in milliseconds for 0.7.0 / 0.8.0. There were 500 samples per action, size and version. Frame intervals come from a ten second pan and zoom in the first round of each launch. Following a reference includes the return from Zotero to the graph page. Waiting for the separate Citations pane is timed below.

| Papers | Select | Filter | Follow | Back | Frame interval |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 49 | 44 / 43 | 29 / 29 | 44 / 44 | 52 / 51 | 15 / 15 |
| 1500 | 75 / 76 | 59 / 55 | 53 / 59 | 68 / 74 | 15 / 15 |
| 2500 | 105 / 113 | 87 / 95 | 67 / 71 | 77 / 87 | 22 / 24 |

### A growing library

Each launch grew one library from 20 to 100,000 papers. The first 21 papers had cached citation data. The same 20 papers stayed in a collection. Opening the whole library above 2,500 papers meant seeing a usable overview, checking counts and selecting a row. Times below are median / worst in milliseconds.

| Action | 0.7.0 | 0.8.0 |
| --- | ---: | ---: |
| Reopen the 20 papers in an otherwise empty library | 141 / 708 | 141 / 336 |
| Reopen those 20 papers at 100,000 | 147 / 227 | 139 / 201 |
| Open one paper at 100,000 | 154 / 259 | 136 / 223 |
| Show its Citations pane after selecting it | 716 / 907 | 731 / 949 |
| Open the overview at 10,000 | 224 / 272 | 209 / 258 |
| Open the overview at 50,000 | 617 / 980 | 598 / 819 |
| Open the overview at 100,000 | 1125 / 1427 | 1118 / 1409 |
| Filter to unfiled papers at 100,000 | 829 / 1203 | 963 / 1167 |
| Page forward at 100,000 | 41 / 210 | 40 / 199 |
| Search for the last item by key at 100,000 | 1156 / 1294 | 1163 / 1377 |
| Open that result as a graph | 401 / 503 | 416 / 509 |

In five further checks at 100,000 papers, the overview showed progress in 415 / 471 ms. Typing replaced the old results with a busy message in 33 / 41 ms. Closing a tab during an active search stopped that request in 263 / 469 ms. Each cancelled request returned no result.

### Where it slowed down

Reopening a graph was faster at 1,500 and 2,500 papers. First opens varied considerably. At the detail limit, the slowest cold start took 3.0 seconds. Going back at that size rose from 77 to 87 ms at the 95th percentile and the frame interval rose from 22 to 24 ms. The longest single frame intervals at 49, 1,500 and 2,500 papers were 80, 66 and 171 ms in 0.7.0 and 240, 100 and 168 ms in 0.8.0. A short pause is possible even in a small graph.

Filtering to Unfiled at 100,000 was slower in all five paired launches. Two more pairs with reversed launch order reproduced the difference, with medians of 809 and 928 ms. Across all ten launches per version, including three pilot pairs, the medians were 832 and 922 ms. In this fixture, 99,980 papers match. Both versions revisit every paper in batches of 512, update all three filter counts and retain matching IDs for paging. The new [search code](../src/scopeSearch.js) makes extra per-item calls. These end-to-end timings include Zotero data access and event processing, so they cannot isolate the cost of those calls. Keep this case in future comparisons.

Two other median increases above 10% were smaller in absolute terms. Opening a subset at 5,000 rose from 132 to 155 ms. Opening one paper at 25,000 rose from 123 to 137 ms. Both actions were within 20 ms of the baseline at 100,000.

### Memory and repeated use

These are whole-process resident memory samples, including Zotero, its caches and the test driver. At 20 papers in the growing library the median rose from 1,028 to 1,148 MiB. At 100,000 the medians were 1,649 and 1,648 MiB. The largest samples in the paired runs were 2,055 MiB for 0.7.0 and 1,918 MiB for 0.8.0. Samples can miss brief peaks.

In a separate [two-hour test](../dev/scenarios/soak.js) Zotero opened, edited and closed the same collection 30 times. Each cycle switched views, turned a PDF page, saved a tag, typed a Desk note and closed the tab immediately. The first five cycles also imported 1,000 papers in total. Every note reached disk. No closed tab or detached section remained registered at a checkpoint. Median resident memory was 184 MiB in cycles 6 through 10 and 193 MiB in cycles 26 through 30. A [separate check](../dev/scenarios/retention.js) released the entries, hosts, browsers and documents of five closed tabs after forced collection. These checks cover specific lifetimes. They cannot rule out every leak.

## Focused regression tests

- Two simulated disk failures left the last saved answer intact. The Desk tests checked final edits on close, simultaneous changes and recovery from damaged files.
- At 1,500 papers, metadata preparation took 1,500 calls instead of 15,000. For a cached second visit to one paper in a 5,001-paper graph with 500,100 references, the citation lookup returned all 100 incoming and 100 outgoing links without a second full scan.
- With 10,000 collections, the unchanged filter summary on the next page fell from 493,039 bytes to zero. A missing acknowledgement still triggers a full response.
- A high-vocabulary fixture with 1,500 papers took a median 44 ms to cluster, down from 2,892 ms over three Node runs. These are isolated calculations. Forty seeded graphs and 80 multilingual fixtures checked that the resulting links, topics and timeline assignments stayed consistent.
- Zoom to Fit included all cards at 1,100, 1,500 and 2,500 papers across three orderings. A simulated drag on 1,500 cards only rewrote paths connected to the moved paper.
- The model stops at 30,000 computed relations or five million candidate shared-reference pairs. The tests cross each boundary and check that an incomplete graph cannot appear as a complete one.

## Package and compatibility checks

The local release test covered 19 scenarios and 121 steps, including both themes, the Library and Graph readers, generated PDFs, selection, nested collections, upgrades and plugin shutdown. [The test driver](../scripts/zotero-test.mjs) installs the built XPI when passed `--xpi`. The [GitHub test matrix](https://github.com/julianschelb/zotero-citation-graph/actions/runs/52556917610) passed on Linux and Windows with Zotero 8, 9, 10 and 11. Two earlier Windows runs exposed timing assumptions in the test setup. The reader scenario now waits for the library tree before sending Enter. A simulated import sets its provider identity before Zotero announces the item.

The timing and endurance runs started before the final artwork was added. Comparing the unpacked installers found changes in five icon files only. The final installer passed the functional checks with the new icons. Its SHA-256 is `b0a7c6b5dde6d8461e6c5197b21280229264057b65053c3f622e28e274730794`.

All of these were automated tests in disposable profiles or isolated code tests. They do not measure live catalogue performance, real user behaviour or memory use in every library.
