# What a Zotero Canvas should do

A useful board lets you put a claim next to the exact passages that support or challenge it. Weeks later, you should be able to open the board, find the relevant sentence and get back to the original paper in one step.

[Try the prototype](EXPERIMENT.md) · [Reading board screenshot](desk-canvas.png)

## What works today

| Task | How to do it |
| --- | --- |
| Read two papers side by side | Drag papers from Items, or select a paper and choose Place Paper. Each card with a local PDF has independent page controls. Papers without PDFs show bibliographic details. |
| Keep a passage visible | Click Pin on a paper to make a separate page card. Continue reading the original. Double-click a page to open the PDF there in Zotero. |
| Resize a card | Drag its lower right corner. With the corner focused, use the arrow keys. Hold Shift for larger steps. Connecting arrows move with the card. |
| Write a question | Press N. Double-click a note to use the Desk formatting toolbar. The menu in the top right has six colours and three text sizes. |
| Compare figures | Drop or paste a local PNG or JPEG, then resize and connect it to a paper or a note. |
| Draw a connection | Drag a round handle from one card to another. These arrows belong to the board and leave the citation graph unchanged. |
| Review and correct edits | Pan, zoom, fit all cards, remove cards or arrows, undo and redo. Switching to Graph and back keeps the board in the same open tab. |

The board is temporary. Closing or reloading the tab clears it. Use sample material until the board has a tested save and recovery path.

## Essential before using real research

These are proposed features. The ordering reflects how much work a failure could cost a researcher.

| Priority | Feature | A useful acceptance test |
| --- | --- | --- |
| 1 | Save and recover named boards. Autosave locally, keep a last good copy, show pending edits, and protect conflicting changes from two windows. | Force a write failure after adding a figure and a note. Recover both after restarting. The regular Desk still opens. |
| 2 | Keep a source for every excerpt. Store the library, item, attachment, page and annotation identifiers. Show author, year, page label and a link back. | Rename or move the collection. Open the same highlighted passage. Replace the PDF and confirm an old pin cannot silently point to a different passage. |
| 3 | Support Zotero notes, highlights, image annotations and selected text. Let the reader choose a live reference or a snapshot. | Add two selected highlights and one child note without importing all notes. Edit the source and verify the live preview updates while the quoted snapshot stays fixed. |
| 4 | Navigate both ways. Offer Open in Reader, Show in Library, Show in Graph and a list of boards that use a paper. | Start from an annotation, inspect its citations and return to the same board location and zoom. |
| 5 | Make layout editing predictable. Add multi-select, group movement, duplicate, align, distribute, lock, bring forward and send backward. | Move a cluster of ten cards and its connectors without disturbing the rest. Undo in one step. |
| 6 | Export and back up work. Support a board image or PDF, an editable backup with images, and a bibliography of the papers on the board. | Reopen a backup in another test profile. Flag missing sources. Preserve all notes and arrows. Count one paper only once even if five pages are pinned. |
| 7 | Work reliably on large and unusual boards. Load visible pages first, limit preview memory, and support keyboard navigation, both themes, large text and right-to-left notes. | Pan across a board with hundreds of cards. Try a scanned book, a locked PDF, missing files and a read-only group library. No invisible edit or unexpected library write is acceptable. |

Keep board files and images separate from the regular Desk save. Store local image copies once and refer to them by ID. Leave PDFs in Zotero. Saving a board should never add an attachment, change tags or upload a file without an explicit action.

## Most useful additions for research

- Compare evidence. Label an arrow “supports”, “contradicts”, “replicates” or “uses the same dataset”. Let users reverse, recolour or remove it. Keep drawn claims visually distinct from verified citations.
- Organise an argument. Add named frames for questions, methods or findings. Collapse a frame to one card with a count of the papers inside. Keep connections across frames visible.
- Work with long PDFs. Support page labels such as iv, crop a figure or table while keeping its source, and compare two pages at matched magnification. Allow a choice of attachments for papers with appendices or multiple editions.
- Find what is on the board. Search paper titles, authors, notes and labels. Jump to the next matching card. Add a minimap and bookmarks for common viewpoints.
- Add a paper in context. From a paper, preview its references and citing works, then place just the neighbours you want. Let users reveal existing citation links on demand.
- Write from the board. Copy a formatted citation, turn a selection into a Zotero note with source links, or export an ordered outline with page references. Preview the result before creating a library item.

## Experiments for later

1. Test a literature review template with columns for question, sample, method, result and limitations against a blank board.
2. Try one-click arrangements by publication year, collection or citation ancestry. A preview should always offer a way back to the manual layout.
3. Test an optional compact view at low zoom. Replace tiny PDF text with author, year and title. Keep selected passages readable when zooming back in.
4. Explore a portable board format, version history and shared boards once local recovery, permissions and attachment handling are reliable.

## A practical user study

Give participants an empty board, three papers and one conflicting result. Ask them to pin two passages, compare the methods, connect the disagreement to a note and open the original page. Repeat the task on the ordinary Desk in the opposite order for half the group. Record incorrect page jumps, lost context, unnecessary tab changes and the number of times someone asks for help. After persistence is implemented, repeat the source-finding task a week later without instructions.

The first release criterion should be that a reader can recover every source and every saved edit. Faster task completion comes second.
