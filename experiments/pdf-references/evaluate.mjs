#!/usr/bin/env node
/* Measures citations found in the text of PDFs against those a catalogue reports.
 * node evaluate.mjs <library.json> <cache.json> [--text ftcache|pdftotext:<folder>] [--show <n>]
 * library.json comes from export.py, cache.json is the plugin's citation cache. Nothing leaves the computer. */
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { precision, sampleForReview, verifyReview } from "./public/metrics.mjs";
import { candidate, citationsIn, referenceHeading, squash } from "./matcher.mjs";

const [libraryFile, cacheFile, ...flags] = process.argv.slice(2);
const flag = name => { const at = flags.indexOf(name); return at >= 0 ? flags[at + 1] : null; };
const source = flag("--text") || "ftcache";
const show = Number(flag("--show") || 0);
const library = JSON.parse(readFileSync(libraryFile, "utf8"));
const cache = JSON.parse(readFileSync(cacheFile, "utf8")).items;
const papers = library.papers.filter(paper => paper.title);
const entry = paper => cache[`${library.library}/${paper.key}`]?.openalex || null;

// Two records of one work count as one: the same catalogue record or the same title.
const work = new Map();
{
	const byName = new Map();
	for (const paper of papers) {
		const names = [squash(paper.title), ...(entry(paper)?.ids || [])];
		const known = names.map(name => byName.get(name)).find(Boolean) || paper.key;
		for (const name of names) byName.set(name, known);
		work.set(paper.key, known);
	}
}
const byID = new Map();
for (const paper of papers) for (const id of entry(paper)?.ids || []) byID.set(id, work.get(paper.key));

function textOf(paper) {
	const file = paper.pdfs[0];
	if (!file) return null;
	const path = source === "ftcache" ? file.ftcache : join(source.split(":")[1], file.key + ".txt");
	return path && existsSync(path) ? readFileSync(path, "utf8") : null;
}

const candidates = papers.map(candidate);
const pair = (from, to) => from + ">" + to;
const found = new Map();           // pair of works -> the best finding
const rank = { certain: 3, likely: 2, possible: 1 };
let texts = 0, headings = 0;
const started = performance.now();
const judged = new Set();          // the works whose reference list both sides know
for (const paper of papers) {
	const text = textOf(paper);
	if (!text) continue;
	texts++;
	const hits = citationsIn(text, candidates, paper.key);
	if (referenceHeading(text) >= 0) headings++;
	if (entry(paper)?.referenced_works?.length) judged.add(work.get(paper.key));
	for (const hit of hits) {
		const from = work.get(paper.key), to = work.get(hit.key);
		if (from === to) continue;
		const known = found.get(pair(from, to));
		if (!known || rank[hit.certainty] > rank[known.certainty]) found.set(pair(from, to), { ...hit, from: paper.key, to: hit.key });
	}
}
const seconds = (performance.now() - started) / 1000;

const truth = new Set();
for (const paper of papers) {
	for (const id of entry(paper)?.referenced_works || []) {
		const to = byID.get(id), from = work.get(paper.key);
		if (to && to !== from) truth.add(pair(from, to));
	}
}
const resolved = new Set([...byID.values()]);
const title = key => papers.find(paper => paper.key === key)?.title.slice(0, 70);
console.log(`${papers.length} papers, ${new Set(work.values()).size} works, ${texts} with text (${source}), a heading of the references in ${headings}, ${seconds.toFixed(1)} s`);
console.log(`catalogue: ${truth.size} citations between the works of the library`);
console.log(`text: ${found.size} citations, ${[...found.values()].filter(hit => hit.how === "doi").length} by DOI, `
	+ `${[...found.values()].filter(hit => hit.how === "title").length} by title, ${[...found.values()].filter(hit => hit.how === "near title").length} by a title with a few letters changed`);

const citing = keys => new Set([...keys].map(key => key.split(">")[0])).size;
const union = new Set([...truth, ...found.keys()]);
console.log(`papers with at least one citation inside the library: catalogue ${citing(truth)}, text ${citing(found.keys())}, either ${citing(union)}`);
console.log(`citations in either source: ${union.size}`);

