// Compare directed links by work. A repeated attachment or a second detection does not create another citation.
import { createHash } from "node:crypto";

const ranks = { possible: 1, likely: 2, certain: 3 };
const hasText = status => status === "read" || status === "truncated";
const pair = (from, to) => from + ">" + to;
const percentage = (part, total) => total ? 100 * part / total : null;
export const sampleSeed = "20261231";

// The fixed public cohorts have one DOI per OpenAlex work. Reject any drift before scoring.
function indexPapers(papers, dois) {
	const byDOI = new Map(papers.map(paper => [paper.doi, paper]));
	const byWork = new Map(papers.map(paper => [paper.openalex, paper.doi]));
	if (papers.length !== dois.length || byWork.size !== dois.length || dois.some(doi => !byDOI.has(doi))) {
		throw new Error("Missing or repeated work in the public sample");
	}
	for (const paper of papers) {
		if (!/^W\d+$/.test(paper.openalex) || !paper.refs.every(id => /^W\d+$/.test(id))) {
			throw new Error("Expected OpenAlex work identifiers for " + paper.doi);
		}
		if (!["read", "truncated", "empty", "missing", "error"].includes(paper.status)) {
			throw new Error("Unknown text status for " + paper.doi);
		}
		if (!hasText(paper.status) && paper.findings.length) throw new Error("Findings without text at " + paper.doi);
	}
	return { byWork, byDOI };
}

function collectLinks(papers, dois) {
	const { byWork, byDOI } = indexPapers(papers, dois);
	const catalogue = new Map();
	const findings = new Map();
	for (const paper of papers) {
		const from = paper.doi;
		for (const reference of paper.refs) {
			const to = byWork.get(reference);
			if (!to || to === from) continue;
			catalogue.set(pair(from, to), { from, to, status: paper.status });
		}
		for (const { doi: to, grade, snippet, how } of paper.findings) {
			if (!byDOI.has(to) || to === from || !Object.hasOwn(ranks, grade) || !snippet?.trim()) {
				throw new Error("Invalid finding for " + from);
			}
			const key = pair(from, to);
			const previous = findings.get(key);
			if (!previous || ranks[grade] > ranks[previous.grade]) findings.set(key, { from, to, grade, how, snippet });
		}
	}
	return { byDOI, catalogue, findings };
}

// A fixed-seed permutation independent of item IDs, import order and runtime sort locale.
export function sampleForReview(extras) {
	const order = link => createHash("sha256").update(sampleSeed + "\n" + pair(link.from, link.to)).digest();
	return extras.map(link => ({ link, key: order(link) }))
		.sort((a, b) => Buffer.compare(a.key, b.key)).slice(0, 50).map(row => row.link);
}

export function compare(papers, dois) {
	const { byDOI, catalogue, findings } = collectLinks(papers, dois);
	const drawn = [...findings.values()].filter(link => link.grade !== "possible");
	const confirmed = link => catalogue.has(pair(link.from, link.to));
	const extras = drawn.filter(link => !confirmed(link) && byDOI.get(link.from).refs.length);
	const overlap = drawn.filter(confirmed);
	const searchable = [...catalogue.values()].filter(link => hasText(link.status));
	const misses = searchable.filter(link => (findings.get(pair(link.from, link.to))?.grade ?? "possible") === "possible");
	const statuses = {};
	for (const { status } of papers) statuses[status] = (statuses[status] || 0) + 1;
	const summary = {
		papers: papers.length, statuses,
		withReferenceList: papers.filter(paper => paper.refs.length).length,
		catalogue: catalogue.size, searchable: searchable.length, shared: overlap.length,
		foundPercent: percentage(overlap.length, searchable.length),
		allFoundPercent: percentage(overlap.length, catalogue.size),
		drawn: drawn.length, possible: findings.size - drawn.length,
		pdfOnly: drawn.length - overlap.length, pdfOnlyWithReferenceList: extras.length
	};
	return { summary, misses, overlap, extras, sample: sampleForReview(extras) };
}

// Re-check every sampled pair, including its evidence. A changed finding requires another reading.
export function verifyReview(sample, verdicts) {
	if (verdicts.length !== sample.length) throw new Error("The number of verdicts differs from the review sample.");
	const byPair = new Map(verdicts.map(entry => [pair(entry.from, entry.to), entry]));
	for (const link of sample) {
		const verdict = byPair.get(pair(link.from, link.to));
		if (!verdict || typeof verdict.correct !== "boolean" || !verdict.reason?.trim()
			|| link.grade !== verdict.grade || link.how !== verdict.how || link.snippet !== verdict.snippet) {
			throw new Error("Missing or stale verdict for " + pair(link.from, link.to));
		}
	}
}

// A catalogue overlap counts in full. Only PDF-only links need a sample estimate.
export function precision(comparison, verdicts, grade) {
	const include = link => !grade || link.grade === grade;
	const agreed = comparison.overlap.filter(include).length;
	const extras = comparison.extras.filter(include).length;
	const reviewed = verdicts.filter(include);
	const wrong = reviewed.filter(link => !link.correct).length;
	const total = agreed + extras;
	const estimatedWrong = !extras ? 0 : reviewed.length ? extras * wrong / reviewed.length : null;
	return {
		total, agreed, extras, reviewed: reviewed.length, wrong, estimated: reviewed.length !== extras,
		rightPercent: estimatedWrong === null ? null : percentage(total - estimatedWrong, total),
		wrongPercent: estimatedWrong === null ? null : percentage(estimatedWrong, total)
	};
}
