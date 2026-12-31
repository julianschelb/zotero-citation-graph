// Exercise file versions, transactions and cancellation with a controlled
// worker. The worker reports scripted results, never a second matcher.
import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";

function setup() {
	const files = new Map(), papers = [], attachments = new Map(), calls = [], writes = [], errors = [];
	const records = libraryID => "/data/citation-graph/pdf-citations/" + libraryID + "/findings.json";
	const io = {
		async exists(path) { return files.has(path); },
		async stat(path) { return { lastModified: files.get(path)?.modified || 0 }; },
		async readUTF8(path) {
			if (!files.has(path)) throw Error("missing");
			return files.get(path).text;
		},
		async writeJSON(path, data, { tmpPath }) {
			assert.equal(tmpPath, path + ".tmp");
			writes.push(path);
			files.set(path, { text: JSON.stringify(data) });
		},
		async writeUTF8(path, text) { files.set(path, { text }); },
		async makeDirectory() {},
		async getChildren(folder) { return [...files.keys()].filter(path => path.startsWith(folder + "/")); },
		async remove(path, options) {
			if (options.recursive) for (const child of await this.getChildren(path)) files.delete(child);
			files.delete(path);
		}
	};
	const controls = { extract: () => {}, match: () => {} };
	const Zotero = {
		DataDirectory: { dir: "/data" },
		logError: error => errors.push(error),
		Items: {
			get: id => attachments.get(id),
			getAll: async id => papers.filter(paper => paper.libraryID === id),
			getIDFromLibraryAndKey: (id, key) => papers.find(paper => paper.libraryID === id && paper.key === key)?.id
		},
		FullText: {
			getPages: async id => attachments.get(id).pages,
			getItemCacheFile: file => ({ path: file.cache })
		},
		PDFWorker: {
			async getFullText(id, maxPages) {
				assert.equal(maxPages, null);
				controls.extract(id);
				return { text: attachments.get(id).text, totalPages: 12, extractedPages: 12 };
			}
		}
	};
	class ChromeWorker {
		targets = [];
		terminate() {}
		postMessage({ targets, text, through, ownKey }) {
			if (targets) {
				this.targets.push(...targets);
				this.onmessage({ data: {} });
				return;
			}
			const searched = this.targets.filter(target => target.key !== ownKey && target.revision > through);
			calls.push({ text, searched: searched.map(target => target.key) });
			controls.match(text);
			const found = searched.filter(target => target.title === "Cited").map(target => ({
				key: target.key, grade: "certain", snippet: text, how: "doi"
			}));
			this.onmessage({ data: { found, searched: searched.length } });
		}
	}
	const scope = vm.createContext({
		Zotero, IOUtils: io, ChromeWorker,
		PathUtils: { join: (...parts) => parts.join("/"), filename: path => path.split("/").at(-1) },
		CitationGraphResolver: { yieldClock: () => async () => {}, meta: paper => paper },
		CitationGraphDeskFiles: { pdfInfo: async file => ({
			version: [file.libraryID, file.key, file.modified, file.text.length].join("-"), modified: file.modified
		}) }
	});
	for (const script of ["pdfRecords", "pdfText", "pdfReading"]) loadScript(scope, "src/" + script + ".js");
	const reader = scope.CitationGraphPDFs;
	function paper(key, title, libraryID = 1) {
		const item = {
			key, title, id: papers.length + 1, libraryID, attachments: [], isRegularItem: () => true,
			getAttachments() { return this.attachments; }, getCreators: () => []
		};
		papers.push(item);
		return item;
	}
	function attach(parent, text) {
		const id = 100 + attachments.size;
		const file = {
			id, key: "PDF" + id, libraryID: parent.libraryID, text, cache: "/index/" + id,
			modified: 1, isPDFAttachment: () => true
		};
		attachments.set(id, file);
		parent.attachments.push(id);
		return file;
	}
	const source = paper("S", "Source"), target = paper("T", "Cited");
	const first = attach(source, "first");
	const hits = async (item = source) => (await reader.findings(item.libraryID)).get(item.id)?.findings;
	return { source, target, first, reader, attach, paper, files, records, hits, errors, writes, calls, controls, io };
}

test("A hot read neither rescans nor rewrites. A new or edited target is searched alone", async () => {
	const { source, target, paper, reader, hits, calls, writes } = setup();
	assert.equal((await reader.read([source])).links, 1);
	const hot = await reader.read([source]);
	assert.deepEqual([hot.cached, hot.scanned, hot.searched, hot.stopped, writes.length], [1, 0, 0, false, 1]);
	const next = paper("N", "Cited");
	const incremental = await reader.read([source]);
	assert.deepEqual([incremental.links, incremental.searched, incremental.extracted], [2, 1, 0]);
	assert.equal(calls.at(-1).searched.join(), "N");
	target.title = "Corrected";
	await reader.read([next]);
	assert.equal((await hits()).length, 1);
	await reader.read([source]);
	assert.equal(calls.at(-1).searched.join(), "T");
	next.deleted = true;
	const deleted = await reader.read([source]);
	assert.deepEqual([deleted.cached, deleted.searched, deleted.links], [1, 0, 0]);
	reader.snapshots.clear();
	assert.equal((await hits()).length, 0);
	next.deleted = false;
	assert.equal((await reader.read([source])).links, 1);
});

