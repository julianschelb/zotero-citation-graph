#!/usr/bin/env node
/* Build the .xpi (a zip of the plugin files) and the updates.json that Zotero
 * polls for new versions. No dependencies beyond node and the `zip` CLI.
 *
 *   node scripts/build.mjs            -> build/citation-graph-<version>.xpi, build/updates.json
 */

import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { filename, files, manifest, root } from "./package-files.mjs";

const { version } = manifest;
const zotero = manifest.applications.zotero;
const id = zotero.id;
const repo = "julianschelb/zotero-citation-graph";
const out = join(root, "build");
const xpi = join(out, filename);
mkdirSync(out, { recursive: true });

// Always start with a fresh archive, without deleting previous builds or screenshots.
// Store files uncompressed to keep bytes identical across zip and zlib releases.
const stage = mkdtempSync(join(tmpdir(), "citation-graph-"));
try {
	for (const file of files) {
		const source = join(root, file);
		if (!lstatSync(source).isFile()) throw Error("Expected regular file " + file);
		const target = join(stage, file);
		mkdirSync(dirname(target), { recursive: true });
		copyFileSync(source, target);
		chmodSync(target, 0o644);
		utimesSync(target, 946684800, 946684800);
	}
	execFileSync("zip", ["-0", "-X", "-q", filename, ...files], {
		cwd: stage, env: { PATH: process.env.PATH, TZ: "UTC" }
	});
	copyFileSync(join(stage, filename), xpi);
	copyFileSync(xpi, join(out, "citation-graph.xpi"));
}
finally {
	rmSync(stage, { recursive: true });
}
const digest = createHash("sha256").update(readFileSync(xpi)).digest("hex");
writeFileSync(join(out, "SHA256SUMS"), digest + "  " + filename + "\n");

const updates = {
	addons: {
		[id]: {
			updates: [{
				version,
				update_hash: "sha256:" + digest,
				update_link: `https://github.com/${repo}/releases/download/v${version}/citation-graph-${version}.xpi`,
				applications: {
					zotero: {
						strict_min_version: zotero.strict_min_version,
						strict_max_version: zotero.strict_max_version
					}
				}
			}]
		}
	}
};
writeFileSync(join(out, "updates.json"), JSON.stringify(updates, null, "\t") + "\n");
writeFileSync(join(root, "updates.json"), JSON.stringify(updates, null, "\t") + "\n");

console.log(`built ${xpi}`);
