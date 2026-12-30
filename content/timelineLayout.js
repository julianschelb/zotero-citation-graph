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

	// ---------------------------------------------------------------- library pane
	// In the library the Timeline scrolls sideways only. Rows keep Zotero's
	// height, so the rows that fit under the axis decide the arrangement.
	// A column keeps a strip free before its dots. A line of the selection comes down that
	// strip and reaches its paper along the row: a corner, a straight piece, the arrowhead.
	const CELL_START = 30;
	const LABEL_GAP = 6;
	const CELL_END = 6;
	// Where a line runs in that strip, measured from the start of the column. The lines that
	// arrive at a selected paper have a lane of their own there and in the gaps between the
	// rows, LANE beside the lines that leave one. So two colours never lie on each other.
	const LINE_LEAD = 4;
	const LANE = 4;
	const CORNER = 4;
	// Under the last row its own lines still need the height of a gap.
	const ROOM_BELOW = 4;
	const mostCited = (a, b) => b.local - a.local || a.label.localeCompare(b.label);

	function yearSpans(papers) {
		const byYear = new Map();
		for (const paper of papers) {
			const year = paper.year || null;
			if (!byYear.has(year)) byYear.set(year, []);
			byYear.get(year).push(paper);
		}
		// Papers without a year form the last group.
		const years = [...byYear.keys()].sort((a, b) => (a ?? Infinity) - (b ?? Infinity));
		return years.map((year, index) => ({ index, year, label: year ? String(year) : "No year", papers: byYear.get(year) }));
	}

	/** One lane per group: a heading row, then as many rows as its fullest year needs. */
	function groupLanes(spans, groups) {
		const needed = new Map();
		for (const span of spans) {
			const counts = new Map();
			for (const paper of span.papers) counts.set(paper.g, (counts.get(paper.g) || 0) + 1);
			for (const [group, count] of counts) needed.set(group, Math.max(needed.get(group) || 0, count));
		}
		const lanes = [];
		let row = 0;
		for (const group of groups) {
			const rows = needed.get(group.key);
			if (!rows) continue;
			lanes.push({ group, row, rows });
			row += rows + 1;
			needed.delete(group.key);
		}
		// A paper of an unknown group has no lane. Packed rows still show it.
		return { lanes, rows: needed.size ? Infinity : row };
	}

	function fillLanes(span, lanes) {
		const sorted = [];
		for (const lane of lanes) {
			const members = span.papers.filter(paper => paper.g === lane.group.key).sort(mostCited);
			members.forEach((paper, index) => {
				paper._column = 0;
				paper._row = lane.row + 1 + index;
			});
			sorted.push(...members);
		}
		span.papers = sorted;
		return 1;
	}

	/** Fill the rows from top to bottom, one column after the other. Groups stay together. */
	function fillRows(span, order, rows) {
		const place = paper => order.get(paper.g) ?? order.size;
		span.papers.sort((a, b) => place(a) - place(b) || mostCited(a, b));
		span.papers.forEach((paper, index) => {
			paper._column = Math.floor(index / rows);
			paper._row = index % rows;
		});
		return Math.ceil(span.papers.length / rows);
	}

	// A year wider than the pane would need more than one pane of scrolling
	// by itself. It shows its number of papers instead.
	function sizeSpan(span, columns, { width, dot, minColumn }) {
		const widest = span.papers.reduce((most, paper) => Math.max(most, paper._labelWidth), 0);
		span.columnWidth = Math.max(minColumn, CELL_START + 2 * dot + LABEL_GAP + widest + CELL_END);
		span.columns = columns;
		span.width = columns * span.columnWidth;
		span.collapsed = span.width > width;
		if (!span.collapsed) return;
		span.columns = 1;
		span.columnWidth = span.width = minColumn;
	}

	/** Years follow each other without the empty years in between, as in the tab. */
	function positionSpans(spans, paneWidth) {
		const natural = spans.reduce((sum, span) => sum + span.width, 0) +
			GAP_WIDTH * spans.filter((span, index) => span.year - spans[index - 1]?.year > 1).length;
		// Few years share the spare width. Their papers keep their size.
		const spare = Math.max(0, paneWidth - natural);
		const share = Math.floor(spare / Math.max(1, spans.length));
		const gaps = [];
		let x = 0;
		for (const [index, span] of spans.entries()) {
			const omitted = span.year - spans[index - 1]?.year - 1;
			if (omitted > 0) {
				gaps.push({ x, years: omitted });
				x += GAP_WIDTH;
			}
			span.x = x;
			span.width += index === spans.length - 1 ? spare - share * index : share;
			x += span.width;
		}
		return { gaps, width: Math.max(x, paneWidth) };
	}

	/** The columns in reading order, for drawing a part of them and for the arrow keys. */
	function placePapers(spans, { top, rowHeight, dot }) {
		const columns = [];
		for (const span of spans) {
			span.first = columns.length;
			for (let column = 0; column < span.columns; column++) {
				columns.push({ span, x: span.x + column * span.columnWidth, width: span.collapsed ? span.width : span.columnWidth, papers: [] });
			}
			for (const paper of span.papers) {
				paper._span = span;
				// A paper in a counted year has no place of its own.
				const cell = span.collapsed ? null : columns[span.first + paper._column];
				cell?.papers.push(paper);
				paper.x = cell ? cell.x + CELL_START + dot : span.x + span.width / 2;
				paper.y = top + ((cell ? paper._row : 0) + 0.5) * rowHeight;
			}
		}
		return columns;
	}

	/**
	 * @param {Object[]} papers - with their measured label width
	 * @param {Object[]} groups - in the order of the lanes
	 * @param {Object} pane - width and height (the rows under the axis) of the pane, top of the first row,
	 *   rowHeight, dot (the room for a dot, as a radius) and minColumn (the narrowest year)
	 */
	function arrangePanel(papers, groups, pane) {
		const spans = yearSpans(papers);
		const rows = Math.max(0, Math.floor((pane.height - ROOM_BELOW) / pane.rowHeight));
		const { lanes, rows: laneRows } = groupLanes(spans, groups);
		const inLanes = laneRows <= rows;
		const order = new Map(groups.map((group, index) => [group.key, index]));
		for (const span of spans) {
			sizeSpan(span, inLanes ? fillLanes(span, lanes) : fillRows(span, order, rows), pane);
		}
		const { gaps, width } = positionSpans(spans, pane.width);
		const columns = placePapers(spans, pane);
		const mode = !spans.length ? "empty" : inLanes ? "lanes" : "packed";
		return {
			mode, rows, width, spans, gaps, columns, lanes: inLanes ? lanes : [], labelX: pane.dot + LABEL_GAP,
			rowHeight: pane.rowHeight, inset: CELL_START, lead: CELL_START + pane.dot - LINE_LEAD,
			// Low rows leave less room between the icons of two rows.
			lane: Math.max(2, Math.min(LANE, pane.rowHeight - 19))
		};
	}

	/**
	 * The line between two papers of the pane, as an SVG path. A straight line would cross
	 * the labels of the rows between them. This one leaves its paper through the gap under
	 * the row, follows the gap, and reaches the other paper from the free strip at the start
	 * of its column. Each row has its own gap, under it, so lines from two rows meet at that strip only.
	 * The last piece runs straight along the row for longer than an arrowhead.
	 * @param {Object} plan - from arrangePanel()
	 * @param {number} reach - how far before the centre of the second paper the line ends
	 * @param {boolean} arriving - the line ends at a selected paper, so it takes the first lane
	 */
	function panelLine(from, to, plan, reach, arriving) {
		const gap = from.y + plan.rowHeight / 2 + (arriving ? -0.5 : 0.5) * plan.lane;
		const strip = to.x - plan.lead + (arriving ? 0 : LANE);
		return rounded([[from.x, from.y + from._r + 1], [from.x, gap], [strip, gap], [strip, to.y], [to.x - reach, to.y]]);
	}

	function rounded(points) {
		let path = "M" + points[0];
		for (let i = 1; i < points.length - 1; i++) {
			const [x, y] = points[i];
			const before = Math.hypot(x - points[i - 1][0], y - points[i - 1][1]);
			const after = Math.hypot(points[i + 1][0] - x, points[i + 1][1] - y);
			// The piece at the dot has no second corner to share its length with.
			const radius = Math.min(CORNER, i === 1 ? before - 0.5 : before / 2, after / 2);
			if (!radius) continue;
			const start = [x + (points[i - 1][0] - x) / before * radius, y + (points[i - 1][1] - y) / before * radius];
			const end = [x + (points[i + 1][0] - x) / after * radius, y + (points[i + 1][1] - y) / after * radius];
			path += ` L${start} Q${x},${y} ${end}`;
		}
		return path + " L" + points.at(-1);
	}

	window.CGTimelineLayout = { arrange, arrangePanel, panelLine };
})();
