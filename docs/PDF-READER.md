# Read and annotate PDFs in the library and graph

## Library

Double-click a paper in Zotero’s item list to open its primary PDF beside the list. If the paper has several PDFs, expand the row and double-click the attachment you want.

![Zotero library with a paper selected, its PDF in the middle and Info on the right.](screenshot-library.png)

Single-clicking another row lets you check its details without changing the open PDF. Double-click a second paper to switch the reader to it. Drag the divider to adjust the width. If the list area is too narrow for both, the reader moves below it.

Choose Open in Tab to continue at the current page in a full Zotero reader tab. Click × to give the list its full width again. Pressing Enter on a selected item still uses Zotero’s usual action.

This behavior is on by default for local PDFs when you use Zotero’s built-in reader in tabs. If you prefer a separate reader window or an external PDF app, Zotero keeps your choice. Notes, other file types and files that need downloading keep their usual Zotero actions. You can turn the side reader off in Settings → Citation Graph by clearing “Open PDFs beside the library list on double-click”.

[Dark appearance](screenshot-library-dark.png) · [Narrow library](screenshot-library-narrow.png)

## Graph, Timeline and Desk

Click PDF in Graph, Timeline or Desk and select a paper. Its PDF opens between the graph and Zotero’s item pane. The PDF stays open when you clear the selection or select several papers. It changes when you select another paper. Drag either divider to adjust the layout. Click × to close just the PDF.

![A graph with the selected paper open in Zotero's PDF reader.](screenshot-reader.png)

## Try it with sample papers

On macOS, double-click [try-experiment.command](../scripts/try-experiment.command) in Finder. The demo uses a separate Zotero profile with sync and catalogue lookups disabled. Each run starts with a fresh library of 32 items and 12 generated two-page PDFs. To launch it from a terminal, substitute your path to Zotero if needed.

```sh
node scripts/zotero-test.mjs /Applications/Zotero.app/Contents/MacOS/zotero demo --interactive
```

1. The demo opens in the library with Omelianchuk 2020 beside the list. Edit the sample highlight’s comment or highlight another sentence. You can also underline text, place a note, add a text box, select an area or draw on the page.
2. Double-click Malmi 2019, then double-click Omelianchuk again. Open the reader sidebar and choose Annotations to find your comment. The adjacent graph tab shows the same paper and its annotations.
3. Go to page two and choose Open in Tab. Edit the comment there and switch back to the graph. Both views use the same Zotero annotations.
4. Click Info, Attachments or Citations on the far right. The item pane follows the selected paper even if it has no PDF. Collapse and reopen the pane while reading to check that you stay on the same page.
5. Narrow the graph window. The item pane collapses and its icons stay visible. Click an icon to open the pane again. In small windows the graph and PDF stack to its left.

![Highlight with a comment in the embedded annotation sidebar.](screenshot-annotations.png)

[Dark appearance](screenshot-annotations-dark.png) · [Narrow window](screenshot-reader-narrow.png) · [Narrow window with Info open](screenshot-reader-stacked.png)

## Scope

In graph tabs, the reader follows the paper you selected last on its own and uses the same primary PDF as Desk. A comment you type just before closing the tab is saved. The file must be available locally. Zotero controls editing permissions. With a read-only library, you can still read and search the PDF.

In graph tabs the PDF closes when you open Overview or make the Zotero window narrower than 700 pixels. Opening and closing it leaves your item pane width, visibility and pinned section alone. The PDF’s own sidebar lists annotations, thumbnails and the outline. Use Open in Tab for the regular reader’s context pane and note editor.

The panel uses Zotero’s own PDF reader. If an update to Zotero prevents the panel from starting, choose Open in Tab to read a local PDF. If Zotero reports an annotation save error, keep the document open and copy your latest comment before closing Zotero.

## Tests

```sh
npm run check
npm run lint
npm test
npm run build
npm run verify
node scripts/zotero-test.mjs /Applications/Zotero.app/Contents/MacOS/zotero library-reader --xpi
node scripts/zotero-test.mjs /Applications/Zotero.app/Contents/MacOS/zotero graph-reader --xpi
```

Both reader tests install the local build in a disposable profile. They cover library double-clicks, specific PDF attachments, the keyboard shortcut and preference, note placement, highlights, saving comments, opening the same page in another tab, edits and deletions, fast selections, missing files, narrow windows and cleanup. Screenshots and the report go in the printed directory under `data/citation-graph/dev/`.

The eight library checks include editing the same highlight in the library, a graph and a separate reader tab. Zotero 11 also gets a second library tab to check that each tab has its own reader. The nine graph checks include adding a note with the annotation tool, switching papers during an edit and opening the item pane in a narrow window.
