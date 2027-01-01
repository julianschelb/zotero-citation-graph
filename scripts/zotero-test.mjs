#!/usr/bin/env node
// Run an offline scenario or an explicitly configured public PDF measurement. Always allocate new sibling profile/data directories.
// Set CG_TEST_KEEP=1 to keep the profile and the library of a run that passed.
import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, readdirSync, renameSync, rmSync, copyFileSync, existsSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve, sep } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { filename, manifest, root } from "./package-files.mjs";
import { makePDF, makeReadingSheet, makeReferencePDF, makeScan } from "./fixture-pdf.mjs";
import { scaleLibrary, scalePDF } from "./pdf-scale-fixture.mjs";
import { publicPapers } from "./public-papers.mjs";
import { verify } from "./verify-scenario.mjs";

const [binary, name = "selftest", mode] = process.argv.slice(2);
const interactive = mode === "--interactive";
const extractionDemo = name === "extraction-demo";
const archive = mode === "--xpi" || extractionDemo;
const scenario = join(root, "dev", "scenarios", name + ".js");
if (!binary || !/^[a-z0-9-]+$/.test(name) || !existsSync(scenario)) {
	throw Error("Usage: node scripts/zotero-test.mjs <Zotero executable> <offline scenario> [--xpi] or demo --interactive");
}
if (process.argv.length > 5 || (mode && !archive && !interactive)) throw Error("Expected --xpi or --interactive");
if (extractionDemo && !interactive && mode !== "--xpi") throw Error("Use extraction-demo --interactive or --xpi.");
if (interactive && name !== "demo" && !extractionDemo) throw Error("Only demos support --interactive");
if (name === "lookup" && !archive) throw Error("Use lookup --xpi for the offline catalogue replay.");
const publicSet = name === "pdf-public" ? publicPapers(archive) : null;
const previous = process.env.CG_UPGRADE_FROM;
if (name === "upgrade" && (!archive || !/^\d+\.\d+\.\d+$/.test(previous) || previous === manifest.version)) {
	throw Error("Use upgrade --xpi with CG_UPGRADE_FROM set to a different release version in build/");
}
if (!archive && name === "lifecycle") throw Error("The lifecycle scenario requires --xpi");
const run = mkdtempSync(join(realpathSync.native(tmpdir()), "citation-graph-"));
const profile = join(run, "profile");
const data = join(run, "data");
const pdfs = join(run, "pdfs");
const extensions = join(profile, "extensions");
const plugin = join(extensions, manifest.applications.zotero.id);
for (const path of [extensions, data, pdfs]) mkdirSync(path, { recursive: true });

