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
	const controls = { extract: () => {}, match: () => {}, yields: 0 };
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
		CitationGraphResolver: { yieldClock: () => async () => { controls.yields++; }, meta: paper => paper },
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
	return {
		source, target, first, reader, attach, paper, files, records, hits, errors, writes, calls, controls, io,
		items: Zotero.Items, attachments, resolver: scope.CitationGraphResolver
	};
}

test("A hot read neither rescans nor rewrites. A new or edited target is searched alone", async () => {
	const { source, target, paper, reader, hits, calls, writes } = setup();
	assert.equal((await reader.read([source])).links, 1);
	const hot = await reader.read([source]);
	assert.deepEqual([hot.cached, hot.scanned, hot.searched, hot.stopped, hot.changed, writes.length], [1, 0, 0, false, false, 1]);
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
	assert.equal(deleted.linksChanged, true);
	assert.deepEqual([deleted.cached, deleted.searched, deleted.links, deleted.changed], [1, 0, 0, true]);
	reader.snapshots.clear();
	assert.equal((await hits()).length, 0);
	next.deleted = false;
	assert.equal((await reader.read([source])).links, 1);
});

test("A large inventory of missing files needs one save and no graph refresh", async () => {
	const { reader, paper, writes } = setup();
	const papers = Array.from({ length: 3000 }, (_, i) => paper("M" + i, "Missing " + i));
	const result = await reader.read(papers);
	assert.equal(result.missing, papers.length);
	assert.equal(result.linksChanged, false);
	assert.equal(result.changed, true);
	assert.equal(writes.length, 1);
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
	const missing = await reader.read([source]);
	assert.equal(missing.missing, 1);
	assert.equal(missing.linksChanged, true, "removing the old attachment must retire its edges");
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

test("An older replacement bypasses a newer index, even with a new attachment key", async () => {
	const { source, first, attach, files, reader, hits, paper, calls } = setup();
	first.modified = 20;
	first.pages = { indexedPages: 12, total: 12 };
	files.set(first.cache, { text: "indexed original", modified: 30 });
	assert.equal((await reader.read([source])).extracted, 0);
	assert.equal((await hits())[0].snippet, "indexed original");

	first.modified = 10;
	first.text = "replacement";
	assert.equal((await reader.read([source])).extracted, 1);
	assert.equal((await hits())[0].snippet, "replacement");
	first.deleted = true;
	const changed = attach(source, "second replacement");
	changed.pages = first.pages;
	files.set(changed.cache, { text: "stale index", modified: 40 });
	assert.equal((await reader.read([source])).extracted, 1);
	assert.equal((await hits())[0].snippet, "second replacement");

	// On later target additions keep using the verified text. Losing that
	// optional copy should fall back to the original PDF, never the old index.
	paper("N", "Cited");
	const added = await reader.read([source]);
	assert.deepEqual([added.searched, added.extracted, calls.at(-1).text], [1, 0, "second replacement"]);
	for (const name of files.keys()) if (name.endsWith(".txt")) files.delete(name);
	paper("M", "Cited");
	const recovered = await reader.read([source]);
	assert.deepEqual([recovered.searched, recovered.extracted, calls.at(-1).text], [1, 1, "second replacement"]);
});

test("Rebuilding bypasses both caches when the replacement kept its timestamp, key and size", async () => {
	const { source, first, files, reader, hits } = setup();
	first.pages = { indexedPages: 1, total: 1 };
	files.set(first.cache, { text: "first", modified: 30 });
	await reader.read([source]);
	first.text = "other";
	const result = await reader.read([source], { force: true });
	assert.deepEqual([result.extracted, result.searched, (await hits())[0].snippet], [1, 1, "other"]);
	first.text = "third";
	assert.equal((await reader.read([source], { force: true })).extracted, 1);
	assert.equal((await hits())[0].snippet, "third");
	assert.equal(files.get(first.cache).text, "first");
});

test("Lazy group data loads in batches before any metadata, children or attachment reads", async () => {
	const { paper, attach, reader, attachments, items, controls } = setup();
	const loaded = new Map(), batches = new Map();
	const requireLoaded = (item, type) => assert.ok(loaded.get(item)?.has(type), "missing " + type + " for " + item.key);
	const record = (type, rows) => {
		assert.ok(rows.length && rows.length <= 256, "unbounded " + type + " batch");
		if (!batches.has(type)) batches.set(type, []);
		batches.get(type).push(rows.length);
	};
	items.loadDataTypes = async (rows, fields) => {
		for (const name of fields) record(name, rows);
		for (const item of rows) {
			assert.equal(item.libraryID, 2);
			loaded.set(item, new Set([...(loaded.get(item) || []), ...fields]));
		}
	};
	items.get = () => assert.fail("Cannot synchronously fetch an unloaded attachment");
	items.getAsync = async ids => {
		record("getAsync", ids);
		return ids.map(id => attachments.get(id));
	};
	const group = Array.from({ length: 520 }, (_, index) => {
		const item = paper("G" + index, "", 2);
		Object.defineProperty(item, "title", {
			get() { requireLoaded(item, "itemData"); return index === 519 ? "Cited" : "Source"; }
		});
		item.getCreators = () => { requireLoaded(item, "creators"); return []; };
		item.getAttachments = () => { requireLoaded(item, "childItems"); return item.attachments; };
		return item;
	});
	for (let index = 0; index < 270; index++) {
		const file = attach(group[0], "attachment " + index);
		file.isPDFAttachment = () => { requireLoaded(file, "itemData"); return index === 0; };
	}
	const result = await reader.read(group.slice(0, 270));
	assert.equal(result.stopped, false);
	assert.deepEqual([result.scanned, result.links, result.searched, result.missing], [1, 1, 519, 269]);
	assert.deepEqual(batches.get("creators"), [256, 256, 8]);
	assert.deepEqual(batches.get("childItems"), [256, 14]);
	assert.deepEqual(batches.get("getAsync"), [256, 14]);
	assert.ok(controls.yields >= 8);
});

test("Stop during lazy metadata loading does not commit an incomplete list of targets", async () => {
	const { source, reader, items, writes, hits } = setup();
	await reader.read([source]);
	let stop = false;
	items.loadDataTypes = async () => { stop = true; };
	const result = await reader.read([source], { stopped: () => stop });
	assert.deepEqual([result.stopped, result.scanned, writes.length], [true, 0, 1]);
	assert.equal((await hits())[0].snippet, "first");
});

test("Per-paper progress distinguishes missing, empty, unreadable and unmatched PDFs", async () => {
	const { reader, source, target, paper, attach, controls } = setup();
	const empty = paper("E", "Empty"), broken = paper("B", "Broken");
	attach(empty, "  ");
	const brokenFile = attach(broken, "broken");
	controls.extract = id => { if (id === brokenFile.id) throw Error("cannot open"); };
	const events = [];
	const onSource = (item, kind, status) => {
		assert.equal(kind, "pdf");
		events.push([item.key, status]);
	};
	await reader.read([source, target, empty, broken], { onSource });
	assert.deepEqual(events.splice(0), [
		["S", "running"], ["S", "done"], ["T", "running"], ["T", "missing"],
		["E", "running"], ["E", "empty"], ["B", "running"], ["B", "failed"]
	]);
	await reader.read([source], { onSource });
	target.title = "An unrelated paper";
	await reader.read([source], { onSource });
	await reader.read([source, target], { onSource, stopped: () => true });
	assert.deepEqual(events, [
		["S", "running"], ["S", "cached"], ["S", "running"], ["S", "unmatched"],
		["S", "cancelled"], ["T", "cancelled"]
	]);
});

test("Replacing verified references affects only their source and exact PDF versions", async () => {
	const { source, first, attach, reader, hits, paper, resolver, files, calls, records } = setup();
	const other = paper("X", "Unverified");
	attach(other, "unverified");
	await reader.read([source, other]);
	const before = [...files.keys()];
	const entry = { openalex: { id: "S", referenced_works: ["T"] } };
	resolver.entry = () => entry;
	const job = { verified: new Map([[source.id, entry]]), replaced: new Set() };
	assert.equal(await reader.replaceWithCatalogue([source, other], job), 1);
	assert.deepEqual([...job.replaced], [source.id]);
	assert.deepEqual([...files.keys()], before, "no files removed");
	assert.equal(files.get(records(1)).text.includes('"snippet":"first"'), false);
	assert.equal(await hits(), undefined);
	assert.equal((await hits(other))[0].snippet, "unverified");
	reader.snapshots.clear();
	assert.equal(await hits(), undefined, "the preference survives a restart");

	const statuses = [];
	paper("N", "Cited");
	const skipped = await reader.read([source], { onSource: (item, kind, status) => statuses.push(status) });
	assert.deepEqual(statuses, ["running", "skipped"]);
	assert.equal(skipped.scanned, 0);
	assert.equal(calls.length, 2, "a new potential target cannot restore removed matches");
	assert.equal((await reader.read([source], { force: true })).links, 2);
	assert.equal((await hits()).length, 2);

	job.replaced.clear();
	await reader.replaceWithCatalogue([source], job);
	first.modified++;
	assert.equal((await reader.read([source])).links, 2, "a changed attachment resets the preference");
});

test("Stale, cancelled and failed overwrites cannot publish or erase local results", async () => {
	const { source, reader, hits, resolver, io } = setup();
	await reader.read([source]);
	const entry = { s2: { id: "S", references: [{ paperId: "T" }] } };
	const job = { verified: new Map([[source.id, entry]]), replaced: new Set() };
	resolver.entry = () => ({ ...entry });
	assert.equal(await reader.replaceWithCatalogue([source], job), 0);
	resolver.entry = () => entry;
	assert.equal(await reader.replaceWithCatalogue([source], { ...job, cancelled: true }), 0);
	io.writeJSON = async () => { throw Error("disk full"); };
	await assert.rejects(reader.replaceWithCatalogue([source], job), /disk full/);
	assert.equal(job.replaced.size, 0);
	assert.equal((await hits())[0].snippet, "first");
	reader.snapshots.clear();
	assert.equal((await hits())[0].snippet, "first");
});
