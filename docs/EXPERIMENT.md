# Annotate a PDF beside the graph

The `experiment/graph-reader` branch adds a PDF button to Graph, Timeline and Desk. Turn it on and select a paper. Its PDF opens between the graph and Zotero’s item pane. Drag either divider to adjust the layout. Click × to close just the PDF.

![A graph with the selected paper open in Zotero's PDF reader.](experiment-reader.png)

## Try it with sample papers

On macOS, double-click [try-experiment.command](../scripts/try-experiment.command) in Finder. The demo uses a separate Zotero profile with sync and catalogue lookups disabled. Each run starts with a fresh library of 32 items and 12 generated two-page PDFs. To launch it from a terminal, substitute your path to Zotero if needed.

```sh
node scripts/zotero-test.mjs /Applications/Zotero.app/Contents/MacOS/zotero demo --interactive
```

1. The demo opens on Omelianchuk 2020 with a sample highlight. Edit its comment or highlight another sentence. You can also underline text, place a note, add a text box, select an area or draw on the page.
2. Select Malmi 2019, then return to Omelianchuk. Open the reader sidebar and choose Annotations to find your comment.
3. Go to page two and choose Open in Tab. Edit the comment there and switch back to the graph. Both views use the same Zotero annotations.
4. Click Info, Attachments or Citations on the far right. The item pane follows the selected paper even if it has no PDF. Collapse and reopen the pane while reading to check that you stay on the same page.
5. Narrow the window. The item pane collapses and its icons stay visible. Click an icon to open the pane again. In small windows the graph and PDF stack to its left.

![Highlight with a comment in the embedded annotation sidebar.](experiment-annotations.png)

[Dark appearance](experiment-annotations-dark.png) · [Narrow window](experiment-reader-narrow.png) · [Narrow window with Info open](experiment-reader-stacked.png)

## Scope

The reader follows one selected item and uses the same primary PDF as Desk. The file must be available locally. Zotero controls editing permissions. With a read-only library, you can still read and search the PDF.

The PDF closes when you open Overview or make the Zotero window narrower than 700 pixels. Opening and closing it leaves your item pane width, visibility and pinned section alone. The PDF’s own sidebar lists annotations, thumbnails and the outline. Use Open in Tab for the regular reader’s context pane and note editor.

This experiment relies on internal Zotero reader interfaces. It loads a separate reader document for each attachment, handles the current selection on the Zotero side and leaves Zotero's regular reader tabs unchanged. If the embedded reader cannot start, Open in Tab remains available for a local PDF.

## Tests

```sh
npm run check
npm run lint
npm test
npm run build
npm run verify
node scripts/zotero-test.mjs /Applications/Zotero.app/Contents/MacOS/zotero graph-reader --xpi
```

The last command installs the local build in a disposable profile. It tests note placement, highlights, saving comments during a paper switch and on close, page handoff, edits and deletions between tabs, fast selections, missing files, narrow windows and cleanup. Screenshots and the report go in the printed directory under `data/citation-graph/dev/`.

All nine reader checks passed on macOS with Zotero 8.0, 9.0, 10.0.11 and 11.0. The light screenshots are from Zotero 10 and the dark screenshots from Zotero 11. Windows and Linux remain untested.