const prefs = {
	// A host restart can keep -profile but drop -datadir. Pin the same
	// throwaway directory in the profile before the first launch.
	"extensions.zotero.useDataDir": true, "extensions.zotero.dataDir": data,
	// Older releases schedule a startup check after 30 seconds. Keep update
	// checks outside the short UI scenarios, including on fresh installations.
	"app.update.timerFirstInterval": 120000, "app.update.checkInstallTime": false,
	"extensions.autoDisableScopes": 0, "extensions.startupScanScopes": 15, "extensions.update.enabled": false,
	"extensions.zoteroMacWordIntegration.skipInstallation": true, "extensions.zoteroOpenOfficeIntegration.skipInstallation": true,
	"extensions.zotero.triggerProxyAuthentication": false, "extensions.zotero.automaticScraperUpdates": false,
	"extensions.zotero.firstRun2": false, "extensions.zotero.httpServer.enabled": false,
	"extensions.zotero.sync.autoSync": false, "extensions.zotero.sync.fulltext.enabled": false,
	"extensions.zotero.sync.reminder.setUp.enabled": false, "extensions.zotero.sync.reminder.autoSync.enabled": false,
	"extensions.zotero.showPostUpgradeBanner": false,
	"extensions.zotero.citationgraph.devQuit": !interactive, "extensions.zotero.citationgraph.devDataDir": data,
	"extensions.zotero.citationgraph.devPDFs": pdfs
};
// These scenarios assert the first lookup prompt, pending count and catalogue rows.
if (["edgecases", "lookup", "lookup-notice", "citations"].includes(name)) {
	prefs["extensions.zotero.citationgraph.sources"] = "catalogue";
}
// Measurements start before the first read. Keep deliberately unknown sidebar
// records and pending title requests stable until their test acts on them.
// Seeded sequences must also reach the catalogue button without a timed
// PDF result covering it. The pdf-citations scenario tests the real defaults.
if (["pdf-scale", "pdf-public", "benchmark", "selftest", "sidebar-details", "graph-actions", "sequences"].includes(name)) {
	prefs["extensions.zotero.citationgraph.readOnOpen"] = false;
}
// Keep Zotero’s retraction checks and sync websocket out of the request counter.
if (extractionDemo || ["pdf-scale", "pdf-citations", "extraction", "pdf-public"].includes(name)) {
	prefs["extensions.zotero.retractions.enabled"] = false;
	prefs["extensions.zotero.streaming.enabled"] = false;
	// Gecko clamps the first timer to two minutes. Public imports can take
	// longer. Give the empty profile a recent check so the updater stays idle.
	prefs["app.update.lastUpdateTime.background-update-timer"] = Math.floor(Date.now() / 1000);
}
if (publicSet) {
	writeFileSync(join(pdfs, "public.json"), JSON.stringify(publicSet));
	prefs["extensions.zotero.citationgraph.useSemanticScholar"] = false;
}
// Only the new test profile receives these preferences.
if (["landmark-motion", "landmark-tour"].includes(name)) {
	if (process.env.CG_CAPTURE) prefs["extensions.zotero.citationgraph.devCapture"] = true;
	if (process.env.CG_DEMO_SIZE === "10000") prefs["extensions.zotero.citationgraph.demoSize"] = 10000;
}
if (process.env.CG_TEST_THEME) {
	const theme = process.env.CG_TEST_THEME;
	if (!["light", "dark"].includes(theme)) throw Error("CG_TEST_THEME must be light or dark");
	prefs["browser.theme.toolbar-theme"] = theme === "light" ? 1 : 0;
	prefs["layout.css.prefers-color-scheme.content-override"] = theme === "light" ? 1 : 0;
}
if (name === "pdf-scale") {
	const library = scaleLibrary();
	writeFileSync(join(pdfs, "library.json"), JSON.stringify(library));
	for (const index of library.targets.keys()) {
		writeFileSync(join(pdfs, index + ".pdf"), scalePDF(library, index));
	}
}
else if (["demo", "graph-reader", "library-reader", "library-pane", "docs-media", "editor-journeys", "workspace-checks", "reading-journeys"].includes(name)) {
	const size = name === "demo" ? Number(process.env.CG_DEMO_SIZE || 0) : 0;
	if (!Number.isInteger(size) || (size && (size < 2 || size > 10000))) throw Error("CG_DEMO_SIZE must be 2 to 10000");
	prefs["extensions.zotero.citationgraph.demoSize"] = size;
	if (name === "demo" && !size) prefs["extensions.zotero.citationgraph.demoLibraryPane"] = process.env.CG_DEMO_TAB !== "1";
	if (!size) {
		const { items } = JSON.parse(readFileSync(join(root, "dev/sample-library.json"), "utf8"));
		for (const i of [0, 1, 2, 3, 4, 5, 7, 8, 9, 10, 19, 21]) {
			writeFileSync(join(pdfs, i + ".pdf"), makeReadingSheet(items[i]));
		}
	}
}
else if (name === "lookup") {
	const sample = JSON.parse(readFileSync(join(root, "dev/sample-library.json"), "utf8"));
	sample.semantic = JSON.parse(readFileSync(join(root, "dev/sample-semantic.json"), "utf8"));
	writeFileSync(join(pdfs, "lookup.json"), JSON.stringify(sample));
}
else if (name === "pdf-citations" || name === "extraction" || extractionDemo) {
	const sample = JSON.parse(readFileSync(join(root, "dev/sample-library.json"), "utf8"));
	if (extractionDemo || name === "extraction") {
		sample.semantic = JSON.parse(readFileSync(join(root, "dev/sample-semantic.json"), "utf8"));
	}
	// A short, DOI-less title can only be likely. Give that one fixture a
	// test DOI so every bibliography has unambiguous evidence in this test.
	for (const [index, item] of sample.items.entries()) {
		const length = item.title.replace(/[^a-z0-9]/gi, "").length;
		if (!item.doi && length < 28) item.doi = "10.5555/cg-short-" + index;
	}
	const works = new Map(sample.items.map(item => [item.openalex.id, item]));
	const citation = item => [
		item.authors[0].split(",")[0] + " (" + item.year + ").", item.title, item.doi
	].filter(Boolean).join(" ");
	for (const [index, item] of sample.items.entries()) {
		const targets = item.openalex.referenced_works.filter(id => works.has(id));
		const references = targets.map(id => citation(works.get(id)));
		writeFileSync(join(pdfs, index + ".pdf"), makeReferencePDF(references));
	}
	writeFileSync(join(pdfs, "sample.json"), JSON.stringify(sample));
	const [first, second, third] = sample.items;
	writeFileSync(join(pdfs, "replacement.pdf"), makeReferencePDF([citation(second), citation(third)]));
	writeFileSync(join(pdfs, "scan.pdf"), makeScan());
	writeFileSync(join(pdfs, "book.pdf"), makeReferencePDF([citation(first)], { pages: 408 }));
	writeFileSync(join(pdfs, "series.pdf"), makeReferencePDF(["Quinn (2020). Mapping research exchanges in 2020."], {
		body: "We begin with linked papers. Next we discuss a catalogue of overlooked river crossings."
	}));
	prefs["extensions.zotero.fulltext.pdfMaxPages"] = 100;
}
else {
	for (let i = 1; i <= 12; i++) writeFileSync(join(pdfs, i + ".pdf"), makePDF());
}
const seeds = { start: Number(process.env.CG_SEED_START || 1), count: Number(process.env.CG_SEED_COUNT || 1) };
if (name === "sequences") {
	if (![seeds.start, seeds.count].every(value => Number.isSafeInteger(value) && value > 0) || seeds.start + seeds.count > 2147483648) {
		throw Error("Choose positive 32-bit integers for CG_SEED_START and CG_SEED_COUNT");
	}
	prefs["extensions.zotero.citationgraph.devSeedStart"] = seeds.start;
	prefs["extensions.zotero.citationgraph.devSeedCount"] = seeds.count;
}
if (name === "benchmark") {
	const size = Number(process.env.CG_BENCH_SIZE || 49);
	if (!Number.isInteger(size) || size < 2 || size > 2500) throw Error("CG_BENCH_SIZE must be 2 to 2500");
	prefs["extensions.zotero.citationgraph.benchSize"] = size;
	prefs["extensions.zotero.citationgraph.benchPan"] = 10000;
}
// One limit per scenario, in minutes. The runner gives up on a hung scenario two minutes
// before Zotero is ended, so that its report and screenshots are complete either way.
const minutes = name === "soak" ? 125 : ["library-scale", "pdf-scale", "scale", "benchmark", "pdf-public"].includes(name) ? 30 : 12;
const timeout = interactive ? 0 : minutes * 60000;
if (timeout) prefs["extensions.zotero.citationgraph.devTimeout"] = timeout - 120000;
if (archive) {
	const driver = join(run, "driver");
	mkdirSync(driver);
	const id = "citation-graph-tests@local.invalid";
	const config = { ...manifest.applications.zotero, id, update_url: "https://example.invalid/updates.json" };
	writeFileSync(join(driver, "manifest.json"), JSON.stringify({
		manifest_version: 2, name: "Local scenario runner", version: "1.0", applications: { zotero: config }
	}));
	copyFileSync(join(root, "dev/xpi-driver.js"), join(driver, "bootstrap.js"));
	copyFileSync(join(root, "dev/runner.js"), join(driver, "runner.js"));
	const driverXPI = join(extensions, id + ".xpi");
	if (process.platform === "win32") {
		execFileSync("powershell.exe", ["-NoProfile", "-Command",
			"Compress-Archive -LiteralPath 'bootstrap.js','manifest.json','runner.js' -DestinationPath 'driver.zip'"], { cwd: driver });
		copyFileSync(join(driver, "driver.zip"), driverXPI);
	}
	else execFileSync("zip", ["-q", driverXPI, "bootstrap.js", "manifest.json", "runner.js"], { cwd: driver });

}
else {
	writeFileSync(plugin, root + (root.endsWith(sep) ? "" : sep) + "\n");
	prefs["extensions.zotero.citationgraph.devScenario"] = scenario;
}
writeFileSync(join(profile, "prefs.js"), Object.entries(prefs).map(([key, value]) =>
	`user_pref("${key}", ${JSON.stringify(value)});\n`).join(""));
