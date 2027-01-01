# Citations from the PDFs, without a catalogue

These are the original measurements on `experiment/pdf-references`. See [the plugin evaluation](../../docs/PDF-CITATIONS.md) for the current method and [the public samples](public/README.md) for reproduction. The Node adapter in `matcher.mjs` now loads the plugin worker directly.

**Question.** Can the plugin find which papers of a collection cite each other from their PDFs alone, without asking OpenAlex or Semantic Scholar, and how sure can it be?

**Answer.** Yes, for citations between papers that are in the library. On a real library of 377 papers the text of the PDFs gave more than twice as many citations as the catalogue, found 97% of the citations the catalogue knows, and every citation it called certain that was read by hand was right. It cannot find works that are missing from the library, and it gives no citation counts.

## The idea

Parsing a reference list into authors, title, venue and year is hard and depends on the citation style. This experiment does not do that. The papers of the collection are known, so for each pair the question is only: does the text of paper A hold the title or the DOI of paper B?

1. Take the text of the PDF. Zotero has already extracted it for its full-text search.
2. Reduce the text and each title to lower-case letters and digits. Line breaks, hyphens at line ends, ligatures, accents and capitals then no longer matter.
3. Look for each other paper's DOI and title in that text.
4. Lines that hold only a page number are skipped, because a reference can run over a page break. If the title is not there letter for letter, look for a stretch that differs in at most one letter in eight. This catches a misread letter in a scan and a title that changed a word between preprint and print. Numbers must be the same, so the overview of 2022 is not taken for that of 2020.
5. Say how sure the finding is, from the length of the title and from what stands beside it: an author of the paper before the title, its year close by.

| Certainty | When |
| --- | --- |
| Certain | The DOI. Or the exact title, 28 letters or more, with one of its authors before it. Or an exact title of 45 letters or more with its year, or inside the list of references. |
| Likely | An exact title of 28 to 44 letters with its year but no author before it. A shorter exact title with author and year. A title with a few letters changed, with author and year. |
| Possible | A short title with an author only, a title of 28 to 44 letters with neither, a changed one with an author only. |

Letters are counted after step 2. A title under 12 letters is not looked for, and a short one without an author beside it does not count at all.

Each finding keeps the words around it, so a reader can check it.

## How it was measured

One group library had 377 papers, 313 with a PDF on this computer. The plugin's citation cache held OpenAlex's answer for 233 of them, with a reference list for 224. Two records of the same work count as one.

The catalogue is not the truth. Its reference lists are incomplete, so a citation that only the text finds was read by hand, in the words around it.

| | Catalogue (OpenAlex) | Text of the PDFs |
| --- | --- | --- |
| Papers it can say something about | 224 with a reference list | 312 with text |
| Citations between papers of the library | 435 | 938 |
| Papers with at least one such citation | 142 | 220 |
| Citations in either | 973 | |

Where both could know (the citing paper has text and a reference list in the catalogue, and the catalogue knows the cited paper):

| | Count |
| --- | --- |
| Citations in the catalogue | 411 |
| Of these found in the text | 400 (97.3%) |
| Found in the text but not in the catalogue | 45 |
| Of these right, read by hand | 43 |
| Of these wrong | 2, both graded possible |

The other 493 findings are citations the catalogue cannot judge, mostly from the 111 papers that have a PDF but no reference list in the catalogue. In a random sample of 45 of them, all 45 were right.

By certainty, over all 938:

| Certainty | Found | Confirmed by the catalogue | Read by hand | Wrong |
| --- | --- | --- | --- | --- |
| Certain | 882 | 379 | 77 | 0 |
| Likely | 46 | 21 | 25 | 0 |
| Possible | 10 | 0 | 10 | 3, and 3 more that only mention a tool by name |

312 PDFs against 377 titles took 15 seconds in one thread, about 50 ms a paper.

## Where the text comes from

