# A blank canvas on the Desk

Can you compare two passages, add your own figure and leave a trail back to the source without rearranging an entire collection?

Desk → Canvas opens an empty board in the current tab. The paper list stays on the left. The canvas keeps only the material you place on it, so two pages of a paper can sit on opposite sides of a note. Arrows express your own reasoning and have no effect on citation counts.

The board is temporary. You can switch views and return to it in this tab. Closing or reloading the tab clears the board. Use sample material.

[![Two pinned pages of Malmi 2019, a paper card, a note and a sample figure connected in Zotero 11](desk-canvas.png)](desk-canvas.png)

## Try it locally

On macOS, double-click [try-experiment.command](../scripts/try-experiment.command) in Finder. You can also start the demo from Terminal.

Run this from the `experiment/desk-canvas` checkout. It opens a disposable Zotero library with 32 papers and twelve generated two-page reading sheets. The launcher disables sync and the demo blocks citation lookups.

```sh
node scripts/zotero-test.mjs /Applications/Zotero.app/Contents/MacOS/zotero demo --interactive
```

1. Open Desk and choose Canvas. Drag Malmi 2019 from Items onto the board. You can also select a paper and click Place Paper.
2. Select Malmi. Enter 1 beside Pin Page, click Pin Page and repeat for page 2. Drag the two pages apart. Double-click a page to open the corresponding location in Zotero’s reader.
3. Choose Image or drop a local PNG or JPEG onto the board. Press N to add a note. Write a question about the figure, then move the note by its heading.
4. Drag the round handle on one card onto any other card. Try connecting the paper to one page, that page to the note and the note to the figure. You can also press Enter on each of two handles. Use Escape to cancel.
5. Select the note, click Remove and then Undo. Check the note and its two connections. Drag the background to pan. Use the normal zoom controls and press 0 to fit everything.
6. Choose Back to Desk and turn a page on the original card. Right-click it and choose Pin This Page to Canvas. Check that the earlier pins still show their original pages. Switch to Graph and back to Desk → Canvas.

## What to measure

Ask a reader to compare the same two passages and figure first on the regular Desk and then on Canvas. Reverse the order for the next person. Record time to place both passages, wrong-page opens, accidental moves, abandoned actions and whether the reader can return to the source after a minute away.

| Task | Pass condition |
| --- | --- |
| Place evidence | Both pages remain visible independently. A reader can add a figure and a note without leaving the tab. |
| Follow a connection | After pan and zoom, each arrow still points at the intended card. The reader can explain the direction. |
| Recover from a mistake | Removing a card clears its arrows. One Undo restores the card, its text and all attached arrows. |
| Return to the collection | Regular Desk positions, notes, groups, links and citation counts are unchanged by canvas edits. |
| Handle missing material | A paper without a PDF can still be placed. Invalid pages and unsupported images produce feedback. |

A useful next trial would compare two ways to mark related evidence, labelled arrows and resizable groups. Ask readers which kept the argument clear after adding fifteen more cards. Before considering a release, test long sessions, keyboard-only placement and recovery from tab closure.

## Scope of this branch

- Cards, connections and the last 20 edits live in memory. The prototype caps the board at 50 cards. Images up to 6 MiB are resized locally to a maximum side of 1,200 pixels. They stay out of Zotero attachments and saved Desk files.
- Pins track a paper key, PDF attachment key and one-based page number. Reopening the canvas renders the page again through the Desk’s existing PDF queue. Replacing the attachment can make a pin unavailable. Editing a PDF in place can change what its page contains.
- Canvas notes are plain text. Rich Desk notes, groups and the regular citation layers remain available on the original Desk. Canvas arrows have no labels yet. Persistent boards, shared edits, file interchange and export are outside this trial.
- A saved version would need a separate, versioned board file per scope, local image storage, recovery copies and explicit handling of updated or missing PDFs.

## Repeat the automated check

```sh
node scripts/zotero-test.mjs /Applications/Zotero.app/Contents/MacOS/zotero desk-canvas
```

This runs in another disposable profile. It exercises independent page pins, a generated PNG, an editable note, card movement, connections, deletion, undo and switching views. The launcher prints the directory containing `data/citation-graph/dev/report.json` and `desk-canvas.png`. The real file chooser, clipboard and a reader’s ability to find each control need a manual walkthrough.

The five checks passed on Zotero 10.0.11 and 11.0 on macOS. The screenshot above is from the Zotero 11 run. It shows a synthetic chart and the demo reading sheets. The timed comparison with readers is still an open question.
