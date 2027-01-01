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
	makeDirectory: async () => {},
};
const context = vm.createContext({ IOUtils, PathUtils: { join: (...parts) => parts.join("/"), filename: path => path.split("/").at(-1) }, Zotero: { Items: { get: () => attachment }, logError(e) { throw e; } }, CitationGraphResolver: { dir: "/cache" } });
loadScript(context, "src/desk.js");
const desk = context.CitationGraphDesk;
const metadata = async () => desk.pdfInfo(await desk.attachment(1));
assert.equal((await metadata()).version, "1-AAAA0001-100-4");
context.Zotero.Items.get = () => ({ isRegularItem: () => true, getBestAttachment: async () => attachment });
assert.equal((await metadata()).version, "1-AAAA0001-100-4", "regular papers use Zotero's preferred attachment");
info = { lastModified: 200, size: 4 };
assert.equal((await metadata()).version, "1-AAAA0001-200-4", "a replaced PDF has a new version");
info.size = NaN;
assert.equal(await metadata(), null, "an unreadable attachment has no version");

// The same queue handles saves and a tab reopening with a save still in flight.
IOUtils.readUTF8 = async path => files.get(path);
IOUtils.writeUTF8 = async (path, json, { tmpPath }) => {
	assert.equal(tmpPath, path + ".tmp");
	files.set(path, json);
};
IOUtils.copy = async (from, to) => files.set(to, files.get(from));
const saved = label => JSON.stringify({ desk: { links: [{ label }] } });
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

// Empty, non-object and structurally invalid state must never replace a saved view.
for (const json of [
	"", "false", "null", "[]", '{"desk":[]}', '{"desk":{"links":[null]}}',
	'{"graph":{"positions":null}}', '{"desk":{"links":5}}'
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
		view: selected.length ? "graph" : "timeline", selected, sidebar: { open: !selected.length },
		// In the library the lookup row changes height when a selection clears.
		libraryFrames: { force: [437, selected.length ? 782 : 763.2] },
		graph: { positions: { P: [1, 2] }, transform: camera, transforms: { pathways: camera } },
		timeline: { transform: camera }, desk: { links: [{ label: text }] }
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

// A previous version may have left collection files alongside a newer index.
// Inspect only real scopes, ignore hidden work, and never write to these files.
{
	const index = "/cache/boards/index.json";
	const key = "1-CMETHODS", file = desk.file(key);
	const old = JSON.stringify({ view: "desk", desk: { canvas: { cards: [{ id: 1 }] } } });
	files.clear();
	files.set(desk.dir, null);
	IOUtils.getChildren = async path => [...files.keys()].filter(file => file.startsWith(path + "/"));
	assert.equal(await desk.findEarlierWork(), false);
	files.set(file + ".bak", old);
	files.set(file, saved("Manual link"));
	files.set(desk.file("1-library"), "damaged");
	assert.equal(await desk.findEarlierWork(), false, "links, backups and unreadable files do not count");
	files.set(file, old);
	assert.equal(await desk.findEarlierWork(), true);
	files.set(index, JSON.stringify({ boards: [{ id: "BR", legacy: key, hidden: true }] }));
	assert.equal(await desk.findEarlierWork(), false, "a deletion in the old index takes precedence");
	files.set(index, JSON.stringify({ boards: [{ id: "BR" }] }));
	const before = new Map(files);
	const pending = desk.hasEarlierWork();
	assert.equal(desk.hasEarlierWork(), pending, "two windows share a single scan");
	assert.equal(await pending, true);
	assert.deepEqual(files, before, "the notice leaves both data stores untouched");
}
console.log("ok - the migration notice distinguishes older work from graph settings");
