#!/usr/bin/env node
/* Retake the pictures of docs/ and the README from the sample library.
 *
 *   node scripts/capture-docs.mjs [Zotero executable]
 *
 * Runs dev/scenarios/docs-media.js once in the light and once in the dark theme, each in a
 * disposable profile, then writes every screenshot to docs/ under its documented name and
 * assembles the recordings as animated WebP loops with img2webp (from the webp package).
 * A third run records the zoom through 3,000 papers with dev/scenarios/landmark-tour.js.
 * Stops with a message if a picture is missing or over its budget.
 *
 *   node scripts/capture-docs.mjs --light <folder> --dark <folder> [--tour <folder>]
 *
 * files the pictures of earlier runs again without starting Zotero. A folder is the
 * `data/citation-graph/dev` folder that a run prints.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateSync, inflateSync } from "node:zlib";
import { root } from "./package-files.mjs";

const docs = join(root, "docs");
const themes = ["light", "dark"];
const STILL_LIMIT = 400 * 1024, LOOP_LIMIT = 2 * 1024 * 1024;

// Every screenshot of the scenario and where it goes. The light picture is
// docs/screenshot-<name>.png and the dark one docs/screenshot-<name>-dark.png, unless
// `only` names the one theme that the documentation shows or `dark` names another file.
const stills = [
	{ name: "library-graph" },
	// The dark picture is the one at the top of the README. Its name predates this script.
	{ name: "library-graph-below", dark: "citation-graph.png" },
	{ name: "timeline" },
	{ name: "timeline-below" },
	{ name: "canvas" },
	{ name: "canvas-below" },
	{ name: "canvases" },
	{ name: "library" },
	{ name: "library-narrow", only: "light" },
	{ name: "pdf-notice" },
	{ name: "paper-preview" },
	{ name: "collection-preview" },
	{ name: "canvas-tab" },
	{ name: "tabs" },
	{ name: "graph" },
	{ name: "neighborhoods" },
	{ name: "wheel" },
	{ name: "pathways" },
	{ name: "timeline-selected" },
	{ name: "annotations" },
	{ name: "reader", only: "light" },
	{ name: "reader-narrow", only: "light" },
	{ name: "reader-stacked", only: "light" }
];
// The recordings, from the dark run as the pictures of the README. `preview` is the frame
// that the documentation shows as a still with a link to the loop. The zoom is a camera
// movement of many small frames. The README plays it in place, under its earlier name.
const loops = [
	{ name: "follow", file: "demo-follow", preview: 2 },
	{ name: "layouts", file: "demo-layouts", preview: 5 },
	{ name: "canvas", file: "demo-canvas", preview: 7 },
	{ name: "zoom", file: "constellation", lossy: true }
];
const LOOP_THEME = "dark";
// The zoom through 3,000 papers. Its scenario saves sixty frames for each second in a
// larger window. Every sixth frame at this width keeps the loop within its budget.
const tour = { scenario: "landmark-tour", file: "landmarks.webp", width: 840, interval: 100, quality: 40 };

function fail(message) {
	console.error(message);
	process.exit(1);
}

// ------------------------------------------------------------------ the runs
function options() {
	const args = process.argv.slice(2), folders = {};
	let zotero = process.env.ZOTERO || "/Applications/Zotero.app/Contents/MacOS/zotero";
	for (let i = 0; i < args.length; i++) {
		const name = args[i].startsWith("--") && args[i].slice(2);
		if ([...themes, "tour"].includes(name) && args[i + 1]) folders[name] = args[++i];
		else if (!name && i === 0) zotero = args[i];
		else fail("Usage: node scripts/capture-docs.mjs [Zotero executable] or --light <folder> --dark <folder> [--tour <folder>]");
	}
	const given = Object.keys(folders).length;
	if (given && !themes.every(theme => folders[theme])) fail("Give the folders of both runs: --light <folder> --dark <folder>");
	return { zotero, folders: given ? folders : null };
}

function run(zotero, theme, scenario = "docs-media", env = {}) {
	console.log(scenario === "docs-media" ? `Taking the ${theme} pictures…` : `Recording ${scenario}…`);
	const result = spawnSync(process.execPath, [join(root, "scripts/zotero-test.mjs"), zotero, scenario], {
		cwd: root, env: { ...process.env, ...env, CG_TEST_THEME: theme }, encoding: "utf8", maxBuffer: 64 * 1024 * 1024
	});
	const output = (result.stdout || "") + (result.stderr || "");
	const folder = output.match(/screenshots in (.+)/)?.[1]?.trim();
	if (result.status !== 0 || !folder) {
		fail(`The ${theme} run of ${scenario} failed.\n${output.trim().split("\n").slice(-12).join("\n")}`);
	}
	return join(folder, "data", "citation-graph", "dev");
}

function listed(folder, theme) {
	const file = join(folder, "media.json");
	if (!existsSync(file)) fail(`No list of pictures in ${folder}. The scenario did not finish.`);
	const media = JSON.parse(readFileSync(file, "utf8"));
	if (media.theme !== theme) fail(`${folder} holds ${media.theme} pictures, expected ${theme}.`);
	return media;
}

// ------------------------------------------------------------------ smaller PNG files
// A screenshot has few colours: flat panes, text and its edges. With a palette of 256
// colours and no dithering it looks the same and takes a third of the space.
function decode(file) {
	const png = readFileSync(file);
	if (png.readUInt32BE(0) !== 0x89504e47) throw Error("not a PNG");
	let width = 0, height = 0, type = 0, depth = 0, interlace = 0;
	const data = [];
	for (let at = 8; at < png.length;) {
		const length = png.readUInt32BE(at), name = png.toString("latin1", at + 4, at + 8);
		const body = png.subarray(at + 8, at + 8 + length);
		if (name === "IHDR") {
			[width, height, depth, type, interlace] = [body.readUInt32BE(0), body.readUInt32BE(4), body[8], body[9], body[12]];
		}
		else if (name === "IDAT") data.push(body);
		at += 12 + length;
	}
	const channels = { 2: 3, 6: 4 }[type];
	if (depth !== 8 || !channels || interlace) throw Error("expected an 8-bit RGB or RGBA picture");
	const raw = inflateSync(Buffer.concat(data)), stride = width * channels;
	const pixels = Buffer.alloc(width * height * 3), line = Buffer.alloc(stride), above = Buffer.alloc(stride);
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)], start = y * (stride + 1) + 1;
		for (let x = 0; x < stride; x++) {
			const left = x >= channels ? line[x - channels] : 0, up = above[x], corner = x >= channels ? above[x - channels] : 0;
			let predicted = 0;
			if (filter === 1) predicted = left;
			else if (filter === 2) predicted = up;
			else if (filter === 3) predicted = (left + up) >> 1;
			else if (filter === 4) {
				const p = left + up - corner, a = Math.abs(p - left), b = Math.abs(p - up), c = Math.abs(p - corner);
				predicted = a <= b && a <= c ? left : b <= c ? up : corner;
			}
			line[x] = (raw[start + x] + predicted) & 255;
		}
		for (let x = 0; x < width; x++) line.copy(pixels, (y * width + x) * 3, x * channels, x * channels + 3);
		line.copy(above);
	}
	return { width, height, pixels };
}

/** Up to 256 colours for these pixels: the frequent ones as they are, the rest by median cut. */
function palette(pixels) {
	const counts = new Map();
	for (let i = 0; i < pixels.length; i += 3) {
		const colour = (pixels[i] << 16) | (pixels[i + 1] << 8) | pixels[i + 2];
		counts.set(colour, (counts.get(colour) || 0) + 1);
	}
	const colours = [...counts].map(([colour, count]) => ({ rgb: [colour >> 16, (colour >> 8) & 255, colour & 255], colour, count }));
	if (colours.length <= 256) return { colours, entries: colours.map(entry => entry.rgb) };
	// Backgrounds, rules and text keep their exact colour.
	colours.sort((a, b) => b.count - a.count);
	const share = pixels.length / 3 * .0004;
	const kept = colours.filter((entry, index) => index < 96 && entry.count >= share);
	const boxes = [colours.slice(kept.length)];
	const range = box => [0, 1, 2].map((channel) => {
		let low = 255, high = 0;
		for (const { rgb } of box) {
			low = Math.min(low, rgb[channel]);
			high = Math.max(high, rgb[channel]);
		}
		return high - low;
	});
	while (boxes.length < 256 - kept.length) {
		// Split the box that spans the most, along its longest side, at the median pixel.
		let best = -1, widest = 0, side = 0;
		for (const [index, box] of boxes.entries()) {
			if (box.length < 2) continue;
			const spans = range(box), longest = Math.max(...spans);
			const weight = longest * Math.sqrt(box.reduce((sum, entry) => sum + entry.count, 0));
			if (weight > widest) [best, widest, side] = [index, weight, spans.indexOf(longest)];
		}
		if (best < 0) break;
		const box = boxes[best].sort((a, b) => a.rgb[side] - b.rgb[side]);
		const half = box.reduce((sum, entry) => sum + entry.count, 0) / 2;
		let cut = 0;
		for (let sum = 0; cut < box.length - 1 && sum < half; cut++) sum += box[cut].count;
		boxes.splice(best, 1, box.slice(0, Math.max(1, cut)), box.slice(Math.max(1, cut)));
	}
	const mean = (box) => {
		const total = box.reduce((sum, entry) => sum + entry.count, 0);
		return [0, 1, 2].map(channel => Math.round(box.reduce((sum, entry) => sum + entry.rgb[channel] * entry.count, 0) / total));
	};
	return { colours, entries: [...kept.map(entry => entry.rgb), ...boxes.filter(box => box.length).map(mean)] };
}

