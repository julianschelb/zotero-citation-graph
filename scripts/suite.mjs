import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";

const check = process.argv[2] === "check";
const files = check ? ["bootstrap.js", "prefs.js"] : [];
for (const dir of check ? ["src", "content", "dev", "dev/scenarios", "scripts"] : ["scripts"]) {
	for (const name of readdirSync(dir).sort()) {
		if (check ? /\.m?js$/.test(name) : /^test(?:-.+)?\.mjs$/.test(name)) files.push(dir + "/" + name);
	}
}
// Run every file before reporting, so that one failure does not hide the next.
const failed = files.filter(file =>
	spawnSync(process.execPath, check ? ["--check", file] : [file], { stdio: "inherit" }).status !== 0);
const kind = check ? "syntax checks" : "test suites";
if (failed.length) {
	console.error(`Failed ${failed.length} of ${files.length} ${kind}:\n${failed.join("\n")}`);
	process.exitCode = 1;
}
else console.log(`Passed ${files.length} ${kind}`);
