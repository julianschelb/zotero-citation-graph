// Admit only a downloaded, pinned public cohort to the opt-in DOI comparison.
import { readFileSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";
import { root } from "./package-files.mjs";

export function publicPapers(archive) {
	const { CG_PUBLIC_SAMPLE: sample, CG_PUBLIC_PDFS: folder } = process.env;
	if (!archive || !folder || !["acp", "elife", "acl"].includes(sample)) {
		throw Error("Use the public PDF evaluation command in docs/PDF-CITATIONS.md");
	}
	const directory = realpathSync(join(folder, sample));
	if ((directory + sep).startsWith(root)) throw Error("Store evaluation data outside the repository");
	const list = join(root, "experiments/pdf-references/public", sample + ".txt");
	const dois = readFileSync(list, "utf8").trim().split(/\r?\n/);
	const records = JSON.parse(readFileSync(join(directory, "papers.json"), "utf8"));
	if (records.length !== dois.length || dois.length < 150) throw Error("Incomplete public sample");
	const papers = records.map(({ title, path, authors, year, doi, openalex, refs }, index) => {
		const file = join(directory, dois[index].split("/").pop() + ".pdf");
		if (doi !== dois[index] || path !== file || realpathSync(file) !== file) throw Error("Unexpected paper at " + index);
		return { title, path, authors, year, doi, openalex, refs };
	});
	return { papers, baseline: process.env.CG_PDF_BASELINE === "1" };
}