console.log("Running", name, "with test data and screenshots in", run);
// Later steps of a GitHub job keep the report and screenshots of a failed scenario.
if (process.env.GITHUB_ENV) appendFileSync(process.env.GITHUB_ENV, `CG_TEST_RUN=${run}\n`);
const args = ["-profile", profile, "-datadir", data, "-no-remote", "-purgecaches", "-ZoteroSkipBundledFiles"];
if (process.platform === "win32") args.push("-wait-for-browser");
if (interactive) console.log("Using a disposable Zotero library. Quit the demo window when you finish.");
// A command-line macOS process can have no active window. Ask Launch Services
// to activate a fresh instance when checking focus between real windows.
const executable = resolve(binary);
const foreground = ["sequences", "editor-journeys", "workspace-checks", "reading-journeys", "library-faults", "settings-journeys", "library-actions"].includes(name);
const launchApp = (interactive || foreground) && process.platform === "darwin" && executable.endsWith(".app/Contents/MacOS/zotero");
// All four upgrade launches reuse the same data and preferences. Only the
// original release may seed the library on the first launch.
async function launch(version, phase, installer) {
	if (archive) {
		copyFileSync(join(root, "build", installer), plugin + ".xpi");
		writeFileSync(join(profile, "citation-graph-test.json"), JSON.stringify({
			scenario, fixture: join(root, "dev/sample-library.json"), version
		}));
	}
	const result = launchApp
		? spawnSync("/usr/bin/open", ["-n", ...(interactive ? [] : ["-W"]), "-a", resolve(executable, "../../.."), "--args", ...args], { stdio: "inherit", timeout })
		: spawnSync(executable, args, { stdio: "inherit", timeout });
	if (result.error) throw result.error;
	if (result.status !== 0) throw Error("Zotero exited with " + (result.signal || result.status));
	const error = join(profile, "driver-error.txt");
	// The launcher can return before Zotero has initialized the sample library.
	const report = join(data, "citation-graph/dev/report.json");
	if (launchApp || process.platform === "win32") {
		const deadline = Date.now() + (name === "soak" || publicSet ? timeout : 150000);
		while (!existsSync(report) && !existsSync(error) && Date.now() < deadline) await wait(500);
	}
	if (existsSync(error)) throw Error(readFileSync(error, "utf8"));
	if (!existsSync(report)) {
		const status = join(data, "citation-graph/status.json");
		throw Error(existsSync(status) ? "Zotero started but no test report was written" : "The plugin did not start");
	}
	const read = file => JSON.parse(readFileSync(join(data, "citation-graph", file), "utf8"));
	console.log(verify(read("status.json"), read("dev/report.json"), phase, version, process.env.CG_ZOTERO_MAJOR, seeds));
	return read("dev/report.json");
}

