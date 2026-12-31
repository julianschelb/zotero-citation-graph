// Run from the checkout with a built XPI. Only a missing public sample calls the downloader.
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
	accessSync, constants, lstatSync, mkdtempSync, readFileSync, readdirSync, realpathSync,
	renameSync, rmSync, writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { filename, root } from "../../../scripts/package-files.mjs";
import { routes } from "./sources.mjs";

const scripts = join(root, "experiments/pdf-references/public");

function sampleDirectory(base, group) {
	const folder = realpathSync(base);
	const temporary = [tmpdir()];
	if (process.platform !== "win32") temporary.push("/tmp");
	const checkout = realpathSync(root);
	const outside = !folder.startsWith(checkout + sep) && folder !== checkout;
	if (!outside || !temporary.some(path => folder.startsWith(realpathSync(path) + sep))) {
		throw Error("Use a dedicated temporary directory outside the checkout.");
	}

	const directory = join(folder, group);
	const entry = lstatSync(directory, { throwIfNoEntry: false });
	if (entry && !entry.isDirectory()) throw Error("The sample must be an ordinary directory.");
	// Repeated runs replace reports, so refuse redirected paths or hard-linked outputs.
	for (const name of entry ? readdirSync(directory) : []) {
		if (!name.endsWith(".json")) continue;
		const file = lstatSync(join(directory, name));
		if (!file.isFile() || file.nlink !== 1) throw Error("Expected an ordinary file at " + name);
	}
	return directory;
}

async function runNode(args, env = process.env) {
	const child = spawn(process.execPath, args, { cwd: root, env, stdio: "inherit" });
	const [code, signal] = await once(child, "close");
	if (signal || code !== 0) throw Error(args[0] + " failed with " + (signal || code));
}

async function prepareSample(group, folder, directory, offline) {
	const manifest = lstatSync(join(directory, "papers.json"), { throwIfNoEntry: false });
	if (manifest?.isFile()) return;
	if (manifest || offline) throw Error("Expected a local papers.json and all PDFs in " + directory);
	await runNode([join(scripts, "download.mjs"), group, folder]);
}

// The launcher validates the DOI list and paths before opening its own profile.
// A fresh parent lets us find only this run without parsing application output.
async function measure(group, directory, binary, baseline) {
	const scratch = mkdtempSync(join(directory, "measurement-"));
	try {
		const env = {
			...process.env, TMPDIR: scratch, TMP: scratch, TEMP: scratch,
			CG_PUBLIC_SAMPLE: group, CG_PUBLIC_PDFS: resolve(directory, ".."), CG_PDF_BASELINE: baseline ? "1" : "0"
		};
		await runNode(["scripts/zotero-test.mjs", binary, "pdf-public", "--xpi"], env);
		const runs = readdirSync(scratch).filter(name => /^citation-graph-[a-zA-Z0-9]{6}$/.test(name));
		if (runs.length !== 1) throw Error("Expected one public evaluation run.");
		const source = join(scratch, runs[0], "data/citation-graph/dev/results.json");
		renameSync(source, join(directory, baseline ? "index.json" : "results.json"));
	}
	finally {
		rmSync(scratch, { recursive: true, force: true, maxRetries: 5 });
	}
}

// Use a separately supplied historical module solely for the before measurement.
async function measurePrototype(module, directory) {
	const { candidate, citationsIn } = await import(pathToFileURL(resolve(module)));
	const { papers } = JSON.parse(readFileSync(join(directory, "index.json"), "utf8"));
	const start = performance.now();
	const targets = papers.map(paper => candidate({
		key: paper.doi, title: paper.title, date: paper.year, doi: paper.doi, creators: paper.authors
	}));
	for (const paper of papers) {
		paper.status = paper.text ? "read" : "empty";
		paper.findings = citationsIn(paper.text, targets, paper.doi).map(hit => ({
			doi: hit.key, grade: hit.certainty, snippet: hit.evidence, how: hit.how
		}));
		delete paper.text;
	}
	const timing = { milliseconds: performance.now() - start };
	writeFileSync(join(directory, "baseline.json"), JSON.stringify({ papers, timing }));
}

const { positionals, values } = parseArgs({
	allowPositionals: true, options: { offline: { type: "boolean" }, baseline: { type: "string" } }
});
const [group, folder, executable] = positionals;
if (positionals.length !== 3 || !Object.hasOwn(routes, group)) {
	throw Error("Expected <group> <temporary folder> <Zotero binary> [--offline] [--baseline <original module>]");
}
if (values.baseline && group === "acl") throw Error("The held-back group has no prototype measurement.");
const directory = sampleDirectory(folder, group);
const binary = resolve(executable);
accessSync(binary, constants.X_OK);
accessSync(join(root, "build", filename), constants.R_OK);
if (values.baseline) accessSync(values.baseline, constants.R_OK);
await prepareSample(group, realpathSync(folder), directory, values.offline);
await measure(group, directory, binary, values.baseline);
if (values.baseline) await measurePrototype(values.baseline, directory);
const result = join(directory, values.baseline ? "baseline.json" : "results.json");
const score = [join(scripts, "evaluate.mjs"), group, result];
if (values.baseline) score.push("--baseline");
// Keep the evaluator's failing exit status without obscuring its printed report.
const evaluator = spawn(process.execPath, score, { cwd: root, stdio: "inherit" });
const [status] = await once(evaluator, "close");
process.exitCode = status ?? 1;
