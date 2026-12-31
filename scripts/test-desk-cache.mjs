#!/usr/bin/env node
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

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
loadScript(context, "src/desk.js");
const desk = context.CitationGraphDesk;
const image = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const pdf = await desk.pdf(1);
assert.equal(pdf.version, "1-AAAA0001-100-4");
context.Zotero.Items.get = () => ({ isRegularItem: () => true, getBestAttachment: async () => attachment });
assert.equal(await desk.pdfVersion(1), pdf.version, "regular papers use Zotero's preferred attachment");
context.Zotero.Items.get = () => attachment;
assert.equal(await desk.saveThumb(1, 1, image, pdf.version), true);
assert.ok(await desk.thumb(1, 1));
info = { lastModified: 200, size: 4 };
assert.equal(await desk.thumb(1, 1), null, "replaced PDF cannot reuse old thumbnail");
assert.equal(await desk.saveThumb(1, 1, image, pdf.version), false, "late render cannot cache an old page for a new PDF");
assert.equal(await desk.saveThumb(1, 1, image, "1-AAAA0001-200-4"), true);
assert.ok(await desk.thumb(1, 1));
assert.equal(await desk.thumb(1, 1, pdf.version), null, "never return the replacement page to an old request");
assert.equal(files.size, 2, "older cache files are not deleted");
console.log("ok - PDF replacement invalidates disk thumbnails");

// L12 / F05. Test both sides of the byte limits without loading a real PDF.
const version = "1-AAAA0001-200-4";
for (const length of [desk.MAX_THUMB - 1, desk.MAX_THUMB, desk.MAX_THUMB + 1]) {
	const data = new Uint8Array(length);
	data.set([0xff, 0xd8]);
	data.set([0xff, 0xd9], length - 2);
	assert.equal(await desk.saveThumb(1, 2, data, version), length <= desk.MAX_THUMB);
}
assert.equal(await desk.saveThumb(1, 0, image, version), false, "invalid page");
assert.equal(await desk.saveThumb(1, 2, [0xff, 0xd8, 0, 0], version), false, "incomplete JPEG");
files.set(desk.thumbFile(attachment, 1, version), new Uint8Array([0xff, 0xd8, 0, 0]));
assert.equal(await desk.thumb(1, 1), null, "truncated on disk");
let reads = 0;
IOUtils.read = async path => {
	assert.equal(path, "/paper.pdf");
	reads++;
	return { byteLength: info.size };
};
for (const size of [desk.MAX_PDF - 1, desk.MAX_PDF, desk.MAX_PDF + 1]) {
	info.size = size;
	const result = await desk.pdf(1);
	assert.equal(!!result, size <= desk.MAX_PDF);
	assert.equal(await desk.pdfVersion(1), result?.version ?? null);
}
assert.equal(reads, 2, "oversized PDF was rejected before reading");
info.size = 50;
IOUtils.read = async () => {
	info.lastModified++;
	return { byteLength: 50 };
};
await assert.rejects(desk.pdf(1), /changed while being read/);
attachment.getFilePathAsync = async () => null;
assert.equal(await desk.pdf(1), null, "missing linked PDF");
console.log("ok - PDF and JPEG bounds, missing file and concurrent replacement");

