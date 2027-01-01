# Citation Graph 0.4.0 production review

27 December 2026 · [Readiness plan](PRODUCTION-READINESS.md) · [Test matrix](READINESS-TEST-MATRIX.md) · [Recovery instructions](USER-GUIDE.md#recover-a-saved-view)

**Decision • Ship 0.4.0 for Zotero 8 through 11.** No release-blocking failure remained in the checks below. The package passed 59 syntax checks, lint, 15 automated test suites and verification of the 36 distribution files. The release includes the navigation changes and the fixes listed here.

- For 1,500 papers, median time to the first usable graph fell from 7,323 ms to 885 ms on the reference Mac. The largest full graph benchmark used 2,500 papers. In larger or denser libraries, use search to open a smaller set. At 100,000 papers the picker opened in a median 719 ms.
- The release checks cover clean installs, upgrades and recovery from failed saves. Keep a backup of the Zotero data directory before upgrading. Preserve pending edits if a write fails.
- The simulated study and compatibility runs have limits. Real group permissions, a human pilot and lower-memory hardware remain unverified. External providers can return incomplete evidence. The maintainer should repeat these checks as those environments become available.

## What changed after testing

| Finding and reproduction | Fix and evidence |
|---|---|
| Critical · In the navigation preview, closing after 0, 250 or 499 ms lost the last note or card movement. Only the 501 and 900 ms cases survived. | Capture the final editor and camera state on close, order reads and saves for the same file and ignore stale messages. The `readiness` scenario reopens all five notes and compares their text and card positions. `test-desk-close` checks delayed messages, window close and shutdown. |
| Critical · Closing two windows on a full disk retained only the second failed save in memory. | Keep every pending draft. A successful retry keeps the other draft as a conflict copy and the previous good file as a backup. `test-desk-cache` fails the first retry too. Storage failures are simulated. Quit only after saving or exporting pending edits. |
| Major · In another window or after a restart a smaller selection could inherit the wrong Desk. Initial rollback testing also duplicated selection tabs in the old version. | Store selection identity separately from tab scope. Validate keys, reject stale writes and preserve conflicting edits. Verify with `test-model-scale`, `upgrade` and `lifecycle`. |
| Major · A stale Citations row could select the old destination after clearing the cache. An initial fix also rejected current rows during refresh. | Recheck the selected paper and live relation on activation. `interaction` tries a detached row and `navigation` follows a current row in Timeline. |
| Major · A delayed lookup of A and B could remove both links found across overlapping batches A+B and B+C. Ambiguous identities could also give a different answer in a smaller scope. | Keep the latest answer for each item and the independent answers from both batches. Recheck edited identities, reject ambiguous owners and keep known provider data through partial failures. `test-provider-batches`, `test-resolver-review` and `edgecases` check the exact directed links. |
| Major · The second write in a status batch failed. SQLite rolled back but live tags could disagree with the database, especially on Zotero 8. | Change the papers in one transaction. Reload affected tags after rollback. Zotero 8 separately allocates and, on failure, purges the unused new tag. `edgecases` compares database state and memory before retry, then checks unrelated tags. |
| Major · An import in another library could restart the same identity scan repeatedly. Five refreshes during search could cancel five successive result pages. | Limit invalidation to the affected library where possible. Include new candidates during a scan. Finish the current search and combine pending refreshes. `test-imports` checks freshness, deletion, ambiguity and cancellation. |
| Major · Large collections blocked input during simulation. Repeated selection, rendering and sidebar work exceeded the response target. | Start with provisional coordinates, cancel superseded work and render a window of sidebar rows. Limit expensive relationship expansion before allocation. Compare `benchmark`, `scale` and `library-scale` below. |
| Moderate · An old preview could survive replacement of a PDF. Full Desk snapshots made typing more expensive as the Desk grew. | Include library, attachment identity and file version in thumbnail checks. Bound the render queue, dispose of object URLs and copy affected fields for undo. `test-desk-cache` and `test-desk-notes` exercise replacement, undo and teardown. |
| Moderate · Sorting could leave the first paper offscreen. The first automatic arrangement could prevent returning to the starting layout. The selected title and status controls could be obscured. | Start a new ranking at the top, keep the first arrangement, use the short graph label if necessary and let the footer wrap. Compare `interaction`, `navigation`, `selftest`, `test-graph-layouts` and the walkthrough below. |
| Major · The tab registry was empty, but weak references showed 30 closed browsers still reachable through native citation rows. | Store the tab ID, drop the listeners with the rows and separate discarded native sections after disconnection. The `retention` test failed on the earlier archive and passed after the fix. See the memory measurements below. |

### Review coverage

The code review followed the startup, data, rendering and storage paths in the published source, local navigation preview and candidate changes. The test scripts and distribution workflow received a separate pass. This was an engineering review with independent model-assisted checks. It is not a third-party certification.

| Production files | Checks and disposition |
|---|---|
| `bootstrap.js`, `src/plugin.js`, `prefs.js`, `manifest.json`, `locale/en-US/citation-graph.ftl` | Registration, message origin and arguments, allowed destinations, current scope and library, permissions, native toolbar, tabs and shutdown. Checked rapid disable and re-enable while an edit was pending. |
| `src/model.js`, `src/resolver.js` | Traversal, ownership, uncached items, catalogue coverage, direction, aliases, edge limits, cancellation, failures and index invalidation. Compared hand-computed results with the app, pane, menus and CSVs. |
| `src/desk.js`, `content/deskview.js`, `content/desknotes.css` | Editor, zoom, drag, undo, retained resources, save ordering, schema and recovery. Checked stale render results, generated PDFs, file limits and damaged state. |
| `content/app.js`, `app.css`, `graph.html`, `navigation.js`, `scopepicker.js`, `preferences.js`, `preferences.xhtml`, `zotero.css` | Input focus, navigation history, explicit export scope, literal text, spreadsheet formula protection, async responses, settings and theme integration. Checked both page events and native destinations. |
| `content/analysis.js`, `graphlayouts.js`, `graphview.js`, `viewport.js` | Clustering, graph coordinates, label placement, responsive drawing, cancellation, drag, hit targets, lineage and fit. The four graph layouts, Timeline and Desk preserve the chosen paper on the duplicate-label fixture. |
| `content/icons/*`, `content/lib/*`, `LICENSE`, packaging scripts and workflow | Checked asset inventory, licenses and D3 7.9.0 against its upstream distribution. The build uses an explicit 36-file list and fixed archive metadata. Test fixtures, development drivers and Node dependencies stay outside the XPI. |

## Library and failure tests

- **L01 to L03 and L08 to L10.** Empty, single and mixed selections, unknown dates, duplicate labels, cycles, bridged clusters, ambiguous titles, DOI aliases and multilingual data. For GECToR the standard sample has three references and six citing papers. Searching for Neubig returns three. The hand-checked fixture verifies exact keys, including outside-scope references and distinct relationship types.
- **L04 to L07.** Separate scale and structure runs. The structure fixture has 553 distinct papers, 1,000 siblings, 500 initially empty branches, a 200-level branch and one book with 20 memberships. Rename and move the branch while a paper is selected. Follow a reference and return five times while importing 1,000 additional books. Check the original count, selection and updated paths.
- **L11 to L14.** Simulated read-only checks and duplicate keys in different libraries, actual status writes in disposable libraries, mixed tabs, generated two-page PDFs, view changes and repeated closes. The `pdf-edges` scenario exercises a metadata-only paper, missing and damaged files and three valid attachments. Replacing a two-page portrait PDF with one landscape page while panning invalidated the old image, rejected a delayed write and restored the new page on reopen. A separate four-card test on macOS, Zotero 8 through 11, showed metadata for a password-protected PDF without caching a preview. Both portrait and 90-degree rotated image-only PDFs displayed both pages with the expected orientation. For a paper with two PDFs, the Desk card and native reader used the same attachment as Zotero’s best attachment. These generated examples do not cover the full range of scanners and PDF encoders.
- **F01 to F05.** Small exact relationship cases, author and density cutoffs, large layouts, undo and history limits. Test one below, at and above 8,388,608 UTF-16 code units for state, 600 KiB for a thumbnail and 80 MiB for PDF input. Inject malformed files and write failures. Exercise adjacent timing boundaries for tab closure.
- **F06 to F09.** Delayed responses, cleared storage, duplicate imports, provider errors, batch boundaries, keyboard menus, PDF return, resize during Unicode input, and hidden-group exports. Requested widths were 690, 900, 1099, 1100, 1101 and 1440 pixels. Zotero 10 reached all six on macOS. Zotero 11 enforced a wider minimum in this setup.
- **Live services.** An opt-in probe used only three public papers. All three resolved. OpenAlex provided both expected relationships. Semantic Scholar rate-limited a request, so one result remained incomplete. Offline stubs also checked malformed, reordered and partial replies, timeouts, 404, 429 and server errors. Offline navigation and scale runs use preloaded or deliberately missing evidence.

## Performance

### Graph, Timeline and Desk

Reference machine • Apple M1 with 16 GB RAM, macOS 15.8.1, Zotero 11.0, light theme, 1440 × 900 requested window. Additional test instances were sometimes active on the same machine. These local measurements use nearest ranks for percentiles, including the lower middle sample for an even number of observations.

The 49-paper sample has 135 citation links. The 1,500-paper synthetic collection has 2,987. Five separate launches per size per build, each with a fresh profile and five tab opens, give five first opens and twenty warm opens. Each launch regenerates the same fixture with citation data preloaded. This excludes starting Zotero, importing papers, networking, completing thumbnails and waiting for the force layout to settle. The clock stops after selection and two animation frames. A blank canvas or spinner fails the test.

The 2,500-paper boundary case has 4,943 citation links. It ran on the final package only. The first three builds ran in alternating order. The 0.3.0 source matches the release tag. The preview includes navigation changes. The first 0.4.0 package preceded the additional rollback, import, recovery and interface fixes. The final package ran separately under the same protocol.

**Median / worst, milliseconds.** The last three columns measure view changes in the open tab, 25 of each per row.

| Papers | Build | First Graph | Warm Graph | To Timeline | To Desk | Back to Graph |
|---:|---|---:|---:|---:|---:|---:|
| 49 | 0.3.0 | 234 / 246 | 206 / 242 | 44 / 101 | 58 / 162 | 42 / 54 |
| 49 | Preview | 246 / 275 | 208 / 446 | 53 / 91 | 64 / 132 | 42 / 61 |
| 49 | First 0.4.0 | 245 / 252 | 210 / 233 | 47 / 93 | 56 / 135 | 41 / 73 |
| 49 | Final 0.4.0 | 228 / 238 | 208 / 235 | 42 / 54 | 53 / 80 | 40 / 53 |
| 1,500 | 0.3.0 | 7,323 / 7,557 | 646 / 1,085 | 366 / 650 | 489 / 1,227 | 388 / 653 |
| 1,500 | Preview | 7,778 / 8,194 | 645 / 960 | 387 / 519 | 508 / 654 | 393 / 683 |
| 1,500 | First 0.4.0 | 901 / 1,033 | 584 / 731 | 200 / 344 | 366 / 409 | 215 / 296 |
| 1,500 | Final 0.4.0 | 885 / 962 | 565 / 613 | 191 / 225 | 338 / 379 | 206 / 249 |
| 2,500 | Final 0.4.0 | 1,188 / 1,244 | 826 / 874 | 287 / 321 | 565 / 628 | 298 / 355 |

**95th percentile / worst, milliseconds.** Each row includes 500 selections and 500 filter changes, plus 500 follows and 500 returns where those commands exist. Follow and return measure local navigation without time reading menus. Pan and zoom ran for ten seconds per launch. The last column reports the frame interval.

| Papers | Build | Select | Filter | Follow | Return | Pan / zoom | Frames |
|---:|---|---:|---:|---:|---:|---:|---:|
| 49 | 0.3.0 | 46 / 204 | 35 / 104 | n/a | n/a | 17 / 169 | 3,564 |
| 49 | Preview | 60 / 575 | 47 / 726 | 55 / 215 | 67 / 349 | 18 / 128 | 3,510 |
| 49 | First 0.4.0 | 45 / 84 | 42 / 290 | 45 / 85 | 54 / 133 | 19 / 119 | 3,507 |
| 49 | Final 0.4.0 | 43 / 104 | 39 / 130 | 40 / 78 | 45 / 105 | 15 / 83 | 3,626 |
| 1,500 | 0.3.0 | 214 / 776 | 195 / 467 | n/a | n/a | 121 / 319 | 667 |
| 1,500 | Preview | 199 / 334 | 199 / 412 | 219 / 328 | 215 / 326 | 114 / 303 | 665 |
| 1,500 | First 0.4.0 | 74 / 133 | 65 / 195 | 56 / 107 | 79 / 132 | 22 / 212 | 3,426 |
| 1,500 | Final 0.4.0 | 68 / 128 | 57 / 93 | 49 / 96 | 66 / 125 | 22 / 119 | 3,478 |
| 2,500 | Final 0.4.0 | 97 / 161 | 91 / 140 | 71 / 102 | 92 / 150 | 30 / 155 | 2,390 |

The proposed budgets for 49 and 1,500 papers were met. Changing only the simulation still left selection near 158 ms at the 95th percentile in an exploratory run. Hiding unrelated lines while filtering or selecting in a dense view brought that cost down. Clearing the filter or selection restores them. A provisional layout can move while a user works. Dragging a paper cancels pending automatic placement.

### Total library size versus active papers

Zotero 10.0.11 on macOS, final XPI. One disposable profile grew through seven tiers. Each tier used five opens of each scope, with four warm reopens. The same 20 papers form a chain. A 21st unfiled paper cites the first paper. Other additions are unfiled articles without cached references. This isolates growth of the host library from the number of cached citations.

**Median / worst, milliseconds.** Full means a rendered graph through 1,500 here, then the first usable search page. The Citations column times the populated pane after clicking the single paper. Subset ends at a selected paper in a separate tab.

| Library | One paper | Fixed 20 | Warm 20 | Full | Citations | Key search | Subset |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 20 | 160 / 179 | 185 / 262 | 185 / 238 | 170 / 253 | 844 / 962 | n/a | n/a |
| 1,500 | 121 / 127 | 134 / 178 | 132 / 149 | 553 / 564 | 688 / 733 | n/a | n/a |
| 5,000 | 127 / 151 | 129 / 174 | 129 / 174 | 171 / 196 | 724 / 784 | 294 / 303 | 173 / 221 |
| 10,000 | 163 / 195 | 138 / 194 | 138 / 194 | 252 / 305 | 818 / 966 | 333 / 357 | 208 / 275 |
| 25,000 | 116 / 142 | 153 / 192 | 145 / 192 | 292 / 302 | 713 / 787 | 453 / 454 | 242 / 254 |
| 50,000 | 126 / 142 | 177 / 201 | 139 / 199 | 449 / 488 | 778 / 838 | 691 / 704 | 350 / 361 |
| 100,000 | 125 / 132 | 134 / 153 | 131 / 153 | 719 / 809 | 845 / 1,121 | 1,196 / 1,270 | 465 / 514 |

All 50 checks passed, with zero catalogue requests. Peak sampled process memory was 1.99 GB against a 2.2 GB test ceiling. The full-library search scans metadata in batches and can take longer than opening the picker. A previous run stopped during seeding when Zotero assigned the same random key to two generated records. The test now assigns unique keys to its own articles. The interrupted run is excluded.

The app offers the picker above 2,500 papers, above 30,000 computed edges or above five million shared-reference pair visits. It displays the reason, keeps the full scope and opens up to 500 chosen papers in a separate tab. A sufficiently dense subset can still require narrowing. The 100,000-paper result measures browsing, searching and opening a subset. Attempting to draw all 100,000 at once falls outside the supported range.

In isolated model experiments on 100,000 cached items, the median one-paper build fell from 21.1 to 0.18 ms. The first library lookup took about 322 ms and a repeated lookup about 0.02 ms. A 1,500-item sparse model build rose from 16 to 24 ms with deterministic grouping, while dense coupling at 1,000 improved from 215 to 72 ms. These timings exclude the real window. Restricting bare key queries to exact keys would miss substring matches in other titles, so the picker still searches all supported fields.

## Simulated use

The first evaluation used two independent first-look reviews in reverse build order. For each of the published version, preview and early candidate the reviewers considered 32 prompts in total. Eight readings per build had visible ranking, direction, bridge or chronology evidence. The other 24 needed interactions. The published screenshots showed a different collection size. These observations cannot establish comparative completion rates.

A second evaluation used two fresh simulated reviewers with independent disposable profiles in Zotero 10 light mode and Zotero 11 dark mode. They drove buttons, typed, selected supplied native menu labels and inspected screenshots at each step. The fixture added an uncatalogued chapter to the 49 papers. Review B included changes made after review A. Native popup behavior, stored tags, files and library return buttons were checked separately with deterministic tests. Prompt access, the limited action set and the simulated participants mean these results are exploratory.

| Task pair | Review A | Review B | Evidence and remaining friction |
|---|---|---|---|
| Rank and GECToR directions | 2/2 | 2/2 | Brown 1993 had 12 local citations. Both distinguished the three predecessors from six citing papers. |
| Bridge and earliest date | 2/2 | 2/2 | Reviewers chose Sultan and Vinyals by following cross-group edges. Both found Kuhn 1955. A had to use Timeline after sorting left another paper in view. B saw the earliest paper after sorting. |
| Batch reading status and export prediction | 2/2 | 2/2 | Both selected the three intended records. Shift-click adds individual papers. Both correctly predicted that hidden groups remain in CSV files. The deterministic test checks the actual rows. |
| Find a chapter and record a manual connection | 2/2 | 2/2 | Both found Katz 2007, recognized missing evidence and linked it to Brown. |
| Desk, PDF page and arrangement | 2/2 | 2/2 | A used Undo when the original layout command was unavailable. B restored the starting arrangement directly. Both created a linked note and group and reached page two. |
| Keyboard filter and narrow-window return | 2/2 | 2/2 | Both located three Neubig papers and returned to the selected PDF. B could still see the status control after resizing. |
| Collection path and shared-library permissions | 1/2 | 1/2 | Both reached the correct branch. A live shared library was unavailable. Permissions were separately simulated with forced write failures. |
| Outside reference and both kinds of note | 2/2 | 2/2 | Both opened Malmi from a one-item view, returned and located both notes. Local counts now say “here”. A zero local count can still have library destinations under **Go To**. |

Each reviewer reported 15 completed tasks and one unavailable task. The exercise used “read” as an available status and a real collection path. The scripted fixture separately checked “screened” and similar branch names. Some interactions used a controller retry or direct tab return. These counts do not measure unaided human success. The initial controller's generic right-click did not display a menu. A dedicated native menu test checks the keyboard and a secondary-button context event. No real researchers participated.

## Release verification

| System | Versions | Evidence |
|---|---|---|
| macOS 15.8.1 | 8.0, 9.0, 10.0.11, 11.0 | Installed-archive runs of `edgecases`, `interaction`, `readiness`, `navigation`, `pdf-edges` and `retention` on all four. Extra toolbar, multiple library tabs, structure, PDF, lifecycle and source self-tests on the relevant hosts. |
| Windows x64 | 8.0, 9.0, 10.0, 11.0 | All 22 edge cases, 5 interaction checks, 6 close checks and 2 retention checks on each. |
| Linux x86-64, Xvfb | 8.0, 9.0, 10.0, 11.0 | Same four scenarios on each, including native popup events. |

The [platform workflow](https://github.com/julianschelb/zotero-citation-graph/actions/runs/52036953565) produced the same bytes as the local archive. A previous Linux run timed out waiting for a keyboard menu on Zotero 10 under bare Xvfb. The test now runs with Openbox, sends the keystroke before writing the screenshot and requires a handled event and a native `popupshown` for both keyboard and mouse. The earlier failed run is excluded. Two earlier runs with the revised menu test passed before the retention regression was added. Other harness fixes included waiting for the Windows launcher and checking the new count label. On macOS, one earlier Zotero 9 caption test measured a selected label, cleared the selection and clicked the old coordinates. The revised test measures a visible label after clearing. It passed all four versions and a second run on 9.

**Upgrades.** An initial fixture failed after the old editor had been given 1.5 seconds to save. Probes found the file still incomplete at that point twice in three tries. The revised test checks the legacy file before quitting. With the earlier candidate, four backed-up 0.3.0 profiles passed upgrade to 0.4.0, another edit, restart and return to 0.3.0. Each had two tabs, a Unicode note, a manual link, a saved position, a status tag and 12 PDFs. The final archive passed an in-place install through Zotero 11's Add-on Manager on a restored profile, followed by two restarts, edits and a return to 0.3.0. Both open tabs and the saved work were preserved. Disable and immediate re-enable restored the final edit on Zotero 10 and 11.

Each two-hour session ran 30 open, use and close cycles. Each cycle used Graph, Timeline, Desk, a page turn, a status change and a note edit immediately before close. The first five cycles also imported 200 papers each. Every saved note matched its cycle, with no remaining graph tabs, return registrations, openings or item-pane sections after closing. The medians compare resident process memory at cycles 6 to 10 and 26 to 30. The earlier interrupted sessions are excluded.

| Zotero | Seconds | Early MiB | Final MiB | Peak sampled MiB | Median change |
|---|---:|---:|---:|---:|---:|
| 10.0.11 | 7,200 | 382 | 439 | 440 | 14.7% |
| 11.0 | 7,200 | 345 | 363 | 365 | 5.4% |

**Memory investigation.** A process memory increase during an earlier session prompted a separate 30-cycle test. The diagnostic took weak references to each tab entry, browser, document, page app and Desk page renderer. Every five cycles it asked Gecko to minimize memory and measured allocated heap. On Zotero 10 the earlier build kept all 30 entries and browsers alive even though its registry was empty. Scope isolation traced this to citation rows retaining the tab through their listeners. The final package resolves the tab by ID at click time and clears the rows on destruction. After native disconnection it separates the discarded sections so a surviving section cannot retain the entire pane.

In the accelerated test, all five categories had zero live references at every sample on both hosts with the final package. Allocated heap from cycle 5 to 30 grew from 180.9 to 197.5 MiB on Zotero 10 and 125.1 to 132.8 MiB on 11. The earlier Zotero 10 result with the leak was 188.8 to 236.7 MiB. A separate control with selection rendering suppressed grew from 166.7 to 185.1 MiB. The two-hour tests above never forced collection.

Zotero 10 crossed the 10% investigation threshold for resident memory. Median usage increased from 382 to 439 MiB, with most of that increase before cycle 17. Background benchmarks ran during the first half, and the final five samples spanned 435 to 440 MiB. The process measurement includes native windows, Zotero caches and the growing Desk. The separate control and weak-reference results support shipping the fix. They cannot explain every additional byte. Monitor longer sessions, especially on machines with less RAM.

The shorter `retention` regression opens five fully populated Citations panes, waits for native callbacks, then checks the page documents, host objects, tab entries and browsers after two memory collection passes.

**Build identity.** These checksums identify the tested builds. The preview digest covers a sorted manifest of file hashes in the frozen local snapshot.

| Input | SHA-256 |
|---|---|
| Published 0.3.0 XPI | `1895bcfc266495923bfdce1d65a7eef4876c4e763db4ac10aabd4078d535c698` |
| Navigation preview manifest | `dbc1c6197789c0c8fbbf6d4fb2986b8c4746fcd51bcdfcb28c1f0e967f7b6ac9` |
| First 0.4.0 benchmark XPI | `1b3023bee6b40628879efa14154e6d2e973e4c9e5b9f5178b632cab96ab2f092` |
| Archive before the memory fix | `5f68c13d2c0d9e8119be784f6e8ebce447d45a1a9a23f6bbd015ae04ce088231` |
| Final 0.4.0 XPI | `5632ebb6e61acb58e93ee2159642e81048f0a0d3aff5f9a75b230b19d4525ca4` |

### Reproduction

Use an empty checkout of the tagged version and an installed Zotero executable. The runner allocates disposable profiles and data directories and prints the path of each report. It disables sync. Keep the 100,000-item run on a machine with sufficient free memory and disk space. The long session takes two hours.

```sh
npm ci --ignore-scripts
npm run check
npm run lint
npm test
npm run build
npm run verify
git diff --exit-code -- updates.json
ZOTERO=/Applications/Zotero.app/Contents/MacOS/zotero
node scripts/zotero-test.mjs "$ZOTERO" selftest
for scenario in edgecases interaction navigation readiness structure pdf-edges scale lifecycle retention
do
  node scripts/zotero-test.mjs "$ZOTERO" "$scenario" --xpi || exit 1
done
CG_BENCH_SIZE=1500 node scripts/zotero-test.mjs "$ZOTERO" benchmark --xpi
node scripts/zotero-test.mjs "$ZOTERO" library-scale --xpi
node scripts/zotero-test.mjs "$ZOTERO" soak --xpi
```

Record the host version, archive digest and scenario report. A passing process alone does not count. The verifier checks the startup record, timestamps, scenario, version, registration, exact ordered steps and all step outcomes. The CI package must match the feed hash. A tag publishes the verified artifact from its build job.

### Remaining limits

- No live collaborative group, low-memory machine, Windows high-DPI visual inspection, screen-reader session or human pilot. Those need dedicated environments or participants. Long sessions sampled resident memory and live registrations. They cannot exclude every leak.
- Test cases cover representative combinations. The complete Cartesian product of library shapes, PDFs, hardware, concurrent edits and failures was not exercised. A forced OS termination can lose edits since the last durable save. If storage remains unavailable, copy pending work before quitting.
- The release maintainer should reproduce serious regressions in an isolated profile, preserve affected Desk files and pause distribution if data integrity is at risk. Repair with a higher version. Test an older XPI only against a copy of the pre-upgrade data.
