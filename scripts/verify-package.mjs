import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { filename, files, manifest, root } from "./package-files.mjs";

const read = path => readFileSync(join(root, path));
const xpi = join(root, "build", filename);
const unzip = (...args) => execFileSync("unzip", args);
assert.deepEqual(unzip("-Z1", xpi).toString().trim().split("\n"), files);
for (const file of files) assert.ok(unzip("-p", xpi, file).equals(read(file)), file);

// Zotero chooses an icon by the declared pixel size. Check the PNG header in the installer.
for (const [size, path] of Object.entries(manifest.icons)) {
	const png = unzip("-p", xpi, path);
	assert.equal(png.toString("hex", 0, 8), "89504e470d0a1a0a", path);
	assert.equal(png.readUInt32BE(16), Number(size), path + " width");
	assert.equal(png.readUInt32BE(20), Number(size), path + " height");
}

const digest = createHash("sha256").update(readFileSync(xpi)).digest("hex");
assert.equal(read("build/SHA256SUMS").toString(), digest + "  " + filename + "\n");
const { version } = manifest;
assert.equal(JSON.parse(read("package.json")).version, version);
if (process.env.GITHUB_REF_TYPE === "tag") assert.equal(process.env.GITHUB_REF_NAME, "v" + version);
const { id, update_url, ...compatibility } = manifest.applications.zotero;
const releases = "https://github.com/julianschelb/zotero-citation-graph/releases";
assert.equal(id, "citation-graph@julianschelb.github.io");
assert.equal(update_url, releases + "/latest/download/updates.json");
assert.deepEqual(compatibility, { strict_min_version: "8.0", strict_max_version: "11.*" });
assert.deepEqual(JSON.parse(read("build/updates.json")), { addons: { [id]: { updates: [{
	version, applications: { zotero: compatibility },
	update_link: releases + "/download/v" + version + "/" + filename, update_hash: "sha256:" + digest
}] } } });
assert.ok(read("build/updates.json").equals(read("updates.json")));
console.log("Verified", files.length, "files in", filename, digest);
