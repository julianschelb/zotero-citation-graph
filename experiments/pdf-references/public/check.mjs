// Check the score without consulting a catalogue or opening a PDF.
import assert from "node:assert/strict";
import { compare, precision, sampleForReview, verifyReview } from "./metrics.mjs";

const dois = ["one", "two", "three", "four"];
const papers = dois.map((doi, index) => ({ doi, openalex: "W" + index, status: "read", refs: [], findings: [] }));
const found = (doi, grade = "certain") => ({ doi, grade, snippet: "Example reference", how: "title" });

// One repeated link, a self-reference, a work outside this collection, and a possible match.
papers[0].refs = ["W1", "W1", "W0", "W9", "W2"];
papers[0].findings = [found("two", "likely"), found("two"), found("four", "likely"), found("three", "possible")];
papers[1].refs = ["W0"];
papers[1].status = "empty";
papers[2].status = "truncated";
papers[2].refs = ["W0"];
papers[2].findings = [found("four")];
papers[3].findings = [found("one")];

const result = compare(papers, dois);
assert.deepEqual(result.summary, {
	papers: 4, statuses: { read: 2, empty: 1, truncated: 1 }, withReferenceList: 3,
	catalogue: 4, searchable: 3, shared: 1, foundPercent: 100 / 3, allFoundPercent: 25,
	drawn: 4, possible: 1, pdfOnly: 3, pdfOnlyWithReferenceList: 2
});
assert.equal(result.misses.length, 2);
assert.equal(result.sample.length, 2);
assert.throws(() => compare(papers.slice(1), dois));

const verdicts = result.sample.map(link => ({ ...link, correct: link.grade === "certain", reason: "Test verdict" }));
verifyReview(result.sample, verdicts);
assert.throws(() => verifyReview(result.sample, verdicts.slice(1)));
assert.throws(() => verifyReview(result.sample, [verdicts[0], verdicts[0]]));
assert.throws(() => verifyReview(result.sample, [{ ...verdicts[0], snippet: "Changed" }, verdicts[1]]));
assert.equal(precision(result, verdicts).rightPercent, 200 / 3);
assert.equal(precision(result, verdicts, "certain").wrongPercent, 0);

// One wrong in 50 sampled PDF-only links implies one wrong in 100 if half the links agree.
const extras = Array.from({ length: 500 }, (_, index) => ({ from: "one", to: index, grade: "certain" }));
const sample = sampleForReview(extras);
assert.equal(sample.length, 50);
assert.equal(new Set(sample).size, 50);
assert.deepEqual(sample, sampleForReview(extras.toReversed()));
const judgements = sample.map((link, index) => ({ ...link, correct: index > 0 }));
const estimated = precision({ overlap: Array(500).fill(extras[0]), extras }, judgements);
assert.equal(estimated.wrongPercent, 1);
assert.equal(estimated.rightPercent, 99);
console.log("Public PDF evaluation checks passed");
