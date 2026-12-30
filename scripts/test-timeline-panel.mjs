#!/usr/bin/env node
// The arrangements of the library pane's Timeline at each boundary.
import { loadScript } from "./load-app-script.mjs";
import assert from "node:assert/strict";
import vm from "node:vm";

// ---------------------------------------------------------------- arrangements
const layoutPage = vm.createContext({});
layoutPage.window = layoutPage;
loadScript(layoutPage, "content/timelineLayout.js");
const { arrange, arrangePanel } = layoutPage.CGTimelineLayout;

const ROW = 27, DOT = 8, LABEL = 80;
// One column: 6 before the dot, the dot, 6 before the label, the label, 14 after it.
const COLUMN = 6 + 2 * DOT + 6 + LABEL + 14;
const groups = ["A", "B", "C"].map(key => ({ key, name: "Group " + key }));
let serial = 0;
const paper = (year, group = "A", local = 0) => {
	const id = String(++serial);
	return { id, year, g: group, local, label: "Paper " + id.padStart(5, "0"), _r: 5, _labelWidth: LABEL };
};
const pane = (width, rows, more = 0) => ({ width, height: rows * ROW + more, top: ROW, rowHeight: ROW, dot: DOT, minColumn: 72 });
// The page has its own Array. Lists read from it are copied before they are compared.
const cells = plan => plan.columns.flatMap(column => column.papers);
// Every paper has a place of its own, or belongs to exactly one counted year.
function reachable(papers, plan) {
	const counted = plan.spans.filter(span => span.collapsed).flatMap(span => span.papers);
	assert.equal(new Set([...cells(plan), ...counted]).size, papers.length, "no paper is left out");
	assert.equal(cells(plan).length + counted.length, papers.length, "no paper appears twice");
	assert.equal(new Set(cells(plan).map(item => item.x + "," + item.y)).size, cells(plan).length, "one place per paper");
	const bottom = plan.rows * ROW + ROW;
	for (const item of cells(plan)) assert.ok(item.y - ROW / 2 >= ROW && item.y + ROW / 2 <= bottom, "rows stay under the axis and inside the pane");
	for (const item of papers) assert.ok(Number.isFinite(item.x) && Number.isFinite(item.y));
}

{
	// Group A needs two rows in 2020, B and C one each: with headings 3 + 2 + 2 rows.
	const make = () => [paper(2019, "A"), paper(2020, "A", 3), paper(2020, "A"), paper(2020, "B"), paper(2021, "C"), paper(2021, "B")];
	const fit = make(), lanes = arrangePanel(fit, groups, pane(900, 7));
	assert.equal(lanes.mode, "lanes");
	assert.deepEqual(Array.from(lanes.lanes, lane => [lane.group.key, lane.row, lane.rows]), [["A", 0, 2], ["B", 3, 1], ["C", 5, 1]]);
	assert.deepEqual(fit.map(item => item._row), [1, 1, 2, 4, 6, 4], "a heading row, then the papers of each group");
	assert.equal(fit[1].x, fit[3].x, "one column per year");
	assert.ok(lanes.spans.every(span => span.columns === 1 && !span.collapsed));
	reachable(fit, lanes);

	// One pixel less leaves six full rows: the lanes no longer fit.
	const tight = make(), packed = arrangePanel(tight, groups, pane(900, 6, ROW - 1));
	assert.equal(packed.rows, 6);
	assert.equal(packed.mode, "packed");
	assert.equal(packed.lanes.length, 0, "no lane headings");
	assert.deepEqual(tight.slice(1, 4).map(item => [item._column, item._row]), [[0, 0], [0, 1], [0, 2]], "a year fills its rows from the top");
	reachable(tight, packed);
	assert.equal(arrangePanel(make(), groups, pane(900, 7, ROW - 1)).mode, "lanes", "a part of a row changes nothing");
	console.log("ok - lanes while every group fits under the axis, packed rows one row earlier");
}

