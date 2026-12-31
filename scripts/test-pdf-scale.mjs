import assert from "node:assert/strict";
import test from "node:test";
import vm from "node:vm";
import { loadScript } from "./load-app-script.mjs";
import { scaleLibrary, scalePDF } from "./pdf-scale-fixture.mjs";

test("Each benchmark PDF cites three of 5000 papers, including one in a different collection", () => {
	const library = scaleLibrary();
	const { items, targets, additional } = library;
	assert.equal(new Set(items.map(item => item.title)).size, 5000);
	assert.equal(new Set(items.map(item => item.doi)).size, 5000);
	assert.equal(targets.length, 300);
	for (const [index, cited] of targets.entries()) {
		assert.equal(new Set(cited).size, 3);
		assert.ok(!cited.includes(index));
		assert.ok(cited.some(target => items[target].group !== items[index].group));
		const pdf = scalePDF(library, index);
		assert.match(pdf, /^%PDF-1\.4/);
		assert.match(pdf, /\/Count 6\b/);
		const dois = pdf.split("(References)").at(-1).match(/10\.5555\/[a-z0-9-]+/g);
		const expected = cited.map(target => items[target].doi);
		if (!index) expected.push(additional.doi);
		assert.deepEqual(dois, expected);
	}
});

test("The responsiveness check includes the first and last gap, even if the operation never yields", async () => {
	const scope = vm.createContext({});
	loadScript(scope, "dev/scenarios/pdf-scale.js");
	let now = 0, tick = null;
	const win = {
		performance: { now: () => now },
		setInterval(callback) { tick = callback; return 7; },
		clearInterval(id) { assert.equal(id, 7); tick = null; }
	};
	for (const gaps of [[110], [105, 5, 6], [5, 130, 6], [10, 5, 120]]) {
		const result = await scope.measure(win, () => {
			for (const [index, delay] of gaps.entries()) {
				now += delay;
				if (index + 1 < gaps.length) tick();
			}
		});
		assert.equal(result.maxGap, Math.max(...gaps));
		assert.equal(result.milliseconds, gaps.reduce((sum, n) => sum + n));
		assert.equal(result.ticks, gaps.length - 1);
		assert.equal(tick, null);
	}
	await assert.rejects(scope.measure(win, () => { throw Error("failed read"); }), /failed read/);
	assert.equal(tick, null);
});
