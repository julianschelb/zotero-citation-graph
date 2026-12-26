import { execFileSync } from "node:child_process";
import { readdirSync } from "node:fs";

const check = process.argv[2] === "check";
const files = check ? ["bootstrap.js", "prefs.js"] : [];
for (const dir of check ? ["src", "content", "dev", "dev/scenarios", "scripts"] : ["scripts"]) {
	for (const name of readdirSync(dir).sort()) {
		if (check ? /\.m?js$/.test(name) : /^test(?:-.+)?\.mjs$/.test(name)) files.push(dir + "/" + name);
	}
}
for (const file of files) execFileSync(process.execPath, check ? ["--check", file] : [file], { stdio: "inherit" });
console.log(`Passed ${files.length} ${check ? "syntax checks" : "test suites"}`);
