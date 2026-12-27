# Citation Graph 0.6.0 release checks

27 December 2026 · [Screenshots](SCREENSHOTS.md) · [Run the tests](DEVELOPMENT.md#test-in-zotero)

The macOS runs used the packaged extension in disposable Zotero profiles with sync disabled. Scripts performed the user tasks. No people took part in these tests. The citation scenarios used saved data, so they do not measure live catalogue availability.

## What changed during review

- **Import a reference during a lookup.** An import could overwrite a result that arrived during the save. The resolver now retains the imported identifier and the provider answer. For works without identifiers, the importer also checks the first author before reusing a matching title and year.
- **Read a long list.** Each Citations list now renders up to 150 entries at a time. Sorting applies to the whole list. Switching views keeps the selected paper visible even when the Items list renders only a few rows.
- **Drag a paper.** Graph updates the links touching the paper being dragged. It reuses label measurements and allows room for long labels around the wheel.
- **Close a Desk while editing.** A hidden editor could lose line breaks. The Desk keeps the last multiline draft. Adding a linked note also checks whether the paper changed while Zotero was loading the note.
- **Return from a PDF.** Windows tests intermittently timed out waiting for Citations after resizing the reader. A hidden pane could be marked as pinned before Zotero accepted the request. The plugin now checks the pin and retries when the sidebar opens. The test verifies the exact PDF, active tab, selected paper and visible section before clearing the cache.
- **Expand a collection preview during a refresh.** Updating the collection count could briefly disable the visible graph. The test now triggers a refresh immediately before clicking **Open full graph**. Buttons stay active for the same collection until the next preview replaces them.

## Checks in Zotero

All 118 steps passed across 18 runs. Each row lists the scenarios run on those versions of Zotero for macOS.

| Versions | Scenarios | Steps passed |
| --- | --- | ---: |
| 8.0, 9.0, 10.0.11, 11.0 | Citations, including import to a nested collection, sorting, new tabs and both sidebar previews | 36 |
| 8.0, 9.0, 10.0.11, 11.0 | Keyboard selection, resize during editing, PDF navigation, cache clearing and saved zoom | 20 |
| 11.0 | Navigation and library tabs | 12 |
| 11.0 | Scale, overview, collection hierarchy, edge cases, PDF failures, readiness, lifecycle and retention | 50 |

In the scale run, Zotero opened the overview for 10,000 papers, narrowed the results and switched between all four graph layouts for 1,500 papers. The PDF checks covered missing and damaged files and replacing a linked PDF.

Two additional checks ran on Zotero 11.

- **Upgrade.** A profile created with the published 0.5.0 extension reopened under 0.6.0. After editing and restarting again, both tabs retained their data. The checks covered 49 papers, 12 test PDFs, a note containing “研究”, a manual link, a card position and an existing Zotero tag.
- **Repeated use.** All 30 accelerated cycles passed, including edits, PDF page turns and closing tabs. This checks repeated cleanup over a short period. It does not measure memory use over a full workday.

## Model timing

The [benchmark](../scripts/bench-model.mjs) ran each version five times per size in fresh Node processes, alternating the order. The table shows medians in milliseconds with the Zotero test runs stopped. It excludes drawing, disk access and Zotero startup.

| Operation | 0.5.0 | 0.6.0 |
| --- | ---: | ---: |
| Build a graph for 1,500 papers | 20.86 | 20.26 |
| Build the index and find neighbours in 100,000 papers | 230.35 | 246.36 |
| Repeat that lookup | 0.018 | 0.017 |
| Search 100,000 papers | 80.77 | 84.01 |

The first lookup and search were slower in this sample. Repeated lookups reused the index. The 100,000-paper fixture tests the data model only. For large libraries the plugin opens the [overview](LARGE-COLLECTIONS.md).