function indexed({ width, height, pixels }) {
	const { colours, entries } = palette(pixels);
	const nearest = new Map();
	for (const { rgb, colour } of colours) {
		let best = 0, distance = Infinity;
		for (const [index, entry] of entries.entries()) {
			const d = (rgb[0] - entry[0]) ** 2 + (rgb[1] - entry[1]) ** 2 + (rgb[2] - entry[2]) ** 2;
			if (d < distance) [best, distance] = [index, d];
		}
		nearest.set(colour, best);
	}
	const rows = Buffer.alloc(height * (width + 1));
	for (let y = 0, from = 0; y < height; y++) {
		for (let x = 0, to = y * (width + 1) + 1; x < width; x++, from += 3) {
			rows[to + x] = nearest.get((pixels[from] << 16) | (pixels[from + 1] << 8) | pixels[from + 2]);
		}
	}
	const chunk = (name, body) => {
		const out = Buffer.alloc(12 + body.length);
		out.writeUInt32BE(body.length, 0);
		out.write(name, 4, "latin1");
		body.copy(out, 8);
		out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
		return out;
	};
	const header = Buffer.alloc(13);
	header.writeUInt32BE(width, 0);
	header.writeUInt32BE(height, 4);
	header.set([8, 3, 0, 0, 0], 8);
	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", header),
		chunk("PLTE", Buffer.from(entries.flat())), chunk("IDAT", deflateSync(rows, { level: 9, memLevel: 9 })), chunk("IEND", Buffer.alloc(0))
	]);
}