{
	// Twelve papers in three rows take four columns: exactly the width of the pane.
	const year = count => Array.from({ length: count }, (_, i) => paper(2020, "ABC"[i % 3], i));
	const exact = year(12), packed = arrangePanel(exact, groups, pane(4 * COLUMN, 3));
	assert.equal(packed.mode, "packed");
	assert.deepEqual(Array.from(packed.spans, span => [span.columns, span.width, span.collapsed]), [[4, 4 * COLUMN, false]]);
	assert.equal(packed.width, 4 * COLUMN, "nothing to scroll");
	assert.equal(cells(packed).map(item => item.g).join(""), "AAAABBBBCCCC", "groups stay together");
	assert.ok(cells(packed)[0].local > cells(packed)[1].local, "most cited first within a group");
	reachable(exact, packed);

	// One more paper needs a fifth column. The year shows its count instead.
	const over = year(13), counted = arrangePanel(over, groups, pane(4 * COLUMN, 3));
	assert.deepEqual(Array.from(counted.spans, span => [span.collapsed, span.papers.length, span.columns]), [[true, 13, 1]]);
	assert.equal(counted.width, 4 * COLUMN, "a count never needs scrolling");
	assert.equal(cells(counted).length, 0);
	reachable(over, counted);

	// Only the year that is too wide is counted. Its neighbours keep their papers.
	const mixed = [...year(13), paper(2021), paper(2023)], plan = arrangePanel(mixed, groups, pane(4 * COLUMN, 3));
	assert.deepEqual(Array.from(plan.spans, span => span.collapsed), [true, false, false]);
	assert.deepEqual(Array.from(plan.gaps, gap => gap.years), [1], "the empty year in between is one gap");
	assert.ok(plan.spans.every(span => span.width <= 4 * COLUMN), "no year is wider than the pane");
	reachable(mixed, plan);

	// Too low for a single row: every year is a count, and every paper still belongs to one.
	const low = [...year(5), paper(2021)], flat = arrangePanel(low, groups, pane(600, 0, ROW - 1));
	assert.ok(flat.spans.every(span => span.collapsed));
	reachable(low, flat);
	console.log("ok - a year as wide as the pane keeps its papers, one more paper turns it into a count");
}

{
	const dated = [paper(2020), paper(2022, "B")], loose = [paper(null, "B"), paper(0, "A"), paper(undefined, "C")];
	const all = [...loose, ...dated], plan = arrangePanel(all, groups, pane(1200, 12));
	assert.deepEqual(Array.from(plan.spans, span => span.label), ["2020", "2022", "No year"]);
	assert.equal(plan.spans.at(-1).papers.length, 3);
	assert.equal(plan.gaps.length, 1, "no gap before the papers without a year");
	assert.equal(plan.mode, "lanes");
	assert.ok(loose.every(item => item.x > dated[1].x), "after the last year");
	assert.equal(new Set(loose.map(item => item._row)).size, 3, "in the lane of their group");
	reachable(all, plan);
	const many = Array.from({ length: 9 }, () => paper(null)), narrow = arrangePanel([paper(2020), ...many], groups, pane(2 * COLUMN, 3));
	assert.deepEqual(Array.from(narrow.spans, span => span.collapsed), [false, true], "papers without a year follow the same rules");

	const none = arrangePanel([], groups, pane(640, 5));
	assert.deepEqual([none.mode, none.spans.length, none.columns.length, none.width], ["empty", 0, 0, 640]);

	// One paper, and one year of several, use the pane without anything to scroll to.
	const single = [paper(2021)], one = arrangePanel(single, groups, pane(640, 5));
	assert.deepEqual([one.width, one.spans[0].x, one.spans[0].width, one.columns.length], [640, 0, 640, 1]);
	assert.equal(single[0].x, 6 + DOT, "the dot stays where a column starts");
	assert.equal(single[0]._r, 5, "and keeps its size");
	const year = [paper(2021), paper(2021), paper(2021, "B")], same = arrangePanel(year, groups, pane(640, 2));
	assert.deepEqual([same.mode, same.width, same.spans[0].columns, same.spans[0].width], ["packed", 640, 2, 640]);
	assert.equal(same.columns[1].x, COLUMN, "columns keep their width when a year is stretched");
	const few = [paper(2019), paper(2020), paper(2021)], spread = arrangePanel(few, groups, pane(1000, 5));
	assert.equal(spread.width, 1000);
	assert.equal(spread.spans.reduce((sum, span) => sum + span.width, 0), 1000, "the years share the spare width");
	console.log("ok - papers without a year, an empty result, one paper and one year");
}

