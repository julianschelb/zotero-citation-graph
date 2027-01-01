// Public metadata for importing the fixture papers. The plugin does its own lookup in Zotero.
import { setTimeout as wait } from "node:timers/promises";

export async function fetchPublic(url, parse, timeout = 90000) {
	for (let attempt = 0; ; attempt++) {
		let response;
		try {
			response = await fetch(url, { signal: AbortSignal.timeout(timeout) });
			if (!response.ok) throw new Error("HTTP " + response.status + " for " + url);
			return await parse(response);
		}
		catch (error) {
			if (attempt >= 3 || (response?.status >= 400 && response.status < 500 && response.status !== 429)) throw error;
			const delay = Number(response?.headers.get("retry-after")) || 2 ** (attempt + 1);
			if (delay > 60) throw error;
			await wait(delay * 1000);
		}
	}
}

// Use OpenAlex's canonical author names. For the few one-word names, keep the full name.
function authorsOf(work) {
	return work.authorships.flatMap(({ author }) => {
		const name = author.display_name?.trim();
		if (!name) return [];
		const names = name.split(/\s+/);
		const lastName = names.pop();
		return [{ firstName: names.join(" "), lastName }];
	});
}

const workID = uri => uri.slice(uri.lastIndexOf("/") + 1);

export async function catalogue(dois) {
	const entries = new Map();
	for (let i = 0; i < dois.length; i += 25) {
		const batch = dois.slice(i, i + 25);
		const query = new URLSearchParams({
			filter: "doi:" + batch.join("|"),
			select: "id,doi,title,authorships,publication_year,referenced_works",
			"per-page": 50
		});
		const page = await fetchPublic("https://api.openalex.org/works?" + query, response => response.json());
		for (const record of page.results) {
			const doi = record.doi.replace(/^https:\/\/doi\.org\//, "").toLowerCase();
			if (!batch.includes(doi) || entries.has(doi)) throw new Error("Unexpected or ambiguous DOI " + doi);
			entries.set(doi, {
				doi,
				title: record.title,
				year: record.publication_year,
				authors: authorsOf(record),
				openalex: workID(record.id),
				refs: record.referenced_works.map(workID)
			});
		}
		for (const doi of batch) {
			if (!entries.has(doi)) throw new Error("No OpenAlex metadata for " + doi);
		}
		await wait(400);
	}
	return dois.map(doi => entries.get(doi));
}