// pdf.js names the decoder, character map or font it needs. Only a plain file
// name in one of those three folders is read, and each file once.
{
	const requested = [];
	context.Zotero.HTTP = { async request(method, url, options) {
		requested.push(url);
		assert.deepEqual([method, options.responseType], ["GET", "arraybuffer"]);
		if (url.endsWith("/missing.wasm")) throw Error("Not found");
		return { response: new Uint8Array([7, 8]).buffer };
	} };
	assert.deepEqual([...await desk.pdfFile("wasmUrl", "jbig2.wasm")], [7, 8]);
	await desk.pdfFile("wasmUrl", "jbig2.wasm");
	await desk.pdfFile("cMapUrl", "Adobe-Japan1-UCS2.bcmap");
	await desk.pdfFile("standardFontDataUrl", "LiberationSans-Regular.ttf");
	assert.equal(await desk.pdfFile("wasmUrl", "missing.wasm"), null, "this Zotero has no such file");
	for (const [kind, name] of [["wasmUrl", "../build/pdf.mjs"], ["wasmUrl", "cmaps/78-H.bcmap"], ["wasmUrl", ".."],
		["wasmUrl", "a..wasm"], ["wasmUrl", ""], ["constructor", "jbig2.wasm"], ["iccUrl", "profile.icc"]]) {
		assert.equal(await desk.pdfFile(kind, name), null, kind + " " + name);
	}
	assert.deepEqual(requested, ["wasm/jbig2.wasm", "cmaps/Adobe-Japan1-UCS2.bcmap", "standard_fonts/LiberationSans-Regular.ttf", "wasm/missing.wasm"]
		.map(path => "resource://zotero/reader/pdf/web/" + path));
}
console.log("ok - pdf.js decoders, character maps and fonts by plain file name only");

// The same queue handles saves and a tab reopening with a save still in flight.
IOUtils.readUTF8 = async path => files.get(path);
IOUtils.writeUTF8 = async (path, json, { tmpPath }) => {
	assert.equal(tmpPath, path + ".tmp");
	files.set(path, json);
};
IOUtils.copy = async (from, to) => files.set(to, files.get(from));
const saved = text => JSON.stringify({ desk: { notes: [{ text }] } });
const session = desk.session("one");
assert.equal(await session.load(), null);
const file = desk.file("one");
const backup = file + ".bak";
await session.save(saved("first"));
const edits = [session.save(saved("second")), session.save(saved("third"))];
const reopened = desk.session("one");
assert.equal(await reopened.load(), saved("third"), "immediate reopen waits for last edit");
await Promise.all(edits);
assert.equal(files.get(backup), saved("second"));
assert.equal(files.get(file), saved("third"));
const writeUTF8 = IOUtils.writeUTF8;
IOUtils.writeUTF8 = async (path, ...args) => {
	if (path === file) throw new Error("disk full");
	await writeUTF8(path, ...args);
};
await assert.rejects(session.save(saved("fourth")), /disk full/);
assert.equal(files.get(file), saved("third"));
assert.equal(files.get(backup), saved("third"));
IOUtils.writeUTF8 = writeUTF8;
await session.save(saved("fourth"));
assert.equal(files.get(file), saved("fourth"), "retry after disk-full error");
await desk.flush();
assert.equal(desk._saves.size, 0);

// Empty, non-object and structurally invalid state must never replace a good Desk.
for (const json of [
	"", "false", "null", "[]", '{"desk":[]}', '{"desk":{"notes":[null]}}', '{"desk":{"cards":5}}',
	'{"graph":{"positions":null}}', '{"desk":{"cards":{"P":null}}}', '{"desk":{"own":{"frames":[null]}}}'
]) {
	await assert.rejects(session.save(json), json ? /invalid format/ : /Unexpected end of JSON/);
	assert.equal(files.get(file), saved("fourth"));
}
const unicode = desk.session("unicode");
await unicode.load();
for (const size of [desk.MAX_STATE - 1, desk.MAX_STATE, desk.MAX_STATE + 1]) {
	const text = saved("🧪" + "漢".repeat(size - saved("🧪").length));
	assert.equal(text.length, size);
	if (size <= desk.MAX_STATE) {
		await unicode.save(text);
		assert.equal(await desk.load("unicode"), text);
	}
	else await assert.rejects(unicode.save(text), /too large/);
}
assert.equal((await desk.load("unicode")).length, desk.MAX_STATE);
const read = IOUtils.readUTF8;
IOUtils.readUTF8 = async () => { throw new Error("access denied"); };
await assert.rejects(desk.load("one"), /access denied/);
IOUtils.readUTF8 = read;
assert.equal(files.get(file), saved("fourth"));
files.set(file, '{"unfinished":');
const recovered = desk.session("one");
assert.equal(await recovered.load(), saved("third"));
assert.match(recovered.warning, /recovered/);
await recovered.save(saved("working"));
assert.equal(files.get(backup), saved("third"), "broken state cannot displace good backup");
const damaged = [...files.keys()].find(path => path.includes(".damaged-"));
assert.equal(files.get(damaged), '{"unfinished":', "keep the damaged original");
files.delete(file);
assert.equal(await desk.load("one"), saved("third"), "recover missing primary from backup");
files.delete(backup);
files.set(file, "null");
await assert.rejects(desk.load("one"), /damaged/);
assert.equal(files.get(file), "null");