| Source | Found of the catalogue's 411 | Note |
| --- | --- | --- |
| Zotero's own text of each PDF (`.zotero-ft-cache`) | 97.3% | Already on disk, nothing to parse. Zotero stops after 100 pages by default, which cut the bibliography off one book of 408 pages. |
| `pdftotext` on the whole file | 98.8% | Used here for comparison only. It reads the columns of a page in a better order. |
| `Zotero.PDFWorker.getFullText(itemID, null)` | not measured | Zotero's own extraction of all pages, callable from the plugin. It should close the gap of the long documents. |

## What goes wrong

- **A cut-off text.** Eight of the 11 misses are one long book whose text Zotero cut at 100 pages.
- **A reference that is not in the PDF.** In two misses the text of the PDF does not hold the reference that the catalogue lists.
- **Two columns read across.** In a few papers the words of the left and the right column are mixed in the reference list. A title broken that way is not found.
- **Titles that differ.** A reference that cites another version under a quite different title is missed. One that names another paper with the same title is taken for it. That was the one wrong finding among the long exact titles, and it had neither author nor year right, so it is graded possible.
- **Short titles.** "Pointer Networks" also stands in running text. It counts only with an author and the year beside it.
- **Titles that share their ending.** "Deep Active Learning for Named Entity Recognition" was taken for another paper on active learning for named entity recognition, by an author of the same surname. Graded possible.
- **A name in the text is no reference.** A tool such as LASER is named in a sentence without being cited. Graded possible.
- **No text, no finding.** A scan without a text layer gives nothing. This library had none. 64 papers had no PDF at all, and 22 of those have a reference list in the catalogue.

## What it cannot do

- It finds citations between papers of the library only. The list "Often Cited, Not Here" needs the works that are *not* in the library, and those need a real parse of the reference list or the catalogue.
- It gives no citation counts and no abstracts or topics.
- It says nothing about a paper without a PDF on this computer.

## Other ways that were considered

| Way | What it gives | Why not here |
| --- | --- | --- |
| GROBID | A full parse of every reference with a trained model. The best quality for the open question. | A Java service of several hundred megabytes that has to run beside Zotero. |
| AnyStyle, CERMINE, refextract, ParsCit | The same aim with smaller models. | Each needs its own runtime: Ruby, Java or Python. None runs inside a Zotero plugin. |
| Parsing the list with rules in the plugin | References split into entries and fields. | Depends on the citation style, and is not needed for the closed question. |
| Zotero's metadata recognition | Title and authors of the paper itself. | It asks a server of Zotero and does not return the references. |
| Layout from pdf.js: columns, font sizes | A cleaner reading order than plain text. | Worth trying only for the papers where the columns are mixed. |

## How it could enter the plugin

- A second source of citation links beside the catalogue, named as such: a link knows whether it comes from OpenAlex, Semantic Scholar or the PDF.
- It runs without the network and sends nothing. That suits a library that may not be looked up, and papers that no catalogue knows.
- Draw certain and likely links. Offer possible ones for confirmation, or leave them out.
- Read the text once for each file version and keep the findings with the citation cache. A new paper in the collection only has to be looked for in the texts that are already read.
- Show the words around a finding on request, so that a link can be checked.
- Open decisions: whether to read whole PDFs beyond Zotero's 100 pages, whether the search covers the collection or the whole library, and how a link from the PDF is drawn when the catalogue does not have it.

## Run it

Nothing here needs the network. The library and the results stay outside the repository.

```
python3 export.py <copy of zotero.sqlite> <library ID> library.json
node evaluate.mjs library.json <citation-graph/cache.json> --show 40
node evaluate.mjs library.json cache.json --text pdftotext:<folder of .txt files> --out found.json
node check.mjs
```

`export.py` reads a copy of Zotero's database and writes the papers of one library with the path of each PDF and of Zotero's text for it. `evaluate.mjs` compares the citations found in the text with those of the plugin's citation cache. `references.mjs` is the matcher, and `check.mjs` runs it on a few made-up reference lists.
