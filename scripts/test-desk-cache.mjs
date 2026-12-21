#!/usr/bin/env node
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
let info = { lastModified: 100, size: 4 };
const files = new Map();
const attachment = { libraryID: 1, key: "AAAA0001", isRegularItem: () => false, isPDFAttachment: () => true, getFilePathAsync: async () => "/paper.pdf" };
const IOUtils = {
	stat: async () => ({ ...info }),
	exists: async path => files.has(path),
	read: async path => path === "/paper.pdf" ? new Uint8Array([1, 2, 3, 4]) : files.get(path),
	makeDirectory: async () => {},
	write: async (path, data) => files.set(path, data)
};
const context = vm.createContext({ IOUtils, PathUtils: { join: (...parts) => parts.join("/") }, Zotero: { Items: { get: () => attachment }, logError(e) { throw e; } }, CitationGraphResolver: { dir: "/cache" } });
vm.runInContext(readFileSync(join(root, "src/desk.js"), "utf8"), context);
const desk = context.CitationGraphDesk;
const image = new Uint8Array([0xff, 0xd8, 0, 0]);
const pdf = await desk.pdf(1);
assert.equal(pdf.version, "1-AAAA0001-100-4");
assert.equal(await desk.saveThumb(1, 1, image, pdf.version), true);
assert.ok(await desk.thumb(1, 1));
info = { lastModified: 200, size: 4 };
assert.equal(await desk.thumb(1, 1), null, "replaced PDF cannot reuse old thumbnail");
assert.equal(await desk.saveThumb(1, 1, image, pdf.version), false, "late render cannot cache an old page for a new PDF");
assert.equal(await desk.saveThumb(1, 1, image, "1-AAAA0001-200-4"), true);
assert.ok(await desk.thumb(1, 1));
assert.equal(files.size, 2, "older cache files are not deleted");
console.log("ok - PDF replacement invalidates disk thumbnails");
