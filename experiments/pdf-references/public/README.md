# Public PDF samples

Each file lists 150 open-access DOIs, chosen before matching any PDF text. The OpenAlex counts below are links between those works when the samples were assembled. The [evaluation report](../../../docs/PDF-CITATIONS.md) gives the results of running the plugin in Zotero.

| List | What the sample tests | Links at selection |
| --- | --- | ---: |
| [acp](acp.txt) | Atmospheric Chemistry and Physics. Two narrow columns, years at the end of the entries. | 674 |
| [elife](elife.txt) | eLife, including structural biology and microscopy. A wide single column, long author lists, year before title. | 410 |
| [acl](acl.txt) | ACL Anthology proceedings in computational linguistics. Held back from tuning. | 1,081 |

## Run the comparison

Build the XPI once with `npm run build` and set `ZOTERO` to an absolute Zotero executable path. Use a fresh temporary directory for the data, for example `PUBLIC=$(mktemp -d)`. Run each group separately. Reserve ACL until the matcher is final.

```sh
node experiments/pdf-references/public/run.mjs acp "$PUBLIC" "$ZOTERO"
node experiments/pdf-references/public/run.mjs elife "$PUBLIC" "$ZOTERO"
node experiments/pdf-references/public/run.mjs acl "$PUBLIC" "$ZOTERO"
```

With no local `papers.json`, the command first downloads the fixed group and saves the OpenAlex DOI responses. Pass `--offline` to require existing downloads. Use the same data directory for repeat measurements. The pinned paths are absolute and the DOI list must still match. No DOI request takes place inside Zotero. The [public scenario](../../../dev/scenarios/pdf-public.js) passes the saved responses through the plugin’s resolver in place of HTTP. It skips supplementary title searches and Semantic Scholar. The comparison therefore measures the saved catalogue snapshot, without testing the network transport.

[The launcher](../../../scripts/zotero-test.mjs) creates a disposable library for the XPI. It imports the PDFs, asks Zotero to index them and reads citations through the plugin. [run.mjs](run.mjs) saves the exported findings as `results.json` in the group folder and scores them. A nonzero exit indicates a failed run, a changed review sample or an unmet target. Check the printed summary before repeating a measurement. Reusing the folder also reuses its snapshot, so a failed score cannot change the denominator.

### Repeat the prototype measurement

Use the original matcher from the experiment and the same downloaded papers and OpenAlex responses. Only the two tuning groups have a prototype measurement.

```sh
git show a1149c8:experiments/pdf-references/references.mjs > "$PUBLIC/original.mjs"
node experiments/pdf-references/public/run.mjs acp "$PUBLIC" "$ZOTERO" --offline --baseline "$PUBLIC/original.mjs"
node experiments/pdf-references/public/run.mjs elife "$PUBLIC" "$ZOTERO" --offline --baseline "$PUBLIC/original.mjs"
```

This saves the text Zotero indexed as `index.json`, measures the historical module against that text in Node and saves `baseline.json` alongside the baseline scores. Timings for this step cover matching only. The regular run measures the installed plugin.

## Fetch the papers separately

Use the same Node installation as the project. Give the downloader a scratch folder outside the repository. The three PDF sets need about 5.9 GB before import into Zotero. The largest eLife paper is 490 MB.

```sh
node experiments/pdf-references/public/download.mjs acp /tmp/public
node experiments/pdf-references/public/download.mjs elife /tmp/public
node experiments/pdf-references/public/download.mjs acl /tmp/public
```

Each command looks up the fixed DOIs in OpenAlex and downloads the PDFs from the publishers. The eLife URLs name version 1. The script reuses complete local downloads and writes `papers.json` in the folder named for the sample. It stops on missing papers, duplicate identities or fewer than 300 catalogue links. No Zotero data or account details enter these requests. The scenario uses these saved DOI results for the test library.

## How the lists were made

[select.mjs](select.mjs) asks OpenAlex for open-access works with a DOI and references, in descending order of citation count. The initial pools were 200 journal articles in ACP (2004 to 2022), 4,000 in eLife (2013 to 2022) and 400 proceedings papers with prefix `10.18653/v1` (2016 to 2023). The eLife pool is larger to find a connected group across a journal covering many fields. Candidates need a title and a DOI that maps to a publisher PDF route.

Within a pool, start at the paper with the most distinct neighbours. For the next paper, choose the highest score among those connected to the growing sample. The score is the number of neighbours already included plus one fifth of the base-two logarithm of one plus the total number of neighbours. Ties follow the catalogue order. Both directions count for selection. The evaluation counts each citation in its original direction.

To inspect the procedure, run `node experiments/pdf-references/public/select.mjs acp`, replacing `acp` with the other list names as needed. This prints a fresh selection. Rankings and catalogue records change, so use the committed lists for repeat measurements.

## Score a Zotero run

Use the [evaluation report](../../../docs/PDF-CITATIONS.md) for the full import and lookup command. To rescore its local results, run `node experiments/pdf-references/public/evaluate.mjs acp /tmp/public/acp/results.json`. Replace both occurrences of `acp` for another group. This step is offline.

The command writes three files beside the input.

- `summary.json` reports directed links shared by both sources, percentages, evidence checks and timing. A truncated text counts toward the Found denominator. The all-links percentage also includes papers without text.
- `misses.json` lists the catalogue links from readable papers that the PDF search did not draw.
- `review.json` lists PDF-only findings from papers with a catalogue reference list. It keeps at most 50, ordered by the SHA-256 digest of the seed `20261231`, a newline and the directed pair `from>to` in lower-case DOIs. Reordering the library preserves the sample.

For each sampled finding, compare the proposed target with the reference in the snippet. Keep the two DOIs, grade, method and exact snippet in `verdicts/<group>.json` together with a boolean `correct` and a short `reason`. The command checks each verdict against the current evidence. If more than 50 links qualified, only the PDF-only part of the score is estimated. The wrong share in the sample is applied to those extra links. The same calculation for certain links uses just the certain findings in the sample.

Use `--baseline` for an initial run. It prefixes outputs with `baseline-`, looks for `verdicts/<group>-baseline.json` and allows a result below the targets. The regular command returns an error on an incomplete review, a missing PDF, an extraction failure or a missed target. `node experiments/pdf-references/public/check.mjs` checks the calculations on made-up links.

## Investigate eLife catalogue links

The [diagnostic table](verdicts/elife-diagnostics.tsv) starts with all 410 internal catalogue links. For each citing text, it looks for the target DOI and title after joining words and removing punctuation and accents. It also checks for the first and last authors’ surnames as whole words, allowing spaces within a name. The table lists pairs where neither DOI nor title occurs intact and at least one of the surnames is missing.

Run `node experiments/pdf-references/public/diagnose.mjs /tmp/public/elife/index.json` on the raw text export from the baseline run to print the same table. This check is independent of the matcher and has no effect on the score.

Of 56 flagged pairs, 46 lacked all four signals in the indexed text. In 44 of those, the target was one of five papers with multiple unexplained links. Several of the sources cite other papers in the same journal volume with page ranges starting at 1. A page range alone cannot identify an article. Other explanations include changes between the downloaded manuscript and the published version.

The other ten pairs had a surname match. For example, papers 33125 and 54880 both refer to a Wang in other references. Neither text names MacKinnon, the coauthor of 03671. Line numbers, shortened lists of authors and earlier titles can also obscure valid links. These diagnostics are reasons to inspect the references, and all 410 catalogue links remain in the denominator.
