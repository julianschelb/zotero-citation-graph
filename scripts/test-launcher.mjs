// Run the launcher of the native scenarios against a stand-in for Zotero: which limits it
// sets, what a passed and a failed run leave behind, and that it only removes what it created.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { manifest } from "./package-files.mjs";

if (process.platform === "win32") {
	console.log("ok - the launcher test needs a shell script as its stand-in for Zotero # skipped on Windows");
	process.exit(0);
}

// The stand-in writes what Zotero, the plugin and one scenario step would write.
const status = {
	version: manifest.version, zotero: "11.0", errors: [], menus: 3, menuIDs: ["1", "2", "3"],
	menuKeys: ["citation-graph-tools", "citation-graph-item", "citation-graph-collection"],
	section: "s", preview: "v", preferencePane: "p"
};
const standIn = `
const { mkdirSync, readFileSync, symlinkSync, writeFileSync } = require("node:fs");
const { join } = require("node:path");
const option = name => process.argv[process.argv.indexOf(name) + 1];
const profile = option("-profile"), data = option("-datadir"), mode = process.env.STAND_IN;
if (mode === "exit") process.exit(3);
const scenario = JSON.parse(/devScenario", (".*")\\)/.exec(readFileSync(join(profile, "prefs.js"), "utf8"))[1]);
const output = join(data, "citation-graph/dev");
mkdirSync(output, { recursive: true });
mkdirSync(join(data, "storage/ABCD2345"), { recursive: true });
writeFileSync(join(data, "storage/ABCD2345/paper.pdf"), "pdf");
writeFileSync(join(data, "zotero.sqlite"), "library");
writeFileSync(join(profile, "places.sqlite"), "profile");
symlinkSync(process.env.STAND_IN_ELSEWHERE, join(data, "linked"));
const now = new Date().toISOString();
writeFileSync(join(data, "citation-graph/status.json"), JSON.stringify({ ...${JSON.stringify(status)}, started: now }));
writeFileSync(join(output, "toolbar.png"), "png");
const step = { name: "library toolbar opens the selected collection", ok: mode !== "fail", error: "no button" };
if (mode !== "silent") writeFileSync(join(output, "report.json"), JSON.stringify({ scenario, started: now, finished: now, steps: [step] }));
`;

