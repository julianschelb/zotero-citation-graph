# Read a paper beside the graph

Branch `experiment/graph-reader` explores a simple question. Can you decide which of three neighbouring papers to read without losing your place in the graph?

![Omelianchuk 2020 selected in the citation graph and its sample PDF displayed beside it in Zotero.](experiment-reader.png)

## Try it in Zotero

On macOS, double-click [try-experiment.command](../scripts/try-experiment.command) in Finder. You can also run the command below from this checkout. On another platform, substitute the path to your Zotero executable.

```sh
node scripts/zotero-test.mjs /Applications/Zotero.app/Contents/MacOS/zotero demo --interactive
```

The demo starts a separate profile with sync and catalogue lookups disabled. Its 32 papers include 12 generated two-page reading sheets. Close the demo when you finish. Each run starts with a fresh library.

1. The collection “2 · Graph Reader” opens with Omelianchuk 2020 selected and its PDF on the right. Click Awasthi 2019 and Malmi 2019. The preview should follow the selected paper without opening a new tab.
2. Drag the divider to give the PDF more room. Use the leftmost toolbar button to show the Items list.
3. Use the arrows below the PDF to turn to page two. Choose Open PDF to continue there in Zotero’s reader. Return to the graph and check that Malmi 2019 is still selected.
4. Switch quickly between several papers, ending on Reid 2022. It has no PDF. The previous page should disappear immediately. Select several items and then a single paper with a PDF.
5. Try the same selection in Timeline. Close the preview with × or the PDF button. The item pane should show the current paper at its previous width.

The demo opens the preview for you. In a regular graph, click PDF in the toolbar to turn it on. The optional `CG_DEMO_SIZE` override creates a synthetic library without sample PDFs and skips the initial preview.

## What to compare

Repeat the first task with PDF turned off, opening each paper by double-clicking its node. Record how many times you have to switch tabs or find the same paper again. A useful preview should let you compare three first pages in one graph tab and open the chosen paper on the right page. A wrong title or stale page is a failure, even briefly.

Watch whether you miss the Citations pane while the preview is open. If you often need both, try a wider layout with separate PDF and item panes in a later experiment. A second question is whether it would help to keep one PDF pinned while selecting other papers.

## Scope and limits

The preview uses Zotero’s native `attachment-preview` component and its paginated, read-only reader. Search, zoom tools and annotation editing remain in the full reader. Open PDF uses Zotero’s configured attachment handler. A custom external viewer may handle page positions differently.

The pane follows a single selection in Graph, Timeline and Desk. It uses the same primary PDF as the Desk and only previews files available locally. Other attachment types and choosing between multiple PDFs are outside this trial. The preview closes in the overview and in windows narrower than 700 pixels. Its size and open state last only for the current tab.

The graph receives no new access to files. Zotero resolves attachments on the host side after checking the selected item against the graph. The plugin waits 90 ms for a selection to settle and renders one file at a time. Changing papers hides the old preview immediately. Refreshing the same paper keeps its page. Closing the pane or tab disconnects the reader.

## Automated checks

```sh
npm run check
npm run lint
npm test
node scripts/zotero-test.mjs /Applications/Zotero.app/Contents/MacOS/zotero graph-reader
```

The last command opens a new disposable profile and exits after six checks. It writes the report and screenshot to the printed directory under `data/citation-graph/dev/`. The checks cover selection, passing page two to Zotero, quick changes, absent files, window resizing, the overview and cleanup. The screenshot above uses a generated reading sheet.

All six checks passed on macOS in Zotero 10.0.11 and 11.0. The screenshot comes from Zotero 11.0. The native preview is an internal Zotero component. Check it on other operating systems and Zotero versions before considering a release.