/** Writes the picture with a palette, or as it is where that would not be smaller. */
function writePNG(source, target) {
	const original = readFileSync(source);
	let smaller = original;
	try {
		const packed = indexed(decode(source));
		if (packed.length < original.length) smaller = packed;
	}
	catch (error) {
		console.warn(`Kept ${source} as it is: ${error.message}`);
	}
	writeFileSync(target, smaller);
	return smaller.length;
}

/** The frames of the tour that are at least `interval` apart, each with how long it shows. */
function tourFrames(folder) {
	const times = JSON.parse(readFileSync(join(folder, "tour", "timestamps.json"), "utf8"));
	const report = JSON.parse(readFileSync(join(folder, "report.json"), "utf8"));
	const end = report.steps.at(-1)?.detail?.duration || times.at(-1) + 450;
	const kept = [0];
	for (const [index, time] of times.entries()) {
		if (time - times[kept.at(-1)] >= tour.interval - 1) kept.push(index);
	}
	return kept.map((index, at) => ({
		file: join(folder, "tour", String(index + 1).padStart(5, "0") + ".png"),
		ms: Math.round((at + 1 < kept.length ? times[kept[at + 1]] : end) - times[index])
	}));
}

// img2webp cannot change the size of a frame. cwebp can, and its lossless output loses nothing twice.
function writeTour(folder, target) {
	const frames = tourFrames(folder);
	const first = readFileSync(frames[0].file);
	const height = Math.round(first.readUInt32BE(20) * tour.width / first.readUInt32BE(16));
	const work = mkdtempSync(join(tmpdir(), "citation-graph-tour-"));
	try {
		const args = ["-loop", "0", "-min_size", "-lossy", "-q", String(tour.quality), "-m", "4"];
		for (const [index, frame] of frames.entries()) {
			const small = join(work, index + ".webp");
			const made = spawnSync("cwebp", ["-quiet", "-lossless", "-z", "0", "-resize", String(tour.width), String(height), frame.file, "-o", small]);
			if (made.status !== 0) fail(`cwebp could not read ${frame.file}.`);
			args.push("-d", String(frame.ms), small);
		}
		const made = spawnSync("img2webp", [...args, "-o", target], { encoding: "utf8" });
		if (made.status !== 0) fail(`img2webp could not write ${target}.\n${made.stderr || made.stdout}`);
	}
	finally {
		rmSync(work, { recursive: true, force: true });
	}
}