const launcher = fileURLToPath(new URL("zotero-test.mjs", import.meta.url));
const folder = realpathSync.native(mkdtempSync(join(tmpdir(), "cg-launcher-test-")));
try {
	const temporary = join(folder, "tmp"), elsewhere = join(folder, "elsewhere"), jobFile = join(folder, "github-env");
	const zotero = join(folder, "zotero");
	for (const path of [temporary, elsewhere]) mkdirSync(path);
	writeFileSync(join(elsewhere, "thesis.pdf"), "not part of the run");
	writeFileSync(join(temporary, "citation-graph-other"), "another run");
	writeFileSync(join(folder, "stand-in.cjs"), standIn);
	writeFileSync(zotero, `#!/bin/sh\nexec "${process.execPath}" "${join(folder, "stand-in.cjs")}" "$@"\n`);
	chmodSync(zotero, 0o755);
	// Neither the caller's settings nor a real job file may reach these runs.
	const inherited = Object.entries(process.env).filter(([key]) => !key.startsWith("CG_"));
	const launch = (scenario, env = {}, ...options) => {
		writeFileSync(jobFile, "");
		const result = spawnSync(process.execPath, [launcher, zotero, scenario, ...options], { encoding: "utf8", env: {
			...Object.fromEntries(inherited), TMPDIR: temporary, GITHUB_ENV: jobFile, STAND_IN_ELSEWHERE: elsewhere, ...env
		} });
		const run = readFileSync(jobFile, "utf8").replace(/^CG_TEST_RUN=|\n$/g, "");
		return { ...result, run, left: run && readdirSync(run, { recursive: true }).sort() };
	};
	const runs = () => readdirSync(temporary).filter(name => name !== "citation-graph-other");
	const limit = run => Number(/devTimeout", (\d+)\)/.exec(readFileSync(join(run, "profile/prefs.js"), "utf8"))[1]);
	const results = ["data", "data/citation-graph", "data/citation-graph/dev", "data/citation-graph/dev/report.json",
		"data/citation-graph/dev/toolbar.png", "data/citation-graph/status.json"];

	// Mistakes in the command end before anything is created.
	for (const scenario of ["no-such-scenario", "lookup", "../runner", "lifecycle"]) assert.equal(launch(scenario).status, 1, scenario);
	assert.equal(launch("zotero10-toolbar", {}, "--interactive").status, 1);
	assert.equal(launch("zotero10-toolbar", {}, "--xpi", "--more").status, 1);
	assert.deepEqual(runs(), []);

	// A passed run keeps the report, the status and the screenshots at the printed path and nothing else.
	const passed = launch("zotero10-toolbar");
	assert.equal(passed.status, 0, passed.stderr);
	assert.equal(passed.stdout, [
		`Running zotero10-toolbar with test data and screenshots in ${passed.run}`,
		`zotero10-toolbar passed all 1 steps on Zotero 11.0 with Citation Graph ${manifest.version}`,
		`Removed the test profile and library. Kept the report and screenshots in ${join(passed.run, "data/citation-graph")}`, ""
	].join("\n"));
	assert.deepEqual(runs().map(name => join(temporary, name)), [passed.run]);
	assert.deepEqual(passed.left, results);
	// A folder that Zotero only linked to, and other entries of the temporary folder, are not the run's to remove.
	assert.deepEqual(readdirSync(elsewhere), ["thesis.pdf"]);
	assert.equal(readFileSync(join(temporary, "citation-graph-other"), "utf8"), "another run");

	// CG_TEST_KEEP=1 and every failure keep the profile and the library for inspection.
	const everything = run => "Kept the test profile, library, report and screenshots in " + run + "\n";
	const kept = launch("zotero10-toolbar", { CG_TEST_KEEP: "1" });
	assert.equal(kept.status, 0, kept.stderr);
	assert.ok(kept.stdout.endsWith(everything(kept.run)));
	for (const file of [...results, "data/zotero.sqlite", "data/storage/ABCD2345/paper.pdf", "data/linked", "profile/prefs.js", "pdfs/1.pdf"]) {
		assert.ok(kept.left.includes(file), file);
	}
	assert.equal(limit(kept.run), 600000);
	// A restart that drops -datadir must still point at the same isolated data.
	const prefs = readFileSync(join(kept.run, "profile/prefs.js"), "utf8");
	assert.ok(prefs.includes('user_pref("extensions.zotero.useDataDir", true);'));
	assert.ok(prefs.includes('user_pref("extensions.zotero.dataDir", ' + JSON.stringify(join(kept.run, "data")) + ');'));
	for (const [mode, reason] of [
		["fail", /library toolbar opens the selected collection failed: no button/],
		["silent", /Zotero started but no test report was written/], ["exit", /Zotero exited with 3/]
	]) {
		const failed = launch("zotero10-toolbar", { STAND_IN: mode });
		assert.equal(failed.status, 1, mode);
		assert.match(failed.stderr, reason);
		assert.ok(failed.stdout.endsWith(everything(failed.run)), mode);
		assert.ok(failed.left.includes("profile/prefs.js") && failed.left.includes("pdfs/1.pdf"), mode);
		assert.equal(failed.left.includes("data/zotero.sqlite"), mode !== "exit");
	}
	assert.deepEqual(readdirSync(elsewhere), ["thesis.pdf"]);

	// The runner gives up two minutes before the launcher would end Zotero. Long scenarios get longer.
	for (const [scenario, minutes] of [["citations", 10], ["benchmark", 28], ["library-scale", 28], ["scale", 28], ["soak", 123]]) {
		const { run, status: exit } = launch(scenario, { STAND_IN: "exit" });
		assert.equal(exit, 1);
		assert.equal(limit(run), minutes * 60000, scenario);
	}
}
finally {
	rmSync(folder, { recursive: true });
}
console.log("ok - the launcher limits each scenario, keeps a failed run and removes only its own profile and library");
