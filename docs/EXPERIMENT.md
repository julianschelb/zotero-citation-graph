# A reading board in Zotero

[Canvas feature list and priorities](CANVAS.md)

Desk → Canvas keeps the papers you place on a board, independent of the collection’s usual Desk arrangement. Put two passages beside a note or figure and connect them with arrows. The arrows have no effect on citation counts.

The board is temporary. Switching views keeps it in the current tab. Closing or reloading the tab clears it, so use sample material.

[![Two pinned pages of Malmi 2019, a PDF with page controls, a formatted note and a sample figure connected in Zotero](desk-canvas.png)](desk-canvas.png)

## Try it locally

On macOS, double-click [try-experiment.command](../scripts/try-experiment.command) in Finder. You can also run the command below from the `experiment/desk-canvas` checkout. It opens a disposable Zotero library with 32 papers and twelve generated two-page reading sheets. The launcher disables sync and the demo blocks catalogue lookups.

```sh
node scripts/zotero-test.mjs /Applications/Zotero.app/Contents/MacOS/zotero demo --interactive
```

The example board has two pins from Malmi 2019, a paper by Omelianchuk et al., a comparison question and a sample chart. The chart uses invented numbers for this exercise. All five cards and their connections are editable.

1. Select the middle paper. Use the arrows beneath it, type a page number, or press Page Up and Page Down. Click Pin, turn the page again and check that the pin stays on the page you chose. Double-click the pin to open that page in Zotero.
2. Drag the lower right corner of a paper, page, figure or note. The image keeps its proportions as the card changes shape. You can also focus the corner with Tab and resize with the arrow keys. Hold Shift for larger steps.
3. Double-click the note. Select a phrase and apply bold, italic, underline or strikethrough. Click outside to keep your edit, or press Escape to cancel. The three-dot menu changes the colour and text size. Press N to start a new note.
4. Drag a paper from Items, or select it and choose Place Paper. Choose Image or drop a local PNG or JPEG onto the board.
5. Drag the round handle on one card onto another. You can also press Enter on each of two handles. Use Escape to cancel.
6. Select a card, click Remove, then Undo and Redo. Check the connections after each step. Drag the background to pan and press 0 to fit everything.
7. Choose Back to Desk and turn a page on the original card. Right-click it and choose Pin This Page to Canvas. Check that the Desk and Canvas each kept their own reading position.

## Limits

- The board holds up to 50 cards and the last 20 edits in memory. Turning a page does not consume an undo step. Notes use the regular Desk editor and its six colours and three text sizes.
- Local images up to 6 MiB are resized to a maximum side of 1,200 pixels. They stay out of Zotero attachments and saved Desk files.
- Pins refer to the paper, its PDF attachment and a one-based page number. Replacing the attachment can make a pin unavailable. Editing a PDF in place can change what its page contains.
- Canvas arrows have no labels yet. Named boards, recovery, groups, linked Zotero annotations and export are on the [feature list](CANVAS.md).

## Repeat the automated checks

```sh
node scripts/zotero-test.mjs /Applications/Zotero.app/Contents/MacOS/zotero desk-canvas
node scripts/zotero-test.mjs /Applications/Zotero.app/Contents/MacOS/zotero interaction
```

These commands run in disposable profiles. The first checks independent page pins, fast page turns, formatted notes, a local image, movement, connections, resizing, undo, redo and switching views. The second covers the regular Desk and other interactions. Each prints the directory containing its report and screenshots under `data/citation-graph/dev/`. The native file chooser, clipboard and research workflow still need a manual walkthrough.