// A view saved by a later release is not damage. Keep it and its backup.
{
	const later = JSON.stringify({ desk: { canvas: { version: 2, cards: [], links: [], layers: [] } } });
	const newer = desk.file("newer");
	files.set(newer, later);
	files.set(newer + ".bak", saved("older"));
	const tab = desk.session("newer");
	await assert.rejects(tab.load(), /saved by a newer version/);
	await assert.rejects(tab.save(saved("replacement")), /not finished loading/);
	assert.equal(files.get(newer), later);
	assert.equal(files.get(newer + ".bak"), saved("older"));
	assert.ok(![...files.keys()].some(path => path.includes("newer.damaged-")));
}
console.log("ok - state size, recovery, failed write, malformed state, immediate reopen and ordered shutdown");

// Two tabs editing the same scope should each keep their own data.
const tabs = [desk.session("both"), desk.session("both"), desk.session("both")];
await Promise.all(tabs.map(tab => tab.load()));
await tabs[0].save(saved("common"));
await tabs[1].save(saved("common"));
await tabs[0].save(saved("window zero"));
await assert.rejects(tabs[1].save(saved("window one")), /Another window/);
await assert.rejects(tabs[2].save(saved("window two")), /Another window/);
assert.notEqual(tabs[1].conflict, tabs[2].conflict);
const original = tabs[1].conflict;
await assert.rejects(tabs[1].save(saved("newer edit")), /Another window/);
assert.equal(tabs[1].conflict, original, "one conflict copy per session");
assert.equal(files.get(tabs[1].conflict), saved("newer edit"));
assert.equal(files.get(tabs[2].conflict), saved("window two"));
assert.equal(await desk.load("both"), saved("window zero"));

// Selecting a paper or panning in a second window also saves. That must not
// send the first window's later edits to a conflict copy.
{
	const key = "looking", file = desk.file(key);
	const view = (text, selected, camera) => JSON.stringify({
		view: selected.length ? "graph" : "desk", selected, sidebar: { open: !selected.length },
		// In the library the lookup row changes height when a selection clears.
		libraryFrames: { force: [437, selected.length ? 782 : 763.2] },
		graph: { positions: { P: [1, 2] }, transform: camera, transforms: { pathways: camera } },
		timeline: { transform: camera }, desk: { notes: [{ text }], transform: camera }
	});
	const editing = desk.session(key), looking = desk.session(key);
	await editing.load();
	await editing.save(view("draft", [], null));
	await looking.load();
	await looking.save(view("draft", ["P"], [4, 5, 2]));
	// A tab can zoom its Timeline. The library version only scrolls and must
	// carry the new transform through its next save, even without an edit.
	const tab = files.get(file);
	assert.equal(editing.isUpToDate(tab), true, "no competing edit");
	assert.equal(editing.isUpToDate(tab, { keepTimelineCamera: true }), false, "refresh the panel from the tab's camera");
	const frameOnly = JSON.parse(tab);
	frameOnly.timeline.transform = null;
	assert.equal(editing.isUpToDate(JSON.stringify(frameOnly), { keepTimelineCamera: true }), true, "ignore a resize");
	await editing.save(view("edited", [], null));
	assert.equal(editing.conflict, null);
	assert.equal(files.get(file), view("edited", [], null), "keep saving after the other window only looked");
	assert.equal(files.get(file + ".bak"), view("draft", ["P"], [4, 5, 2]), "the other window's save is the previous revision");
	await looking.save(view("draft", ["P"], [4, 5, 2]));
	assert.equal(files.get(file), view("edited", [], null), "an unchanged window has nothing to save");

	// The second window now shows an older draft. Saving it would undo the edit.
	await assert.rejects(looking.save(view("draft", ["Q"], null)), /Another window/);
	assert.equal(files.get(file), view("edited", [], null));
	assert.equal(files.get(looking.conflict), view("draft", ["Q"], null));
	await editing.save(view("final", [], [1, 1, 1]));
	assert.equal(files.get(file), view("final", [], [1, 1, 1]));
}
console.log("ok - concurrent windows preserve the original and separate conflicting edits");

