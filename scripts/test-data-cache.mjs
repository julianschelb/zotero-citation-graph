#!/usr/bin/env node
// The resolver keeps serving the last durable revision while the next file is being written.
import assert from "node:assert/strict";
import { fixture } from "./model-fixture.mjs";

function setup() {
	const { resolver, Paper, io, zotero } = fixture();
	const paper = new Paper(1);
	let sequence = 0;
	zotero.Prefs.get = key => key.endsWith("useSemanticScholar") ? false : undefined;
	resolver.resolveOpenAlex = async () => ({
		works: new Map([[paper.id, { id: "W" + ++sequence }]]), failed: new Set()
	});
	const resolvePaper = () => resolver.resolveItems([paper], { force: true });
	const answer = () => resolver.entry(paper)?.openalex?.id;
	return { resolver, paper, io, resolvePaper, answer };
}

for (const failures of [[true, true], [true, false], [false, true], [false, false]]) {
	const { resolver, paper, io, resolvePaper, answer } = setup();
	let attempt = 0, persisted;
	io.writeJSON = async (path, data) => {
		if (failures[attempt++]) throw new Error("disk full");
		persisted = structuredClone(data);
	};
	const results = await Promise.allSettled([resolvePaper(), resolvePaper()]);
	assert.equal(attempt, 2);
	assert.deepEqual(results.map(result => result.reason?.message), failures.map(fail => fail ? "disk full" : undefined));

	// The same answer must survive a cold restart without relying on process-local state.
	const expected = failures[1] ? (failures[0] ? undefined : "W1") : "W2";
	assert.equal(answer(), expected);
	const restarted = setup();
	restarted.resolver._cache = null;
	restarted.io.exists = async () => !!persisted;
	restarted.io.readJSON = async () => persisted;
	await restarted.resolver.load();
	assert.equal(restarted.answer(), expected);
	assert.equal(resolver.needsFetch(paper), !expected);
}
console.log("ok - overlapping failed writes never restore an uncommitted citation");

function pauseFirstWrite(io) {
	const pending = Promise.withResolvers();
	const started = Promise.withResolvers();
	const writes = [];
	io.writeJSON = async (path, data) => {
		writes.push(structuredClone(data));
		if (writes.length === 1) {
			started.resolve();
			await pending.promise;
		}
	};
	return { writes, started: started.promise, finish: pending.resolve };
}

{
	const { resolver, paper, io, resolvePaper, answer } = setup();
	const disk = pauseFirstWrite(io);
	const first = resolvePaper();
	await disk.started;
	assert.equal(answer(), undefined, "a pending write stays invisible");
	const aliases = [resolver.rememberReference(paper, "A"), resolver.rememberReference(paper, "B")];
	const refresh = resolvePaper();
	await new Promise(resolve => setImmediate(resolve));
	assert.equal(disk.writes.length, 1, "writes wait for a committed predecessor");
	disk.finish();
	await Promise.all([first, ...aliases, refresh]);
	assert.equal(answer(), "W2");
	assert.deepEqual([...resolver.entry(paper).referenceIDs], ["A", "B"]);
	assert.deepEqual(disk.writes.at(-1).items[resolver.idOf(paper)].referenceIDs, ["A", "B"]);
}
console.log("ok - overlapping imports and catalogue answers preserve every verified alias");

{
	const { resolver, io, resolvePaper, answer } = setup();
	const disk = pauseFirstWrite(io);
	const first = resolvePaper();
	await disk.started;
	const outcome = assert.rejects(first, /cleared during lookup/);
	const clear = resolver.clear();
	const flushed = resolver.flush();
	disk.finish();
	await Promise.all([outcome, clear, flushed]);
	assert.equal(answer(), undefined);
	assert.equal(disk.writes.length, 2);
	assert.deepEqual(disk.writes.at(-1).items, {});
}
console.log("ok - clearing during a write leaves the empty cache as the last durable revision");

{
	const { resolver, paper, io, resolvePaper } = setup();
	const disk = pauseFirstWrite(io);
	const first = resolvePaper();
	await disk.started;
	const waiting = resolvePaper();
	await new Promise(resolve => setImmediate(resolve));
	paper.title = "An entirely different paper";
	disk.finish();
	await first;
	assert.equal((await waiting).incomplete, 1);
	assert.equal(disk.writes.length, 1, "queued answers revalidate after the preceding write");
	assert.equal(resolver.entry(paper), null);
}
console.log("ok - a title edit while waiting for disk invalidates a queued answer");

