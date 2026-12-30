#!/usr/bin/env node
// Named canvases: one file per board, the list, and the Desks of earlier versions.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

const files = new Map(), modified = new Map();
let clock = 1000, reads = [];
const write = (path, text) => {
	files.set(path, text);
	modified.set(path, ++clock);
};
const IOUtils = {
	exists: async path => files.has(path) || [...files.keys()].some(file => file.startsWith(path + "/")),
	readUTF8: async path => {
		reads.push(path);
		if (!files.has(path)) throw Error("No such file: " + path);
		return files.get(path);
	},
	writeUTF8: async (path, text) => write(path, text),
	makeDirectory: async () => {},
	getChildren: async folder => [...files.keys()].filter(path => path.startsWith(folder + "/") && !path.slice(folder.length + 1).includes("/")),
	stat: async path => ({ lastModified: modified.get(path) }),
	move: async (from, to) => {
		write(to, files.get(from));
		files.delete(from);
	},
	remove: async path => files.delete(path),
	copy: async (from, to) => write(to, files.get(from))
};
const titles = { AAAA1111: "Attention Is All You Need", BBBB2222: "BERT", CCCC3333: "" };
const collections = { CCOLL001: { name: "Text editing" }, CTRASHED: { name: "Old", deleted: true } };
const errors = [];
const Zotero = {
	Libraries: { get: id => id === 1 ? { name: "My Library" } : null },
	Collections: { getByLibraryAndKey: (libraryID, key) => libraryID === 1 ? collections["C" + key] : null },
	Items: { getByLibraryAndKey: (libraryID, key) => key in titles ? { getField: () => titles[key] } : false },
	logError(error) { errors.push(error); }
};
const context = vm.createContext({
	IOUtils, Zotero, CitationGraphResolver: { dir: "/data" },
	PathUtils: { join: (...parts) => parts.join("/"), filename: path => path.slice(path.lastIndexOf("/") + 1) }
});
loadScript(context, "src/desk.js");
loadScript(context, "src/boards.js");
const boards = context.CitationGraphBoards, desk = context.CitationGraphDesk;
// Values from the plugin's realm have other prototypes than the test's own.
const plain = value => JSON.parse(JSON.stringify(value));
const eq = (actual, expected, message) => assert.deepEqual(plain(actual), expected, message);
const canvas = (cards, links = []) => ({ version: 1, cards, links });
const card = (id, fields) => ({ id, x: 0, y: 0, w: 100, h: 80, ...fields });
const paper = (id, key) => card(id, { kind: "paper", key });
const note = (id, text, paperKeys) => card(id, { kind: "note", text, ...(paperKeys ? { paperKeys } : {}) });
let changes = 0;
boards.onChange = () => changes++;

// ---------------------------------------------------------------- the list
eq((await boards.list(1)), []);
assert.equal(boards.dir, "/data/boards");
assert.equal(desk.dir, "/data/desks", "the store of the saved views keeps its own folder");
const review = await boards.create(1, "  Literature   review ");
assert.equal(review.name, "Literature review");
assert.match(review.id, /^B[0-9A-Z]{8}$/);
assert.equal(boards.boardFile(review), `/data/boards/1-${review.id}.json`);
assert.equal(files.has(boards.boardFile(review)), false, "a board without an edit has no file");
for (const [name, message] of [["", /Give the canvas a name/], ["   ", /Give the canvas a name/], [7, /Give the canvas a name/],
	["x".repeat(101), /up to 100 characters/], ["literature REVIEW", /already has a canvas named/]]) {
	await assert.rejects(boards.create(1, name), message);
}
await assert.rejects(boards.create("1", "Other"), /Unknown library/);
const same = await boards.create(2, "Literature review");
assert.notEqual(same.id, review.id);
const methods = await boards.create(1, "method comparison");
const ten = await boards.create(1, "Canvas 10"), two = await boards.create(1, "Canvas 2");
eq((await boards.list(1)).map(board => board.name), ["Canvas 2", "Canvas 10", "Literature review", "method comparison"]);
eq((await boards.get(1, methods.id)), { libraryID: 1, id: methods.id, name: "method comparison" });
assert.equal(await boards.get(2, methods.id), null, "a board belongs to one library");