// A run that passed needs neither its Zotero profile nor its library again, about thirty
// megabytes. What the plugin wrote stays where the development guide says to look: the
// report, the status and the screenshots. Remove only entries of the two folders that
// this process created.
function discardLibrary() {
	const results = join(data, "citation-graph");
	try {
		for (const folder of [run, data]) {
			for (const entry of readdirSync(folder)) {
				const path = join(folder, entry);
				if (path !== data && path !== results) rmSync(path, { recursive: true, force: true, maxRetries: 5 });
			}
		}
		return "Removed the test profile and library. Kept the report and screenshots in " + results;
	}
	catch (error) {
		// Windows can still hold a file of the closing Zotero. The result of the run stands.
		return "Kept part of the test profile and library in " + run + ": " + error.message;
	}
}

const everything = "Kept the test profile, library, report and screenshots in " + run;
try {
	if (name === "upgrade") {
		const folder = join(data, "citation-graph");
		const preserve = phase => {
			renameSync(join(folder, "dev/report.json"), join(folder, "dev/" + phase + ".json"));
			renameSync(join(folder, "status.json"), join(folder, phase + "-status.json"));
		};
		const earlier = "citation-graph-" + previous + ".xpi";
		await launch(previous, "upgrade-seed", earlier);
		preserve("baseline");
		const upgraded = await launch(manifest.version, name, filename);
		if (upgraded.upgrade.from !== previous) throw Error("Restored the wrong baseline");
		// Going back, the earlier release must find its own files as it left them.
		preserve("upgraded");
		await launch(previous, "upgrade-back", earlier);
		preserve("rollback");
		const reopened = await launch(manifest.version, "upgrade-reopen", filename);
		if (reopened.upgrade.from !== previous) throw Error("Reopened the wrong baseline");
	}
	else await launch(manifest.version, name, filename);
}
catch (error) {
	if (!interactive) console.log(everything);
	throw error;
}
// The interactive demo is still open and uses the profile.
if (!interactive) console.log(process.env.CG_TEST_KEEP === "1" ? everything : discardLibrary());
