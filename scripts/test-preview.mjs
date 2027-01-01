import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

const papers = Array.from({ length: 10 }, (_, index) => ({
	id: index + 1, libraryID: 1, title: "Paper " + (index + 1), year: 2000 + index, getField: () => ""
}));
const context = vm.createContext({ CitationGraphResolver: { meta: paper => paper } });
for (const name of ["citations", "preview"]) {
	loadScript(context, "src/" + name + ".js");
}
const Preview = context.CitationGraphPreview;
assert.deepEqual(Array.from(Preview.sample(papers), item => item.id), [1, 3, 6, 8, 10]);
assert.equal(Preview.sample(papers.slice(0, 5)).length, 5);
assert.equal(Preview.sample([]).length, 0);

const win = {};
const body = {
	isConnected: true,
	replaceChildren(graph) { this.graph = graph; },
	ownerDocument: {
		defaultView: { top: win },
		createElementNS() { return this.createElement(); },
		createElement() {
			return {
				dataset: {}, style: { setProperty() {} }, children: [],
				addEventListener(type, callback) { this[type] = callback; },
				setAttribute(name, value) { this[name] = value; },
				append(...children) { this.children.push(...children); }
			};
		}
	}
};
const opened = [];
const plugin = {
	_tabs: new Map(), tabOf: () => null,
	openLocalGraph: (item, window) => opened.push({ item, window }),
	string: (key, args) => key.replace("citation-graph-section-", "") + (args ? " " + args.count : "")
};
const focus = { id: 11, libraryID: 1, title: "Focus", getField: () => "Jones" };
const section = new Preview(plugin, body, focus);
body._cgSection = section;
// A title is its first word in an element of its own, then the rest as text.
const pieces = title => title.children.map(child => typeof child === "string" ? child : [child.className, child.textContent]);
for (const [side, itemType, year] of [["focus", "conferencePaper", 2007], ["citing", "book"], ["references"]]) {
	const node = section.node({ id: 5, getField: () => "Lee et al.", itemType, year, title: "Test" }, side, 36);
	const [title, meta] = node.children[0].children;
	const [icon, name, date] = meta.children;
	assert.deepEqual(pieces(title), [["cg-mini-word", "Test"]]);
	assert.equal(name.textContent, "Lee");
	assert.equal(icon.dataset.itemType, itemType || "journalArticle");
	assert.equal(icon["aria-hidden"], "true");
	assert.equal(date?.textContent, year);
	assert.equal(node["aria-label"], "Test\nLee" + (year ? " " + year : ""));
}
assert.equal(section.node({ id: 5, getField: () => "" }, "references", 50)["aria-label"], "untitled");
console.log("ok - item icons in preview labels retain names, years and accessible titles");

// A first word that is wider than its column ends in an ellipsis and is not cut in two.
// It may still break after its first hyphen, and the pieces together are the title.
for (const [text, first] of [["Levenshtein Transformer", "Levenshtein"], ["Semi-Autoregressive Text Editing", "Semi-"],
	["Transformation‐Based Learning", "Transformation‐"], ["EdiT5: Semi-Autoregressive", "EdiT5:"], ["– A dash first", "–"], ["Word", "Word"]]) {
	const parts = pieces(section.title(text));
	assert.deepEqual(parts[0], ["cg-mini-word", first], text);
	assert.equal(parts.map(part => typeof part === "string" ? part : part[1]).join(""), text, "nothing of the title is lost");
	assert.equal(parts.length, first.length < text.length ? 2 : 1);
}
assert.deepEqual(pieces(section.title("  leading space")), ["  leading space"]);
assert.deepEqual(pieces(section.title("")), []);
console.log("ok - the first word of a preview title stays in one piece");

// Each side has its own five-paper limit, even when the other side is empty.
for (const [left, right] of [[0, 0], [1, 0], [4, 5], [3, 6], [9, 0], [10, 7]]) {
	section.render({ cites: papers.slice(0, left), citedBy: papers.slice(0, right) });
	const child = name => body.graph.children.find(node => node.className === name);
	const overflow = child("cg-mini-overflow")?.children || [];
	assert.equal(overflow.length, Number(left > 5) + Number(right > 5));
	for (const [side, count, key] of [["references", left, "cites"], ["citing", right, "cited-by"]]) {
		const more = overflow.find(button => button.className.endsWith(side));
		if (count <= 5) assert.equal(more, undefined);
		else {
			assert.equal(more.textContent, "preview-more " + (count - 5));
			assert.ok(more["aria-label"].includes(key + " " + count));
			await more.click();
			assert.deepEqual(opened.pop(), { item: focus, window: win });
		}
	}

	const plot = child("cg-mini-plot");
	if (!left && !right) {
		assert.equal(plot, undefined);
		assert.equal(child("cg-mini-caption").textContent, "preview-none");
		continue;
	}
	const [svg, ...buttons] = plot.children;
	assert.equal(svg.children.length, Math.min(5, left) + Math.min(5, right));
	assert.equal(buttons.length, svg.children.length + 1);
	const mid = Number(svg.viewBox.split(" ")[3]) / 2;
	for (const path of svg.children) {
		const [, y] = path.d.match(/^M\d+ ([\d.]+) H/);
		assert.match(path.d, /H50$/);
		if (Number(y) !== mid) assert.match(path.d, /Q.*V.*Q/, "two rounded elbows");
	}
}
console.log("ok - horizontal preview connections and independent links to show more papers on both sides");

// Only the centre button should expand the graph. Neighbours navigate to their
// own record, and clicks from a replaced item pane must do nothing.
const selected = [];
plugin.selectItem = id => selected.push(id);
context.CitationGraphModel = { neighbours: async () => ({ cites: [papers[0]], citedBy: [papers[1]] }) };
await section.node(papers[0], "references", 50).click();
await section.node(papers[1], "citing", 50).click();
assert.deepEqual(selected, [1, 2]);
const centre = section.node(focus, "focus", 50);
await centre.click();
assert.deepEqual(opened.pop(), { item: focus, window: win });
body._cgSection = null;
await centre.click();
assert.equal(opened.length, 0);
console.log("ok - preview clicks respect the active paper and target");

{
	const links = {
		cites: new Map([[1, { via: ["pdf"] }]]),
		citedBy: new Map([[2, { via: ["openalex", "pdf"] }]])
	};
	section.render({ cites: [papers[0]], citedBy: [papers[1]], links });
	const child = name => body.graph.children.find(node => node.className === name);
	assert.equal(child("cg-mini-caption"), undefined, "sources belong to each paper");
	const [svg, pdf, joint] = child("cg-mini-plot").children;
	assert.equal(svg.children[0]["data-pdf-only"], "");
	assert.equal(svg.children[1]["data-pdf-only"], undefined);
	assert.match(pdf["aria-label"], /PDF$/);
	assert.match(joint["aria-label"], /OpenAlex, PDF$/);
}
console.log("ok - the preview names mixed sources and exposes them on each keyboard target");
