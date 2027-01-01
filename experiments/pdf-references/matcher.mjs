// Run the installer's worker script in Node without starting a browser worker.
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";

const path = new URL("../../content/pdfMatcher.js", import.meta.url);
const source = readFileSync(path, "utf8");
const loadMatcher = compileFunction(source + "\nreturn { candidate, citationsIn, cleanTitle, nearestStretch, referenceHeading, squash };", ["self"]);
export const { candidate, citationsIn, cleanTitle, nearestStretch, referenceHeading, squash } = loadMatcher({});
