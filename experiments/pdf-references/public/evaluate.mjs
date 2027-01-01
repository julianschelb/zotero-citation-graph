// node experiments/pdf-references/public/evaluate.mjs acp /tmp/public/acp/results.json [--baseline]
import { readFile, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { compare, precision, sampleSeed, verifyReview } from "./metrics.mjs";
import { routes } from "./sources.mjs";

const [group, file, option] = process.argv.slice(2);
if (!Object.hasOwn(routes, group) || !file || (option && option !== "--baseline")) {
	throw new Error("Expected acp, elife or acl, a Zotero results file and optionally --baseline.");
}
const baseline = option === "--baseline";
const directory = dirname(resolve(file));
const write = (name, data) => {
	const destination = join(directory, (baseline ? "baseline-" : "") + name + ".json");
	if (resolve(file) === destination) throw new Error("Choose an input file other than " + destination);
	return writeFile(destination, JSON.stringify(data, null, 2) + "\n");
};

const list = await readFile(new URL(group + ".txt", import.meta.url), "utf8");
const dois = list.trim().split(/\s+/);
if (new Set(dois).size !== 150 || dois.length !== 150) throw new Error("Expected 150 fixed paper identifiers.");
const { papers, timing } = JSON.parse(await readFile(file, "utf8"));
const comparison = compare(papers, dois);
const { summary, misses, sample } = comparison;
const titles = new Map(papers.map(paper => [paper.doi, paper.title]));
const describe = link => ({ ...link, citing: titles.get(link.from), cited: titles.get(link.to) });
await write("review", sample.map(describe));
await write("misses", misses.map(describe));

const name = group + (baseline ? "-baseline" : "") + ".json";
const path = new URL("verdicts/" + name, import.meta.url);
const saved = await readFile(path, "utf8").catch(error => {
	if (error.code !== "ENOENT") throw error;
	return null;
});
const report = { group, ...summary, sampleSeed, sampleSize: sample.length, timing };
if (saved || !sample.length) {
	const verdicts = saved ? JSON.parse(saved) : [];
	verifyReview(sample, verdicts);
	report.right = precision(comparison, verdicts);
	report.certain = precision(comparison, verdicts, "certain");
}
report.passed = !summary.statuses.error && !summary.statuses.missing && summary.catalogue >= 300
	&& summary.foundPercent >= 90 && report.right?.rightPercent >= 90
	&& report.certain?.wrongPercent != null && report.certain.wrongPercent <= 1;
await write("summary", report);
console.log(JSON.stringify(report, null, 2));
if (!report.right) console.error("Review the sample and record the verdicts in " + name);
if (!baseline && !report.passed) process.exitCode = 1;
