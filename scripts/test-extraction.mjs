// The progress model outlives each native window, but not a plugin shutdown.
import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";

function setup() {
	const papers = [1, 2, 3].map(id => ({ id, key: "P" + id, libraryID: 1, getField: () => "Paper " + id }));
	const context = vm.createContext({ Zotero: { Items: { get: ids => ids.map(id => papers[id - 1]) } }, setTimeout, clearTimeout });
	loadScript(context, "src/extractionTask.js");
	loadScript(context, "src/extraction.js");
	const options = { pdf: true, catalogue: true };
	const calls = [];
	const manager = new context.CitationGraphExtraction({
		_windows: new Set(), citationSources: () => options, pref: () => true,
		readPDFs: (items, details) => calls.push({ items, details }),
		fetchItems: (items, details) => calls.push({ items, details })
	});
	return { manager, papers, options, calls };
}

test("source updates count completed rows once and a failed provider cannot appear as a success", () => {
	const { manager, papers } = setup();
	const local = manager.begin(papers, "pdf");
	local.onSource(papers[0], "pdf", "done");
	local.onSource(papers[1], "pdf", "missing");
	local.onSource(papers[2], "pdf", "cached");
	local.finish();
	const online = manager.begin(papers, "verify", { previous: manager.current });
	const current = manager.current;
	online.onSource(papers[0], "openalex", "done");
	assert.equal(current.completed, 0);
	online.onSource(papers[0], "s2", "missing");
	online.onSource(papers[0], "s2", "missing");
	assert.equal(current.completed, 1);
	online.onSource(papers[2], "openalex", "failed");
	online.onSource(papers[2], "s2", "done");
	online.finish({ replaced: new Set([1]) });
	assert.equal(current.completed, 3);
	assert.equal(current.byID.get(1).pdf, "replaced");
	assert.equal(current.byID.get(3).pdf, "cached");
	assert.equal(current.byID.get(3).status, "partial");
	assert.equal(current.progress, 1);
	manager.shutdown();
});

test("reruns exclude deleted or replaced papers, always refresh and replace only on the API action", async () => {
	const { manager, papers, calls, options } = setup();
	const job = manager.begin(papers, "pdf");
	await manager.run("verify");
	assert.equal(calls.length, 0);
	job.finish();
	papers[1].deleted = true;
	papers[2].key = "different";
	await manager.run("pdf");
	await manager.run("verify");
	assert.equal(calls.length, 2);
	for (const { items, details } of calls) {
		assert.deepEqual(Array.from(items, item => item.id), [1]);
		assert.equal(details.force, true);
	}
	assert.equal(calls[0].details.replaceLocal, undefined);
	assert.equal(calls[1].details.replaceLocal, true);
	options.catalogue = false;
	manager.settingsChanged();
	assert.deepEqual([...manager.current.sources], ["pdf"]);
	manager.shutdown();
});

test("a background collection cannot take over an explicit task or outlive shutdown", () => {
	const { manager, papers } = setup();
	const explicit = manager.begin(papers, "verify");
	const selected = manager.current;
	const local = manager.begin(papers, "pdf", { automatic: true });
	assert.equal(manager.current, selected);
	explicit.progress(0.7);
	explicit.progress(0.2);
	assert.equal(selected.progress, 0.7);
	explicit.finish({ cancelled: true });
	assert.equal(selected.message, "Stopped");
	assert.equal(manager.current.mode, "pdf");
	manager.shutdown();
	local.finish();
	assert.equal(manager.current, null);
	assert.equal(manager.active.size, 0);
});