for (const change of [{ DOI: "10.1000/new" }, { title: "Another paper" }, { date: "2023" }, { key: "NEWKEY" }]) {
	const { resolver, paper, io } = setup();
	paper.DOI = "10.1000/original";
	const disk = pauseFirstWrite(io);
	const first = resolver.save();
	await disk.started;

	// A queued alias must still belong to the paper selected for import.
	const rejected = assert.rejects(resolver.rememberReference(paper, "W1"), /changed during import/);
	Object.assign(paper, change);
	disk.finish();
	await Promise.all([first, rejected]);
	assert.equal(disk.writes.length, 1);
	assert.equal(resolver.entry(paper), null);
}
console.log("ok - an edit or move cannot attach a queued reference to another paper");

{
	const { resolver, io } = setup();
	const write = pauseFirstWrite(io);
	const save = resolver.save();
	let drained = false;
	const flush = resolver.flush().then(() => { drained = true; });
	await write.started;
	await new Promise(resolve => setImmediate(resolve));
	assert.equal(drained, false);
	write.finish();
	await Promise.all([save, flush]);
	assert.ok(drained);
}
console.log("ok - shutdown waits for writes admitted before cache preparation");

{
	const { resolver, io } = setup();
	resolver.getJSON = async () => ({ results: [{ id: "W1", title: "Test" }] });
	io.writeJSON = async () => { throw Error("disk full"); };
	await assert.rejects(resolver.lookupWorks(["W1"]), /disk full/);
	assert.equal(resolver._cache.works?.W1, undefined);
	io.writeJSON = async () => {};
	assert.equal((await resolver.lookupWorks(["W1"]))[0].title, "Test");
}
console.log("ok - failed preview writes can be retried without stale in-memory answers");

{
	const { resolver, io } = setup();
	const started = Promise.withResolvers();
	const slow = Promise.withResolvers();
	const writes = [];
	io.writeJSON = async (path, data) => writes.push(structuredClone(data));
	resolver.getJSON = () => {
		started.resolve();
		return slow.promise;
	};

	// The newer request refreshes just one work from the first tab's batch.
	const first = resolver.lookupWorks(["W1", "W2"]);
	await started.promise;
	resolver.getJSON = async () => ({ results: [{ id: "W1", title: "Updated" }] });
	await resolver.lookupWorks(["W1"], { refresh: true });
	slow.resolve({ results: [{ id: "W1", title: "Old" }, { id: "W2", title: "Other" }] });
	const [updated, other] = await first;
	assert.equal(updated.title, "Updated");
	assert.equal(other.title, "Other");
	assert.equal(writes.at(-1).works.W1.title, "Updated");
	assert.equal(writes.at(-1).works.W2.title, "Other");
}
console.log("ok - a late preview batch preserves newer refreshes and unrelated works");

{
	const { resolver, io } = setup();
	const failedWrite = Promise.withResolvers();
	const successor = Promise.withResolvers();
	const started = Promise.withResolvers();
	let writes = 0;
	io.writeJSON = async () => {
		if (++writes === 1) return failedWrite.promise;
		started.resolve();
		await successor.promise;
	};

	// Start shutdown before the second save is admitted. Report the first
	// failure only after the later write has stopped touching cache.json.
	const first = assert.rejects(resolver.save(), /disk full/);
	let drained = false;
	const flushing = assert.rejects(resolver.flush(), /disk full/).then(() => { drained = true; });
	const second = resolver.save();
	failedWrite.reject(new Error("disk full"));
	await started.promise;
	await new Promise(resolve => setImmediate(resolve));
	assert.equal(drained, false);
	successor.resolve();
	await Promise.all([first, second, flushing]);
	assert.equal(drained, true);
}
console.log("ok - a failed save cannot release shutdown while another write is pending");

{
	const { resolver, zotero } = fixture();
	let cancelled = false;
	const errors = [];
	zotero.logError = error => errors.push(error.message);
	resolver._requests.add(() => { throw Error("private-title"); });
	resolver._requests.add(() => { cancelled = true; });
	resolver.cancelLookups();
	assert.equal(cancelled, true);
	assert.equal(resolver._requests.size, 0);
	assert.equal(errors.length, 1);
	assert.doesNotMatch(errors[0], /private-title/);
}
console.log("ok - one stale transport handle cannot block cancellation or leak the request");
