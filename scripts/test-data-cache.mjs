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