{
	// Collections hold up to 10,000 papers. 3,000 over forty years, in twelve groups.
	const twelve = Array.from({ length: 12 }, (_, i) => ({ key: "g" + i, name: "Group " + i }));
	const large = count => Array.from({ length: count }, (_, i) => paper(1985 + i % 40, "g" + i % 12, i % 17));
	const timed = (count, size) => {
		let best = Infinity, plan;
		// The fastest of three runs: a collection pause must not fail the suite.
		for (let run = 0; run < 3; run++) {
			const papers = large(count), start = performance.now();
			plan = arrangePanel(papers, twelve, size);
			best = Math.min(best, performance.now() - start);
			reachable(papers, plan);
		}
		return { best, plan };
	};
	const tall = timed(3000, pane(1400, 28));
	assert.equal(tall.plan.mode, "packed");
	assert.ok(tall.plan.spans.every(span => !span.collapsed && span.columns === 3));
	assert.ok(tall.best < 300, `3,000 papers arranged in ${tall.best.toFixed(1)} ms`);
	const small = timed(3000, pane(650, 4));
	assert.ok(small.plan.spans.every(span => span.collapsed && span.papers.length === 75), "a small pane counts every year");
	assert.ok(small.plan.width < 5 * 650);
	const most = timed(10000, pane(1400, 28));
	assert.ok(most.best < 1000, `10,000 papers arranged in ${most.best.toFixed(1)} ms`);
	console.log(`ok - 3,000 papers arranged in ${tall.best.toFixed(1)} ms and 10,000 in ${most.best.toFixed(1)} ms`);
}

{
	// The Timeline of a tab keeps the arrangement it had before the pane got its own.
	const rows = [[1995, "A", 3, 60, 9], [2003, "B", 0, 90, 5], [2003, "A", 1, 75, 7], [2019, "A", 4, 82, 10], [2019, "A", 2, 110, 8],
		[2019, "B", 0, 64, 5], [2019, "C", 6, 95, 12], [2020, "C", 1, 70, 7], [2020, "C", 1, 88, 7], [2020, "B", 9, 101, 14],
		[null, "A", 0, 77, 5], [null, "C", 2, 93, 8], [2021, "B", 0, 58, 5]];
	const make = () => rows.map(([year, g, local, width, r], i) => ({ id: String(i + 1), year, g, local, label: "P" + String(i + 1).padStart(2, "0"), _labelWidth: width, _r: r }));
	const papers = make(), layout = arrange(papers, groups, 594);
	const round = value => Math.round(value * 10) / 10;
	assert.deepEqual(papers.map(item => [round(item.x), item.y]), [[76.4, 81], [179.2, 204], [179.2, 81], [282, 107], [282, 133], [282, 236],
		[282, 308], [366.8, 336], [366.8, 364], [366.8, 204], [39, 435], [192, 435], [451.6, 236]]);
	assert.deepEqual(Array.from(layout.lanes, lane => [lane.top, lane.height]), [[38, 116], [158, 102], [264, 122]]);
	assert.deepEqual([layout.axisBottom, layout.undatedTop, layout.box.x1, layout.box.y1], [386, 390, 594, 454]);
	assert.deepEqual(Array.from(layout.gaps, gap => [round(gap.x), gap.years]), [[127.8, 7], [230.6, 15]]);
	// Arranging the same papers for the pane first changes nothing for the tab.
	const again = make();
	arrangePanel(again, groups, pane(594, 14));
	arrange(again, groups, 594);
	assert.deepEqual(again.map(item => [item.x, item.y]), papers.map(item => [item.x, item.y]));
	console.log("ok - the Timeline of a tab is arranged as before");
}