await assert.rejects(boards.rename(1, methods.id, "LITERATURE review"), /already has a canvas named/);
await assert.rejects(boards.rename(1, "BMISSING0", "Other"), /no longer exists/);
assert.equal((await boards.rename(1, methods.id, "Method Comparison")).name, "Method Comparison", "a board may change the case of its own name");
assert.equal((await boards.rename(1, methods.id, "Evaluation")).id, methods.id, "renaming keeps the board");
assert.equal(changes, 7);

// The list survives a restart. A damaged list starts empty and is reported.
const saved = files.get("/data/boards/index.json");
boards._index = null;
assert.equal((await boards.list(1)).length, 4);
files.set("/data/boards/index.json", "{ not json");
boards._index = null;
eq((await boards.list(1)), []);
assert.equal(errors.splice(0).length, 1);
files.set("/data/boards/index.json", JSON.stringify({ boards: [{ libraryID: 1, id: "../escape", name: "Bad" }, { libraryID: 1, id: "BOK", name: "Good" }] }));
boards._index = null;
eq((await boards.list(1)).map(board => board.id), ["BOK"], "an entry that could leave the folder is dropped");
files.set("/data/boards/index.json", saved);
boards._index = null;
console.log("ok - boards are created, named, renamed and listed for one library");

// ---------------------------------------------------------------- one file per board
const state = cards => JSON.stringify({ view: "desk", desk: { canvas: canvas(cards) } });
{
	const session = boards.session(review);
	assert.equal(await session.load(), null);
	await session.save(state([paper(1, "AAAA1111")]));
	eq([...await boards.paperKeys(review)], ["AAAA1111"]);
	await session.save(state([paper(1, "AAAA1111"), note(2, "Compare", ["BBBB2222"]), card(3, { kind: "page", key: "CCCC3333", page: 2, attachment: "PDF00001" })]));
	eq([...await boards.paperKeys(review)].sort(), ["AAAA1111", "BBBB2222", "CCCC3333"]);
	assert.ok(files.has(boards.boardFile(review) + ".bak"));
	assert.equal(files.has("/data/desks/1-" + review.id + ".json"), false, "a board never writes into the folder of the saved views");

	// A second editor of the same board sees the first one's save as a conflict.
	const other = boards.session(review);
	await other.load();
	await session.save(state([paper(1, "AAAA1111")]));
	await assert.rejects(other.save(state([paper(9, "BBBB2222")])), /kept separately in citation-graph\/boards\/1-B\w{8}\.conflict-/,
		"the conflict protection of the saved views applies to boards and names their folder");
	assert.ok(files.has(other.conflict));
	files.delete(other.conflict);
}
eq([...await boards.paperKeys(methods)], [], "a board without a file shows no paper");
files.set(boards.boardFile(two), "{ damaged");
eq([...await boards.paperKeys(two)], []);
assert.equal(errors.splice(0).length, 1, "a damaged board is reported and shows no paper");
files.delete(boards.boardFile(two));

// Deleting keeps the file as a dated copy and frees the name.
changes = 0;
assert.equal(await boards.remove(1, review.id), true);
assert.equal(await boards.remove(1, review.id), false);
assert.equal(files.has(boards.boardFile(review)), false);
assert.equal(files.has(boards.boardFile(review) + ".bak"), false);
const kept = [...files.keys()].filter(path => path.startsWith(`/data/boards/1-${review.id}.deleted-`));
assert.equal(kept.length, 1);
assert.ok(JSON.parse(files.get(kept[0])).desk.canvas.cards.length, "the copy holds the board");
assert.equal(await boards.get(1, review.id), null);
assert.equal((await boards.create(1, "Literature review")).name, "Literature review");
assert.equal(changes, 2);
assert.equal(await boards.session(await boards.get(1, ten.id)).load(), null);
console.log("ok - a board saves to its own file, lists its papers and leaves a dated copy when deleted");