// ------------------------------------------------------------------ filing
const { zotero, folders: given } = options();
for (const tool of ["img2webp", "cwebp"]) {
	const found = spawnSync(tool, ["-version"], { encoding: "utf8" });
	if (found.error || found.status !== 0) fail(tool + " was not found. Install the webp tools, for example with `brew install webp`.");
}
const folders = given || {};
if (!given) {
	if (!existsSync(zotero)) fail(`No Zotero at ${zotero}. Pass its executable or set ZOTERO.`);
	for (const theme of themes) folders[theme] = run(zotero, theme);
	folders.tour = run(zotero, LOOP_THEME, tour.scenario, { CG_CAPTURE: "1" });
}
const media = Object.fromEntries(themes.map(theme => [theme, listed(folders[theme], theme)]));

// Check everything before the first file changes.
const jobs = [], missing = [];
for (const still of stills) {
	for (const theme of themes) {
		if (still.only && still.only !== theme) continue;
		const source = join(folders[theme], `still-${still.name}.png`);
		const target = theme === "dark" ? still.dark || `screenshot-${still.name}-dark.png` : `screenshot-${still.name}.png`;
		if (!existsSync(source)) missing.push(`${still.name} (${theme})`);
		jobs.push({ source, target, limit: STILL_LIMIT });
	}
}
const known = new Set(stills.map(still => still.name));
const extra = themes.flatMap(theme => media[theme].stills.filter(still => !known.has(still.name)).map(still => `${still.name} (${theme})`));
const recordings = loops.map((loop) => {
	const frames = media[LOOP_THEME].loops[loop.name] || [];
	if (!frames.length) missing.push(`frames of ${loop.name}`);
	for (const frame of frames) {
		if (!existsSync(join(folders[LOOP_THEME], frame.file))) missing.push(frame.file);
	}
	return { ...loop, frames };
});
if (folders.tour && !existsSync(join(folders.tour, "tour", "timestamps.json"))) missing.push("frames of " + tour.scenario);
if (missing.length) fail("Missing pictures: " + missing.join(", ") + ". Nothing was written.");
if (extra.length) fail("The scenario took pictures that this script does not file: " + extra.join(", ") + ". Nothing was written.");

const written = [], over = [];
const record = (file, size, limit) => {
	written.push([file, size]);
	if (size > limit) over.push(`${file} is ${Math.round(size / 1024)} KB, over its budget of ${Math.round(limit / 1024)} KB`);
};
for (const { source, target, limit } of jobs) record(target, writePNG(source, join(docs, target)), limit);
for (const { file, preview, lossy, frames } of recordings) {
	const target = file + ".webp";
	// Lossless frames keep the text of the interface sharp, and a frame stores only what
	// changed. A camera movement changes everything in every frame and is stored lossy.
	const args = ["-loop", "0", "-min_size", ...(lossy ? ["-lossy", "-q", "72", "-m", "6"] : ["-lossless"])];
	for (const frame of frames) args.push("-d", String(frame.ms), join(folders[LOOP_THEME], frame.file));
	const made = spawnSync("img2webp", [...args, "-o", join(docs, target)], { encoding: "utf8" });
	if (made.status !== 0) fail(`img2webp could not write ${target}.\n${made.stderr || made.stdout}`);
	record(target, statSync(join(docs, target)).size, LOOP_LIMIT);
	if (!preview) continue;
	const still = frames[Math.min(frames.length, preview) - 1];
	record(file + ".png", writePNG(join(folders[LOOP_THEME], still.file), join(docs, file + ".png")), STILL_LIMIT);
}
if (folders.tour) {
	writeTour(folders.tour, join(docs, tour.file));
	record(tour.file, statSync(join(docs, tour.file)).size, LOOP_LIMIT);
}
else console.log(`Left docs/${tour.file} as it is. Pass --tour <folder> to file it too.`);

for (const [file, size] of written) console.log(`${String(Math.round(size / 1024)).padStart(5)} KB  docs/${file}`);
const total = written.reduce((sum, [, size]) => sum + size, 0);
console.log(`Wrote ${written.length} files, ${(total / 1024 / 1024).toFixed(1)} MB, from ${Object.values(folders).join(", ")}`);
if (over.length) fail(over.join("\n"));
