# Annotate a PDF beside the graph

The `experiment/graph-reader` branch adds a PDF button to Graph, Timeline and Desk. Turn it on and select a paper to read its primary PDF. Drag the divider to give the paper or the graph more room. Click × to bring back the item details.

![A graph with the selected paper open in Zotero's PDF reader.](experiment-reader.png)

## Try it with sample papers

On macOS, double-click [try-experiment.command](../scripts/try-experiment.command) in Finder. The demo uses a separate Zotero profile with sync and catalogue lookups disabled. Each run starts with a fresh library of 32 items and 12 generated two-page PDFs. To launch it from a terminal, substitute your path to Zotero if needed.

```sh
node scripts/zotero-test.mjs /Applications/Zotero.app/Contents/MacOS/zotero demo --interactive
```

1. The demo opens on Omelianchuk 2020 with a sample highlight. Edit its comment or highlight another sentence. You can also underline text, place a note, add a text box, select an area or draw on the page.
2. Select Malmi 2019, then return to Omelianchuk. Open the reader sidebar and choose Annotations to find your comment.
3. Go to page two and choose Open in Tab. Edit the comment there and switch back to the graph. Both views use the same Zotero annotations.
4. Narrow the window. The annotation tools move to a second row. Use the leftmost button above the graph to show the Items list again.

![Highlight with a comment in the embedded annotation sidebar.](experiment-annotations.png)

[Dark appearance](experiment-annotations-dark.png) · [Narrow window](experiment-reader-narrow.png)

## Scope

The reader follows one selected item and uses the same primary PDF as Desk. The file must be available locally. Zotero controls editing permissions. With a read-only library, you can still read and search the PDF.

The pane closes when you open Overview or make the Zotero window narrower than 700 pixels. Its size, sidebar and open state belong to the graph tab. Use Open in Tab for the regular Zotero context pane and note editor. The embedded reader leaves the normal tab's saved reading position alone.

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