test("Stop between attachments retains the first result and reports progress only for whole papers", async () => {
	const { reader, source, attach, controls, hits } = setup();
	attach(source, "second");
	let stop = false, updates = 0;
	controls.match = () => { stop = true; };
	const partial = await reader.read([source], { stopped: () => stop, progress: () => updates++ });
	assert.deepEqual([partial.stopped, partial.read, updates], [true, 1, 0]);
	assert.equal((await hits())[0].snippet, "first");
	const resumed = await reader.read([source]);
	assert.deepEqual([resumed.stopped, resumed.cached, resumed.scanned, resumed.links], [false, 1, 1, 1]);
});

test("A replaced file supersedes its index and old fallback. A forced rebuild skips saved text", async () => {
	const { reader, source, first, files, hits } = setup();
	first.pages = { indexedPages: 100, total: 408 };
	files.set(first.cache, { text: "partial", modified: 1 });
	assert.equal((await reader.read([source])).long, 1);
	const texts = () => [...files.keys()].filter(name => name.endsWith(".txt"));
	const [old] = texts();
	first.text = "replacement";
	first.modified++;
	first.pages.indexedPages = 408;
	assert.equal((await reader.read([source])).extracted, 1);
	assert.equal((await hits())[0].snippet, "replacement");
	assert.ok(!files.has(old));
	files.set(texts()[0], { text: "bad fallback" });
	assert.equal((await reader.read([source], { force: true })).extracted, 1);
	assert.equal((await hits())[0].snippet, "replacement");
	first.deleted = true;
	assert.equal((await reader.read([source])).missing, 1);
	assert.deepEqual(texts(), []);
	assert.equal(files.get(first.cache).text, "partial");
});

test("Damaged JSON rebuilds on a local read. A failed disk write cannot publish changed findings", async () => {
	const { reader, source, target, records, files, errors, hits, io } = setup();
	for (const text of ["{", '{"format":1,"revision":0,"targets":{},"papers":{"S":{"files":null}}}']) {
		files.set(records(1), { text });
		reader.snapshots.clear();
		assert.equal((await reader.findings(1)).size, 0);
		assert.equal((await reader.read([source])).links, 1);
		assert.equal((await hits())[0].id, target.id);
	}
	assert.ok(errors.length >= 2);
	const before = files.get(records(1)).text;
	target.title = "No longer cited";
	io.writeJSON = async () => { throw Error("disk full"); };
	await assert.rejects(reader.read([source]), /disk full/);
	assert.equal(files.get(records(1)).text, before);
	assert.equal((await hits())[0].id, target.id);
});

test("Matching item keys from two libraries remain separate. Clear cancels queued reads and removes only plugin data", async () => {
	const { reader, source, target, paper, attach, files, hits, controls } = setup();
	const other = paper("S", "Source", 2);
	const otherTarget = paper("T", "Cited", 2);
	const pdf = attach(other, "other");
	source.attachments.push(pdf.id);
	const summary = await reader.read([source, other]);
	assert.equal(summary.scanned, 2);
	assert.equal((await hits())[0].id, target.id);
	assert.equal((await hits(other))[0].id, otherTarget.id);
	files.set("/index/original", { text: "unrelated" });
	controls.match = () => { controls.clear = reader.clear(); };
	const active = reader.read([source, other], { force: true });
	const queued = reader.read([other]);
	assert.equal((await active).stopped, true);
	assert.equal((await queued).stopped, true);
	await controls.clear;
	assert.deepEqual([...files.keys()], ["/index/original"]);
	assert.equal((await reader.findings(1)).size, 0);
	assert.equal((await reader.findings(2)).size, 0);
});

test("A missing optional text cache does not hide a successful extraction. An I/O error cannot erase the index", async () => {
	const { reader, source, first, files, records, io, hits } = setup();
	io.writeUTF8 = async () => { throw Error("cannot keep fallback"); };
	assert.equal((await reader.read([source])).links, 1);
	assert.equal((await hits())[0].snippet, first.text);
	const before = files.get(records(1)).text;
	io.readUTF8 = async () => { throw Error("access denied"); };
	await assert.rejects(reader.read([source]), /access denied/);
	assert.equal(files.get(records(1)).text, before);
});