// Exercise the page-side cache independently of the cache files and pdf.js.
let stamp = "file-1";
const revoked = new Set();
let urls = 0;
const displayed = [];
const preview = vm.createContext({
	window: {}, Blob,
	document: {
		querySelectorAll: () => displayed,
		// A canvas that records what was copied into it and how it is labelled.
		createElement: () => {
			const canvas = {
				getContext: () => ({ drawImage(source) { canvas.copied = source; } }),
				setAttribute(name, value) { canvas.label = value; }
			};
			return canvas;
		}
	},
	URL: {
		createObjectURL: () => "blob:" + ++urls,
		revokeObjectURL: url => revoked.add(url)
	}
});
loadScript(preview, "content/deskPages.js");
loadScript(preview, "content/canvaspdf.js");
const paper = { id: "1", pdf: { key: "PDF" }, key: "P", label: "Example", title: "<Example>" };
const host = { pdfVersion: async () => stamp, thumb: async () => image };
const pages = new preview.window.CGDeskPages(host);
const current = () => true;
const loadPage = async (page, valid = current) => pages.thumbnail(paper.id, page, await pages.version(paper.id), valid);
const first = await loadPage(1);
assert.equal(first.url, "blob:1");
assert.equal(await loadPage(1), first, "reuse the current page until the file changes");
stamp = "file-2";
const second = await loadPage(1);
assert.equal(second.url, "blob:2", "refreshing the same item replaces the in-memory image");

function deferred() {
	let resolve;
	const promise = new Promise(done => { resolve = done; });
	return { promise, resolve };
}

const slow = deferred(), started = deferred();
host.thumb = async (id, page) => {
	if (page !== 2) return image;
	started.resolve();
	return slow.promise;
};
let selectedPage = 2;
const oldPage = loadPage(2, () => selectedPage === 2);
await started.promise;
selectedPage = 3;
assert.equal((await loadPage(3)).page, 3);
slow.resolve(image);
assert.equal(await oldPage, null, "skip the previous page when its read finishes late");
assert.equal(urls, 3, "a stale thumbnail must not allocate a URL");
pages.forgetThumbnail(second);
assert.ok(revoked.has(second.url), "discard an undecodable thumbnail");
assert.notEqual((await loadPage(1)).url, second.url, "a retry gets a fresh URL");

stamp = null;
await assert.rejects(loadPage(1), /unavailable/);
let disposed = false;
stamp = "locked";
host.thumb = async () => null;
host.pdf = async () => ({ version: stamp, bytes: image });
pages.engine = async () => ({
	getDocument: () => ({
		promise: Promise.reject(new Error("Password required")),
		destroy: () => { disposed = true; }
	})
});
await assert.rejects(loadPage(1), /Password required/);
assert.equal(disposed, true, "clean up a failed password prompt");
assert.equal(pages.opening.size, 0);
host.thumb = async () => image;

