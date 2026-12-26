import assert from "node:assert/strict";
import { verify } from "./verify-scenario.mjs";

const now = new Date().toISOString();
const status = { started: now, zotero: "11.0", version: "test", errors: [], menus: 3, section: "s", preferencePane: "p" };
const report = { started: now, finished: now, scenario: "/tmp/upgrade.js", steps: [
	{ name: "restore both scopes", ok: true }, { name: "desk, tags and attachments", ok: true }
] };
const check = (changes, startup = {}) => verify({ ...status, ...startup }, { ...report, ...changes }, "upgrade", "test", 11);
assert.match(check({}), /passed all 2/);
assert.throws(() => check({ steps: [] }));
assert.throws(() => check({ steps: report.steps.slice(0, 1) }));
assert.throws(() => check({ steps: [report.steps[0], { ...report.steps[1], ok: false }] }));
assert.throws(() => check({ finished: null }));
assert.throws(() => check({ scenario: "unknown.js" }));
assert.throws(() => check({}, { errors: ["deliberate failure"] }));
assert.throws(() => check({}, { version: "previous" }));
assert.throws(() => check({}, { zotero: "10.0" }));
assert.throws(() => verify(status, null, "upgrade", "test"));
console.log("ok - incomplete, stale and failed scenario reports are rejected");