// ---------------------------------------------------------------- Desks of earlier versions
const view = (desk, extra = {}) => JSON.stringify({
	view: "desk", colorBy: "group", selected: ["4"], hidden: ["g"], sidebar: { open: true },
	graph: { layout: "force", positions: { AAAA1111: [1, 2] }, transform: [0, 0, 1] }, timeline: { transform: null }, desk, ...extra
});
write("/data/desks/1-CCOLL001.json", view({ canvas: canvas([paper(1, "AAAA1111"), note(2, "Earlier note")]) }));
write("/data/desks/1-CCOLL001.json.bak", "{}");
write("/data/desks/1-CCOLL001.conflict-17-1.json", view({ canvas: canvas([paper(1, "BBBB2222")]) }));
write("/data/desks/1-CTRASHED.json", view({ canvas: canvas([paper(1, "BBBB2222")]) }));
write("/data/desks/1-CEMPTY001.json", view({ canvas: canvas([]) }));
write("/data/desks/1-library.json", view({ cards: { AAAA1111: { x: 4, y: 5 } }, notes: [{ id: "n1", text: "Before 0.9", paperKeys: ["BBBB2222"] }], frames: [], links: [{ a: "AAAA1111", b: "CCCC3333" }], labels: [] }));
write("/data/desks/1-S0123456789ab.json", view({ canvas: canvas([paper(1, "CCCC3333"), paper(2, "AAAA1111"), paper(3, "BBBB2222")]) }));
write("/data/desks/1-Sfedcba987654.json", view({ canvas: canvas([note(1, "Only a note")]) }));
write("/data/desks/1-Sbbbbbbbbbbbb.json", view({ canvas: canvas([paper(1, "AAAA1111")]) }));
write("/data/desks/2-library.json", view({ canvas: canvas([paper(1, "ZZZZ9999")]) }));
write("/data/desks/1-CBROKEN01.json", "{ damaged");
write("/data/desks/notes.txt", "not a saved view");
const literature = await boards.create(1, "Text editing");
changes = 0;
reads = [];
await boards.scanLegacy();
const names = (await boards.list(1)).filter(board => board.legacy).map(board => [board.name, board.id, board.legacy]);
eq(names, [
	["Attention Is All You Need", "LSbbbbbbbbbbbb", "1-Sbbbbbbbbbbbb"],
	["Attention Is All You Need and 2 more", "LS0123456789ab", "1-S0123456789ab"],
	["From a removed collection", "LCTRASHED", "1-CTRASHED"],
	["My Library", "Llibrary", "1-library"],
	["Selected papers", "LSfedcba987654", "1-Sfedcba987654"],
	["Text editing 2", "LCCOLL001", "1-CCOLL001"]
], "boards with content are named after their collection, library or first paper, and a taken name gets a number");
eq((await boards.list(2)).map(board => board.name), ["Library", "Literature review"]);
assert.equal(changes, 7);
assert.equal(reads.filter(path => path.includes(".conflict-") || path.endsWith(".bak") || path.endsWith(".txt")).length, 0, "copies and other files are not read");

// A second scan reads only what changed since.
reads = [];
await boards.scanLegacy();
eq(reads, []);
write("/data/desks/1-CEMPTY001.json", view({ canvas: canvas([note(1, "Now used")]) }));
files.delete("/data/desks/1-CBROKEN01.json");
await boards.scanLegacy();
eq(reads, ["/data/desks/1-CEMPTY001.json"]);
assert.ok((await boards.list(1)).some(board => board.legacy === "1-CEMPTY001"));
boards._index = null;
reads = [];
await boards.scanLegacy();
eq(reads, ["/data/boards/index.json"], "the scan results survive a restart");
console.log("ok - Desks of earlier versions are found once, in the background, and only when they hold something");

