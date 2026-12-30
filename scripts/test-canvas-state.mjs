#!/usr/bin/env node
// Exercise both sides of the Desk save boundary without a browser or a library.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

const context = vm.createContext({ window: {} });
loadScript(context, "content/canvasState.js");
loadScript(context, "src/deskState.js");
const CanvasState = context.window.CGCanvasState;
const validate = state => JSON.parse(context.CitationGraphDeskState.validate(JSON.stringify(state)));
const snapshot = data => JSON.parse(JSON.stringify(data));
const app = {
	state: { desk: {} }, saves: 0,
	byKey: new Map([["A", { pdf: { key: "PDF" } }]]),
	save() { this.saves++; }
};
const storage = new CanvasState(app);
const empty = { cards: [], links: [], nextID: 1, camera: null };
assert.deepEqual(snapshot(storage.restore()), empty);
assert.equal(app.saves, 0, "opening a blank desk needs no disk write");

const legacy = {
	cards: { A: { x: -40, y: 120, page: 6, n: 10 }, B: { x: 70, y: 72, page: 2 } },
	notes: [
		{ id: "n1", x: 20, y: 15, w: 230, text: "Draft", paperKeys: ["A", "B"], colour: "sky",
			size: "large", marks: [{ start: 0, end: 5, style: "bi" }] },
		{ id: "n2", x: 30, y: 20, zoteroKey: "Z", paperKeys: ["A"] }
	],
	frames: [{ id: "f", x: -100, y: 0, w: 440, h: 340, title: "Review", colour: "--tag-blue", auto: true }],
	labels: [{ id: "l", title: "2021", x: 0, y: -50, w: 200 }],
	links: [{ id: "e", a: "A", b: "B", label: "Compare" }, { id: "missing", a: "B", b: "missing" }],
	transform: [28, 31, 0.8], arranged: "year", own: { cards: { A: { x: 2, y: 3 } } }
};
app.state.desk = structuredClone(legacy);
const board = storage.restore();
const [paper, missing, note, live, frame, label] = board.cards;
assert.equal(app.saves, 1);
assert.deepEqual(snapshot(board.camera), { x: 28, y: 31, k: 0.8 });
assert.deepEqual(snapshot(paper), { id: 1, kind: "paper", key: "A", attachment: "PDF", page: 6, x: -40, y: 120, w: 160, h: 268 });
assert.equal(missing.key, "B");
assert.equal(missing.page, 2, "preserve a missing paper in case it returns");
assert.equal(note.legacyNoteID, "n1");
assert.deepEqual(snapshot(note.marks), legacy.notes[0].marks);
assert.deepEqual(snapshot(note.paperKeys), ["A", "B"]);
assert.equal(note.colour, "sky");
assert.equal(note.size, "large");
assert.equal(live.zoteroKey, "Z");
assert.equal(frame.title, "Review");
assert.equal(frame.colour, "--tag-blue");
assert.equal(frame.auto, true);
assert.equal(label.title, "2021");
assert.equal(label.kind, "label");
assert.deepEqual(snapshot(board.links), [{ id: 7, from: paper.id, to: missing.id, label: "Compare" }]);
assert.equal(board.nextID, 8);
assert.deepEqual(snapshot(storage.restore()), snapshot(board));
assert.equal(app.saves, 1, "migration runs only once");

const dimensions = { x: 19, y: -22, w: 152, h: 190 };
const raster = "data:image/webp;base64,UkxGRg==";
board.cards.push({ id: 8, kind: "page", key: "A", attachment: "PDF", page: 4, ...dimensions });
board.cards.push({ id: 9, kind: "image", title: "Experiment", src: raster, ...dimensions });
board.links.push({ id: 12, from: 8, to: 9 });
board.viewport = { moved: true, t: { x: 12, y: -81, k: 1.85 } };
paper.page = 3;
note.marks[0].style = "u";
note.paperKeys.pop();
Object.assign(live, { text: "private", title: "private", marks: note.marks, body: "private" });
storage.save(board);
assert.equal(app.saves, 2);
assert.ok(!JSON.stringify(app.state).includes("private"), "store only the reference for a linked note");
const saved = validate(app.state);
const { canvas, transform, ...fallback } = saved.desk;
assert.equal(canvas.version, 1);
assert.deepEqual(transform, [12, -81, 1.85]);
assert.deepEqual({ ...fallback, transform: legacy.transform }, legacy, "leave the original layout unchanged");
app.state = saved;
assert.deepEqual(snapshot(storage.restore()), {
	cards: canvas.cards, links: canvas.links, nextID: 13, camera: board.viewport.t
});
storage.save({ cards: [], links: [], viewport: { moved: false } });
assert.deepEqual(snapshot(storage.restore()), empty, "clearing the desk must not bring back old objects");
assert.deepEqual(validate(app.state).desk.canvas, { version: 1, cards: [], links: [] });