displayed.push({ src: "blob:1" });
for (let i = 1; i <= 105; i++) await pages.thumbnail(paper.id, i, "many", () => true);
pages.prune();
assert.equal(pages.urls.size, 100);
assert.ok(!revoked.has("blob:1"), "keep the image currently displayed");
assert.ok(revoked.has("blob:3"), "drop old, unused images");
const canvas = await pages.render({
	numPages: 2,
	getPage: async () => ({
		getViewport: ({ scale }) => ({ width: scale, height: 100000 * scale }),
		render: () => ({ promise: Promise.resolve() })
	})
}, 1, 1800);
assert.equal(canvas.height, 4096, "a tall scan cannot exhaust canvas memory");
assert.equal(canvas.width, 1);

// Reading on must not hold the decoded images of every page turned.
{
	const released = [];
	const sheets = new Map();
	const book = {
		numPages: 3,
		async getPage(number) {
			if (!sheets.has(number)) {
				sheets.set(number, {
					getViewport: ({ scale }) => ({ width: 600 * scale, height: 800 * scale }),
					render: () => ({ promise: Promise.resolve() }),
					cleanup: number < 3 ? () => released.push(number) : undefined
				});
			}
			return sheets.get(number);
		}
	};
	await pages.render(book, 1, 512);
	await pages.render(book, 1, 1024);
	assert.deepEqual(released, [], "a sharper redraw reuses the page");
	await pages.render(book, 2, 512);
	assert.deepEqual(released, [1], "release the page a reader turned away from");
	await pages.render(book, 3, 512);
	await pages.render(book, 2, 512);
	assert.deepEqual(released, [1, 2], "an older pdf.js without the call still turns pages");
}

const closed = [];
host.pdf = async id => ({ version: id, bytes: id });
pages.engine = async () => ({
	getDocument: ({ data }) => ({ promise: Promise.resolve({ destroy: () => closed.push(data) }) })
});
const finish = deferred();
const longJob = pages.schedule(() => pages.withDocument("A", "A", () => finish.promise), () => true);
for (const id of ["B", "C", "D", "E"]) {
	await pages.schedule(() => pages.withDocument(id, id, () => 1), () => true);
}
assert.equal(pages.docs.size, 3);
assert.deepEqual(closed, ["B", "C"], "eviction skips an in-use document");
finish.resolve(1);
await longJob;

const pending = deferred();
const inFlight = [1, 2].map(() => pages.schedule(() => pending.promise, () => true));
const queued = pages.schedule(async () => assert.fail("stale render started"), () => true);
assert.equal(pages.running, 2);
pages.destroy();
assert.equal(await queued, null);
assert.equal(pages.docs.size, 0);
assert.equal(closed.length, 5);
assert.equal(revoked.size, urls);
pending.resolve();
await Promise.all(inFlight);
console.log("ok - Desk PDF refresh, race, fallback, scan size, queue, LRU and teardown");

