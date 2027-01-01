# Citation Graph 0.9.2 review

This review read every runtime file of [0.9.1](https://github.com/julianschelb/zotero-citation-graph/tree/v0.9.1), function by function, in seven groups: host lifecycle, the PDF reader and item pane, citation data, the page shell, graph rendering, Desk, and the tests and tooling. Each finding was traced to its callers and confirmed by a failing test or in Zotero before any code changed. The release keeps the saved Desk format, the citation cache, graph positions and Zotero commands of 0.9.1.

## Defects confirmed in Zotero

These four were reproduced in Zotero 10.0.11 with a new profile, fixed, and checked again.

| Finding | Change and regression test |
| --- | --- |
| After an ordinary quit, no graph tab came back. Zotero closes every tab while its window unloads, and the plugin recorded that as the user closing them. The test launcher force-quits, which reverses the order, so every scenario passed. | [The plugin](../src/plugin.js) leaves its list of open graphs alone while a window unloads. [Tab tests](../scripts/test-tab-session.mjs) cover both orders in which Zotero announces the window and closes the tabs. |
| The Citations section stayed empty after selecting another paper and coming back while the section was out of view. Zotero asks a section for a paper once and does not ask again for the paper it rendered last. | The section fills itself when the selection returns. [Section test](../scripts/test-zotero11.mjs), `sidenav` in Zotero. |
| A comment typed just before closing a graph tab was lost, with a "dead object" error. Zotero removes the tab's frame in the same turn, and its save callback cannot finish without the frame. | [The reader pane](../src/nativeReader.js) copies unsaved edits before the frame goes and writes them itself. [Reader tests](../scripts/test-graph-reader.mjs), `graph-reader` in Zotero. |
| Scanned PDFs showed blank pages on Desk cards. pdf.js reads its decoders for CCITT, JBIG2 and JPEG 2000 images from separate files, which the page cannot fetch. | A new host call, `pdfFile(kind, name)`, serves those files, the character maps and the standard fonts by plain file name. [Desk tests](../scripts/test-desk-cache.mjs), a generated scan in `desk-canvas`. |

## Found by reading, confirmed by a failing test

| Area | Finding | Change and regression test |
| --- | --- | --- |
| Library changes | Every saved highlight dropped the library's citation index and rebuilt each open graph. | [The index](../src/citationIndex.js) stays when only highlights, attachments or notes change. [Graph tabs](../src/libraryChanges.js) ignore annotation edits and indexed PDFs. [Scale tests](../scripts/test-data-scale.mjs), [host tests](../scripts/test-host-lifecycle.mjs) |
| Lookups | A long lookup stored nothing until its last request. A paper that no catalogue knows was asked for again on every lookup. One Semantic Scholar answer under another DOI marked the unknown papers of its batch as failed for good. | [The resolver](../src/resolver.js) stores every 200 papers, asks again for an unknown paper after 30 days or a corrected title, DOI or year, and shares each catalogue's pause between overlapping lookups. [Provider tests](../scripts/test-provider-batches.mjs) |
| Suggested works | Adding a suggestion that the library already held outside the collection made a duplicate. | [The import](../src/referenceImport.js) files the existing item instead. [Import tests](../scripts/test-reference-import.mjs) |
| PDF reader | Annotations made in other apps were missing in graph tabs. One failed save refused to close the pane forever and showed an alert on every refresh. | Import outside annotations before the reader mounts. Report a failure once. [Reader tests](../scripts/test-graph-reader.mjs), [library tests](../scripts/test-library-reader.mjs) |
| Startup | Disabling the plugin during startup registered menus after shutdown. A quick disable, enable, disable left it active. | [bootstrap.js](../bootstrap.js) runs startup and shutdown one at a time. [Order tests](../scripts/test-lifecycle-order.mjs) |
| Tabs | A deleted or trashed collection left its graph on screen. A renamed collection kept the old tab title. A jump to a paper was lost while the tab's page loaded. | Close the tab as Zotero does for a deleted PDF, rename it, and keep the jump. [Host tests](../scripts/test-host-lifecycle.mjs) |
| Host boundary | The page could mark a save as the final snapshot of a closing tab and skip the size limit. An export could carry any file extension. | Only the host marks a tab as closing. Exports are PNG, CSV or JSON. [Bridge tests](../scripts/test-bridge.mjs) reject foreign, malformed, inherited and outdated messages. |
| Page | A view that failed to build left a blank tab that ignored later refreshes. A refresh reset the list's scroll position and keyboard focus. A failed export said nothing. In a narrow window the first click on the sidebar button did nothing. | Show the failure and build on the next refresh, keep scroll and focus, report the failed write, open on the first request. [Page tests](../scripts/test-ui.mjs) |
| Keyboard | Every paper row was a tab stop. Suggested works had no keyboard access. Several buttons showed no focus ring. | The list is one tab stop, Enter or the Menu key opens a suggestion, every button shows its ring. |
| Graph | Landmarks dimmed the whole graph when the selected paper was in a hidden group. Topics beyond the tenth were listed as Unconnected. Topic names got a capital after every ß or ł. A drag during "Arranging papers…" saved the provisional rings as the Constellation. | [Layout tests](../scripts/test-graph-layouts.mjs), [view tests](../scripts/test-views-scale.mjs) |
| Desk | One click in a second window sent every later edit of the first to a conflict file. Delete pressed in the sidebar removed the selected card. An imported note with formatting but no text kept the Desk from opening. A view saved by a newer version was replaced by an older backup. | [Storage tests](../scripts/test-desk-cache.mjs), [board tests](https://github.com/julianschelb/zotero-citation-graph/blob/v0.9.2/scripts/test-desk-board.mjs), [state tests](https://github.com/julianschelb/zotero-citation-graph/blob/v0.9.2/scripts/test-canvas-state.mjs) |
| Desk speed | Every card started its own pdf.js worker and read its file again for each page. Undo rendered every PDF again. Each pointer move of a drag rebuilt all connections. Each pan wrote the whole Desk. | One shared worker, a bounded store of drawn pages, pages kept through Undo, only the moved card's arrows, and the camera saved with the next edit or on leaving. |
| Toolbar | The Layout button had lost its icon, which left an uneven gap. | A [page test](../scripts/test-page-contracts.mjs) fails when a requested icon has no drawing. |

Small alignment fixes: the Items header, the overview heading and status separators that could start a wrapped line.

## Behavior you may notice

- The PDF beside a graph stays open when you clear the selection or select several papers. It changes when you select another paper.
- A paper that no catalogue knows is asked for again after 30 days, after you correct its title, DOI or year, or when you look it up from its Citations section or the graph.
- A graph tab closes when its collection is deleted or moved to the trash.
- With more than ten topics, the remaining ones are grouped as Other Topics.
- With more than 300 selected papers in a large Constellation, Landmarks pins the 300 most cited.

## Measurements

Timings come from the Node fixtures in `scripts/`, not from Zotero.

| Case | 0.9.1 | 0.9.2 |
| --- | ---: | ---: |
| Citation index after a saved highlight, 100,000-item library | 311 ms | 1.7 ms |
| Cache writes during a 2,500-paper lookup | 1 | 13 |
| Papers kept when that lookup is cancelled at its last request | 0 | 2,400 |
| Requests for 100 papers no catalogue knows, on the next ordinary lookup | 200 | 0 |
| Library scans during a burst of changes | 33 | 2 |
| Paper reads when a graph exceeds its relation budget | 5,000 | 2,500 |
| Typical cached paper | 11,070 bytes | 9,419 bytes |
| Folder left by a passing test run | 30 MB | under 1 MB |

`node scripts/bench-model.mjs` shows no change in building a 20-paper collection inside libraries of 20 to 100,000 items. `landmark-comparison` with `scripts/compare-landmarks.mjs` found every paper position, citation direction, zoom and pan of a 300-paper Constellation identical to 0.9.1.

| Code | 0.9.1 | 0.9.2 |
| --- | ---: | ---: |
| Runtime JavaScript files | 50 | 50 |
| Lines including comments and blank lines | 13,400 | 13,949 |
| Offline test suites | 33 | 40 |
| Documented host calls | 33 | 34 |

Lint now fails on warnings and reports parameters that nothing reads. `npm test` runs every suite before it reports which ones failed.

## What ran in Zotero

On macOS 15.8.1 with Zotero 10.0.11, each in a new offline profile: `selftest`, `sidenav`, `citations`, `graph-reader`, `library-reader`, `desk-canvas`, `desk-scopes`, `pdf-edges`, `interaction`, `navigation`, `overview`, `edgecases`, `readiness`, `retention`, `structure`, `small-motion`, `landmark-motion` and `landmark-comparison`. The tag workflow repeats its scenarios on Zotero 8 to 11 on Windows and Linux.

Three checks ran outside the scenario list: an ordinary quit with a graph tab open, followed by a look at the saved preference; JPEG 2000 and CCITT scans on Desk cards, measured by the share of dark pixels; and closing a tab in the same turn as a new comment.

## Left open

- For a paper without a DOI, the OpenAlex title match accepts the top hit without comparing authors. A preprint DOI never matches the published record. Both need a comparison against the live catalogues before the rules change.
- Outside Constellation, hovering a paper still restyles every dot and link.
- Above 500,000 cached reference records, each newly selected paper scans all of them. The limit is a memory budget.
- `buildRelations` and `citationLayer` each visit every bibliography of a graph.
- `src/plugin.js` and `DeskCanvas` still hold several jobs each. The page-image cache on disk has no caller in the canvas Desk.
- A save that Zotero has already begun at the instant its tab closes can still be cut short. Edits not yet handed to Zotero are safe.
- Between two windows, a changed display option still counts as a Desk edit.
- Shift+Arrow does not extend the selection in the Items list, though the shortcut help says so.
