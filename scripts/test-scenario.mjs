import assert from "node:assert/strict";
import { verify } from "./verify-scenario.mjs";

const now = new Date().toISOString();
const after = seconds => new Date(Date.parse(now) + seconds * 1000).toISOString();
const status = { started: now, zotero: "11.0", version: "test", errors: [], menus: 3,
	menuKeys: ["citation-graph-tools", "citation-graph-item", "citation-graph-collection"],
	menuIDs: ["1", "2", "3"], section: "s", preview: "v", preferencePane: "p" };
const steps = (...names) => names.map(name => ({ name, ok: true }));
const report = { started: now, finished: now, scenario: "/tmp/upgrade.js", upgrade: { from: "previous", to: "test" },
	steps: steps("restore both tabs", "board, tags and attachments") };
const check = (changes, startup = {}) => verify({ ...status, ...startup }, { ...report, ...changes }, "upgrade", "test", 11);
// Name the check that must refuse each report. Another error, such as a TypeError, would pass for the wrong reason.
const refuses = (run, reason) => assert.throws(run,
	{ name: "AssertionError", ...(reason instanceof RegExp ? { message: reason } : reason) });

assert.equal(check({}), "upgrade passed all 2 steps on Zotero 11.0 with Citation Graph test");
refuses(() => check({ steps: [] }), /^missing or unexpected step/);
refuses(() => check({ steps: report.steps.slice(0, 1) }), /^missing or unexpected step/);
refuses(() => check({ steps: [...report.steps, ...steps("another")] }), /^missing or unexpected step/);
refuses(() => check({ upgrade: null }), /^no previous release restored/);
refuses(() => check({ upgrade: { from: "test", to: "test" } }), /^no previous release restored/);
refuses(() => check({ upgrade: { from: "previous", to: "other" } }), { actual: "other", expected: "test" });
refuses(() => check({}, { preview: null }), /^missing startup registrations/);
refuses(() => check({}, { menus: 1 }), /^missing native menu/);
refuses(() => check({}, { menuIDs: ["1", "1", "2"] }), /^duplicate native menu/);
refuses(() => check({}, { menuIDs: ["1", "2", "3", "3"] }), { actual: 4, expected: 3 });
refuses(() => check({}, { menuKeys: ["citation-graph-tools", "citation-graph-item", "other"] }),
	{ actual: ["citation-graph-item", "citation-graph-tools", "other"] });
refuses(() => check({ steps: [report.steps[0], { ...report.steps[1], ok: false, error: "no tag" }] }),
	/^board, tags and attachments failed: no tag/);
// An uncaught error is reported as "scenario". The message names the step that was underway.
refuses(() => check({ steps: [report.steps[0], { name: "scenario", ok: false, error: "timeout" }] }),
	/^board, tags and attachments failed: timeout/);
refuses(() => check({ steps: [...report.steps, { name: "scenario", ok: false, error: "late" }] }), /^scenario failed: late/);
refuses(() => check({ finished: null }), /^incomplete report/);
refuses(() => check({ scenario: "unknown.js" }), { actual: "unknown", expected: "upgrade" });
refuses(() => check({}, { errors: ["deliberate failure"] }), /^startup errors/);
refuses(() => check({}, { version: "previous" }), /^unexpected plugin version/);
refuses(() => check({}, { zotero: "10.0" }), /^unexpected Zotero version/);
refuses(() => verify(status, { ...report, scenario: "constructor.js" }, "constructor", "test"), /^unknown scenario/);

// A report written before this launch of the plugin belongs to an earlier run.
refuses(() => check({}, { started: after(1) }), /^stale report/);
// Only the lifecycle scenario restarts the plugin, and with it the status, before the report is complete.
const lifecycle = { started: now, finished: after(2), scenario: "C:\\run\\lifecycle.js",
	steps: steps("disable clears live resources", "re-enable restores final edit") };
assert.match(verify({ ...status, started: after(1) }, lifecycle, "lifecycle", "test"), /^lifecycle passed all 2 steps/);
refuses(() => verify({ ...status, started: after(3) }, lifecycle, "lifecycle", "test"), /^stale report/);

// The release an upgrade starts from registers its menus without recording their keys.
const seed = { ...report, upgrade: undefined, steps: steps("seed both tabs", "board, tags and attachments") };
const previous = { ...status, version: "previous", menuKeys: undefined, menuIDs: undefined };
assert.match(verify(previous, seed, "upgrade-seed", "previous"), /^upgrade-seed passed all 2 steps/);

// The self-test turns pages only when the run supplied PDFs.
const selftest = (pdfs) => {
	const run = steps("seed", "model", "tab", "native menu entries", "selection shows in Zotero's item pane",
		"filter", "colour by topic", "graph layouts and focal paper", "timeline", "desk", "desk: connect, edit, remove and undo",
		"kept between sessions", "section in the library", "a Zotero tag becomes searchable without moving papers");
	run[0].detail = { pdfs };
	return { started: now, finished: now, scenario: "selftest", steps: run };
};
assert.match(verify(status, selftest(0), "selftest", "test"), /^selftest passed all 14 steps/);
refuses(() => verify(status, selftest(12), "selftest", "test"), /^missing or unexpected step/);
refuses(() => verify(status, { ...selftest(0), steps: [] }, "selftest", "test"), /^missing or unexpected step/);
console.log("ok - incomplete, stale and failed scenario reports are rejected");

// A list of passing seeds alone cannot prove the actions actually ran.
const runSeeds = (actions, errors = []) => verify(status, {
	...report, actions, errors, scenario: "sequences.js", steps: steps("seed 4", "seed 5")
}, "sequences", "test", 11, { start: 4, count: 2 });
const actions = Array.from({ length: 80 }, (_, i) => ({
	label: "seed " + (i < 40 ? 4 : 5) + " · " + (1 + i % 40) + "/40 · select", state: { issues: [] }, ok: true
}));
assert.match(runSeeds(actions), /^sequences passed all 2 steps/);
refuses(() => runSeeds(actions.slice(1)), { actual: 79, expected: 80 });
refuses(() => runSeeds(actions, ["error"]), /^unhandled error or unexpected window/);
refuses(() => runSeeds([...actions.slice(0, 79), actions[12]]), /^seed 4/);
refuses(() => runSeeds([...actions.slice(0, 79), { ok: true }]), /^incomplete action log/);
