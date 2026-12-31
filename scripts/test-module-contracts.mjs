// Follow the real entry points independently of the packaging list. A missing
// file must fail even when the builder and archive verifier agree on the omission.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { posix as path } from "node:path";
import vm from "node:vm";
import { files, manifest, prerequisites } from "./package-files.mjs";

const source = name => readFileSync(new URL("../" + name, import.meta.url), "utf8");
const bootstrap = vm.createContext({});
vm.runInContext(source("bootstrap.js"), bootstrap);
const hostFiles = Array.from(bootstrap.hostScripts, name => "src/" + name + ".js");
const markup = source("content/graph.html");
const pageFiles = Array.from(markup.matchAll(/<script src="([^"]+)"/g), match => "content/" + match[1]);
const workers = hostFiles.flatMap(file =>
	Array.from(source(file).matchAll(/new ChromeWorker\("resource:\/\/citationgraph\/([^"]+\.js)"\)/g), match => "content/" + match[1]));
assert.deepEqual(workers, ["content/pdfMatcher.js"]);
const loaded = [...hostFiles, ...pageFiles, ...workers, "content/preferences.js"];
assert.equal(new Set(loaded).size, loaded.length, "duplicate script");
assert.deepEqual(loaded.slice().sort(), files.filter(file => /^(src|content)\/.+\.js$/.test(file)));

for (const [file, names] of Object.entries(prerequisites)) {
	for (const name of names) {
		const dependency = path.join(path.dirname(file), name + ".js");
		assert.ok(loaded.includes(dependency) && loaded.indexOf(dependency) < loaded.indexOf(file),
			dependency + " must load before " + file);
	}
}

function requireAsset(parent, name) {
	if (/^(?:[a-z]+:|#)/i.test(name)) return;
	const target = path.join(path.dirname(parent), name);
	assert.ok(files.includes(target), parent + " requires " + target);
}
for (const name of Object.values(manifest.icons)) requireAsset("manifest.json", name);
for (const file of ["content/graph.html", "content/preferences.xhtml"]) {
	for (const [, asset] of source(file).matchAll(/(?:src|href)="([^"]+)"/g)) requireAsset(file, asset);
}
for (const file of files.filter(name => name.endsWith(".css"))) {
	for (const [, asset] of source(file).matchAll(/url\(["']?([^"')]+)["']?\)/g)) requireAsset(file, asset);
}
for (const file of hostFiles) {
	for (const [, asset] of source(file).matchAll(/rootURI \+ "(content\/[^"]+)"/g)) {
		if (!asset.endsWith("/")) requireAsset("bootstrap.js", asset);
	}
}

// No reference leads to the locale, the default preferences or an icon whose name
// is assembled at run time. Compare the list with the folders a release is made of.
function listFiles(folder) {
	return readdirSync(new URL("../" + folder, import.meta.url), { withFileTypes: true }).flatMap((entry) => {
		const name = folder + "/" + entry.name;
		if (entry.isDirectory()) return listFiles(name);
		// The file manager leaves hidden files behind. They are never listed.
		return entry.name.startsWith(".") ? [] : [name];
	});
}
const rootFiles = ["LICENSE", "bootstrap.js", "manifest.json", "prefs.js"];
assert.deepEqual(files, [...rootFiles, ...["src", "content", "locale"].flatMap(listFiles)].sort(),
	"package every file in src, content and locale, and nothing else");

// Explicit contracts catch both missing handlers and accidental exposure of
// privileged helpers. Load the raw scripts in Zotero's exact order.
const context = vm.createContext({});
for (const file of hostFiles) vm.runInContext(source(file), context, { filename: file });
const host = context.CitationGraph.makeHost("contract", {});
const methods = Object.keys(host).sort();
assert.ok(methods.every(method => typeof host[method] === "function"));
const docs = source("docs/ARCHITECTURE.md").split("## The host API")[1].split("\n## ")[0];
const firstColumn = docs.split("\n").filter(line => line.startsWith("|")).map(line => line.split("|")[1]).join("\n");
const documented = new Set(Array.from(firstColumn.matchAll(/`(\w+)\(/g), match => match[1]));
assert.deepEqual([...documented].sort(), methods, "document all and only public host calls");
for (const file of pageFiles.filter(name => !name.includes("/lib/"))) {
	for (const [, method] of source(file).matchAll(/\bhost\.(\w+)\s*\(/g)) {
		assert.ok(Object.hasOwn(host, method), file + " calls missing host." + method);
	}
}
console.log("ok - script order, complete package and", methods.length, "documented host commands");
