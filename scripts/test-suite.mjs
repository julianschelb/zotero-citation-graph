// The release gate trusts the runner's exit status and its last line.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const runner = fileURLToPath(new URL("suite.mjs", import.meta.url));
const folder = mkdtempSync(join(tmpdir(), "cg-suite-test-"));
try {
	mkdirSync(join(folder, "scripts"));
	const write = (name, source) => writeFileSync(join(folder, "scripts", name), source);
	const run = () => spawnSync(process.execPath, [runner, "test"], { cwd: folder, encoding: "utf8" });
	write("test-first.mjs", "console.log('first ran');\n");
	write("test-last.mjs", "console.log('last ran');\n");
	write("helper.mjs", "throw Error('not a suite');\n");
	const passed = run();
	assert.equal(passed.status, 0, passed.stderr);
	assert.equal(passed.stdout, "first ran\nlast ran\nPassed 2 test suites\n");

	// A failure in the middle neither stops the later suites nor ends in the line CI reads.
	write("test-broken.mjs", "process.exitCode = 3;\n");
	write("test-crash.mjs", "process.kill(process.pid, 'SIGKILL');\n");
	const failed = run();
	assert.equal(failed.status, 1);
	assert.equal(failed.stdout, "first ran\nlast ran\n");
	assert.match(failed.stderr, /Failed 2 of 4 test suites:\nscripts\/test-broken\.mjs\nscripts\/test-crash\.mjs\n$/);
}
finally {
	rmSync(folder, { recursive: true });
}
console.log("ok - the suite runner finishes every suite, names the failures and exits with an error");
