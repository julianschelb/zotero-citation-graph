/* Timeline measures the labels in GraphView, lays out papers here, then draws
 * headings and lanes in one pass. Each paper receives temporary x/y coordinates. */
(function () {
	"use strict";

	const LEFT_MARGIN = 34;
	const RIGHT_MARGIN = 100;
	const GAP_WIDTH = 18;

	function paperWidth(paper) {
		return paper._labelWidth + 2 * paper._r + 16;
	}

	function yearColumns(years, width) {
		// Compress empty year runs into one gap without changing the order.
		const gapCount = years.filter((year, index) => year - years[index - 1] > 1).length;
		const available = width - LEFT_MARGIN - RIGHT_MARGIN - gapCount * GAP_WIDTH;
		const columnWidth = Math.max(38, available / Math.max(1, years.length));
		const centers = new Map(), gaps = [];
		let x = LEFT_MARGIN + columnWidth / 2;
		for (const [index, year] of years.entries()) {
			const omitted = year - years[index - 1] - 1;
			if (omitted > 0) {
				gaps.push({ x: x - columnWidth / 2 + GAP_WIDTH / 2, years: omitted });
				x += GAP_WIDTH;
			}
			centers.set(year, x);
			x += columnWidth;
		}
		return { centers, gaps, width: Math.max(width, x - columnWidth / 2 + RIGHT_MARGIN) };
	}

	function placeLane(papers, centers, top) {
		papers.sort((a, b) => a.year - b.year || b.local - a.local || a.label.localeCompare(b.label));
		const rowEnds = [];
		let lastYear, row = 0, rowHeight = 26, width = 0;
		for (const paper of papers) {
			// Same-year papers must occupy different rows. Resume the search
			// below the previous paper instead of rechecking occupied rows.
			if (paper.year !== lastYear) row = 0;
			lastYear = paper.year;
			const left = centers.get(paper.year) - paper._r - 2;
			while (row < rowEnds.length && rowEnds[row] > left) row++;
			rowEnds[row] = left + paperWidth(paper);
			rowHeight = Math.max(rowHeight, 2 * paper._r + 4);
			width = Math.max(width, rowEnds[row] + 16);
			paper._row = row++;
		}
		for (const paper of papers) {
			paper.x = centers.get(paper.year);
			paper.y = top + 30 + rowHeight * paper._row + rowHeight / 2;
		}
		return { height: 30 + rowEnds.length * rowHeight + 8, width };
	}

	function placeUndated(papers, width, top) {
		const cell = papers.reduce((size, paper) => Math.max(size, paperWidth(paper)), 150);
		const rowHeight = papers.reduce((size, paper) => Math.max(size, paper._r * 2 + 4), 26);
		const perRow = Math.max(1, Math.floor((width - LEFT_MARGIN) / cell));
		papers.forEach((paper, index) => {
			paper.x = LEFT_MARGIN + paper._r + (index % perRow) * cell;
			paper.y = top + 32 + rowHeight / 2 + Math.floor(index / perRow) * rowHeight;
		});
		return 32 + Math.ceil(papers.length / perRow) * rowHeight;
	}

	function arrange(papers, groups, viewportWidth) {
		const dated = new Map(), undated = [];
		for (const paper of papers) {
			if (!paper.year) undated.push(paper);
			else {
				if (!dated.has(paper.g)) dated.set(paper.g, []);
				dated.get(paper.g).push(paper);
			}
		}

		// Every dated lane shares the same horizontal year coordinates.
		const years = [...new Set(papers.map(paper => paper.year).filter(Boolean))].sort((a, b) => a - b);
		const columns = yearColumns(years, Math.max(480, viewportWidth || 900));
		const lanes = [];
		let top = 38, width = columns.width;
		for (const group of groups) {
			const members = dated.get(group.key);
			if (!members) continue;
			const lane = placeLane(members, columns.centers, top);
			lanes.push({ group, top, height: lane.height });
			width = Math.max(width, lane.width);
			top += lane.height + 4;
		}

		// Undated papers sit below the axis, outside the dated lanes.
		const axisBottom = lanes.length ? top - 4 : 60;
		const undatedTop = undated.length ? top : null;
		if (undated.length) top += placeUndated(undated, width, top);
		const box = { x0: 0, y0: 0, x1: width, y1: top + 6 };
		return { lanes, axisBottom, undatedTop, box, centers: columns.centers, gaps: columns.gaps };
	}

	window.CGTimelineLayout = { arrange };
})();
