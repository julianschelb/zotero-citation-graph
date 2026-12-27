import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const desk = {};
const scope = vm.createContext({ CitationGraphDesk: desk, Zotero: { logError: assert.fail } });
vm.runInContext(readFileSync(new URL("../src/graphReader.js", import.meta.url), "utf8"), scope);
const a = { id: 1, getField: () => "Paper A" };
const b = { id: 2, getField: () => "Paper B" };
const attachment = id => ({ id: id + 10, fileExists: async () => true });

function pane() {
	const reader = Object.create(scope.CitationGraphReader.prototype);
	const preview = {
		style: {},
		async render() { this.hasPreview = true; },
		async discard() { this.hasPreview = false; }
	};
	let task;
	const win = {
		setTimeout(fn) { task = fn; },
		clearTimeout() { task = null; }
	};
	const remove = () => {};
	Object.assign(reader, { preview, win, title: {}, message: {}, open: {}, root: { remove }, splitter: { remove } });
	return { reader, preview, tick: () => task() };
}

// The first file's lookup finishes after the user has asked for a different file.
{
	const { reader, preview, tick } = pane();
	let resolve;
	const slow = new Promise(done => { resolve = done; });
	desk.attachment = id => id === a.id ? slow : attachment(id);
	const seen = [];
	preview.render = async () => {
		seen.push(preview.item.id);
		preview.hasPreview = true;
	};
	reader.select([a]);
	const old = tick();
	reader.select([b]);
	await tick();
	resolve(attachment(a.id));
	await old;
	await new Promise(setImmediate);
	assert.deepEqual(seen, [12]);
	assert.equal(preview.style.visibility, "visible");
	assert.equal(reader.title.textContent, "Paper B");
	// A repeated selection should retain the page and avoid flicker.
	reader.select([b]);
	assert.equal(preview.style.visibility, "visible");
	await tick();
	assert.deepEqual(seen, [12]);
	reader.select([a, b]);
	assert.equal(reader.open.disabled, true);
	assert.equal(preview.style.visibility, "hidden");
	await tick();
	assert.equal(preview.item, null);
}

// Closing while the native component is busy must not restore a detached page.
{
	const { reader, preview, tick } = pane();
	desk.attachment = attachment;
	let finish;
	preview.render = () => new Promise(resolve => { finish = resolve; });
	reader.select([a]);
	const pending = tick();
	await new Promise(setImmediate);
	reader.destroy();
	preview.hasPreview = true;
	finish();
	await pending;
	assert.equal(preview.item, null);
	assert.equal(reader.request, null);
	assert.equal(reader.open.disabled, true);
}
console.log("ok - native PDF preview superseded file lookup, metadata refresh, multiple selection and teardown");
