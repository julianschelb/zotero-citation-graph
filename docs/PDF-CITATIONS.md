# Extracting references from PDFs

Since 0.12.0, Citation Graph extracts references from local PDFs by default. Online lookup is optional. See [Citation sources](USER-GUIDE.md#citation-sources) for the controls.

## Result

Three libraries met both targets. The eLife sample fell short on Found by 13 links. The score includes all 410 internal catalogue links.

| Library | Found, with text | Found, all links | Right | Wrong among certain | Drawn | PDF only | Possible |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Private group | 400/411 (97.32%) | 400/435 (91.95%) | 100% estimated | 0% estimated | 932 | 532 | 10 |
| Atmospheric Chemistry and Physics | 660/674 (97.92%) | 97.92% | 674/674 | 0/662 | 674 | 14 | 1 |
| eLife | 356/410 (86.83%) | 86.83% | 358/358 | 0/348 | 358 | 2 | 0 |
| ACL Anthology, held back | 1,063/1,081 (98.33%) | 98.33% | 1,105/1,106 (99.91%) | 0/1,100 | 1,106 | 43 | 0 |

Found counts a catalogue link if the PDF reader drew the same directed pair of works. Its target is 90% among links from papers with text. Right has a 90% target among drawn links from papers with a known catalogue bibliography. Catalogue agreement counts as correct. For additional links, a reviewer checks the passage. At most 1% of certain links may be wrong. Possible findings contribute to neither number.

For the private group, Node read copies of Zotero’s indexed text for 312 of 377 records (349 works). Only counts leave that evaluation. Of 615 drawn links from works with a catalogue bibliography, 400 agreed and 215 were extra, including targets with no catalogue ID. The fixed sample of 50 extras had no observed error. Of 581 certain links, 379 agreed and 46 of the remaining 202 were sampled. All 46 passed. These are sample estimates. The other 317 PDF-only links have no citing bibliography to compare. The original experiment counted extras only for known targets.

The [public samples](../experiments/pdf-references/public/README.md) each have 150 papers with text and a reference list. Their PDF-only verdicts include excerpts for [atmospheric science](../experiments/pdf-references/public/verdicts/acp.json), [eLife](../experiments/pdf-references/public/verdicts/elife.json) and [ACL](../experiments/pdf-references/public/verdicts/acl.json). All 59 were reviewed. In the private sample, the review used masked passages preserving reference structure and the matching title, author and year checks. The unmasked evidence and verdicts stay together outside the repository. Sampling uses seed `20261231` and the directed pair of work identifiers.

## Changes to the matcher

The [worker](../content/pdfMatcher.js) prepares a library of targets and scans one document at a time. It checks DOI boundaries, joins words split across lines, and compares titles with nearby names and dates. It tries edit distance only around a rare word where the author and enough title fragments are present. Approximate matching is bounded to 384 title characters. The [Node adapter](../experiments/pdf-references/matcher.mjs) loads that same file.

These are links found out of the original catalogue totals with text. Each tuning round used the same exported text. The last row uses the installed plugin on the public samples. The private library was measured only in Node.

| Round | Group /411 | Atmospheric /674 | eLife /410 | What changed |
| --- | ---: | ---: | ---: | --- |
| Original experiment | 400 | 658 | 221 | Five extra atmospheric links were wrong. |
| Shared worker | 400 | 658 | 221 | Same scores after moving the matcher. |
| Manuscript margins | 400 | 658 | 353 | Blank sustained sequences of line numbers while keeping offsets. |
| DOI and series boundaries | 400 | 657 | 353 | Removed five wrong links. A printed Part II no longer counts as Part III even where the catalogue expected it. |
| Check competing DOIs and skip implausible alignments | 400 | 657 | 353 | Avoided 19 spurious matches in the synthetic scale case. |
| Shortened titles | 400 | 660 | 356 | Require a long shared beginning and supporting authors and year. |
| Unicode and duplicate items | 400 | 660 | 356 | Keep non-Latin letters. Skip duplicate records of the citing work. |
| Strict numeric prefix trial | 400 | 660 | 353 | Lost references where a model number moved. Rejected. |
| Final | 400 | 660 | 356 | Allow nearby short model numbers. A publication date cannot substitute for an edition year. |

The matcher was frozen at `3567fea` before scoring one held-back library, ACL. The eLife diagnostics below explain why that check went ahead with a failed tuning target. The held-back run exposed one false likely match. A thesis and a paper shared a first author, a year and much of a title. No rule was fitted to that example.

## What remains missing

- eLife uses the first public PDF version. Of 54 misses, [46](../experiments/pdf-references/public/verdicts/elife-diagnostics.tsv) lacked the target DOI, complete title and both the first and last authors’ surnames in the indexed text. Of these, 44 pointed to just five targets. Even recovering the other eight would give 364/410 (88.78%). This is a diagnostic estimate, not proof that a citation is absent. Some texts cite preprints with a different title or DOI, or use a short software reference. Compare the version of record and the underlying reference lists before changing the matcher. Neither a shared volume nor a single surname is enough to draw a link.
- The private group’s original 11 misses included eight beyond Zotero’s page limit, one interleaved two-column reference and two references missing from the text. The plugin reads through the final page. No full private files were opened for this test.
- The atmospheric sample has 14 misses. They include other editions and versions cited before publication. ACL has 18 misses. Resolving aliases would require stronger bibliographic evidence. Mixed reading order, short citations and scans with no searchable text remain limits. The plugin does no optical character recognition.

## Defaults and storage

Both sources are enabled. The initial evaluation used manual extraction to isolate the measurements. Opening a collection now starts local extraction by default. The 600 ms delay avoids starting work while browsing through folders. Users can turn off automatic extraction and still choose Extract References. Look Up References Online requires a separate click. A PDF-only link is dashed. The Citations section lists possible findings separately and can show the evidence with the keyboard. Catalogue totals stay unchanged. Disabling PDFs reproduces the 49-paper, 135-link graph from 0.11.0, checked against its serialized model apart from the generation time and source setting.

The scale test supports using every paper in the library as a target. A read scans only the requested sources. An unchanged attachment reuses completed work, and added or edited targets are searched incrementally. A known replacement or explicit rebuild goes back to the file. A replacement with identical key, size and timestamp requires a rebuild. The local cache, excerpts and any extra whole-file texts stay on this computer. [Storage and lifecycle](ARCHITECTURE.md#extracting-references-from-pdfs) describes the write queue.

## Installer checks

The macOS checks used disposable profiles with Zotero 8.0, 9.0, 10.0.12 and 11.0, each in light and dark mode. The [scenario](../dev/scenarios/pdf-citations.js) checks the known bibliography, offline reopening, Stop and resume, replacement, missing and textless files, the final page of a 408-page book, false matches and keyboard access. All eight runs passed. Each generated reference list uses the sample's known links, with a synthetic DOI for a short title that otherwise only qualifies as likely. All 135 links were certain. No extra link was drawn. The evidence disclosure fit a 289 px wide item pane.

The updated installer scenario opens the sample collection with the default settings and checks that all 135 links appear without a click. It checks that an opt-out prevents a scan, then exercises Look Up References Online with fixture responses and compares the combined graph with each source alone. The accuracy samples above use the same matcher and have not been rescored for this workflow change.

The book indexed only 100 pages. The whole-file read and match took 2.65 to 2.79 seconds on Zotero 8 and 9 and 59 to 61 ms on Zotero 10 and 11. Those are elapsed times. The request counter observed zero catalogue calls, HTTP calls or network channels during reading. Earlier runs caught Zotero’s own retraction checks and sync websocket. Those background services are disabled only in the disposable PDF scenarios. An additional eLife replay saw a native channel to www.zotero.org at the two-minute update check, with no plugin request. The launcher now initializes the last check time in these temporary profiles so longer imports can run past that timer.

The [scale scenario](../dev/scenarios/pdf-scale.js) used 300 generated six-page PDFs and 5,000 library records in Zotero 10. A timer in the main window measures gaps, including the first and last interval. The test fails above 100 ms. An early run reached 128 ms under load. Worker inputs now arrive in bounded batches. These measurements describe the tested runs and cannot guarantee a pause limit on every machine.

| Operation | Elapsed | Longest timer gap | Result |
| --- | ---: | ---: | --- |
| First read | 12.43 s | 69.8 ms | 1,499,700 comparisons, all 900 expected links |
| Repeat | 95 ms | 27.4 ms | 300 files reused, no comparisons |
| One new target | 333 ms | 24.2 ms | 300 comparisons, 901 links |
| Stop at halfway | 5.91 s | 21.7 ms | 150 completed files saved |
| Resume | 6.40 s | 45.9 ms | 150 files reused, 150 searched, 901 links |

Without a graph in front, the progress window measured 300 by 85 px. The public reads of 150 files took 11.38 s, 5.24 s and 1.25 s respectively, with maximum gaps of 62, 42 and 16 ms. These include matching and assembling results, excluding import, indexing and lookup.

## Reproduce the measurements

Build with `npm ci`, `npm run build` and `npm run verify`. Set `ZOTERO` to an absolute path to the executable. The launcher creates a fresh profile for each invocation. Never use a personal library for these scenarios.

```sh
CG_TEST_THEME=light node scripts/zotero-test.mjs "$ZOTERO" pdf-citations --xpi
CG_TEST_THEME=dark node scripts/zotero-test.mjs "$ZOTERO" pdf-citations --xpi
node scripts/zotero-test.mjs "$ZOTERO" pdf-scale --xpi
PUBLIC=$(mktemp -d)
node experiments/pdf-references/public/run.mjs acp "$PUBLIC" "$ZOTERO"
node experiments/pdf-references/public/run.mjs elife "$PUBLIC" "$ZOTERO"
node experiments/pdf-references/public/run.mjs acl "$PUBLIC" "$ZOTERO"
```

The public commands pin the DOI lists and download public PDFs and OpenAlex metadata if missing. Add `--offline` to require existing files and reuse the exact catalogue snapshot. The test imports and indexes each PDF through Zotero, then passes the saved responses through the plugin’s DOI resolver. The isolated test used this replay because live API requests from the test instance were blocked. It exercises lookup and matching, without checking live provider transport. A fresh download can change as the catalogue changes. The eLife command returns a failing status for the missed target. The [sample instructions](../experiments/pdf-references/public/README.md) include the original baseline and diagnostic checks.

For a separate private audit, run `node experiments/pdf-references/evaluate.mjs "$LIBRARY" "$CACHE" --audit "$REVIEW" --verdicts "$VERDICTS"` on copies outside the checkout. Omit the verdicts argument on the first run. Keep both review files private. The audit prints counts over all targets after the original experiment’s narrower comparison.

## Platform results

The [branch runs](https://github.com/julianschelb/zotero-citation-graph/actions/workflows/build.yml?query=branch%3Afeature%2Fpdf-citations) test the same XPI on Ubuntu and Windows for Zotero 8 through 11. The manual workflow adds its numeric run ID and commit to the copy of this report in the run summary. The earlier [run 53013572527](https://github.com/julianschelb/zotero-citation-graph/actions/runs/53013572527) caught the sync attempts and a Timeline resize when clearing a selection. The compact Timeline now keeps its height when the PDF commands appear.

[Run 53015033834](https://github.com/julianschelb/zotero-citation-graph/actions/runs/53015033834) passed all eight jobs with the earlier test installer. A subsequent run of Zotero 9 on Windows caught the library fixture opening a graph without its starting selection. Setup now waits for Zotero’s row map and verifies the native selection before opening the graph. The original graph assertion remains in place.

[Run 53028173585](https://github.com/julianschelb/zotero-citation-graph/actions/runs/53028173585) tested automatic reading on all eight Windows and Linux combinations before integration with the 0.11.1 stability fixes.
