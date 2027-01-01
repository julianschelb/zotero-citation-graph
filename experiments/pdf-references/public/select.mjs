// Optional audit of how the fixed lists were chosen. Today's rankings can give other papers.
// node experiments/pdf-references/public/select.mjs acp
import { setTimeout as wait } from "node:timers/promises";
import { fetchPublic } from "./catalogue.mjs";
import { routes } from "./sources.mjs";

const pools = {
	acp: { filter: "primary_location.source.issn:1680-7324", years: "2004-2022", pages: 2 },
	elife: { filter: "primary_location.source.issn:2050-084X", years: "2013-2022", pages: 40 },
	acl: { filter: "doi_starts_with:10.18653/v1", years: "2016-2023", pages: 4 }
};

async function candidates(group) {
	const { filter, years, pages } = pools[group];
	const works = new Map();
	for (let page = 1; page <= pages; page++) {
		const query = new URLSearchParams({
			filter: filter + ",has_doi:true,is_oa:true,has_references:true,publication_year:" + years,
			select: "id,doi,title,publication_year,referenced_works",
			"per-page": 100,
			sort: "cited_by_count:desc",
			page
		});
		const result = await fetchPublic("https://api.openalex.org/works?" + query, response => response.json());
		for (const work of result.results) {
			const doi = work.doi.replace("https://doi.org/", "");
			if (routes[group].pattern.test(doi) && work.title) works.set(work.id, { ...work, doi });
		}
		await wait(400);
	}
	return works;
}

// Travel in either direction when building a collection. The evaluation still scores directed citations.
function neighboursOf(works) {
	const neighbours = new Map([...works.keys()].map(id => [id, new Set()]));
	for (const paper of works.values()) {
		for (const other of paper.referenced_works) {
			if (paper.id === other || !works.has(other)) continue;
			neighbours.get(paper.id).add(other);
			neighbours.get(other).add(paper.id);
		}
	}
	return neighbours;
}

// Start from the highest degree. Favour papers linked to many already in the sample.
function choose(works) {
	const neighbours = neighboursOf(works);
	const available = new Set(works.keys());
	const selected = [];
	const inside = new Map([...available].map(id => [id, 0]));
	while (selected.length < 150) {
		let next;
		let best = -1;
		for (const id of available) {
			const count = inside.get(id);
			if (!count && selected.length) continue;
			const score = count + 0.2 * Math.log2(1 + neighbours.get(id).size);
			if (score <= best) continue;
			next = id;
			best = score;
		}
		if (!next) throw new Error("Fewer than 150 connected papers.");
		selected.push(works.get(next).doi);
		available.delete(next);
		for (const id of neighbours.get(next)) inside.set(id, inside.get(id) + 1);
	}
	return selected;
}

const group = process.argv[2];
if (!Object.hasOwn(pools, group)) throw new Error("Expected acp, elife or acl.");
console.log(choose(await candidates(group)).join("\n"));