const image = canvas.cards.at(-1);
assert.ok(storage.canAddImage([], image.src));
assert.ok(CanvasState.canAddImage([image], raster));
const large = "data:image/png;base64," + "A".repeat(2 * 1024 * 1024);
assert.ok(!storage.canAddImage([{ ...image, src: large }], large));
for (const src of ["https://example.com/image.jpg", "file:///test", "data:image/svg+xml;base64,PHN2Zz4=", "data:image/png;base64,<script>"]) {
	assert.equal(storage.canAddImage([], src), false);
	assert.throws(() => validate({ desk: { canvas: { ...canvas, cards: [{ ...image, src }], links: [] } } }), /invalid format/);
}
const invalid = changes => assert.throws(() => validate({ desk: { canvas: { ...canvas, ...changes } } }), /invalid format/);
invalid({ version: 0 });
assert.throws(() => validate({ desk: { canvas: { ...canvas, version: 2 } } }), /newer version/);
invalid({ cards: [...canvas.cards, image] });
invalid({ cards: [{ ...image, id: 1, src: large }, { ...image, id: 2, src: large }], links: [] });
invalid({ links: [{ id: 1, from: 1, to: 2 }] });
invalid({ links: [{ id: 50, from: 1, to: 2 }, { id: 51, from: 50, to: 1 }] });
invalid({ links: [{ id: 50, from: 1, to: 1 }] });
for (const card of [
	{ ...paper, w: 0 }, { ...paper, page: 1.5 }, { ...paper, y: "0" }, { ...paper, kind: "page", attachment: null },
	{ ...note, marks: [{ style: "x", start: 0, end: 1 }] }, { ...note, marks: [{ style: "b", start: 1, end: 99 }] },
	{ ...note, paperKeys: "invalid" }, live, { ...frame, colour: "url(example)" }, { ...label, kind: "unknown" }
]) invalid({ cards: [card], links: [] });

app.state = validate({ desk: { canvas, transform: [0, 0, -1] } });
assert.equal(storage.restore().camera, null, "repair a bad camera without discarding the board");
app.state = { desk: { canvas: { version: 2 } } };
assert.throws(() => storage.restore(), /Unsupported/);
app.state = { desk: { canvas: { ...canvas, cards: [{ ...image, src: "file:///test" }], links: [] } } };
assert.throws(() => storage.restore(), /Invalid Desk image/);

// An older note can keep formatting ranges after its text was cleared.
const cleared = { notes: [{ id: "n3", x: 4, y: 8, marks: [{ start: 0, end: 4, style: "b" }] }] };
validate({ desk: cleared });
app.state = { desk: structuredClone(cleared) };
assert.deepEqual(snapshot(storage.restore().cards), [
	{ kind: "note", id: 1, x: 4, y: 8, w: 180, h: 157, text: "", legacyNoteID: "n3" }
], "a note without text opens empty");

// The limit on new cards must not truncate an older board on import.
const count = 15000;
app.state = { desk: {
	cards: Object.fromEntries(Array.from({ length: count }, (_, n) => [
		"K" + n, { x: 200 * (n % 100), y: 270 * Math.floor(n / 100), page: 1 }
	])),
	links: Array.from({ length: count * 2 }, (_, n) => ({
		a: "K" + (n % count), b: "K" + ((n + 1 + Math.floor(n / count)) % count)
	}))
} };
const largest = storage.restore();
assert.equal(largest.nextID, 45001);
storage.save({ ...largest, viewport: { moved: false } });
assert.ok(JSON.stringify(app.state).length < 8 * 1024 * 1024);
const migrated = validate(app.state).desk.canvas;
assert.equal(migrated.cards.length, count);
assert.equal(migrated.links.length, 2 * count);
invalid({ ...migrated, cards: migrated.cards.concat({ ...paper, id: largest.nextID }) });
invalid({ ...migrated, links: migrated.links.concat({ id: largest.nextID, from: 1, to: 2 }) });
console.log("ok - Desk migration, reference-only notes, stable IDs, camera, images and malformed data");
