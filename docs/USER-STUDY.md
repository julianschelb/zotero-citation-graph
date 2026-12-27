# Simulated usability study

These sessions used an earlier version of the plugin. Each of the two rounds used six personas. A separate language model session played each role. Participants saw screenshots of the plugin running in Zotero with a 49-paper test library and descriptions of menus and keyboard shortcuts.

Each participant explored the collection, identified a key paper, checked its references, found an author's papers, traced changes over time, set a status and tried a collection without links. The tasks also covered returning the next day and, in round two, using the Desk.

These observations suggest questions to test with people using their own libraries.

| Persona | What they care about |
|---|---|
| PhD student | which papers are key, what to read first |
| Senior researcher | scale, verifiable data, no wasted screen |
| Systematic reviewer | completeness, screening status, getting results out |
| Humanities scholar | books without DOIs, plain words |
| Spatial thinker | papers as sheets, own arrangement, own links |
| Keyboard and small-screen user | keys, contrast, a half-width window |

## Round 1 (version 0.1.0)

All six answered "no" to "does it look like part of Zotero". The findings that nearly all shared:

- A web page inside Zotero: a headline, black toggle buttons, pill-shaped chips, capital-letter labels, a beige canvas, a help text where Zotero has its item pane, a footnote bar.
- Clutter: title, toolbar, two rows of chips, a legend, a hint box, a footer and a permanent help panel took a third of a small window.
- Labels overlapped at 49 papers; people recognise "Malmi 2019", not a truncated title.
- No way to name the key paper: size only, no numbers, no list. Search gave no count and no result list.
- Nothing was remembered: the layout changed with every option and every resize.
- Mouse only. Jargon ("fetch", "cache", "force", "A → B means B cites A").
- Missing: the papers a collection cites and does not have; export; own status words; links drawn by hand; the desk.

## Round 2 (revised interface)

Scores from 1 to 10:

| Persona | Looks like part of Zotero | Can do my tasks |
|---|---|---|
| PhD student | 7 | 6 |
| Senior researcher | 7 | 5 |
| Systematic reviewer | 7 | 5 |
| Humanities scholar | 7 | 4 |
| Spatial thinker | 7 | 6 |
| Keyboard and small-screen user | 7 | 5 |

Named as matching by most: the tab, Zotero's real item pane and rail, the sidebar, the toolbar icons, dark mode, and the *Citations* section, which several took for Zotero's own.

What they still found, and what was done about it before release:

| Finding (how many of six) | Done |
|---|---|
| Status words are not mine, and the status is hidden (5) | *to read, reading, read* by default plus the words the items already carry; set from the status line; shown in the list and on the desk |
| "Often Cited, Not Here" listed a paper that is in the collection; no authors or years (4) | works that match an item by title or DOI are left out; authors and year are shown |
| The item pane opens on empty Info fields when I want to see the paper's references (4) | the tab's item pane opens on *Citations* |
| Coverage is invisible, a lone dot is ambiguous (4) | hollow dots, a mark in the list, counts in the status line, plain words for "not found" |
| Desk overview: captions cut, an arrangement destroys mine, notes left on cards, unlinked papers as "starting points" (4) | captions fit; an own arrangement is put aside and can be brought back; notes step aside; unlinked papers get their own column |
| Half of the selected paper's neighbours had no label (3) | a label tries four places around its dot before it is dropped |
| Links drawn by hand get lost (3) | pencil lines on top of the sheets, labels kept apart |
| A small window: the empty item pane takes a third (4) | sidebar and pane step aside in a narrow window |
| The desk needs dragging (1) | keys for moving, linking, grouping, notes and the menu of the selection |
| References outside the library are invisible (2) | listed in the *Citations* section on request |

Left for later, because they are features rather than repairs: a saved search or a tag as the set of papers; thinning a large graph by citation count or year; several named desks per collection and sheets that can be stacked; desk notes as Zotero notes; a vector export with a legend; the reason for a status.
