# Citation Graph 0.11.0 review

31 December 2026. The review starts at `9c940db` on `main`. The installer on `fix/stability-and-ui` identifies itself as `0.11.1pre1` so Zotero will exercise the upgrade path even from 0.11.0. The SHA-256 of the tested XPI is `cf5434dbd903cd0c29c3f05d62d2052e936c79a7acb95ac80cb7b4226a4a4540`.

## Readiness

The installer passed all 608 case runs, 175 sequences and 12 upgrades. These are simulated workflows with fixture data. The [open points](#left-open) include native dialogs, intermittent reader delays and the limits of the keyboard checks.

### Changes since 0.11.0

The findings below group related symptoms into [17 entries observed in Zotero](#defects-confirmed-in-zotero) and [four more from code review](#defects-found-by-reading).

| Area | Problem and change |
| --- | --- |
| Collection commands | Zotero 8 and 9 could use the whole library when you chose one collection. Both graph and lookup commands now use the selected collection. |
| Lookups | A long error made the window 207 px tall. It now takes 103 px. Cancel stops the request. Failed items stay available for retry. The disclosure follows the enabled services and names the data sent. |
| Reading | Releasing a pinned PDF now follows the selected paper. Loading a preview no longer shifts the sidebar away from the section you chose. |
| Saved views | Resizing a panel no longer looks like a conflicting edit. Each tab keeps its selection. Timeline remembers its position and a save can finish after the tab closes. |
| Graph and Timeline | Labels and dots have more room in narrow graphs, including the first frame after a refresh. Returning from Canvas brings the selection into view. Empty results suggest a next step. |
| Canvas | Save warnings leave the controls and draft accessible. Small cards show complete lines. Connection labels move outside gaps that are too small. |
| Controls and Settings | Buttons indicate open panels. Canvas rows and links are easier to reach by keyboard. Settings shows the stored count and lets you confirm or retry deletion. Group menus explain read-only access. |

### Review coverage

The local tests used disposable profiles, generated PDFs, fixture records and local replies. The driver refused one launch during a host version change. See [test isolation](#test-isolation) for the limit of what could be verified about host startup. No new dependency, merge, pull request, tag or release is part of this review.

| Check | Result and evidence |
| --- | --- |
| 1. Isolation | Separate [review branch](https://github.com/julianschelb/zotero-citation-graph/tree/fix/stability-and-ui) from the released commit. |
| 2. UI inventory | [Inventory](#interface-inventory) by surface, including failure, size and theme coverage. A question mark flags an unmeasured state. |
| 3. Use cases | [76 cases](#individual-cases), nine roles, both themes on each of four versions. A tenth role covers the upgrades. |
| 4. Replay | [175 seeded sequences](#seeded-sequences) of 40 actions each, including changes of window focus. |
| 5. Faults | [Recovery checks](#recovery-checks) cover all requested failures. |
| 6. Installation | [First use](#first-minute) starts without a key, a network connection or stored data. The [upgrade table](#upgrade-and-rollback) covers all 12 combinations. |
| 7. Original reports | Progress size, save handoffs and selection consistency were checked on the installed build. See [measurements](#measurements) for the observation boundaries. |
| 8. Regressions | [Defects](#defects-confirmed-in-zotero) include the reproductions. [Exceptions](#left-open) distinguish observed failures, safeguards added during inspection and timing issues. |
| 9. Visual evidence | [41 comparisons](#visual-checks) with both themes, [guide](USER-GUIDE.md), [screenshots](SCREENSHOTS.md) and [changelog](../CHANGELOG.md). |
| 10. Verification | [Build checks and platform runs](#build-checks-and-platform-runs) identify the package and the commits tested. |
| 11. Attribution | Checked commit messages, added text and author trailers. Existing titles in the sample bibliography are unchanged. |

## Defects confirmed in Zotero

A normal successful lookup already fitted. Mixed results did not. Closing a tab during a write caused a late reply to read an object from a closed page. Releasing a pinned PDF could leave it showing the preceding paper.

| Finding | What changed and how to repeat the check |
| --- | --- |
| With no graph in front, a result with two papers found, three incomplete and seven unknown opened a 300 × 159 px window. A write error containing a long file name reached 300 × 207. The error decoration also requested a missing image on macOS. | [Lookup windows](../dev/scenarios/lookup-notice.js) supplies both responses, measures the native window and checks the text. One row now carries the cause and both counts. Long messages give a recovery action. The full error goes to the log. A text mark replaces the missing image. Both examples measured 300 × 103 on Zotero 10 in both themes. |
| With a paper pinned, selecting a second row and releasing the pin left item 1 displayed beside item 2 on 0.11.0. | W02 and R06 release the pin before making another selection. The reader immediately follows the current record. The audit checks the native attachment’s parent ID and whether the PDF page contains visible ink. |
| E11 closed a tab during a write. The late reply raised a dead object error in the host. A single-surface test missed it. | The host keeps the request ID before yielding to the save. E08–E16 delay and fail real file writes, close the editing tab, reopen it and alternate focus between two windows. They check the saved content and the other surfaces. I did not reproduce a surviving conflict between two live editors on the original release. |
| The Zotero 8 and 9 collection menu could open or look up the entire personal library. Both menu commands returned a library scope when the selected collection and library both had ID 1. | [Menu access](../dev/scenarios/menu-access.js) intercepts both commands before an external request. The host now reads the single row supplied by earlier versions and the row list on newer ones. A missing row gives no scope. A [regression](../scripts/test-host-lifecycle.mjs) also refuses a deprecated getter and checks a group collection. |
| N01 found no next step in an empty library. N03 did not disclose the transmitted fields on keyboard focus. A graph kept naming both catalogues after the second was disabled. | The empty panel gives three next steps. Focus and hover disclose the titles, DOIs and enabled catalogues. N03 changes the option without moving focus. N15 checks the unknown-paper message and the recorded destination with only OpenAlex enabled. |
| A slow lookup continued after dismissal. A service outage looked like a paper missing from both catalogues. | N04–N15 distinguish a request limit from an unavailable service. Offline, HTTP 500, malformed and silent responses all show “Service unavailable” and the number of items to retry. Unknown works have their own message. Cancel stops requests belonging to the reporting page. A retry preserves completed batches. Disabling the plugin stops the outstanding job and closes its window. |
| W01 could not distinguish open panes. W05 lost the keyboard focus ring. Some buttons, including both panel tabs, lacked tooltips. | The two native toggles have independent pressed states and keyboard stops. W01 and W05 measure the actual fill and focus indicator. The action checks require a name and a tooltip on visible toolbar actions. N15 and E12 check singular counts including a paper with a separate page pin. |
| R09 moved roughly 27 px away from Citations while the PDF preview above it acquired its final height. A resize from inside the preview ended the first correction too early. | A short-lived size observer keeps the requested section aligned. Manual scrolling, a new selection and closing the pane release it. R09 changes the preview height while navigating and checks the section position. |
| A narrow graph could put another paper’s dot under a title or let two rows of labels overlap. On returning from Canvas the selected dot could be offscreen at x = -8.63. | R01, R05, W07 and E15 compare actual label rectangles and dot positions after movement stops. Captions clear neighbouring dots and respect their second lines. W11 waits until the graph has a visible viewport before locating the selection. |
| R07’s heading could mean either references or citing papers. R10 kept a citation key after disabling citations. L09 made a local connection look like a library edit. A read-only group offered to create a subcollection. | The heading identifies missing references. The key follows the visible relations. Link in This View names the local operation. L09 and L10 check the permission reminder, disabled command and protection against writing to a group. |
| E08’s save warning covered controls. A saved connection label could disappear in the five-pixel gap between two cards. | The warning leaves the tools reachable. E08 clicks through recovery. Upgrade and board checks verify connection labels and hit areas. Closely spaced cards route the caption outside their ends. |
| On a 320 px Canvas, the heading and venue both inherited the paper title as a tooltip. The title itself stopped mid-text without an ellipsis. | [Compact cards](../dev/scenarios/canvas-actions.js) checks each field, before and after a resize. [Card tests](../scripts/test-desk-board.mjs) change the metadata in place. The number of complete lines depends on card height. |
| When fitting 320 papers in a 703 px Pathways tab, the closest pair overlapped by 1.08 px. Shrinking just the circles exposed three collisions between text and other dots. In one case the simulated line box ended 2 px above the painted baseline area. | [Graph details](../dev/scenarios/graph-details.js) measures all pairs and visible captions. Each column now contributes a scale limit from its closest neighbours. Caption placement reserves space for the outline and overhanging glyphs. At 21.7% zoom the closest circles had 0.65 px between them and the focal caption remained visible. A [layout regression](../scripts/test-graph-layouts.mjs) also checks 1,500 papers down to 6% and verifies that the coordinates do not change. |
| On Zotero 9 a redraw put the selected title over two dots and the neighbouring author and year. The next layout pass hid it. | Reapplying the size setting reproduced all four intersections before the next layout in both themes. Only the label layout can now restore that line. The narrow-width test and `graph-details` check this without waiting for the next frame. |
| At 320 px the Look Up link overlapped Zoom Out by 14 px. Multiline Canvas styles also leaked into the lookup message, increasing the status bar to 98 px. Selecting a paper after a retry could push navigation to a third row. | [Minimum width lookup](../dev/scenarios/lookup-actions.js) checks idle, progress, cancel, failure, retry and selection. The message has one row, navigation shares another with zoom. The close button and Details remain reachable. Canvas text wrapping is scoped to the card. |
| Seed 7, step 23, returned to the second tab with paper 13 in the item pane and nothing selected in the graph. The lookup row changed the saved viewport from 437 × 782 to 437 × 763.2. The two files differed only in selection, camera and the size used to centre it. | [The storage test](../scripts/test-desk-cache.mjs) reproduced a conflict when the frame alone changed alongside a selection. Frame size now counts as camera data. [The editor test](../scripts/test-editors.mjs) checks an empty selection and a selection of two against a stale handoff. E16 forces a real layer edit in the first window. The second tab reloads its own paper and keeps its row highlighted. |
| S01 opened Settings with a blank count and an inert delete command. S05 found no recovery advice after a failed clear. A working confirmation opened a second window measuring 508 × 119. | Bind handlers when the actual pane loads. Confirm next to the count with Cancel focused. S04 checks that cancellation preserves data and restores focus. S05 forces a storage failure, checks the remaining count and retries. The first inline layout overlapped its button targets by 4 px. Both targets are now separated. |

## Defects found by reading

| Risk | Regression and fix |
| --- | --- |
| A false value or empty string could look like a valid empty reference list. Transport outages could be reported as application errors. | [First lookup tests](../scripts/test-first-steps.mjs) reject malformed responses, retain retryable work and exercise cancellation during a retry and queued write. The deadline also covers transports that never report their own timeout. |
| A preference change while OpenAlex was pending could involve a second service that was off at the start. | [Provider batches](../scripts/test-provider-batches.mjs) changes the preference in both directions during a 201-paper job. The catalogue list may shrink between stages and cannot grow until the next lookup. |
| Removing a focused canvas could leave the remaining rows out of the tab order. An unlabelled connection lacked a keyboard stop. | [Host controls](../scripts/test-host-labels.mjs) keeps a surviving row or the disclosure reachable. [Page controls](../scripts/test-control-labels.mjs) checks the board name, section labels, tooltips and connector activation. |
| A pending theme sample, listeners and a menu outside the page could outlive the window that created them. | Closing the window now cancels the sample and disposes of the open menu. Lifecycle tests check teardown. S06 checks the native controls and registrations after disabling, restarting and uninstalling a disposable copy. |

## Behaviour you may notice

The [user guide](USER-GUIDE.md) and [changelog](../CHANGELOG.md) cover the visible changes. No new preference or runtime dependency was added. Existing collection, graph and canvas files retain their formats.

### First minute

The first walkthrough started with the README’s Install section and an empty disposable library. The toolbar offered Citation Graph and PDF next to New Note. Opening Citation Graph explained how to add papers, switch collection or clear the search. After adding two papers, the scenario cleared the selection to see Look Up on the status line. It focused that button and checked the keyboard focus ring and the description of what would leave the library before any request. Offline operation reported that the service was unavailable. Details explained how to retry. After cancelling a pending lookup, a retry with a local response drew the first citation without a key. Closing and reopening retained it. The second service could also be disabled while the graph stayed open.

The script locates controls by their identities. Its elapsed times measure the application and test driver, excluding human reading time. A separate review of the initial screens found the empty state gave too little guidance. A short action in place was sufficient in the second walkthrough. There is no forced onboarding tour.

### Test isolation

Every launch requested a new profile and sibling data directory with automatic sync off. The upgrade phases reuse just their own test pair. During testing the installed Zotero version changed from 10.0.11 to 10.0.12. One disposable profile contained Zotero’s default data path in its preferences after the change. It also had a partially initialised database in the designated temporary folder. The guard in [the driver](../dev/runner.js) refused to run the scenario before it could seed any records. I did not inspect the personal library to determine whether Zotero itself had opened it. The launcher now pins the same temporary path in the profile as well as passing `-datadir`. The [launcher check](../scripts/test-launcher.mjs) failed with the previous code. The replacement run used a separate application copy.

A temporary Zotero 8 application also updated itself to 10.0.12 during a four-phase upgrade. The launcher rejected the changed major version. Copies with a local update policy could not be launched consistently, so I discarded those attempts and returned to fresh, signed copies from the versioned installers. The Zotero 8 upgrade from 0.11.0 then passed all four phases on 8.0. No application was installed in `/Applications` for this review.

### Simulated use

Reviewers received the pictures, action histories and measured states without the implementation. These were role-based simulations. They do not measure satisfaction or task success in a human sample.

| Role | Goal and observation |
| --- | --- |
| PhD student | Trace a citation and return. A click during the camera movement could reach the wrong paper. The replay now checks where the actual target is. |
| Senior researcher | Work with 1,500 papers without picking a subset. Search reduces the list and selection alone does not rebuild the collection. Many similar author–year labels are still hard to distinguish. |
| Systematic reviewer | Separate direct citations from shared references and export a complete screening set. The CSV checks count hidden groups too and verify citation direction. |
| Humanities scholar | Search books without DOIs, including Arabic and Japanese text and a long French title. The narrow row elides the title and exposes its full text. |
| Spatial thinker | Pin a page, resize cards, edit a note and recover from a failed save. A warning must leave the tools usable. |
| Keyboard and small-screen user | Toggle the panes, operate dividers and read in the stacked layout. The visual check led to explicit focus and rendered-page assertions. |
| New installer | Discover the graph, understand the privacy notice and get a first link without a key. Service failures need different advice from a successful lookup with no match. |
| Person upgrading | Restore the saved graph, board, settings and tabs, roll back and install again. The fourth launch verifies the newer edit still exists. |
| Two windows | Edit the same graph and board in the panel, a tab and another window. Check both the saved data and the content shown after each handoff. |
| Group librarian | Distinguish local view edits from changes that require permission to write to the group. |

## Measurements

The [shared audit](../dev/audit.js) watches Zotero errors, uncaught page errors, rejected promises, provider requests and native windows during the numbered journeys and generated sequences. It rejects unexpected common dialogs. It records the selected paper, PDF parent, item pane and visible graph or board after actions. Clearing the selection can retain the current paper. A kept PDF and multiple selections are checked under their own rules. A note or connection can be selected independently of a paper.

Each action has a 30-second execution bound and a separate five-second settling check. Intermediate rendering frames can differ. The action totals describe settled states. A separate Pathways test checks the first frame of a redraw. A busy page left open for more than 30 seconds in the audit fails. The production per-request deadline is 60 seconds. N08 substitutes 100 ms and removes service pacing so a silent transport can be tested repeatedly. No timing here estimates live catalogue latency.

Window dimensions are CSS pixels inside each observed window. The short progress report uses Zotero’s window. A full Zotero library, a second main window and Settings are ordinary host windows. Their dimensions are reported separately. The audit does not resize or dismiss those windows to make a size assertion pass.

## Interface inventory

The inventory follows the [English strings](../locale/en-US/citation-graph.ftl), [library layout](../src/libraryLayout.js), [page controls](../content/pageTools.js) and [settings](../content/preferences.xhtml). A slash separates states in header order. A dash means no separate state, for example a fixed icon with no variable text. A question mark means no direct check. A named gap still needs a check even if the rest of that cell passed. Buttons that start a task share its loading and failure results.

The last column applies to the whole row. [Numbered cases](../scripts/verify-scenario.mjs) cover light and dark on Zotero 8 to 11. `menu-access` has the same scope. `zotero11-tabs` covers Zotero 11 in the platform run. Other names refer to [supporting scenarios](../dev/scenarios/) on Zotero 10 in both themes unless the run table says otherwise. Count only the builds and themes recorded in that table. Upgrade checks cover light mode. A reference starting with `u:` points to `scripts/test-<name>.mjs` and covers logic only, with no installed theme or window measurement.

Narrow and wide refer to the space available to that control. A narrow panel can sit inside a wide window. Results name the action or measurement at that size. The [action checks](../dev/audit.js) cover visible panel and PDF headers, toolbars, status controls and save actions for names, tooltips, keyboard access and overlap. Focus indicators are listed where separately checked. `native-colours` compares both layouts and the independent tabs with Zotero’s colours across theme changes. Neither a screenshot nor a successful launch establishes an untested state.

### Library and reading

| Control | Empty / disabled | Loading / failed | Done | Narrow / wide / long text | Evidence |
| --- | --- | --- | --- | --- | --- |
| Citation Graph and PDF beside New Note | Both unpressed / removed on disable | Zotero 11 checks the second toolbar after the library loads / code skips a missing toolbar and omits PDF without reader support. Startup failure not exercised | Independent pressed fill, background and accessible state. Closing preserves selection. Keyboard focus visible. Separate buttons per library tab on 11 | Both open / icons, names and tooltips distinct / - | N01, W01, W07–W10, S06, current-paper, zotero11-tabs, [toolbar code](../src/plugin.js) |
| Back to Citation Graph above the list | Absent without a target / - | - / closing the destination removes the button and its saved target | Returns from Show in Library to the originating graph or board | 28 px button at 980 and 1660 px on Zotero 10, clear of the next button / same tab reused / - | library-actions, navigation, canvas-boards |
| Graph colour column | Markers clear on close / non-paper and invalid colours excluded in unit test | Offscreen row returns with the new group / - | Group dot and tooltip in the native list. Mounted rows match graph colours and names after scrolling, switching to Topics and restoring Collections | Rows checked at 423 and 1243 px of library space on Zotero 10 / 10 px dot in a 28 px column / 170-character mixed-language tooltip and accessible name | library-actions, library-pane, u:library-colours |
| Citation Graph and Canvas panel tabs | Add papers or create board / expand disabled without a board | Switching retains both pages / mixed libraries close the panel in a unit test. Trash and Duplicate Items excluded in code only | Home and End move focus. Closing detaches pages. Collection changes update Graph | Tab labels fit at ≤330 px / both pages resume / - | N01, W08–W11, E01, library-pane, u:library-pane, [scope checks](../src/libraryPane.js) |
| Beside list, Below list, open in tab, close | No board / Beside explains how to widen | - / - | Automatic stacking reverses without losing the PDF. Graph, Timeline and Canvas expansion follows the active view | 1040 px stacks / 1660 px restores / changing tooltip | W05–W10, E09, library-pane |
| List, PDF and item pane dividers | Gone with pane / library list and PDF stop at both announced limits, reverse and restore sizes on reopen | Movement during PDF load not exercised / - | Left reduces list width, Down increases height. Value and focus follow. Library PDF divider moves on both axes with the layout. Native PDF and item pane splitters have tooltips in logic. Their keyboard motion was not exercised | Narrow stack and Below / Beside / - | W05–W07, R18, library-actions, library-reader, u:host-labels |
| PDF title, Keep This PDF, open in tab, close | Last document survives clearing / missing PDF disables Keep and Open | Latest of five selections wins / missing file explained and restored. Download guidance verified in a unit test only | Keep freezes the page, release follows selection. New tab keeps page. Close leaves Graph active | Header fits / separate 28 × 28 px targets / clipped header has tooltip | W02–W04, W07–W09, L07, R05, current-paper, library-reader, u:graph-reader |
| Embedded reader beside list or graph | No selection / unsupported reader still opens the PDF in a tab in a unit test | Page painted and edit saved on switch / simulated annotation write error in unit test | Page turns, scroll, highlight, note, second tab and saved changes. Reader focus callbacks reach Close and Open. PDF search not exercised | 900 or 1100 px / 1440 or 1600 px / toolbar button bounds checked at 900 px, text clipping not measured separately | graph-reader, library-reader, u:graph-reader |
| Right item pane, count, section rail | Count with none or several unless PDF retained / unavailable sections disabled | Attachments preview settles / missing file leaves next selection usable | Details follow selection with Keep and multi-select exceptions. Pin counts once. Enabled sections open, Citations stays aligned after jumping | PDF beside graph / rail hit targets / long and Arabic titles select the correct record. Native title wrapping not measured | W04, R03–R09, E12, L03–L04, current-paper, sidenav |

### Citation Graph, Timeline and graph tabs

| Control | Empty / disabled | Loading / failed | Done | Narrow / wide / long text | Evidence |
| --- | --- | --- | --- | --- | --- |
| Graph tab, title, sidebar and PDF buttons | Empty library guidance, no matches / no PDF actions | Restores saved view / boot retry in unit test, deleted collection closes tab | Panel expands to same 32 papers without a second library list. Sidebar reopens on first click in unit test | Items plus PDF / tab restored / two identically titled tabs reopened by collection ID and kept separate graphs of 32 and 0 papers | N01, R01, R05, R13–R15, L06, upgrade, graph-limits, u:ui, [tab title code](../src/plugin.js) |
| Graph and Timeline switch, stage | No papers, no links / - | Selection restored on redraw / trashed item removed | Keys 1 and 2 preserve selection. Labels and icons checked after switching windows | Selected label clear / 32 papers checked / duplicate labels | W07, W11, R01–R06, R16, L05, E15, edgecases |
| Layout | Isolated papers remain / Tidy Up disabled on Pathways in logic | - / - | Selection survives Constellation, Research Neighborhoods, Bundled Citation Wheel and Citation Pathways. Opening Pathways uses the selected paper as its focus | Compact controls / four layouts / R06 checks the focal caption, clipped text and collisions across 32 papers. Switching 320 papers from Landmarks to Pathways at 703 px exposed a 1.08 px overlap in both themes. The closest pair now has a 0.65 px gap. The check measures every pair and painted caption, including the first redraw after a size setting is applied | R06, graph-details, library-pane, edgecases, u:ui |
| Dots, arrows, highlights and Landmarks | Isolates selectable / - | 1,500 papers retained. Logic blocks dragging during the first arrangement / a metadata refresh during a drag retains pointer capture and saves the full 68 by 48 px move | Selected ring, caption and row agree. Zoom preserves selection. Small graph fades and label movement sampled. Landmark tracks camera within 0.1 px and clears obsolete nodes after reversal | Label collisions checked / virtual selection at 3,000 / non-Latin titles searchable | R04–R05, R17, L01–L04, graph-details, library-load, small-motion, landmark-motion, u:graph-layouts |
| Hover card, item icon, author, title, venue, year, counts, abstract | Missing author and abstract cleared / - | - / - | Hover dims unrelated links. Title, icon, author, venue, citation labels and abstract checked after a hover | Four corners at 415 px / four corners at 975 px / long abstract fits | small-motion, u:native-density-model, graph-details |
| Timeline axis, lanes, gap marks, year counts and list | Empty, singleton, No year / no excess scroll | Dense years collapse / - | Horizontal ends, gap tooltip, arrow direction, keyboard selection and Escape. Full tab retains independent camera | 320 px count buttons / 520 px retains year / First and last of 30 papers show ellipses and full 256- and 257-character title tooltips. Selecting the last row selects it in Zotero. 40 papers in logic | R16, timeline-panel, u:timeline-panel, graph-limits |
| Filter Items, Clear, Items and count | No match explained / - | No rebuild on search / - | Find returns 3 of 32. Arrow and Home follow focus. Escape returns all 32 and focuses stage | 820 px search / 3,000 virtual rows / Arabic, Japanese and French suffix, ellipsis and full tooltip | R13–R15, L02–L04, library-load |
| Sort and Item List Display | Clearing an empty filter restores 32 rows / Show Year off under Title Only | - / - | Local and overall ranks, oldest, title or author first. Single-line modes, year and counts in logic. Newest, author and title orders match all 32 rows | 690 px rows / ranking and count tooltip / clipped titles | R02, R14, L04, interaction, u:ui, graph-details |
| Colour, groups and topic menu | Unconnected and Other Topics distinguished in logic / read-only subcollection disabled | - / late write refused | Collections and Topics. Hide and restore verified. Highlight, Show Only, Show All and Select verified on five papers. The writable topic menu created a subcollection with the exact parent, name and ten matching papers. | Colour menu at 320 px / hidden group restored / 267 px row elides the 60-character topic and keeps its full tooltip | R11–R12, L09–L10, library-pane, graph-details, u:views-scale, u:ui, u:overview-host, graph-limits |
| Relations, samples and counts | Zero links / citation-only collection | Cross-window refresh / closing during save preserves layers | Citations, Shared Authors and Shared References survive edits. Related in Zotero and My Links included in export. Distinct solid, dotted and dashed samples for 70, 10 and 67 links | Shared References enabled at 320 px. Samples and counts fit at 700 px / totals agree / - | R10, E15–E16, edgecases, library-load, graph-details, graph-limits |
| Often Cited, Not Here | Imported work removed / read-only refused, Add disabled without DOI | Show Them is disabled during lookup / simulated offline failure offers Retry, second request returns 30 works | Cached work, count and Add to This Collection route. Row selects 8 citing papers, menu selects 13 for a different work. DOI and OpenAlex handoffs intercepted | 256 px row fits / cached work / full 272-character title in tooltip | edgecases, graph-actions, u:ui, u:control-labels |
| Display, shortcuts and settings | - / layout limits in logic | - / - | Title labels and Tidy Up in logic. Changing size changes all 32 radii and restores them on reset. Look Up All Citations Again requests all 32. Shortcuts text and Settings handoff intercepted before opening | Menu commands in a 1080 px window / toolbar accessible / - | R05, u:graph-layouts, graph-details, graph-actions |
| Export PNG, papers CSV and links CSV | Empty graph offers all three commands. Both CSVs contain just the header / - | Picker cancel in logic / failed write reported in logic | Captured CSV includes hidden groups and links, all 32 papers and 147 links including 70 directed citations. The system picker stays outside the test. | All three native menu commands run at 700 px, intercepted before saving / CSV payload checked / PNG and CSV names captured. Fallback names in logic | R11–R12, edgecases, graph-limits, u:ui, u:host-lifecycle |
| Overview, find collection, type, years, query and Reset | No results clear stale rows / 32 papers hide the shortcut, Display still opens Overview | Query updates / simulated query failure clears old rows, retry restores 100 | Collection, decade, year, undated and item type filters, literal markup and Reset. Removing type keeps collection and matches | Filters used in a 1080 px window / 625 results / nested branch search and updated path | overview, structure, graph-actions |
| Previous, Next, Select This Page, Clear Selection, Open Matches, Open Selection and Show All | Empty page / selecting 100 then 21 of 122 disables the last checkbox | Paged lookup / - | 100 rows per page. Open Matches spans pages. Return retains edits. Clear Selection clears both pages, checked with Previous. Open Selection takes one paper from each page. Returning keeps both selected | Paging used in a 1080 px window / next page restored / - | overview, graph-actions, u:overview, u:control-labels |
| Status line, paper, counts, references, citing papers, notes, Show group, pair link | Collection totals / no links | - / read-only local link stays local | Show and hide relations, link and unlink pair. At 320 px, selecting a hidden paper in Zotero and clicking Show group restores all five papers and keeps the selected dot. | 900 px status buttons hit / selected paper beside PDF keeps bar ≤60 px / label tooltip | N02–N03, N15, R10, L09, navigation, graph-reader, u:control-labels, graph-limits |
| Zoom out, percentage, zoom in, fit | Empty graph keeps its message through zoom in, out and fit. Percentage matches the scale / min and max clamp in logic | - / - | Plus and 0, pan and fit. Zoom in then out restores the scale. Timeline panel uses horizontal movement | Keyboard zoom at 820 px / selection survives / - | R13, R16–R17, navigation, timeline-panel, graph-details, graph-limits, edgecases, u:viewport-graph |
| Paper menu, Go To, Back and Forward | No neighbours, empty history / missing PDF and DOI disable both commands | - / stale target in logic | Follow a note, collection, reference or citing paper and return. Show in Library, PDF, focus and pair routes. DOI handoff intercepted. Select Connected Items selects the source and four neighbours. Lookup targets one paper | Paper commands in a 1080 px window / history restored / 20 memberships and updated path | R03–R06, navigation, structure, graph-actions, u:navigation |

### Canvas and saving

| Control | Empty / disabled | Loading / failed | Done | Narrow / wide / long text | Evidence |
| --- | --- | --- | --- | --- | --- |
| Canvases below collections, disclosure, plus and board rows | No canvas yet / list removed on disable | Switching from the personal library to a group and back shows only the boards of the selected library / - | Collapse remembered. Arrow focus and current row follow board. Other collections keep list. F2 and context menu reach Rename. Deleting the focused board leaves a keyboard stop | Tree still has rows / list fits pane / long names have a full tooltip | canvas-boards, S06, u:host-labels, u:boards, canvas-details, canvas-sources |
| Canvas panel, tab, board name and chooser | Create offered / expansion disabled | Saved cards reload / deleted board keeps dated backup | Create, choose, rename and delete checked through host. Updated title and icon, no duplicate tab. Cancelling Rename at the command boundary preserves the name. Native cancellation ? | Empty tab focus / independent Graph and Canvas / rename updates tooltip | W08, E01, E09–E14, canvas-boards, canvas-details |
| Surface, hint, Add Paper, Pin Page and number, Image, Note, feedback | Blank board hint / Add Paper explains missing selection | Image loaded / unsupported file and invalid page explained | Drop, add, pan and fit. A drop from another library adds nothing. A mixed drop adds only the local paper. | Seven tools fit at 320 and 684 px / 1,223 px below the list / the 57 px connection hint clears the tools and has a full tooltip | E01–E03, desk-canvas, u:desk-notes, canvas-details, canvas-actions, canvas-sources |
| Paper, image, pinned page and PDF cards | Title in place of absent PDF / damaged PDF disables paging | Stale render rejected / repaired file recovers without duplicate card | Previous, Next, page field and count respect bounds. Pin stays on page two when paper returns to one | At 320 px, PDF controls fit a 208 px card and an image keeps its proportions on a 152 px card / independent cards / full author, title and venue tooltips. A 265-character title shows four lines with an ellipsis and fewer after resizing. A 54-character filename keeps its full tooltip. | E02–E03, L08, interaction, desk-canvas, pdf-edges, canvas-actions, canvas-sources |
| Connector, resize grip, Remove, Undo and Redo | Undo and Redo disabled when empty / Escape before choosing a target leaves no link. Migration skips links to missing cards in logic | Drag cancelled in logic / - | Handles create directed link. Drag, resize and keys update geometry. Removal leaves no dangling links. Undo and redo restore edits | Both handles reachable at 320 px. Undo and Redo restore the resize / zoomed arrows follow resize / both endpoints named on unlabelled link | E03–E05, desk-canvas, u:control-labels, u:canvas-state, u:desk-notes, canvas-details, canvas-actions |
| Local note, Add Linked Note, paper badge, Note Options, formatting strip | Blank editor / - | Autosave / Escape restores prior formatting after save | Edit and follow badge. Bold, italic, sage and undo persist. Large size survives clearing underline and strike | Resize during edit / reopened text / all five formatting buttons fit at each corner of a 320 px panel without covering the note | E06–E07, interaction, navigation, canvas-details, canvas-actions |
| Add Zotero Note to Canvas, picker, preview and open source | None added automatically / missing source in logic | Source refresh / deleted source displays Note unavailable | Multiline read-only preview stores only key. No duplicates. Removing leaves original. Click and Enter each send the correct paper and note IDs. The test stops at the host before opening the editor. | On a 152 px card the full text scrolls and all buttons remain reachable / chosen note reselected / long revision survives reopen | interaction, u:desk-notes, canvas-details, canvas-sources |
| Save warning, Retry, Save a Copy, Dismiss and recovery | Hidden when saved / - | Tab closes while writing / disk full keeps edit and explains retry | Retry clears warning and writes edit. Panel, tab and second window agree on board and graph. Dismiss preserves the draft. The next failed edit restores the warning. Save a Copy hands off the latest draft at the file picker boundary without changing the original. Closing the panel with a note still focused on a full disk offers the latest text at the prompt boundary. Reopening shows the in-memory draft and a warning. Retry writes the draft and clears its recovery record. Failed copy in logic. Native file picker ? | At 320 px, the 96 px warning leaves all three actions and seven tools reachable. A card panned to the bottom can be partly outside the smaller viewport / buttons accessible / failure text clear of toolbar | E08–E16, shared-editing, canvas-actions, u:ui, u:desk-cache, u:host-lifecycle |

### Item pane sections

| Control | Empty / disabled | Loading / failed | Done | Narrow / wide / long text | Evidence |
| --- | --- | --- | --- | --- | --- |
| Citations heading, rail icon, Show in Citation Graph and Look Up Citations | Unknown and incomplete messages offer Look Up / no single paper | Restarts on item change / stale callbacks ignored in logic | Rail jumps to section. Both actions take keyboard focus and invoke the expected native command | Jump stays aligned / visible section / - | R09, sidenav, u:citations, sidebar-details |
| References, Cited by, Sort, Show next, row and Open in New Tab | Missing author and date leave no metadata line / next disappears | Independent batches / stale row rejected in logic | Newest, oldest, author and title. Current tab follows paper. PDF and metadata open separately without losing source | At 320 and 480 px on Zotero 10, local rows measure 277 and 437 px / local lists page independently / long titles keep their full tooltip and stop above the author. Untitled without false metadata | R03–R04, R08, citations, interaction, u:citations, sidebar-details |
| Summary, Total References, Total Citations, Source, Last Checked | Both totals show zero for empty lists / - | - / - | Values align. Reference count, OpenAlex and date verified | Footer fits at 320 px / footer fits at 480 px / large totals in logic | R07, citations, u:citations, sidebar-details |
| Not in your library, show all or first batch, hide, next, Retry and missing titles | Empty lists checked / concurrent load blocked in logic | Batches of 150 in logic / retry after an offline failure loads all 164 rows in logic | Show outside works and sort. Local paging preserves list. Hide collapses rows and count includes two unavailable titles | 320 px / 480 px / 237-character title keeps its tooltip and a 4 px gap to Add | R07, citations, u:citations, sidebar-details |
| Open in Browser, Add to Library, collection picker and Add to This Collection | OpenAlex handoff without DOI / permission change in logic | Duplicate guarded / stale import cancelled in logic | Enter and Space hand off once each. Nested collection and library imports preserve type or DOI. On Zotero 10, Add to This Collection saves a fixture to the parent alone and moves the reference to the local list. | Add stays inside the 320 px section / destination verified through three collection levels / the native submenu preserves a 176-character parent name in its tooltip on Zotero 10 | citations, u:reference-import, u:host-labels, sidebar-details |
| Citation Graph heading and rail icon, neighbours, overflow, Open full graph | Hidden for none or several / no links caption in logic | Reappears on selection / - | Correct neighbours, up to five per side and exact remainder. Neighbour stays in tab, expansion includes outside papers. One-sided overflow opens graph in logic | 260 px / 480 px / title tooltip, label and icon bounds on resized copies | citations, sidenav, u:preview |

### Lookups, menus and settings

| Control | Empty / disabled | Loading / failed | Done | Narrow / wide / long text | Evidence |
| --- | --- | --- | --- | --- | --- |
| Look Up in panel, toolbar badge, initial prompt, Continue Without Lookup | Action hidden with no papers or all resolved / one service off | Keyboard disclosure sends nothing / offline, 429, 500, malformed or silent service permit retry | Count, service names and focus update in place. Skip with Escape. Reopen offline keeps link | Look Up passes hit testing at 320 px on Zotero 10. The switch to an icon at ≤640 px in a tab was checked in CSS only / keyboard disclosure at 528 px / full tooltip | N01–N12, N15, edgecases, lookup-actions, [toolbar styles](../content/app.css) |
| Status note, meter, Cancel, Details, Open Settings, Try Again, close | Idle hidden / no retry for external command | Meter advances then Cancel stops / failure persists and page retry works | Unknown, incomplete, limited and complete results. Closing restores bar. Escape, expiry and Open Settings activation in logic | At 320 px on Zotero 10 the half-full meter was 160 px wide, the failure bar 45 px high and Details 304 × 53 px. Cancel, Details and Try Again passed hit testing / line ≤22 px, sheet ≤420 × 160 / shortened disk path | N03–N11, lookup-notice, lookup-actions, u:notice |
| Native progress window | No duplicate beside reporting graph / disable stops request and closes window | Starts with count / failure mark, log advice and no dialog | Found, missing, limited, incomplete and mixed results. Retry skips cached papers. Success closed automatically after about 5.1 s in both themes on Zotero 10. The 10 and 12 s timers were checked in logic only | Fixed 300 px / height ≤120 px, 64 px for success on Zotero 10 / long CJK error | N13–N15, lookup-notice, lookup-actions, [timer tests](../scripts/test.mjs) |
| Tools → Citation Graph, graph and lookup for collection, library or selected items, Delete Stored Citation Data and Settings | Two item commands disabled without selection / all enabled for paper | Delegates / separate Zotero confirmation for deletion in code only | Submenu and six labels checked. Lookup and Settings handlers exercised separately. Unit tests cover rejected graph and delete commands. No end-to-end Tools activation | macOS system menu reported zero-size rows on Zotero 10 / clipping only where widget has bounds / - | menu-access, N13, S01, u:host-lifecycle, [Tools commands](../src/plugin.js) |
| Collection menu, Show Citation Graph and Look Up Citations | Missing rows yield no scope in unit test / - | Delegates / - | Both commands target selected collection, intercepted before work | Rows about 195 px wide on Zotero 10, no clipping or overlap. No width sweep / labels and icon paths / - | menu-access, u:host-lifecycle |
| Item menu, Show in Citation Graph, selected items graph and lookup, Add to Canvas | Standalone note disables all / several papers disable focus | Delegates / - | Paper and child note enable all four. Selecting a PDF and its paper resolves to one parent in the installer scenario. Attachment menu not opened | Rows about 252 px wide on Zotero 10, no clipping or overlap. No width sweep / labels and icons / two board names and New Canvas checked with a stubbed chooser, nested geometry not measured | menu-access, canvas-boards, edgecases |
| Settings → Citation Graph, PDF on double-click, Related, Semantic Scholar switch, keys and email | Defaults and no-key use / switches off | Reopen retains choices / rejected registration logged in a unit test | Guidance, masked keys, optional email and saved switches. Disable and uninstall remove registrations and controls | Default width / wider window fits eight controls / key masking checked after reopening. Fields focused individually, Tab order not exercised | S01–S03, S06, N03, N15, u:host-lifecycle |
| Stored citation count, folder, Delete Stored Citation Data, Cancel and Delete | Count clears / - | Inline confirmation / failed delete preserves data and offers retry | Cancel restores focus. Delete clears stored citations without removing papers or opening a dialog | Distinct targets / fit window / path elided with tooltip | S01, S04–S06 |

## What ran in Zotero

Use the [launcher instructions](DEVELOPMENT.md) with `--xpi`. Each scenario gets an empty profile and a separate data directory. Upgrade phases reuse their own test pair so that Zotero can restore the session. The supporting checks use the same package version and contents. Network and file picker handoffs stop at the test boundary. Case numbers in this report refer to the six installer scenarios. The earlier [planning matrix](READINESS-TEST-MATRIX.md) has its own numbering.

### Recovery checks

| Reproduction | What the check requires |
| --- | --- |
| N04–N08, offline, HTTP 429, HTTP 500, malformed result, no reply | A short reason in the open graph. Show Settings on a rate limit and keep failed items eligible for retry. A malformed response must never appear as an empty reference list. |
| N09–N15, slow response, cancel, disable mid-request | The meter and Cancel are visible. Cancel stops the transport, disable closes the progress window, and retry requests only work still outstanding. |
| L07, move the linked PDF | Show the missing file message. Read another paper, restore the file, select the original again and see its page without reopening the pane. |
| L08, replace a PDF with invalid bytes | Page unavailable and the paper title replace the thumbnail. Disable page controls. Repair the file and restore both PDFs on the same board without a duplicate. |
| E08, fail a real board write | The injected storage error is the one expected error. The alert leaves the draft and toolbar available. Retry writes the draft. The compact card test also dismisses the notice and checks the contents offered to Save a Copy. |
| E09–E16, delay a write, close a tab or window during a save | Open the same saved work on three surfaces. Compare successive edits in memory and on disk. Switch real window focus, reopen the tab and check the last change. The two-window tests never replace the foreground check. |
| L05 and L06, trash the selected paper or collection | Remove the obsolete selection. Keep the remaining paper usable. Close the retired collection’s graph and leave its books intact. These are native library actions. A second notice would repeat the action. |
| L09 and L10, group without write access | Explain the local link, verify neither record changes and reject a late request to add a subcollection. |
| L01–L04, 1,500 papers and mixed scripts | Keep the collection intact. Change search before the first filter completes and clear it. Find undated Japanese and Arabic records and read a long French title by its tooltip. |
| W02–W04, pin, unpin and make five rapid row selections | The most recent selection wins. The attachment belongs to the selected paper, or the pane explains why it cannot display one. |

### Reducing sequence failures

The [runner](../dev/scenarios/sequences.js) chooses actions and papers from the seed before the first input. It deliberately permutes short tasks so that opening a tab, cancelling a request and switching windows stay valid. These are the failures encountered while developing the runner and the short checks that now cover them.

| Trigger | Reproduction retained |
| --- | --- |
| Seed 1, action 8, select in Timeline | Check the actual card under the pointer. The first replay sent a page event without the native input route. R16 follows the selection through the graph and Timeline. |
| Seed 1, action 16, cancel lookup | Dismissing a notice did not stop the transport. N10 checks cancellation, N14 checks disabling, and the runner confirms that no pending transport survives. |
| Seed 1, action 18, new window | The direct macOS binary launch could leave the test process in the background. Launch Services brings up the disposable instance. E12 and E13 require the expected active window. |
| Seeds 1 and 3, action 40, select in Graph | A moving camera could leave the original click point over another paper. The runner requires consecutive matching pointer targets. W11 separately catches an actual offscreen selection after returning from Canvas. |
| Seed 7, action 23, return to the second window | The lookup line had changed height in the first window. Treat the graph’s frame dimensions as camera data. Preserve the active tab’s selection on reload, including an empty selection. The added E16 step failed in both themes before this change. |
| Seed 28, action 30, new window | In a run at `2705ffa`, Zotero reported the second window as main, with no active or focused window. The cause of the loss of system focus remains unknown. E12 and E13 keep the real focus check. The complete batch of seeds 21 through 30 passed on the next build. |
| E01, add the first card | A check for a row class misidentified the selected card. The audit now compares the card’s paper and the native selection. A local note or a connection has no paper ID. |

The final count uses complete batches of five on dedicated Linux desktops. Earlier macOS attempts could lose system focus even after starting in front. Changes of window in seeds 1, 3, 6, 11, 16, 21, 31, 41, 52, 61, 71 and 94 were interrupted on one or both of Zotero 8 and 10. The focus tests reported no active test window. The same issue interrupted E12 and E16. Seed 81, action 13 on Zotero 10, did not draw the selected PDF in time. Its cause is unknown. The results below exclude these partial batches. The Linux run repeats the complete set with the same focus and drawn-page checks.

Additional macOS timeouts on the candidate affected the tall Timeline pane, two Graph actions (Open in Browser and opening a selected subset) and the Add to Collection menu in the sidebar. Each step passed on a new launch with the same assertions and time limits. They occurred during concurrent runs. That does not prove the cause.

The old macOS failure waiting for a PDF on Zotero 8 and the earlier Windows 8 scroll timeout have no confirmed single cause. The native reader checks keep the time limits. They verify the actual attachment and the drawing on a page. See the platform results and the additional repeated runs on Zotero 8.

### Installer scenarios

Citation Graph 0.11.1pre1. 76 scripted cases cover 9 personas. Zotero versions confirmed in passing logs include 8.0, 9.0, 10.0, 10.0.12, 11.0.

Counts and measurements include complete passing runs only. Each run uses its own test profile. The launcher selects the theme. A missing report or an unfinished run cannot count as a pass.

| Scenario | Cases | Runs passed | Case passes | Actions | P95 ms | Max ms |
| --- | --- | --- | --- | --- | --- | --- |
| [first-steps](../dev/scenarios/first-steps.js) | 15 | 8/8 | 120 | 288 | 1,639 | 2,734 |
| [settings-journeys](../dev/scenarios/settings-journeys.js) | 6 | 8/8 | 48 | 152 | 293 | 1,700 |
| [workspace-checks](../dev/scenarios/workspace-checks.js) | 11 | 8/8 | 88 | 224 | 1,203 | 1,525 |
| [reading-journeys](../dev/scenarios/reading-journeys.js) | 18 | 8/8 | 144 | 368 | 814 | 1,353 |
| [library-faults](../dev/scenarios/library-faults.js) | 10 | 8/8 | 80 | 208 | 1,100 | 1,657 |
| [editor-journeys](../dev/scenarios/editor-journeys.js) | 16 | 8/8 | 128 | 320 | 924 | 1,279 |
| Total | 76 | 48/48 | 608 | 1,560 |  |  |

Elapsed time includes waits for the UI, test services and any deliberate timeouts. P95 uses the nearest rank across all actions in the scenario.

#### Time to the first citation

The installer scenario opens the graph in an empty library, adds two papers, clears the list selection and focuses Look Up. It simulates an offline connection, rate limits, server errors, malformed replies and a stalled request. The test stops a slow lookup and retries without an API key to get the first link. The timer starts inside the scenario. It includes simulated failures and excludes startup and human reading time.

| Zotero | Theme | Disclosure ms | First link ms | Text contrast | Focus contrast | Progress px |
| --- | --- | --- | --- | --- | --- | --- |
| 8.0 | light | 4,683 | 7,578 | 5.23:1 | 5.23:1 | 300 × 64 |
| 8.0 | dark | 4,639 | 7,524 | 7.32:1 | 7.32:1 | 300 × 64 |
| 9.0 | light | 3,267 | 6,114 | 5.23:1 | 5.23:1 | 300 × 64 |
| 9.0 | dark | 3,175 | 6,057 | 7.32:1 | 7.32:1 | 300 × 64 |
| 10.0 | light | 3,183 | 5,893 | 5.23:1 | 5.23:1 | 300 × 64 |
| 10.0 | dark | 3,204 | 5,881 | 7.32:1 | 7.32:1 | 300 × 64 |
| 11.0 | light | 3,065 | 5,594 | 5.23:1 | 5.23:1 | 300 × 64 |
| 11.0 | dark | 3,078 | 5,642 | 7.32:1 | 7.32:1 | 300 × 64 |

On Zotero 8 in light mode the two buttons read “Toggle Citation Graph” and “Toggle PDF”. The empty panel said “No Items. No papers match this view. Select a collection with papers, add an item, or clear the search.” With two uncached papers the panel showed “2 items · 2 need a lookup Look Up”. Before lookup, it said “Look up 2 items in OpenAlex and Semantic Scholar. This sends paper titles and DOIs.” After interruption, it showed “3 items · 1 needs a lookup Look Up”.

#### Large collections and control checks

| 1,500 papers | Samples | Elapsed ms |
| --- | --- | --- |
| Select the parent collection with all twelve subcollections | 8 | 640 to 1,657 |
| Open the graph and wait for the overview to settle | 8 | 949 to 1,528 |
| Find study 750 in the list and highlight it in the graph | 8 | 212 to 237 |
| Find study 1500 in the list and highlight it in the graph | 8 | 221 to 245 |
| Replace the first search before the graph finishes filtering | 8 | 221 to 281 |
| Clear the search and restore all 1,500 papers | 8 | 220 to 382 |

| Runs | Action states | Control checks | Per action | Issues | Reported errors |
| --- | --- | --- | --- | --- | --- |
| Scenarios | 1,560 | 22,418 | 0 to 34 | 0 | 0 |
| Upgrades | 240 | 1,732 | 0 to 17 | 0 | 0 |

The same control counts again when checked after a later action. The window log separates the lookup popup from Zotero’s Settings and main windows.

| Window | Measured px | Count |
| --- | --- | --- |
| preferences.xhtml | 800 × 600 | 24 |
| progressWindow.xhtml | 300 × 64 | 8 |
| zoteroPane.xhtml | 1598 × 915 | 6 |
| zoteroPane.xhtml | 1600 × 915 | 2 |

0 of 8 recorded progress windows exceeded 300 × 120 px.

#### Upgrade and rollback

Each light-mode run seeds the earlier version, upgrades it, rolls back, then reopens the newer version. Counts include actions in all four phases.

| From | 8 | 9 | 10 | 11 | Phases | Checks | Actions |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 0.9.2 | Pass | Pass | Pass | Pass | 16 | 32 | 80 |
| 0.10.2 | Pass | Pass | Pass | Pass | 16 | 32 | 80 |
| 0.11.0 | Pass | Pass | Pass | Pass | 16 | 32 | 80 |

12/12 complete upgrade runs, 240 actions. These actions are separate from the scenario totals.

#### Individual cases

Each version column lists light then dark. Both means both runs passed. Missing means no log. Incomplete means the launcher or report did not confirm the whole scenario. For a failed run only the failing cases are marked Failed. Other cases in that run remain unconfirmed.

| ID | Persona | Goal | Zotero 8 | Zotero 9 | Zotero 10 | Zotero 11 |
| --- | --- | --- | --- | --- | --- | --- |
| N01 | New installer | Find Citation Graph in a new, empty library | Both | Both | Both | Both |
| N02 | New installer | Recognise papers without citation data | Both | Both | Both | Both |
| N03 | New installer | Check what leaves the library before looking up citations | Both | Both | Both | Both |
| N04 | New installer | Understand an offline lookup | Both | Both | Both | Both |
| N05 | New installer | Find the key settings after hitting a service limit | Both | Both | Both | Both |
| N06 | New installer | Keep working when both catalogues return HTTP 500 | Both | Both | Both | Both |
| N07 | New installer | Keep malformed results out of the graph | Both | Both | Both | Both |
| N08 | New installer | Recover when the connection never returns | Both | Both | Both | Both |
| N09 | New installer | Tell whether a slow lookup is still working | Both | Both | Both | Both |
| N10 | New installer | Stop a slow lookup without losing the papers | Both | Both | Both | Both |
| N11 | New installer | Get the first citation link without an API key | Both | Both | Both | Both |
| N12 | New installer | Reopen the graph without using more requests | Both | Both | Both | Both |
| N13 | New installer | Look up a new paper from Zotero without a graph open | Both | Both | Both | Both |
| N14 | New installer | Disable the plugin during a lookup | Both | Both | Both | Both |
| N15 | New installer | Keep existing results and retry only the interrupted paper | Both | Both | Both | Both |
| S01 | New installer | Understand what a citation lookup sends | Both | Both | Both | Both |
| S02 | New installer | Check whether optional keys are private on screen | Both | Both | Both | Both |
| S03 | New installer | Keep Zotero’s usual PDF handling and use only OpenAlex | Both | Both | Both | Both |
| S04 | New installer | Back out of deleting stored citation data | Both | Both | Both | Both |
| S05 | New installer | Remove local citation data while retaining the library | Both | Both | Both | Both |
| S06 | New installer | Keep the settings through disabling and re-enabling | Both | Both | Both | Both |
| W01 | Keyboard and small-screen user | Identify which panes are open without moving the pointer | Both | Both | Both | Both |
| W02 | Keyboard and small-screen user | Compare papers while keeping one PDF in place | Both | Both | Both | Both |
| W03 | Keyboard and small-screen user | Skim quickly and stop at the right PDF | Both | Both | Both | Both |
| W04 | Keyboard and small-screen user | Recognise an unavailable file and resume reading | Both | Both | Both | Both |
| W05 | Keyboard and small-screen user | Make more room for the graph using the keyboard | Both | Both | Both | Both |
| W06 | Keyboard and small-screen user | Read above the panel instead of beside it | Both | Both | Both | Both |
| W07 | Keyboard and small-screen user | Keep reading as space runs out | Both | Both | Both | Both |
| W08 | Keyboard and small-screen user | Switch between the graph and an empty Canvas without a mouse | Both | Both | Both | Both |
| W09 | Keyboard and small-screen user | Return to full width and close only the reader | Both | Both | Both | Both |
| W10 | Keyboard and small-screen user | Return to a plain list with the same selection | Both | Both | Both | Both |
| W11 | Spatial thinker | Locate the paper chosen in Canvas after returning to Graph | Both | Both | Both | Both |
| R01 | PhD student | See the papers of a collection together, including its subcollections | Both | Both | Both | Both |
| R02 | PhD student | Decide what to read first using citations from this collection | Both | Both | Both | Both |
| R03 | PhD student | Follow a reference from GECToR without leaving the graph | Both | Both | Both | Both |
| R04 | PhD student | Return to the paper that cited this reference | Both | Both | Both | Both |
| R05 | PhD student | Check the cited paper while keeping the original PDF open | Both | Both | Both | Both |
| R06 | PhD student | Trace the reference through the rest of the collection | Both | Both | Both | Both |
| R07 | Systematic reviewer | Distinguish references on file from those outside this library | Both | Both | Both | Both |
| R08 | Systematic reviewer | Review recently published references first | Both | Both | Both | Both |
| R09 | Systematic reviewer | Return to Citations while the PDF preview is still loading | Both | Both | Both | Both |
| R10 | Systematic reviewer | Distinguish shared references from direct citations | Both | Both | Both | Both |
| R11 | Systematic reviewer | Export every screened paper, including hidden collections | Both | Both | Both | Both |
| R12 | Systematic reviewer | Verify the direction of citations in the full link export | Both | Both | Both | Both |
| R13 | Keyboard and small-screen user | Find an author while sharing the screen with a manuscript | Both | Both | Both | Both |
| R14 | Keyboard and small-screen user | Move through the matching items by keyboard | Both | Both | Both | Both |
| R15 | Keyboard and small-screen user | Recover from an empty search without losing the selected paper | Both | Both | Both | Both |
| R16 | Keyboard and small-screen user | Compare the same paper in Timeline and Graph | Both | Both | Both | Both |
| R17 | Keyboard and small-screen user | Examine a dense group and fit the graph again | Both | Both | Both | Both |
| R18 | Keyboard and small-screen user | Resize the embedded graph with the keyboard | Both | Both | Both | Both |
| L01 | Senior researcher | Review a collection of 1,500 papers without picking a subset | Both | Both | Both | Both |
| L02 | Senior researcher | Narrow a broad search and return to the whole collection | Both | Both | Both | Both |
| L03 | Humanities scholar | Find books without identifiers in two scripts | Both | Both | Both | Both |
| L04 | Humanities scholar | Identify a long catalogue entry in a narrow list | Both | Both | Both | Both |
| L05 | Senior researcher | Remove an obsolete item while reviewing its metadata | Both | Both | Both | Both |
| L06 | Senior researcher | Remove the open collection without removing the books | Both | Both | Both | Both |
| L07 | Humanities scholar | Recover a linked PDF that moved outside Zotero | Both | Both | Both | Both |
| L08 | Humanities scholar | Keep arranging the board when a file is unreadable | Both | Both | Both | Both |
| L09 | Group librarian | Identify a read-only group before making edits | Both | Both | Both | Both |
| L10 | Group librarian | Inspect a cluster without trying to write to the group | Both | Both | Both | Both |
| E01 | Spatial thinker | Start a reading board from a collection | Both | Both | Both | Both |
| E02 | Spatial thinker | Keep a page in sight while reading another | Both | Both | Both | Both |
| E03 | Spatial thinker | Make room beside the original paper | Both | Both | Both | Both |
| E04 | Spatial thinker | Try a larger reading size without losing the page | Both | Both | Both | Both |
| E05 | Spatial thinker | Connect a paper to its evidence | Both | Both | Both | Both |
| E06 | Spatial thinker | Write and emphasise a reading question | Both | Both | Both | Both |
| E07 | Spatial thinker | Cancel a rewrite of the saved question | Both | Both | Both | Both |
| E08 | Spatial thinker | Keep working when the disk fills up | Both | Both | Both | Both |
| E09 | Two windows | Continue a pane edit in an existing canvas tab | Both | Both | Both | Both |
| E10 | Two windows | Correct a note while an older edit is still saving | Both | Both | Both | Both |
| E11 | Two windows | Close a tab mid-save and reopen it safely | Both | Both | Both | Both |
| E12 | Two windows | Compare the same board in two Zotero windows | Both | Both | Both | Both |
| E13 | Two windows | Follow a revision without clicking the other window | Both | Both | Both | Both |
| E14 | Two windows | Finish a thought in the first window before autosave | Both | Both | Both | Both |
| E15 | Two windows | Compare two relations across three copies of a graph | Both | Both | Both | Both |
| E16 | Two windows | Keep a final graph change when closing a window | Both | Both | Both | Both |

### Seeded sequences

Each seed specifies 40 actions, including two theme changes and two layout changes. Each batch starts in a fresh library. A batch counts only after the launcher passes and every recorded action matches its seed, target and audit result.

| Zotero | Passed seeds | Sequences | Actions | Light | Dark | Beside | Below | Control checks | Errors |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 8.0 | 1 to 25 | 25/25 | 1,000 | 326 | 674 | 676 | 324 | 19,773 | 0 |
| 9.0 | 1 to 25 | 25/25 | 1,000 | 326 | 674 | 676 | 324 | 19,791 | 0 |
| 10.0 | 1 to 100 | 100/100 | 4,000 | 1,221 | 2,779 | 2,880 | 1,120 | 79,431 | 0 |
| 11.0 | 1 to 25 | 25/25 | 1,000 | 326 | 674 | 676 | 324 | 19,791 | 0 |

Passed 175/175 sequences and 7,000/7,000 actions. Theme and layout columns count states after each action. Controls count again on subsequent actions.

The recorded actions include 525 list selections, 175 graph selections, 175 Timeline selections and 175 Canvas selections. They include 350 layer edits, 350 drags, 350 resizes, 175 cancelled lookups and 350 changes of window focus. Of 2,039 surface checks with a painted PDF, 2,039 recorded its native attachment.

- zoteroPane.xhtml measured 1598 × 935 px in 152 observations.
- zoteroPane.xhtml measured 1600 × 935 px in 23 observations.

To replay a single sequence, replace `N` with its seed and use the same Zotero version.

```sh
CG_TEST_THEME=dark CG_SEED_START=N CG_SEED_COUNT=1 node scripts/zotero-test.mjs "$ZOTERO" sequences --xpi
```

### Additional installer checks

Each pair counts the steps that passed in light and dark mode, in that order. A dash means the supporting run was outside that combination. These scenarios add coverage beyond the 76 numbered cases. They are separate from the action counts above.

| Scenario | Zotero 8 | Zotero 9 | Zotero 10 | Zotero 11 |
| --- | --- | --- | --- | --- |
| [menu-access](../dev/scenarios/menu-access.js) | 6 / 6 | 6 / 6 | 6 / 6 | 6 / 6 |
| [lookup-actions](../dev/scenarios/lookup-actions.js) | 4 / 4 | 4 / 4 | 4 / 4 | 4 / 4 |
| [library-actions](../dev/scenarios/library-actions.js) | 6 / 6 | 6 / 6 | 6 / 6 | 6 / 6 |
| [graph-actions](../dev/scenarios/graph-actions.js) | 7 / 7 | 7 / 7 | 7 / 7 | 7 / 7 |
| [graph-limits](../dev/scenarios/graph-limits.js) | 6 / 6 | 6 / 6 | 6 / 6 | 6 / 6 |
| [canvas-actions](../dev/scenarios/canvas-actions.js) | 6 / 6 | 6 / 6 | 6 / 6 | 6 / 6 |
| [canvas-sources](../dev/scenarios/canvas-sources.js) | 4 / 4 | 4 / 4 | 4 / 4 | 4 / 4 |
| [graph-details](../dev/scenarios/graph-details.js) | 6 / 6 | 6 / 6 | 6 / 6 | 6 / 6 |
| [canvas-details](../dev/scenarios/canvas-details.js) | 6 / 6 | 6 / 6 | 6 / 6 | 6 / 6 |
| [sidebar-details](../dev/scenarios/sidebar-details.js) | 6 / 6 | 6 / 6 | 6 / 6 | 6 / 6 |
| [lookup-notice](../dev/scenarios/lookup-notice.js) | 4 / 4 | 4 / 4 | 4 / 4 | 4 / 4 |
| [library-reader](../dev/scenarios/library-reader.js) | 9 / 9 | – | 9 / 9 | – |
| [graph-reader](../dev/scenarios/graph-reader.js) | 9 / 9 | – | 9 / 9 | – |
| [sidenav](../dev/scenarios/sidenav.js) | – | – | 6 / 6 | – |
| [navigation](../dev/scenarios/navigation.js) | – | – | 10 / 10 | – |
| [lifecycle](../dev/scenarios/lifecycle.js) | – | – | 2 / 2 | – |
| [pdf-edges](../dev/scenarios/pdf-edges.js) | – | – | 4 / 4 | – |
| [library-load](../dev/scenarios/library-load.js) | – | – | 3 / 3 | – |
| [native-colours](../dev/scenarios/native-colours.js) | – | – | 7 / 7 | – |
| [timeline-panel](../dev/scenarios/timeline-panel.js) | – | – | 8 / 8 | – |
| [citations](../dev/scenarios/citations.js) | – | – | 10 / 10 | – |
| [library-pane](../dev/scenarios/library-pane.js) | – | – | 7 / 7 | – |
| [canvas-boards](../dev/scenarios/canvas-boards.js) | – | – | 7 / 7 | – |
| [desk-canvas](../dev/scenarios/desk-canvas.js) | – | – | 9 / 9 | – |
| [overview](../dev/scenarios/overview.js) | – | – | 7 / 7 | – |
| [edgecases](../dev/scenarios/edgecases.js) | – | – | 23 / 23 | – |
| [small-motion](../dev/scenarios/small-motion.js) | – | – | 4 / 4 | – |
| [interaction](../dev/scenarios/interaction.js) | – | – | 5 / 5 | – |
| [structure](../dev/scenarios/structure.js) | – | – | 3 / 3 | – |
| [landmark-motion](../dev/scenarios/landmark-motion.js) | – | – | 3 / 3 | – |
| [docs-media](../dev/scenarios/docs-media.js) | – | – | 7 / 7 | – |
| [zotero10-toolbar](../dev/scenarios/zotero10-toolbar.js) | – | – | 1 / 1 | – |
| [zotero11-tabs](../dev/scenarios/zotero11-tabs.js) | – | – | – | 3 / 3 |

The native progress window was 300 px wide throughout the six recorded states below. Heights include the detail line. The error containing Chinese characters was deliberately longer than the row could display.

| Zotero | Theme | Start | No match | Rate limit | Mixed | Long error | Disk full |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 8 | light | 64 | 103 | 120 | 103 | 103 | 103 |
| 8 | dark | 64 | 103 | 120 | 103 | 103 | 103 |
| 9 | light | 64 | 103 | 120 | 103 | 103 | 103 |
| 9 | dark | 64 | 103 | 120 | 103 | 103 | 103 |
| 10 | light | 64 | 103 | 120 | 103 | 103 | 103 |
| 10 | dark | 64 | 103 | 120 | 103 | 103 | 103 |
| 11 | light | 64 | 103 | 120 | 103 | 103 | 103 |
| 11 | dark | 64 | 103 | 120 | 103 | 103 | 103 |

### Continuous input and a real pause

A retained Landmark report showed “Rebuilt links during zoom in”. The batch log had been overwritten by another invocation. The original failure is included here. Five of six instrumented runs reproduced it under concurrent load. The graph rebuilt links before the next wheel event. Frame delays of 158, 162, 171, 227 and 319 ms all exceeded the [115 ms pause](../content/landmarkMotion.js).

The [test](../dev/scenarios/landmark-motion.js) now schedules 18 wheel events per continuous gesture using a timer independent of the window’s paint rate. It checks every original link before and after each event and confirms the camera is still moving. A second check intentionally pauses and requires new links before reversing the fade. Six repeats passed, three per theme. The recording path still samples displayed frames. The runtime delay and the error threshold of 0.1 px are unchanged.

## Before and after

### Visual checks

The close-ups use Zotero 10 on macOS unless the caption names a different version. The captures use three times the interface size. Open a picture for the full resolution. Each pair shows the same action before and after the corresponding change. The group menu uses a copy of the live menu inside the window so that the capture includes its native labels and disabled state.

| Case | Light before | Light after | Dark before | Dark after |
| --- | --- | --- | --- | --- |
| W01. Graph and PDF both open | ![W01. Graph and PDF both open (light, before)](review-0.11.0/toolbar-light-before.png) | ![W01. Graph and PDF both open (light, after)](review-0.11.0/toolbar-light-after.png) | ![W01. Graph and PDF both open (dark, before)](review-0.11.0/toolbar-dark-before.png) | ![W01. Graph and PDF both open (dark, after)](review-0.11.0/toolbar-dark-after.png) |
| W05. List divider with keyboard focus | ![W05. List divider with keyboard focus (light, before)](review-0.11.0/divider-light-before.png) | ![W05. List divider with keyboard focus (light, after)](review-0.11.0/divider-light-after.png) | ![W05. List divider with keyboard focus (dark, before)](review-0.11.0/divider-dark-before.png) | ![W05. List divider with keyboard focus (dark, after)](review-0.11.0/divider-dark-after.png) |
| N03. Services and data shown on focus | ![N03. Services and data shown on focus (light, before)](review-0.11.0/disclosure-light-before.png) | ![N03. Services and data shown on focus (light, after)](review-0.11.0/disclosure-light-after.png) | ![N03. Services and data shown on focus (dark, before)](review-0.11.0/disclosure-dark-before.png) | ![N03. Services and data shown on focus (dark, after)](review-0.11.0/disclosure-dark-after.png) |
| N03. Keyboard outline around Look Up | ![N03. Keyboard outline around Look Up (light, before)](review-0.11.0/focus-light-before.png) | ![N03. Keyboard outline around Look Up (light, after)](review-0.11.0/focus-light-after.png) | ![N03. Keyboard outline around Look Up (dark, before)](review-0.11.0/focus-dark-before.png) | ![N03. Keyboard outline around Look Up (dark, after)](review-0.11.0/focus-dark-after.png) |
| N09. Stop an active lookup | ![N09. Stop an active lookup (light, before)](review-0.11.0/cancel-light-before.png) | ![N09. Stop an active lookup (light, after)](review-0.11.0/cancel-light-after.png) | ![N09. Stop an active lookup (dark, before)](review-0.11.0/cancel-dark-before.png) | ![N09. Stop an active lookup (dark, after)](review-0.11.0/cancel-dark-after.png) |
| N10. Confirmation after stopping | ![N10. Confirmation after stopping (light, before)](review-0.11.0/cancelled-light-before.png) | ![N10. Confirmation after stopping (light, after)](review-0.11.0/cancelled-light-after.png) | ![N10. Confirmation after stopping (dark, before)](review-0.11.0/cancelled-dark-before.png) | ![N10. Confirmation after stopping (dark, after)](review-0.11.0/cancelled-dark-after.png) |
| N13. Zotero progress window for one paper | ![N13. Zotero progress window for one paper (light, before)](review-0.11.0/progress-light-before.png) | ![N13. Zotero progress window for one paper (light, after)](review-0.11.0/progress-light-after.png) | ![N13. Zotero progress window for one paper (dark, before)](review-0.11.0/progress-dark-before.png) | ![N13. Zotero progress window for one paper (dark, after)](review-0.11.0/progress-dark-after.png) |
| N15. One paper still needs a lookup | ![N15. One paper still needs a lookup (light, before)](review-0.11.0/pending-light-before.png) | ![N15. One paper still needs a lookup (light, after)](review-0.11.0/pending-light-after.png) | ![N15. One paper still needs a lookup (dark, before)](review-0.11.0/pending-dark-before.png) | ![N15. One paper still needs a lookup (dark, after)](review-0.11.0/pending-dark-after.png) |
| E12. One paper with a pinned page | ![E12. One paper with a pinned page (light, before)](review-0.11.0/count-light-before.png) | ![E12. One paper with a pinned page (light, after)](review-0.11.0/count-light-after.png) | ![E12. One paper with a pinned page (dark, before)](review-0.11.0/count-dark-before.png) | ![E12. One paper with a pinned page (dark, after)](review-0.11.0/count-dark-after.png) |
| E08. Canvas tools while a save needs attention | ![E08. Canvas tools while a save needs attention (light, before)](review-0.11.0/save-light-before.png) | ![E08. Canvas tools while a save needs attention (light, after)](review-0.11.0/save-light-after.png) | ![E08. Canvas tools while a save needs attention (dark, before)](review-0.11.0/save-dark-before.png) | ![E08. Canvas tools while a save needs attention (dark, after)](review-0.11.0/save-dark-after.png) |
| L10. Collection command in a read-only group | ![L10. Collection command in a read-only group (light, before)](review-0.11.0/group-light-before.png) | ![L10. Collection command in a read-only group (light, after)](review-0.11.0/group-light-after.png) | ![L10. Collection command in a read-only group (dark, before)](review-0.11.0/group-dark-before.png) | ![L10. Collection command in a read-only group (dark, after)](review-0.11.0/group-dark-after.png) |
| R09. Return to Citations after previewing a PDF | ![R09. Return to Citations after previewing a PDF (light, before)](review-0.11.0/section-light-before.png) | ![R09. Return to Citations after previewing a PDF (light, after)](review-0.11.0/section-light-after.png) | ![R09. Return to Citations after previewing a PDF (dark, before)](review-0.11.0/section-dark-before.png) | ![R09. Return to Citations after previewing a PDF (dark, after)](review-0.11.0/section-dark-after.png) |
| S01. Stored data and deletion control | ![S01. Stored data and deletion control (light, before)](review-0.11.0/settings-light-before.png) | ![S01. Stored data and deletion control (light, after)](review-0.11.0/settings-light-after.png) | ![S01. Stored data and deletion control (dark, before)](review-0.11.0/settings-dark-before.png) | ![S01. Stored data and deletion control (dark, after)](review-0.11.0/settings-dark-after.png) |
| S05. Clearing data on a read-only disk | ![S05. Clearing data on a read-only disk (light, before)](review-0.11.0/disk-light-before.png) | ![S05. Clearing data on a read-only disk (light, after)](review-0.11.0/disk-light-after.png) | ![S05. Clearing data on a read-only disk (dark, before)](review-0.11.0/disk-dark-before.png) | ![S05. Clearing data on a read-only disk (dark, after)](review-0.11.0/disk-dark-after.png) |

### Follow-up checks

In W11 the graph shows the paper selected in Canvas. Both captures include the same part of the graph, from its upper left corner down to the selected paper’s position after the fix. In the upgrade check, the black square marks the page in the test PDF.

| Case | Light before | Light after | Dark before | Dark after |
| --- | --- | --- | --- | --- |
| N01. Next steps in an empty library | ![N01. Next steps in an empty library (light, before)](review-0.11.0/guidance-light-before.png) | ![N01. Next steps in an empty library (light, after)](review-0.11.0/guidance-light-after.png) | ![N01. Next steps in an empty library (dark, before)](review-0.11.0/guidance-dark-before.png) | ![N01. Next steps in an empty library (dark, after)](review-0.11.0/guidance-dark-after.png) |
| N03. Look Up text and focus contrast | ![N03. Look Up text and focus contrast (light, before)](review-0.11.0/contrast-light-before.png) | ![N03. Look Up text and focus contrast (light, after)](review-0.11.0/contrast-light-after.png) | ![N03. Look Up text and focus contrast (dark, before)](review-0.11.0/contrast-dark-before.png) | ![N03. Look Up text and focus contrast (dark, after)](review-0.11.0/contrast-dark-after.png) |
| N03. Turn off Semantic Scholar while the panel stays open | ![N03. Turn off Semantic Scholar while the panel stays open (light, before)](review-0.11.0/service-light-before.png) | ![N03. Turn off Semantic Scholar while the panel stays open (light, after)](review-0.11.0/service-light-after.png) | ![N03. Turn off Semantic Scholar while the panel stays open (dark, before)](review-0.11.0/service-dark-before.png) | ![N03. Turn off Semantic Scholar while the panel stays open (dark, after)](review-0.11.0/service-dark-after.png) |
| N04. Service unavailable | ![N04. Service unavailable (light, before)](review-0.11.0/offline-light-before.png) | ![N04. Service unavailable (light, after)](review-0.11.0/offline-light-after.png) | ![N04. Service unavailable (dark, before)](review-0.11.0/offline-dark-before.png) | ![N04. Service unavailable (dark, after)](review-0.11.0/offline-dark-after.png) |
| N05. Request limit and Settings link | ![N05. Request limit and Settings link (light, before)](review-0.11.0/limit-light-before.png) | ![N05. Request limit and Settings link (light, after)](review-0.11.0/limit-light-after.png) | ![N05. Request limit and Settings link (dark, before)](review-0.11.0/limit-dark-before.png) | ![N05. Request limit and Settings link (dark, after)](review-0.11.0/limit-dark-after.png) |
| W07. Selected paper at 13% in the lower panel | ![W07. Selected paper at 13% in the lower panel (light, before)](review-0.11.0/narrow-light-before.png) | ![W07. Selected paper at 13% in the lower panel (light, after)](review-0.11.0/narrow-light-after.png) | ![W07. Selected paper at 13% in the lower panel (dark, before)](review-0.11.0/narrow-dark-before.png) | ![W07. Selected paper at 13% in the lower panel (dark, after)](review-0.11.0/narrow-dark-after.png) |
| E15. Captions beside the selected paper | ![E15. Captions beside the selected paper (light, before)](review-0.11.0/captions-light-before.png) | ![E15. Captions beside the selected paper (light, after)](review-0.11.0/captions-light-after.png) | ![E15. Captions beside the selected paper (dark, before)](review-0.11.0/captions-dark-before.png) | ![E15. Captions beside the selected paper (dark, after)](review-0.11.0/captions-dark-after.png) |
| W11. Find a paper after leaving Canvas | ![W11. Find a paper after leaving Canvas (light, before)](review-0.11.0/return-light-before.png) | ![W11. Find a paper after leaving Canvas (light, after)](review-0.11.0/return-light-after.png) | ![W11. Find a paper after leaving Canvas (dark, before)](review-0.11.0/return-dark-before.png) | ![W11. Find a paper after leaving Canvas (dark, after)](review-0.11.0/return-dark-after.png) |
| R07. References outside the library | ![R07. References outside the library (light, before)](review-0.11.0/outside-light-before.png) | ![R07. References outside the library (light, after)](review-0.11.0/outside-light-after.png) | ![R07. References outside the library (dark, before)](review-0.11.0/outside-dark-before.png) | ![R07. References outside the library (dark, after)](review-0.11.0/outside-dark-after.png) |
| R07. Contrast of the Hide link in Citations | ![R07. Contrast of the Hide link in Citations (light, before)](review-0.11.0/more-light-before.png) | ![R07. Contrast of the Hide link in Citations (light, after)](review-0.11.0/more-light-after.png) | ![R07. Contrast of the Hide link in Citations (dark, before)](review-0.11.0/more-dark-before.png) | ![R07. Contrast of the Hide link in Citations (dark, after)](review-0.11.0/more-dark-after.png) |
| R10. Shared references without citation lines | ![R10. Shared references without citation lines (light, before)](review-0.11.0/legend-light-before.png) | ![R10. Shared references without citation lines (light, after)](review-0.11.0/legend-light-after.png) | ![R10. Shared references without citation lines (dark, before)](review-0.11.0/legend-dark-before.png) | ![R10. Shared references without citation lines (dark, after)](review-0.11.0/legend-dark-after.png) |
| L09. Link papers in a read-only group | ![L09. Link papers in a read-only group (light, before)](review-0.11.0/local-light-before.png) | ![L09. Link papers in a read-only group (light, after)](review-0.11.0/local-light-after.png) | ![L09. Link papers in a read-only group (dark, before)](review-0.11.0/local-dark-before.png) | ![L09. Link papers in a read-only group (dark, after)](review-0.11.0/local-dark-after.png) |
| Upgrade from 0.9.2. Connection label on reopening Canvas | ![Upgrade from 0.9.2. Connection label on reopening Canvas (light, before)](review-0.11.0/connection-light-before.png) | ![Upgrade from 0.9.2. Connection label on reopening Canvas (light, after)](review-0.11.0/connection-light-after.png) | ![Upgrade from 0.9.2. Connection label on reopening Canvas (dark, before)](review-0.11.0/connection-dark-before.png) | ![Upgrade from 0.9.2. Connection label on reopening Canvas (dark, after)](review-0.11.0/connection-dark-after.png) |

### Results with one catalogue

With Semantic Scholar turned off, the fourth paper had no match. The test intercepted all requests and recorded queries only for OpenAlex. The message now names the one catalogue checked.

| Case | Light before | Light after | Dark before | Dark after |
| --- | --- | --- | --- | --- |
| N15. Result for a paper checked against OpenAlex alone | ![N15. Result for a paper checked against OpenAlex alone (light, before)](review-0.11.0/catalogue-light-before.png) | ![N15. Result for a paper checked against OpenAlex alone (light, after)](review-0.11.0/catalogue-light-after.png) | ![N15. Result for a paper checked against OpenAlex alone (dark, before)](review-0.11.0/catalogue-dark-before.png) | ![N15. Result for a paper checked against OpenAlex alone (dark, after)](review-0.11.0/catalogue-dark-after.png) |

### Lookup results and Settings

With the graph closed, Zotero showed each revised lookup message in a 300 × 103 px window. The grey background behind transparent parts of each window comes from the capture tool. The question about deleting citation data now appears in Settings with Cancel selected.

| Case | Light before | Light after | Dark before | Dark after |
| --- | --- | --- | --- | --- |
| Two matches, three papers to retry and seven without a match | ![Two matches, three papers to retry and seven without a match (light, before)](review-0.11.0/popupmixed-light-before.png) | ![Two matches, three papers to retry and seven without a match (light, after)](review-0.11.0/popupmixed-light-after.png) | ![Two matches, three papers to retry and seven without a match (dark, before)](review-0.11.0/popupmixed-dark-before.png) | ![Two matches, three papers to retry and seven without a match (dark, after)](review-0.11.0/popupmixed-dark-after.png) |
| Long error message containing Chinese characters | ![Long error message containing Chinese characters (light, before)](review-0.11.0/popuplong-light-before.png) | ![Long error message containing Chinese characters (light, after)](review-0.11.0/popuplong-light-after.png) | ![Long error message containing Chinese characters (dark, before)](review-0.11.0/popuplong-dark-before.png) | ![Long error message containing Chinese characters (dark, after)](review-0.11.0/popuplong-dark-after.png) |
| Disk full | ![Disk full (light, before)](review-0.11.0/popupfailed-light-before.png) | ![Disk full (light, after)](review-0.11.0/popupfailed-light-after.png) | ![Disk full (dark, before)](review-0.11.0/popupfailed-dark-before.png) | ![Disk full (dark, after)](review-0.11.0/popupfailed-dark-after.png) |
| S04. Confirm deletion of stored citation data | ![S04. Confirm deletion of stored citation data (light, before)](review-0.11.0/confirm-light-before.png) | ![S04. Confirm deletion of stored citation data (light, after)](review-0.11.0/confirm-light-after.png) | ![S04. Confirm deletion of stored citation data (dark, before)](review-0.11.0/confirm-dark-before.png) | ![S04. Confirm deletion of stored citation data (dark, after)](review-0.11.0/confirm-dark-after.png) |

### Release the pinned PDF

W02 compares two papers, then releases the pin while the second paper remains selected. In both themes the released installer still displayed item 1 after four seconds. The candidate displayed item 2. The header matches the second paper. The regular W02 check also inspects the actual attachment and the rendered page.

| Case | Light before | Light after | Dark before | Dark after |
| --- | --- | --- | --- | --- |
| W02. Reader title after releasing the pin | ![Reader title light before](review-0.11.0/unpin-light-before.png) | ![Reader title light after](review-0.11.0/unpin-light-after.png) | ![Reader title dark before](review-0.11.0/unpin-dark-before.png) | ![Reader title dark after](review-0.11.0/unpin-dark-after.png) |

### Compact Canvas cards

A 320 px panel showed only 210 px of a 326 px heading and 444 px venue. The card had the paper title as a tooltip, so hovering over the publication name repeated the wrong text. The 341 px body had 75 px available. After a first change the ellipsis appeared but a strip of the following line remained. The final check measures the line count and available height as well as the tooltip on each field. Reducing the height changes the title from four whole lines to two.

| Case | Light before | Light after | Dark before | Dark after |
| --- | --- | --- | --- | --- |
| [Compact paper and tools](../dev/scenarios/canvas-actions.js) | ![Card before in light mode](review-0.11.0/card-light-before.png) | ![Card after in light mode](review-0.11.0/card-light-after.png) | ![Card before in dark mode](review-0.11.0/card-dark-before.png) | ![Card after in dark mode](review-0.11.0/card-dark-after.png) |

### Narrow lookup and return to a second window

At 320 px a twelve-paper lookup ran into the zoom controls. The status bar measured 98.2 px on failure. The first correction still needed 65 px if the user selected a paper while the result was visible. The final test checks that navigation and zoom share a row beneath the result. The last comparison shows the selected row in the second tab after the first window cleared its selection and saved a layer change.

| Case | Light before | Light after | Dark before | Dark after |
| --- | --- | --- | --- | --- |
| Look Up at 320 px | ![Look Up at 320 px, light before](review-0.11.0/narrow-idle-light-before.png) | ![Look Up at 320 px, light after](review-0.11.0/narrow-idle-light-after.png) | ![Look Up at 320 px, dark before](review-0.11.0/narrow-idle-dark-before.png) | ![Look Up at 320 px, dark after](review-0.11.0/narrow-idle-dark-after.png) |
| Halfway through a lookup | ![Halfway through a lookup, light before](review-0.11.0/narrow-busy-light-before.png) | ![Halfway through a lookup, light after](review-0.11.0/narrow-busy-light-after.png) | ![Halfway through a lookup, dark before](review-0.11.0/narrow-busy-dark-before.png) | ![Halfway through a lookup, dark after](review-0.11.0/narrow-busy-dark-after.png) |
| Details and retry | ![Details and retry, light before](review-0.11.0/narrow-failure-light-before.png) | ![Details and retry, light after](review-0.11.0/narrow-failure-light-after.png) | ![Details and retry, dark before](review-0.11.0/narrow-failure-dark-before.png) | ![Details and retry, dark after](review-0.11.0/narrow-failure-dark-after.png) |
| Select a paper after retrying | ![Select a paper after retrying, light before](review-0.11.0/narrow-selected-light-before.png) | ![Select a paper after retrying, light after](review-0.11.0/narrow-selected-light-after.png) | ![Select a paper after retrying, dark before](review-0.11.0/narrow-selected-dark-before.png) | ![Select a paper after retrying, dark after](review-0.11.0/narrow-selected-dark-after.png) |
| E16. Selection in the reloaded tab | ![E16. Selection in the reloaded tab, light before](review-0.11.0/window-light-before.png) | ![E16. Selection in the reloaded tab, light after](review-0.11.0/window-light-after.png) | ![E16. Selection in the reloaded tab, dark before](review-0.11.0/window-dark-before.png) | ![E16. Selection in the reloaded tab, dark after](review-0.11.0/window-dark-after.png) |

### Fit 320 papers in Citation Pathways

These close-ups show the same column at 21.7% zoom in a 703 px graph tab. Zotero paints a border around each circle. The first pair’s bounds overlapped by 1.08 px before the change. The smallest measured gap was 0.65 px afterwards. Every dot retained its centre.

| Detail | Light before | Light after | Dark before | Dark after |
| --- | --- | --- | --- | --- |
| Closest papers | ![Before, light](review-0.11.0/pathways-light-before.png) | ![After, light](review-0.11.0/pathways-light-after.png) | ![Before, dark](review-0.11.0/pathways-dark-before.png) | ![After, dark](review-0.11.0/pathways-dark-after.png) |

### Refresh a selected paper

Zotero 9, same collection and zoom. Applying the same size setting briefly drew the title underneath Nguyen 1986 over the next row. Measuring only the settled frame missed it. The immediate redraw now leaves the title out until it fits.

| Detail | Light before | Light after | Dark before | Dark after |
| --- | --- | --- | --- | --- |
| First redraw | ![Before, light](review-0.11.0/refresh-light-before.png) | ![After, light](review-0.11.0/refresh-light-after.png) | ![Before, dark](review-0.11.0/refresh-dark-before.png) | ![After, dark](review-0.11.0/refresh-dark-after.png) |

## Build checks and platform runs

All six local gates passed. `npm run check` ran 192 syntax checks. `npm run lint` reported no warnings. `npm run review` checked 66 runtime files against the limits of 60 lines per function and complexity 20 with no warnings. `npm test` passed all 53 suites. `npm run build` and `npm run verify` produced and checked 92 files in the installer. Rebuilding left `updates.json` unchanged. I also rebuilt each of the 36 commits that changed the package in an isolated folder and compared the resulting update manifest byte for byte with that commit. All 36 matched.

The [workflow](../.github/workflows/build.yml) builds one XPI. It passes the same artifact to eight jobs, one for each combination of Ubuntu or Windows and Zotero 8, 9, 10 or 11. Each runs the 16 scenarios listed in `SCENARIOS`. Zotero 11 also runs `zotero11-tabs`. The additional `stability` input runs the 76 numbered cases and `library-actions` in both themes on four isolated Linux desktops. Seven more jobs run 25 sequences each on desktops with a window manager. All use the same installer. Upgrades and the other supporting checks run separately on macOS, with 10.0.12 for version 10 on this installer. Earlier investigations also used 10.0.11. The Linux jobs use the initial release of each major version. The release job is skipped on this branch.

| Run | Diagnosis |
| --- | --- |
| [52982432178](https://github.com/julianschelb/zotero-citation-graph/actions/runs/52982432178) | All eight jobs caught the lost “No papers match” text in Timeline. Restored that message and kept the next step below it. The original assertion stands. |
| [52983704643](https://github.com/julianschelb/zotero-citation-graph/actions/runs/52983704643) | Seven passed. On Windows with Zotero 9 the Citations case timed out opening a metadata tab after a PDF. The scenario now waits for the first page, verifies reader removal and checks the restored row under the pointer. The exact cause on that runner remains unconfirmed. |
| [52985453538](https://github.com/julianschelb/zotero-citation-graph/actions/runs/52985453538) | Eight passed at `72cdc8f` before the compact Canvas card correction. |
| [52988526888](https://github.com/julianschelb/zotero-citation-graph/actions/runs/52988526888) | Eight passed at `28146ef` with the compact card correction. |
| [52991408935](https://github.com/julianschelb/zotero-citation-graph/actions/runs/52991408935) | All eight jobs caught a regression at `2705ffa`. Treating a resize as a camera change removed the incidental reload that had carried a tab’s Timeline camera back to its panel. A new storage test failed before the correction. Conflict detection still ignores panel size. The library graph now reloads for a changed Timeline camera. The original tab, zoom, switch, resize and reopen assertion remains in place. |
| [52992898516](https://github.com/julianschelb/zotero-citation-graph/actions/runs/52992898516) | All eight passed at `f34e3b8` with the Timeline correction, before the dense Pathways change. |
| [52995676556](https://github.com/julianschelb/zotero-citation-graph/actions/runs/52995676556) | Seven passed at `b0f1b9f`. Windows 9 stopped waiting for reader removal and restoration of the original graph. The native reader can start before its view is ready. The test now waits for the view within the same eight seconds and closes the reader between database writes so a queued close notification can run. It also checks the tab count. The exact cause on Windows remains unknown. |
| [52996527323](https://github.com/julianschelb/zotero-citation-graph/actions/runs/52996527323) | All eight platform jobs and all 175 sequences passed at `fed9f45`. Two of four additional journey jobs failed. Linux 8 did not unmount the first colour cell in either theme. Linux 10 dark timed out in N15 waiting for the saved link and retry action. See the checks below. |
| [52998425365](https://github.com/julianschelb/zotero-citation-graph/actions/runs/52998425365) | Seven platform jobs and all 175 sequences passed at `462c52e`. The two Linux 8 colour checks passed. Both N15 runs on Linux 10 showed two cached results, one link and paper 3 selected again. On Windows 10 the PDF opened a tab but the reader check did not confirm the expected page in eight seconds. The following metadata and original tab checks also failed. |
| [52999701198](https://github.com/julianschelb/zotero-citation-graph/actions/runs/52999701198) | All eight platform jobs, four journey jobs and seven sequence jobs passed at `b9db818` with the first-frame label fix and the native column refresh check. The release step was skipped. |
| [53002146381](https://github.com/julianschelb/zotero-citation-graph/actions/runs/53002146381) | All eight platform jobs passed on the final commit `9e187a26913590ac3a78553a7f72dbcc8985b1f5`. The XPI and update manifest matched the local files byte for byte. This run included the extra reader timing diagnostics and this report. Publication was skipped. |

For row recycling, the first mounted cell need not be the first item in Zotero’s sort order. The scenario now moves from the first to the last record and back, checking unmount, selection and colour. For N15 the retry action depends on an empty selection. The scenario now records both selections, citation count, cache size and status. It checks that the list is clear before reopening and that the graph agrees afterwards. The original failures did not record enough state to establish either cause. The next N15 run showed paper 3 reselected in the graph and list after the list had been verified empty. Registering the graph colour column calls a native refresh that restores the prior selection asynchronously. The scenario now observes each refresh before and after Zotero’s item tree listener and waits for completion before clearing the row. The offline restarts on Linux 10.0 in both themes and on macOS 10.0.12 in dark mode each recorded two starts and two completions. Both selections were empty afterwards, with the original link and a retry for the third paper.

The Windows 10 report did not distinguish file selection from native reader startup. A follow-up change after the full run (`7d8fc9c`) records registration, view creation, page statistics and readiness separately, including the selected tab and attachment ID. The eight-second limit for the original check has not changed. The new measurements below are from two openings per version on macOS, timed from finding the new tab until the first page number and initialised native view were both available. They do not measure the earlier Windows failure.

| Open a PDF from Citations | Zotero 8.0 | Zotero 9.0 | Zotero 10.0.12 | Zotero 11.0 |
| --- | ---: | ---: | ---: | ---: |
| Graph tab | 933 ms | 2,218 ms | 3,207 ms | 1,428 ms |
| Library | 2,394 ms | 1,957 ms | 2,309 ms | 3,908 ms |

The installer artifact from run [52999701198](https://github.com/julianschelb/zotero-citation-graph/actions/runs/52999701198) matched the locally built XPI byte for byte. The numbered cases, generated sequences and `library-actions` use the recorded state and launcher output of that run.

The [branch run history](https://github.com/julianschelb/zotero-citation-graph/actions/workflows/build.yml?query=branch%3Afix%2Fstability-and-ui) identifies the commit tested by each dispatch. Match its full SHA to `git rev-parse HEAD`. GitHub assigns a run number only after the commit is pushed.

## Left open

The counted tests have explicit boundaries. For criteria 2 and 9 the inventory and visual checks name the states that were measured. Criterion 7 holds for the tested workflows and the measured lookup windows. It is not a size guarantee for system dialogs. Criterion 8 has the exceptions under Regression evidence below. For criterion 10 the run that includes this report is assigned a number after the commit is created.

- **Independent verification.** The simulated walkthroughs used fixtures on macOS and Linux. The eight platform jobs used their own disposable data. A real user’s discovery time, proxied or remote files and a live catalogue’s behaviour were outside this test. All catalogue failures and responses were local.
- **Inventory and measurements.** The inventory distinguishes installed measurements from source checks and names untested combinations. It does not establish keyboard order, visible focus or every character’s bounds for every native control at every possible width. Hit tests cover the named targets. Native menu bars can report zero geometry on macOS. Reader and item pane controls provided by Zotero retain their own behaviour.
- **Window sizes.** The 300 × 120 px limit was tested for progress windows. The numbered cases required no plugin error dialogs. Ordinary library and Settings windows are larger. User-requested native prompts for Tools → Delete Stored Citation Data and canvas management, and the system file picker, do not have a measured size guarantee. Testing stopped at the command boundary for system file choices.
- **Concurrency.** No saved change was lost in the tested handoffs. A frame-only change reproduced a false conflict in the storage test. The complete native sequence reproduced a selection mismatch. The conflict message itself did not appear between two live editors during that sequence. A reproducible error after closing a tab during a write was fixed. Simultaneous edits from separate Zotero processes against a shared data directory were outside the review.
- **Upgrade dialog.** During a 0.9.2 to 0.11.1pre1 run at `2705ffa` on Zotero 9 a common dialog appeared after the tabs returned. The board and attachment checks succeeded, but the audit failed the run. Only the dialog URL survived. Its contents and origin are unknown. The audit now records its title, message and dimensions before closing and failing. Three independent reruns passed all four phases each without a dialog. The final table uses a fresh run of the rebuilt installer.
- **Timing.** A background divider run on Zotero 11 reported no visible focus ring. Three repeats passed. A later failure with more diagnostics found that neither the test window nor its document had focus. The launcher now brings that disposable instance to the foreground on macOS and the test keeps its visible ring assertion. The colour check now waits for a topic name to reach the native row before comparing all mounted cells. Waiting for any labelled row could match the old collection.
- **Regression evidence.** The original replay driver’s pointer and window-start issues, the Windows 9 and 10 timing cases and the historical Zotero 8 reader delays do not have a deterministic failing product test on the old release. Some focus, tooltip and contrast findings came from measured or visual inspection before their numeric checks were added. Toolbar and lifecycle safeguards include logic tests. A passing test here does not imply a separately archived failing test on each previous installer.
- **Pictures.** The visual pairs show the affected controls in both themes. Hover-only text, keyboard semantics, service preferences, cleanup and races are also checked in state. The pictures do not document every menu and tooltip in every intermediate state.
- **Board boundaries.** A fixed camera leaves a card panned against the bottom edge partly outside the viewport while a save warning takes space. All three recovery buttons and all seven tools remain accessible. Retry or Dismiss restores the space.

### Decisions for a later version

- Repeated author and year labels can be hard to distinguish. Consider an optional short title or a matching text excerpt in searches.
- A connector between two nearby cards now leaves space for its caption. Routing around unrelated, manually positioned cards would require a separate layout decision.
- Consider a compact overview for exceptionally narrow panes. A guided first-use tour did not appear necessary after adding the empty-state action and lookup disclosure.
