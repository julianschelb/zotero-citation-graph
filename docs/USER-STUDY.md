# Simulated usability study

Two rounds, six personas each. Each persona was played by an independent simulated participant (a language model) that saw only what a user sees — screenshots of the plugin running in Zotero with a 49-paper test library, and a description of the menus and keys that screenshots cannot show — and walked through the same tasks: get a first picture, find the key paper, see what a paper builds on, find an author's papers, see the development over time, set a status, deal with a collection without links, come back the next day, and (round 2) use the desk.

Simulated participants find inconsistencies, unclear wording and missing functions reliably; they do not replace people using the plugin on their own libraries. Treat the results as hypotheses.

| Persona | What they care about |
|---|---|
| PhD student | which papers are key, what to read first |
| Senior researcher | scale, verifiable data, no wasted screen |
| Systematic reviewer | completeness, screening status, getting results out |
| Humanities scholar | books without DOIs, plain words |
| Spatial thinker | papers as sheets, own arrangement, own links |
| Keyboard and small-screen user | keys, contrast, a half-width window |

## Round 1 — version 0.1.0

All six answered "no" to "does it look like part of Zotero". The findings that nearly all shared:

- A web page inside Zotero: a headline, black toggle buttons, pill-shaped chips, capital-letter labels, a beige canvas, a help text where Zotero has its item pane, a footnote bar.
- Clutter: title, toolbar, two rows of chips, a legend, a hint box, a footer and a permanent help panel took a third of a small window.
- Labels overlapped at 49 papers; people recognise "Malmi 2019", not a truncated title.
- No way to name the key paper: size only, no numbers, no list. Search gave no count and no result list.
- Nothing was remembered: the layout changed with every option and every resize.
- Mouse only. Jargon ("fetch", "cache", "force", "A → B means B cites A").
- Missing: the papers a collection cites and does not have; export; own status words; links drawn by hand; the desk.

## Round 2 — the rebuilt version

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
| The item pane opens on empty Info fields instead of what the paper builds on (4) | the pane of the tab opens on *Citations* |
| Coverage is invisible, a lone dot is ambiguous (4) | hollow dots, a mark in the list, counts in the status line, plain words for "not found" |
| Desk overview: captions cut, an arrangement destroys mine, notes left on cards, unlinked papers as "starting points" (4) | captions fit; an own arrangement is put aside and can be brought back; notes step aside; unlinked papers get their own column |
| Half of the selected paper's neighbours had no label (3) | a label tries four places around its dot before it is dropped |
| Links drawn by hand get lost (3) | pencil lines on top of the sheets, labels kept apart |
| A small window: the empty item pane takes a third (4) | sidebar and pane step aside in a narrow window |
| The desk needs dragging (1) | keys for moving, linking, grouping, notes and the menu of the selection |
| References outside the library are invisible (2) | listed in the *Citations* section on request |

Left for later, because they are features rather than repairs: a saved search or a tag as the set of papers; thinning a large graph by citation count or year; several named desks per collection and sheets that can be stacked; desk notes as Zotero notes; a vector export with a legend; the reason for a status.
