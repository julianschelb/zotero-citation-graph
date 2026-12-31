# Read and annotate PDFs in the library and graph

## Library

Click PDF beside Citation Graph in the toolbar above the item list. The PDF button stays highlighted while the reader is open. Click it again to close the reader. A double-click on a paper opens its primary PDF there too. If the paper has several PDFs, expand the row and double-click the attachment you want.

![Zotero library with a paper selected, its PDF in the middle and Info on the right.](screenshot-library.png)

While the reader is open it follows the paper you select. Move down the list with the arrow keys and the PDF changes once you stop on a row. Keyboard focus stays in the list. Coming back to a paper returns to the page where you left it, until you quit Zotero. Selecting a row never opens a reader that you have closed.

The PDF stays as it is when you clear the selection, select several items or select a note. With nothing selected, Zotero’s item pane stays on the paper of the PDF too, so the two show the same paper. This holds when you clear the selection in the graph, in the list or by choosing another collection.

A paper without a PDF on this computer takes the place of the last PDF. The pane is headed with its title and says that the paper has no PDF, that the file is missing on this computer or that it has to be downloaded in Zotero first. Nothing is downloaded and no other window opens.

A card on a canvas can show a paper that the current list does not hold. Selecting such a card moves the PDF and the item pane to that paper, while the list keeps its row. Click that row, or select another one, to return to the list.

To compare a PDF with another paper’s details, click the pin in the PDF header (Keep This PDF). Select the other paper. The item pane changes and the reader stays put. Click the pin again and the reader switches to the selected paper straight away. Double-clicking a paper also opens it and releases the pin.

A paper you only pass on the way does not count as read. Zotero records a PDF as read after it has been in the pane for three seconds, or as soon as you scroll or click in it.

Drag the divider to resize the reader. You can also use Tab to focus the divider and the arrow keys to move it. If the list area is too narrow for both, the reader moves below it. The icon beside × opens the PDF at the current page in a full Zotero reader tab. Click × to give the list its full width again. Pressing Enter on a selected item still uses Zotero’s usual action.

This behavior is on by default for local PDFs when you use Zotero’s built-in reader in tabs. If you prefer a separate reader window or an external PDF app, Zotero keeps your choice. Notes, other file types and files that need downloading keep their usual Zotero actions. You can turn the side reader off in Settings → Citation Graph by clearing “Open PDFs beside the library list on double-click”. The PDF button opens the side reader either way.

[Dark appearance](screenshot-library-dark.png) · [Narrow library](screenshot-library-narrow.png)

## Graph and canvas tabs

Click PDF in a graph or canvas tab and select a paper. Its PDF opens to the left of Zotero’s item pane. Drag either divider to adjust the layout. Click × to close just the PDF.

The same selection and pin controls apply here. Clearing the selection leaves the PDF and item pane on the last paper. Selecting several papers keeps the PDF open and shows the selection count. Release Keep This PDF with one paper selected to see its PDF or the reason the file is unavailable.

Use the icons on the far right to switch sections. If you return to Citations while the preview in Attachments is loading, the pane keeps Citations in view.

![A graph with the selected paper open in Zotero's PDF reader.](screenshot-reader.png)

## Try it with sample papers

On macOS, double-click [try-experiment.command](../scripts/try-experiment.command) in Finder. The demo uses a separate Zotero profile with sync and catalogue lookups disabled. Each run starts with a fresh library of 32 items and 12 generated two-page PDFs. To launch it from a terminal, substitute your path to Zotero if needed.

```sh
node scripts/zotero-test.mjs /Applications/Zotero.app/Contents/MacOS/zotero demo --interactive
```

1. The demo opens in the library with Omelianchuk 2020 beside the list. Edit the sample highlight’s comment or highlight another sentence. You can also underline text, place a note, add a text box, select an area or draw on the page.
2. Select Malmi 2019, then select Omelianchuk again. Open the reader sidebar and choose Annotations to find your comment. The adjacent graph tab shows the same paper and its annotations.
3. Go to page two and click the new-tab icon in the PDF header. Edit the comment there and switch back to the graph. Both views use the same Zotero annotations.
4. Click Info, Attachments or Citations on the far right. The item pane follows the selected paper even if it has no PDF. Collapse and reopen the pane while reading to check that you stay on the same page.
5. Narrow the graph window. The item pane collapses and its icons stay visible. Click an icon to open the pane again. In small windows the graph and PDF stack to its left.

![Highlight with a comment in the embedded annotation sidebar.](screenshot-annotations.png)

[Dark appearance](screenshot-annotations-dark.png) · [Narrow window](screenshot-reader-narrow.png) · [Narrow window with Info open](screenshot-reader-stacked.png)

## Scope

In graph tabs, the reader follows the paper you selected last on its own and uses the same primary PDF as the cards of a canvas. A comment you type just before closing the tab is saved. The file must be available locally. Zotero controls editing permissions. With a read-only library, you can still read and search the PDF.

In graph tabs the PDF closes when you open Overview or make the Zotero window narrower than 700 pixels. Opening and closing it leaves your item pane width, visibility and pinned section alone. The PDF’s own sidebar lists annotations, thumbnails and the outline. Open the PDF in a tab for the regular reader’s context pane and note editor.

The panel uses Zotero’s own PDF reader. If an update to Zotero prevents the panel from starting, open the PDF in a tab to read it. If Zotero reports an annotation save error, keep the document open and copy your latest comment before closing Zotero.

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

The nine library checks include editing the same highlight in the library, a graph and a separate reader tab, and following the selection: one load for several rows, no read mark for a paper that was passed, the remembered page, the kept PDF and a paper without a file. Zotero 11 also gets a second library tab to check that each tab has its own reader. The nine graph checks include adding a note with the annotation tool, switching papers during an edit and opening the item pane in a narrow window.
