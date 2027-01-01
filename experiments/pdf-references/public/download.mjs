// node experiments/pdf-references/public/download.mjs acp /tmp/public
import { lstat, mkdir, open, readFile, realpath, rename, unlink, writeFile } from "node:fs/promises";
import { pipeline } from "node:stream/promises";
import { join, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
import { catalogue, fetchPublic } from "./catalogue.mjs";
import { routes } from "./sources.mjs";

async function directoryFor(root, group) {
	const repository = await realpath(fileURLToPath(new URL("../../../", import.meta.url)));
	const directory = resolve(root, group);
	await mkdir(directory, { recursive: true });
	const resolved = await realpath(directory);
	if (resolved === repository || resolved.startsWith(repository + sep)) {
		throw new Error("Keep the evaluation data outside the repository.");
	}
	return resolved;
}

async function checkPDF(path) {
	const file = await open(path, "r");
	try {
		const { size } = await file.stat();
		const start = Buffer.alloc(5);
		const end = Buffer.alloc(4096);
		await file.read(start, 0, start.length, 0);
		await file.read(end, 0, end.length, Math.max(0, size - end.length));
		if (!start.equals(Buffer.from("%PDF-")) || !end.includes("%%EOF")) {
			throw new Error("Incomplete or missing PDF at " + path);
		}
	}
	finally {
		await file.close();
	}
}

// A single volume can approach half a gigabyte. Stream to disk before making it available for import.
async function savePDF(path, response) {
	const temporary = path + ".part-" + process.pid;
	const file = await open(temporary, "wx");
	try {
		await pipeline(response.body, file.createWriteStream());
		await checkPDF(temporary);
		await rename(temporary, path);
	}
	catch (error) {
		await file.close();
		await unlink(temporary);
		throw error;
	}
}

async function downloadPaper(paper, url) {
	const file = await lstat(paper.path).catch(error => {
		if (error.code !== "ENOENT") throw error;
	});
	if (file && !file.isFile()) throw new Error("Expected an ordinary file at " + paper.path);
	if (file) return checkPDF(paper.path);
	await fetchPublic(url, response => savePDF(paper.path, response), 600000);
	await wait(400);
}

function countLinks(papers) {
	const ids = new Set(papers.map(paper => paper.openalex));
	if (ids.size !== papers.length) throw new Error("Duplicate OpenAlex work in the DOI list.");
	return papers.reduce((sum, paper) =>
		sum + [...new Set(paper.refs)].filter(id => id !== paper.openalex && ids.has(id)).length, 0);
}

async function prepare(group, root) {
	if (!Object.hasOwn(routes, group) || !root) throw new Error("Expected acp, elife or acl and an output folder.");
	const route = routes[group];
	const input = await readFile(new URL(group + ".txt", import.meta.url), "utf8");
	const dois = input.trim().split(/\s+/);
	if (new Set(dois).size !== 150 || dois.length !== 150 || dois.some(doi => !route.pattern.test(doi))) {
		throw new Error("Check the fixed DOI list for " + group);
	}
	const directory = await directoryFor(root, group);
	const papers = await catalogue(dois);
	const edges = countLinks(papers);
	if (edges < 300) throw new Error("Fewer than 300 catalogue links. Check changes in OpenAlex before measuring.");

	// Two downloads at a time. A failed transfer stops the run, without substituting a paper.
	const queue = papers.slice();
	async function downloadNext() {
		while (queue.length) {
			const paper = queue.shift();
			const slug = paper.doi.split("/").pop();
			paper.path = join(directory, slug + ".pdf");
			await downloadPaper(paper, route.url(slug));
		}
	}
	await Promise.all([downloadNext(), downloadNext()]);
	const manifest = join(directory, "papers.json");
	const pending = manifest + ".part-" + process.pid;
	await writeFile(pending, JSON.stringify(papers, null, 2) + "\n", { flag: "wx" });
	await rename(pending, manifest);
	console.log(group + " has " + papers.length + " papers and " + edges + " OpenAlex links in " + directory);
}

await prepare(process.argv[2], process.argv[3]);
