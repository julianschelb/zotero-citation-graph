#!/usr/bin/env node
// Review prompts, not formatting requirements. A short function can still
// have too many responsibilities, and compact coordinate math is often clear.
import { ESLint } from "eslint";

const files = ["bootstrap.js", "prefs.js", "src/*.js", "content/*.js"];
const engine = new ESLint({
	overrideConfig: {
		rules: {
			complexity: ["warn", 20],
			"max-lines-per-function": ["warn", {
				max: 60, skipBlankLines: true, skipComments: true, IIFEs: false
			}],
			"max-params": ["warn", 5],
			"max-depth": ["warn", 4]
		}
	}
});
const results = await engine.lintFiles(files);
const formatter = await engine.loadFormatter("stylish");
const report = await formatter.format(results);
if (report) console.log(report);
const suggestions = results.reduce((count, result) => count + result.warningCount, 0);
console.log("Reviewed", results.length, "runtime files,", suggestions, "warnings");
if (results.some(result => result.errorCount)) process.exitCode = 1;