// A page turn can finish before the selected card's sharper bitmap. A pin
// is a fixed reference, so it must never silently show a different page.
{
	const queue = new preview.window.CGDeskPages({ pdfVersion: async () => version });
	let destroyed = false;
	queue.docs.set(version, { numPages: 2, destroy() { destroyed = true; } });
	const painted = [];
	const body = {
		isConnected: true, getBoundingClientRect: () => ({ width: 900 }),
		replaceChildren(bitmap) { painted.push(bitmap.label); }
	};
	preview.window.devicePixelRatio = 2;
	const board = {
		desk: { pages: queue }, app: { byKey: new Map([[paper.key, paper]]) },
		selection: 1, revision: 1, saves: 0, save() { this.saves++; }
	};
	const card = { id: 1, kind: "paper", key: paper.key, attachment: paper.pdf.key, page: 1 };
	const reader = Object.assign(Object.create(preview.window.CGCanvasPDF.prototype), {
		board, card, body, paper, request: 0, live: true
	});

	// Hold page one until the second slot has displayed page two.
	const firstStarted = deferred(), releaseFirst = deferred();
	queue.render = async (document, page, width) => {
		assert.equal(width, 1792, "cap the bitmap even on a large high-DPI screen");
		if (page === 1) {
			firstStarted.resolve();
			await releaseFirst.promise;
		}
		return { setAttribute(name, value) { this.label = value; } };
	};
	const previous = reader.render(true);
	await firstStarted.promise;
	card.page = 2;
	await reader.render();
	assert.ok(reader.ready);
	assert.deepEqual(painted, ["Example, page 2 of 2"]);
	releaseFirst.resolve();
	await previous;
	assert.equal(painted.length, 1, "discard the superseded canvas");
	assert.equal(queue.running, 0);
	assert.equal(queue.inUse.size, 0);

	// A replacement PDF may have fewer pages than the saved position.
	card.page = 9;
	reader.live = false;
	await reader.render();
	assert.match(body.textContent, /Page unavailable.*<Example>/);
	assert.equal(card.page, 9);
	assert.equal(painted.length, 1);
	reader.live = true;
	await reader.render();
	assert.equal(card.page, 2);
	assert.equal(board.saves, 1, "remember the corrected position only on the live paper");
	assert.equal(painted.length, 2);
	await reader.refreshSource();
	assert.equal(painted.length, 2, "metadata refresh keeps the current bitmap");
	queue.host.pdfVersion = async () => "replacement";
	queue.docs.set("replacement", { numPages: 2, destroy() {} });
	await reader.refreshSource();
	assert.equal(painted.length, 3, "repaint a linked PDF replaced on disk");
	assert.equal(reader.sourceVersion, "replacement");
	queue.destroy();
	assert.equal(destroyed, true);
	assert.equal(revoked.size, urls);
}
console.log("ok - late PDF renders, pinned pages and shorter replacement documents");

// One worker serves every PDF of a Desk and stops after the last PDF has closed.
{
	const events = [];
	class PDFWorker {
		promise = Promise.resolve();
		constructor() { events.push("start"); }
		destroy() { events.push("stop"); }
	}
	const leave = deferred();
	const queue = new preview.window.CGDeskPages({ pdf: async id => ({ version: id, bytes: id }) });
	queue.engine = async () => ({
		PDFWorker,
		getDocument({ data, worker }) {
			assert.ok(worker instanceof PDFWorker, "every PDF opens in the shared worker");
			const destroy = async () => {
				await leave.promise;
				events.push("closed " + data);
			};
			return { promise: Promise.resolve({ destroy }) };
		}
	});
	for (const id of ["A", "B"]) await queue.withDocument(id, id, () => 1);
	assert.deepEqual(events, ["start"]);
	queue.destroy();
	await new Promise(resolve => setImmediate(resolve));
	assert.deepEqual(events, ["start"], "the worker outlives the PDFs that are still closing");
	leave.resolve();
	await new Promise(resolve => setImmediate(resolve));
	assert.deepEqual(events, ["start", "closed A", "closed B", "stop"]);

	// A worker that cannot start falls back to one worker per PDF.
	const workers = [];
	const fallback = new preview.window.CGDeskPages({ pdf: async id => ({ version: id, bytes: id }) });
	fallback.engine = async () => ({
		PDFWorker: class { promise = Promise.reject(new Error("blocked")); },
		getDocument({ worker }) {
			workers.push(!!worker);
			return { promise: Promise.resolve({ destroy() {} }) };
		}
	});
	for (const id of ["A", "B"]) await fallback.withDocument(id, id, () => 1);
	assert.deepEqual(workers, [true, false]);
	fallback.destroy();
}

