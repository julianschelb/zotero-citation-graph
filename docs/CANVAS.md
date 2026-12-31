# Canvases

A canvas is a board for papers, single PDF pages, notes and images. A library can have several canvases. Each has a name and keeps its cards, connections and zoom. Versions before 0.10 called this the Desk and kept one per collection.

## Make and open a canvas

Below Zotero’s collection tree, the Canvases list shows the canvases of the selected library.

- Click + beside Canvases and enter a name. The canvas opens in the Canvas tab of the panel beside your item list.
- Click a canvas in the list to open it there. Right-click it for Open in New Tab, Rename Canvas and Delete Canvas.
- To use the keyboard, press Tab to reach the list, move with the arrow keys and press Enter to open a canvas or F2 to rename it. Deleting the focused canvas moves focus to the first one left in the list, or to the Canvases heading when the list is empty.
- In the panel, the name of the open canvas is a menu with the other canvases of the library and the same commands.
- The icon beside × in the panel header opens the canvas in a Zotero tab of its own. A canvas tab and a graph tab can be open side by side, also for the same collection.

Names are unique within a library. Hover over the canvas name to read it in full. You can edit the same canvas in the panel or a separate tab.

A canvas stays open while you browse other collections, search or filter. It belongs to the library, not to a collection.

## Add papers from any collection

1. Drag papers from Zotero’s list onto the canvas. Go to another collection of the same library and drag more. You can also select papers in the list and choose Add Paper, or right-click them in Zotero and choose Add to Canvas.
2. Drag the lower right corner of a card to resize it.
3. Use the page arrows or type a page number. Choose Pin on the paper to leave that page in place while you read on. Select a card and choose Pin Page to add just one page.
4. Double-click a page to open the PDF there. For highlighting and comments beside the canvas, see the [reader guide](PDF-READER.md).
5. Drag a card’s round handle onto another card to connect them. With the keyboard, focus each handle in turn and press Enter. These connections stay on the canvas and leave the citation counts unchanged.

Click a line or its label to select it. You can also use Tab to reach any connection, even one without a label, and press Enter or Space. If the gap between two cards is too narrow for the label, the line bends around them to make room.

Citation and author links between the cards come from the citation data you have already looked up, whichever collections the papers are in. Opening a canvas starts no lookup.

A card whose paper is not in the current list stays usable. Select it to see its PDF. Choose Go To → Show in Library to go to the paper. Only that command changes your collection or clears a filter.

Each copy of a paper remembers its own page. On a crowded canvas, zoom in or pan towards an outline to see its contents. A paper without a local PDF shows its title and author.

## Add a note or an image

Press N for a free note. To keep a paper’s shortcut on the note, select the paper and choose Go To → Add Linked Note. Double-click the text to edit it, or focus it and press Enter or F2. Select a passage to format it and use the note’s menu to change its colour or text size. Press Escape to cancel an edit.

To show an existing Zotero note, select its paper and choose Go To → Add Zotero Note to Canvas. Pick the note you want. Its card shows the current text from Zotero. Removing the card leaves the original in your library.

Paste or drop a PNG or JPEG, or choose Image. Each file can be up to 6 MB. The plugin saves a copy at up to 1,200 pixels on its longest side. All images on one canvas can use up to 4 MB after conversion. The original file stays where it is.

## Saving, renaming and deleting

Changes save automatically, including card positions, sizes, connections and zoom. Undo and Redo apply to edits in the current session. You can add cards until the canvas has 500.

Renaming a canvas changes its name in the list, in the panel and on its tab. The canvas stays open.

Deleting a canvas asks first. It closes the canvas where it is open. Your papers and Zotero notes are untouched. The plugin keeps the file of the canvas as a dated copy in `citation-graph/boards` inside your Zotero data directory. See [Recover a canvas](USER-GUIDE.md#recover-a-canvas).

Canvases are files on this computer. Zotero does not sync them, and they use none of your Zotero storage. You can also make canvases in a group library that you cannot edit.

## Desks from earlier versions

A Desk that holds something appears in the Canvases list of its library.

| The Desk belonged to | Its canvas is named |
| --- | --- |
| a collection | after the collection |
| a whole library | after the library |
| a set of selected papers | after its first paper, for example “Attention Is All You Need and 2 more” |
| a collection that no longer exists | “From a removed collection” |

A graph tab that you had left on its Desk comes back as the tab of that canvas. Cards, notes, connections and positions are as you left them. Rename the canvas as you like.

The original file of the Desk is never changed. Your first edit is saved to a new file for the canvas. If you install an earlier version again, it opens the Desk as it was before the upgrade, without the edits you made since.
