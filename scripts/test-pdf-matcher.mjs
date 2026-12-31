// Run the historical examples and the additional regressions against the packaged worker.
import assert from "node:assert/strict";
import test from "node:test";
import "../experiments/pdf-references/check.mjs";
import { candidate, citationsIn, cleanTitle } from "../experiments/pdf-references/matcher.mjs";

const title = "Tracking seasonal movements of arctic seabirds across five decades";
function find(text, fields = {}) {
	const target = candidate({ key: "CITED", title, date: "2017", creators: [{ lastName: "Sand" }, { lastName: "North" }], ...fields });
	return citationsIn(text, [target], "SOURCE")[0];
}

test("A longer DOI suffix is a different work, even if a shorter one also appears later", () => {
	const doi = "10.1234/abc.41";
	for (const suffix of ["8", ".2", "b", "-rev"]) assert.equal(find(doi + suffix, { doi }), undefined);
	assert.equal(find(doi + "8 and " + doi + ".", { doi }).how, "doi");
});

test("Distinguish numbered parts, competing DOIs and repeated surveys", () => {
	const series = title + " Part II";
	assert.equal(find("Sand 2017. " + series + "I.", { title: series }), undefined);
	assert.equal(find("Sand 2017. " + series + ".", { title: series }).certainty, "certain");
	assert.equal(find("Sand 2017. " + title.replace("seabirds", "seals") + ". DOI:10.5555/aa1", { doi: "10.5555/aa2" }), undefined);
	assert.equal(find("Sand 2017. " + title + " 2016.", { title: title + " 2017" }), undefined);
});

test("Remove sustained line numbers, including a number joined to a word", () => {
	const lines = Array.from({ length: 60 }, (_, i) => "Line of manuscript long enough to reach the margin " + (i + 1));
	lines[51] = "Sand and North. 2017. Tracking seasonal movements of arctic52";
	lines[52] = "seabirds across five decades. Journal of observations. 53";
	const hit = find(lines.join("\n"));
	assert.equal(hit.how, "title");
	assert.ok(hit.evidence.includes("arctic52 seabirds"));
});

test("A missing subtitle needs independent support from authors and year", () => {
	const lead = "Mapping the seasonal movements of arctic seabirds";
	const paper = { title: lead + ": a field manual for volunteer teams in the far north" };
	assert.equal(find("Sand and North. 2017. " + lead, paper).certainty, "likely");
	assert.equal(find("Sand and North. 1992. " + lead, paper), undefined);
	assert.equal(find("Moss. 2017. " + lead, paper), undefined);
	const model = { title: title + " with Sensor-3" };
	assert.equal(find("Sand and North. 2017. Sensor-3: " + title, model).certainty, "likely");
	assert.equal(find("Sand and North. 2017. Sensor-2: " + title, model), undefined);
});

test("Preserve non-Latin titles, tolerate invalid entities and skip a duplicate of the citing work", () => {
	const cyrillic = "Сезонные перемещения северных морских птиц в течение пяти десятилетий";
	assert.equal(find("Sand 2017. " + cyrillic, { title: cyrillic }).certainty, "certain");
	assert.equal(cleanTitle("bad &#99999999;"), "bad &#99999999;");
	const first = candidate({ title, key: "OWN", doi: "10.1234/abc.41" });
	const duplicate = candidate({ title: "An alternate title", key: "COPY", doi: "10.1234/abc.41" });
	assert.deepEqual(citationsIn("10.1234/abc.41", [duplicate], "OWN", first), []);
});