// Small drawn pages are kept per file version within a fixed number of pixels.
{
	const queue = new preview.window.CGDeskPages({});
	const sheet = (width, height) => ({ width, height });
	const first = sheet(512, 724);
	queue.keepPicture("file-1", 1, 512, first, 12);
	const copy = queue.picture("file-1", 1, 512);
	assert.equal(copy.count, 12);
	assert.equal(copy.canvas.copied, first, "each card gets its own copy");
	assert.deepEqual([copy.canvas.width, copy.canvas.height], [512, 724]);
	assert.equal(queue.picture("file-2", 1, 512), null, "a replaced file starts without drawn pages");
	assert.equal(queue.picture("file-1", 2, 512), null);
	assert.equal(queue.picture("file-1", 1, 768), null);
	queue.keepPicture("file-1", 1, 1792, sheet(1792, 2534), 12);
	assert.equal(queue.picture("file-1", 1, 1792), null, "a page at reading size is not kept");
	for (let page = 2; page <= 40; page++) {
		queue.keepPicture("file-1", page, 512, sheet(512, 724), 12);
		queue.picture("file-1", 1, 512);
	}
	const pixels = [...queue.pictures.values()].reduce((sum, { canvas }) => sum + canvas.width * canvas.height, 0);
	assert.ok(pixels <= 8e6 && queue.pictures.size > 10, `${queue.pictures.size} pages, ${pixels} pixels`);
	assert.ok(queue.picture("file-1", 1, 512), "a page still in use outlives older ones");
	assert.equal(queue.picture("file-1", 2, 512), null);
	assert.ok(queue.picture("file-1", 40, 512));
	queue.destroy();
	assert.equal(queue.pictures.size, 0);
}

// A card that returns to a page drawn before needs neither the file nor the worker.
{
	let file = "file-1", drawn = 0;
	const queue = new preview.window.CGDeskPages({
		pdfVersion: async () => file,
		pdf: async () => assert.fail("read the PDF again")
	});
	queue.docs.set(file, { numPages: 3, destroy() {} });
	queue.render = async (document, page, width) => {
		drawn++;
		return { width, height: 724, setAttribute(name, value) { this.label = value; } };
	};
	const painted = [];
	const body = {
		isConnected: true, getBoundingClientRect: () => ({ width: 200 }),
		replaceChildren(canvas) { painted.push(canvas); }
	};
	const board = { desk: { pages: queue }, app: { byKey: new Map([[paper.key, paper]]) }, selection: null, revision: 1, save() {} };
	const card = { id: 1, kind: "paper", key: paper.key, attachment: paper.pdf.key, page: 1 };
	const reader = Object.assign(Object.create(preview.window.CGCanvasPDF.prototype), {
		board, card, body, paper, request: 0, live: true
	});
	const show = async page => {
		card.page = page;
		await reader.render();
		return painted.at(-1);
	};
	const original = await show(1);
	await show(2);
	queue.docs.clear();
	const again = await show(1);
	assert.equal(drawn, 2);
	assert.equal(again.copied, original);
	assert.equal(again.label, "Example, page 1 of 3");
	assert.equal(reader.count, 3);
	assert.ok(reader.ready);

	// The same page of a replaced file is drawn from the new file.
	file = "file-2";
	queue.docs.set(file, { numPages: 1, destroy() {} });
	const replaced = await show(1);
	assert.equal(drawn, 3);
	assert.equal(replaced.label, "Example, page 1 of 1");
	queue.destroy();
}
console.log("ok - one shared PDF worker and a bounded store of drawn pages");

// pdf.js cannot fetch its decoders from the page. Each request goes to the host,
// and a file this Zotero lacks is an error pdf.js already expects.
{
	const asked = [];
	const queue = new preview.window.CGDeskPages({
		pdf: async id => ({ version: id, bytes: id }),
		pdfFile: async (kind, name) => {
			asked.push([kind, name]);
			return name === "jbig2.wasm" ? "decoder" : null;
		}
	});
	let files;
	queue.engine = async () => ({ getDocument({ BinaryDataFactory }) {
		files = new BinaryDataFactory({ wasmUrl: null });
		return { promise: Promise.resolve({ destroy: async () => {} }) };
	} });
	await queue.withDocument("A", "A", () => 1);
	assert.equal(await files.fetch({ kind: "wasmUrl", filename: "jbig2.wasm" }), "decoder");
	await assert.rejects(files.fetch({ kind: "cMapUrl", filename: "Unknown.bcmap" }), /Zotero has no Unknown\.bcmap/);
	assert.deepEqual(asked, [["wasmUrl", "jbig2.wasm"], ["cMapUrl", "Unknown.bcmap"]]);
	queue.destroy();
}
console.log("ok - scanned pages get their decoder through the host");

