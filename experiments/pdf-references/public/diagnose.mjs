// Diagnostic for the pinned eLife index, independent of the citation matcher. Run on the raw Zotero text.
import { readFile } from "node:fs/promises";

function words(text) {
	return text.normalize("NFKD").toLowerCase().replace(/\p{M}/gu, "").replace(/[^\p{L}\d]+/gu, " ");
}

function surnamePresent(text, name) {
	// Allow breaks within a surname, but do not count part of a longer word.
	const pattern = Array.from(words(name).trim()).join(" *");
	return new RegExp("(?:^|[^\\p{L}])" + pattern + "(?:$|[^\\p{L}])", "u").test(text);
}

function inspect(source, targets) {
	const text = words(source.text);
	const compact = text.replaceAll(" ", "");
	const includes = value => compact.includes(words(value).replaceAll(" ", ""));
	const results = [];
	for (const reference of new Set(source.refs)) {
		const target = targets.get(reference);
		if (!target || target === source || includes(target.doi) || includes(target.title)) continue;
		const first = target.authors[0].lastName;
		const last = target.authors.at(-1).lastName;
		const firstSeen = surnamePresent(text, first);
		const lastSeen = surnamePresent(text, last);
		if (firstSeen && lastSeen) continue;
		results.push([source.doi, target.doi, "absent", "absent", first, firstSeen ? "present" : "absent",
			last, lastSeen ? "present" : "absent"].join("\t"));
	}
	return results;
}

const expected = new Set((await readFile(new URL("elife.txt", import.meta.url), "utf8")).trim().split(/\s+/));
const { papers } = JSON.parse(await readFile(process.argv[2], "utf8"));
const targets = new Map(papers.map(paper => [paper.openalex, paper]));
if (targets.size !== 150 || papers.length !== 150 || papers.some(paper => !expected.delete(paper.doi) || !paper.text)) {
	throw new Error("Supply the raw index of the 150 pinned eLife papers.");
}
const rows = papers.flatMap(paper => inspect(paper, targets)).sort();
console.log("from\tto\tdoi\ttitle\tfirst_surname\tfirst_match\tlast_surname\tlast_match");
console.log(rows.join("\n"));