// An earlier board is read from the file of its collection until its first
// save. That save goes to the board's own file and the original stays as it was.
{
	const board = await boards.get(1, "LCCOLL001");
	const original = files.get("/data/desks/1-CCOLL001.json");
	eq([...await boards.paperKeys(board)], ["AAAA1111"]);
	const session = boards.session(board);
	const loaded = JSON.parse(await session.load());
	eq(Object.keys(loaded).sort(), ["colorBy", "desk", "view"], "only the board travels, not the graph of its collection");
	assert.equal(loaded.desk.canvas.cards[1].text, "Earlier note");
	assert.equal(files.has(boards.boardFile(board)), false, "opening alone copies nothing");
	loaded.desk.canvas.cards[1].text = "Edited in the new version";
	await session.save(JSON.stringify(loaded));
	assert.equal(JSON.parse(files.get(boards.boardFile(board))).desk.canvas.cards[1].text, "Edited in the new version");
	assert.equal(files.get("/data/desks/1-CCOLL001.json"), original, "a previous version still opens the Desk as it was");
	assert.equal(JSON.parse(await boards.session(board).load()).desk.canvas.cards[1].text, "Edited in the new version");

	// The graph tab of that collection saves its view without touching the board.
	const graph = desk.session("1-CCOLL001");
	const graphState = JSON.parse(await graph.load());
	graphState.graph.layout = "wheel";
	await graph.save(JSON.stringify(graphState));
	assert.equal(JSON.parse(files.get(boards.boardFile(board))).desk.canvas.cards[1].text, "Edited in the new version");
	assert.equal((await boards.get(1, "LCCOLL001")).name, "Text editing 2", "a later save of the view adds no second board");
	await boards.scanLegacy();
	assert.equal((await boards.list(1)).filter(entry => entry.legacy === "1-CCOLL001").length, 1);
}
{
	// A Desk from before 0.9 is handed to the page as it is. The page imports it.
	const board = await boards.get(1, "Llibrary");
	eq([...await boards.paperKeys(board)].sort(), ["AAAA1111", "BBBB2222", "CCCC3333"]);
	const loaded = JSON.parse(await boards.session(board).load());
	assert.equal(loaded.desk.notes[0].text, "Before 0.9");
	assert.equal(loaded.desk.canvas, undefined);
}
{
	// Deleting an earlier board hides it for good and leaves its original file alone.
	const original = files.get("/data/desks/1-S0123456789ab.json");
	assert.equal(await boards.remove(1, "LS0123456789ab"), true);
	assert.equal(files.get("/data/desks/1-S0123456789ab.json"), original);
	write("/data/desks/1-S0123456789ab.json", original);
	await boards.scanLegacy();
	assert.equal(await boards.get(1, "LS0123456789ab"), null, "a deleted earlier board does not come back");
	assert.equal(await boards.remove(1, "LCCOLL001"), true);
	assert.equal([...files.keys()].filter(path => path.startsWith("/data/boards/1-LCCOLL001.deleted-")).length, 1);
}
assert.equal(boards.legacyKey("1-CABCD1234.json"), "1-CABCD1234");
for (const name of ["1-CABCD1234.json.bak", "1-CABCD1234.conflict-1-2.json", "C12.json", "1-Sxyz.json", "1-library.json.tmp", "index.json"]) {
	assert.equal(boards.legacyKey(name), null, name);
}
assert.equal(boards.hasContent({ desk: { cards: {}, notes: [], frames: [], links: [], labels: [] } }), false);
assert.equal(boards.hasContent({ desk: { canvas: { cards: [] }, notes: [{ id: 1 }] } }), false, "a cleared canvas stays empty");
assert.equal(boards.hasContent({}), false);
eq(errors, []);
assert.equal(literature.name, "Text editing");
console.log("ok - an earlier board is copied on its first save and its original file is never changed");