// Compare only where both could know: the citing work has text and a reference list in the catalogue,
// and the cited work is one the catalogue knows.
const comparable = key => { const [from, to] = key.split(">"); return judged.has(from) && resolved.has(to); };
for (const level of ["certain", "likely", "possible"]) {
	const mine = [...found].filter(([key, hit]) => rank[hit.certainty] >= rank[level] && comparable(key)).map(([key]) => key);
	const theirs = [...truth].filter(key => judged.has(key.split(">")[0]));
	const both = mine.filter(key => truth.has(key)).length;
	console.log(`${level.padEnd(8)} or better: ${mine.length} found, ${both} also in the catalogue `
		+ `(${(100 * both / mine.length).toFixed(1)}% of the found, ${(100 * both / theirs.length).toFixed(1)}% of the catalogue's ${theirs.length})`);
}
const onlyText = [...found].filter(([key]) => comparable(key) && !truth.has(key));
const onlyCatalogue = [...truth].filter(key => judged.has(key.split(">")[0]) && !found.has(key));
console.log(`only in the text: ${onlyText.length}, only in the catalogue: ${onlyCatalogue.length}`);
const outside = [...found].filter(([key]) => !comparable(key));
console.log(`found where the catalogue cannot say: ${outside.length} (citing or cited work unknown to it)`);
// Every finding with its evidence, for a reader to judge: --out <file.json>
if (flag("--out")) {
	const rows = [...found].map(([key, hit]) => ({
		citing: title(hit.from), cited: title(hit.to), how: hit.how, certainty: hit.certainty, author: hit.author, year: hit.year,
		inList: hit.inList, edits: hit.edits, evidence: hit.evidence,
		catalogue: !comparable(key) ? "cannot say" : truth.has(key) ? "agrees" : "does not list it"
	}));
	writeFileSync(flag("--out"), JSON.stringify(rows, null, 1));
}
if (show) {
	console.log("\n--- only in the text");
	for (const [, hit] of onlyText.slice(0, show)) {
		console.log(`${hit.certainty} ${hit.how}: ${title(hit.from)}  ->  ${title(hit.to)}\n      “${hit.evidence.slice(0, 260)}”`);
	}
	console.log("\n--- only in the catalogue");
	for (const key of onlyCatalogue.slice(0, show)) {
		const [from, to] = key.split(">");
		console.log(`${title(from)}  ->  ${title(to)}`);
	}
}

// Include unresolved targets when checking accuracy. The only required
// catalogue record is the citing paper's reference list.
function audit() {
	const records = new Map(papers.map(paper => [paper.key, paper]));
	const overlap = [], extras = [];
	let drawn = 0;
	for (const [key, hit] of found) {
		if (hit.certainty === "possible") continue;
		drawn++;
		const [from, to] = key.split(">");
		if (!judged.has(from)) continue;
		const link = { from, to, grade: hit.certainty, how: hit.how, snippet: hit.evidence };
		if (truth.has(key)) overlap.push(link);
		else {
			const target = records.get(hit.to);
			extras.push({ ...link, title: target.title, authors: target.creators.map(author => author.lastName),
				year: target.date, doi: target.doi, authorMatch: hit.author, yearMatch: hit.year, inList: hit.inList });
		}
	}
	const sample = sampleForReview(extras);
	const counts = { catalogue: truth.size, withText: [...truth].filter(key => judged.has(key.split(">")[0])).length,
		shared: overlap.length, drawn, possible: found.size - drawn, pdfOnly: drawn - overlap.length,
		pdfOnlyWithReferenceList: extras.length, sample: sample.length };
	console.log(JSON.stringify(counts));
	writeFileSync(flag("--audit"), JSON.stringify({ counts, sample }, null, 2), { mode: 0o600 });
	if (flag("--verdicts")) {
		const verdicts = JSON.parse(readFileSync(flag("--verdicts"), "utf8"));
		verifyReview(sample, verdicts);
		for (const grade of [undefined, "certain"]) console.log(grade || "all", precision({ overlap, extras }, verdicts, grade));
	}
}
if (flag("--audit")) audit();