{
	const tab = desk.session("failed-close");
	await tab.load();
	await tab.save(saved("yesterday"));
	IOUtils.writeUTF8 = async () => { throw Error("disk full"); };
	const failed = assert.rejects(tab.save(saved("today"), true), /disk full/);
	const restored = desk.session("failed-close");
	assert.equal(await restored.load(), saved("today"));
	await failed;
	assert.ok(restored.recovery);
	assert.equal(files.get(desk.file("failed-close")), saved("yesterday"));
	IOUtils.writeUTF8 = writeUTF8;
	await restored.save(saved("today"));
	assert.equal(desk._recoveries.size, 0);
	assert.equal(files.get(desk.file("failed-close")), saved("today"));
	assert.equal(files.get(desk.file("failed-close") + ".bak"), saved("yesterday"));
}
console.log("ok - disk-full close keeps an immediately retryable session");

// F05/L13. Both windows close while storage is full and cannot save an external copy.
{
	const key = "two-failed-closes", file = desk.file(key);
	const a = desk.session(key), b = desk.session(key);
	await a.load();
	await a.save(saved("yesterday"));
	await b.load();
	const drafts = [saved("first window"), saved("second window")];
	IOUtils.writeUTF8 = async () => { throw Error("disk full"); };
	await assert.rejects(a.save(drafts[0], true), /disk full/);
	await assert.rejects(b.save(drafts[1], true), /disk full/);
	assert.equal(files.get(file), saved("yesterday"));
	const reopened = desk.session(key);
	const draft = await reopened.load();
	assert.ok(drafts.includes(draft));
	await assert.rejects(reopened.save(draft), /disk full/);
	IOUtils.writeUTF8 = writeUTF8;
	await reopened.save(draft);
	assert.equal(files.get(file), draft);
	const copies = [...files.keys()].filter(path => path.startsWith(file.slice(0, -5) + ".conflict-"));
	assert.equal(copies.length, 1, "preserve the other window's failed close separately");
	assert.deepEqual([draft, files.get(copies[0])].sort(), drafts);
	assert.equal(files.get(file + ".bak"), saved("yesterday"));
	assert.equal(desk._recoveries.size, 0);
}
console.log("ok - a successful retry recovers both drafts after two windows close on a full disk");

{
	const a = desk.session("retry-conflict"), b = desk.session("retry-conflict");
	await Promise.all([a.load(), b.load()]);
	IOUtils.writeUTF8 = async () => { throw Error("disk full"); };
	await assert.rejects(a.save(saved("failed"), true), /disk full/);
	IOUtils.writeUTF8 = writeUTF8;
	await b.save(saved("other window"));
	const retry = desk.session("retry-conflict");
	assert.equal(await retry.load(), saved("failed"));
	await assert.rejects(retry.save(saved("edited")), /Another window/);
	assert.equal(files.get(retry.conflict), saved("edited"));
	assert.equal(await desk.load("retry-conflict"), saved("other window"));
	assert.equal(desk._recoveries.size, 0);
}

// A missing attachment on upgrade is different from a replacement document.
{
	class ImportedReader extends preview.window.CGCanvasPDF {
		controls() {}
		render() {}
	}
	const el = { querySelector() {}, classList: { add() {} } };
	const board = { saveSoon() {} };
	const imported = { kind: "paper", page: 5 };
	new ImportedReader(board, imported, el, paper);
	assert.equal(imported.attachment, paper.pdf.key);
	assert.equal(imported.page, 5);
	imported.attachment = "PREVIOUS";
	new ImportedReader(board, imported, el, paper);
	assert.equal(imported.page, 1);
}
