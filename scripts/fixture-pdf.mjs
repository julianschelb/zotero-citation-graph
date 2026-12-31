// A small ASCII PDF with two different pages, so the attachment test is self-contained.
export function makePDF() {
	const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>"];
	for (const x of [30, 120]) {
		const stream = `${x} 80 50 50 re f\n`;
		objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Resources << >> /Contents ${objects.length + 2} 0 R >>`,
			`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
	}
	return serialize(objects);
}

// A readable two-page handout from the offline fixture. The sample text
// is an excerpt, so mark it clearly and leave the second page for notes.
export function makeReadingSheet(item) {
	const clean = value => String(value).normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
		.replace(/[\u2013\u2014]/g, "-").replace(/[^ -~]/g, " ").replace(/\s+/g, " ").trim();
	const text = (value, y, size, font = "Body") => {
		const safe = clean(value).replace(/[()\\]/g, "\\$&");
		return `BT /${font} ${size} Tf 48 ${y} Td (${safe}) Tj ET\n`;
	};
	const lines = (value, length, y, size, font) => {
		const words = clean(value).split(" ");
		const rows = [""];
		for (const word of words) {
			if (rows.at(-1).length + word.length > length) rows.push("");
			rows[rows.length - 1] += word + " ";
		}
		return rows.map((row, i) => text(row, y - i * (size + 6), size, font)).join("");
	};
	const author = item.authors[0].split(",")[0] + (item.authors.length > 1 ? " et al." : "");
	const header = "0.12 0.35 0.56 rg 48 723 499 3 re f\n" +
		text("CITATION GRAPH    /    SAMPLE READING SHEET", 741, 10, "Bold") +
		"0.10 0.15 0.23 rg\n" + lines(item.title, 39, 681, 20, "Bold") +
		text(author + " (" + item.year + ")     /     " + item.group, 562, 12);
	// The fixture truncates long abstracts at 600 characters.
	const excerpt = clean(item.abstract).replace(/([.!?])[^.!?]*$/, "$1");
	const page1 = text("Abstract excerpt", 498, 14, "Bold") + lines(excerpt, 75, 469, 11);
	let page2 = text("Reading notes", 498, 14, "Bold") + text("Which other paper would you compare with this one?", 469, 12);
	for (let y = 425; y >= 90; y -= 28) page2 += `0.82 0.86 0.90 rg 48 ${y} 499 0.6 re f\n`;
	const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>"];
	for (const [i, body] of [page1, page2].entries()) {
		const stream = header + body + "0.12 0.35 0.56 rg\n" + text("Sample PDF     /     " + (i + 1) + " of 2", 40, 10);
		objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 792] /Resources << /Font << /Body 7 0 R /Bold 8 0 R >> >> /Contents ${objects.length + 2} 0 R >>`,
			`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
	}
	for (const font of ["Helvetica", "Helvetica-Bold"]) objects.push(`<< /Type /Font /Subtype /Type1 /BaseFont /${font} >>`);
	return serialize(objects);
}

// A scanned page: one bitonal CCITT Group 4 image, which pdf.js decodes with a
// separate decoder file. Every row is white, black and white in thirds.
export function makeScan() {
	const rows = 30;
	// The first row spells out its two runs. Each later row repeats the three edges above it.
	const bits = "001" + "10011" + "000101" + "1" + "111".repeat(rows - 1);
	const hex = bits.padEnd(Math.ceil(bits.length / 8) * 8, "0").match(/.{8}/g)
		.map(byte => parseInt(byte, 2).toString(16).padStart(2, "0")).join("") + ">";
	const draw = "q 595 0 0 792 0 0 cm /Scan Do Q\n";
	return serialize([
		"<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
		"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 792] /Resources << /XObject << /Scan 5 0 R >> >> /Contents 4 0 R >>",
		`<< /Length ${draw.length} >>\nstream\n${draw}endstream`,
		`<< /Type /XObject /Subtype /Image /Width 24 /Height ${rows} /ColorSpace /DeviceGray /BitsPerComponent 1 ` +
			`/Filter [/ASCIIHexDecode /CCITTFaxDecode] /DecodeParms [null << /K -1 /Columns 24 /Rows ${rows} /EndOfBlock false >>] ` +
			`/Length ${hex.length} >>\nstream\n${hex}\nendstream`
	]);
}

function serialize(objects) {
	let pdf = "%PDF-1.4\n";
	const entries = ["0000000000 65535 f \n"];
	for (const object of objects) {
		entries.push(`${String(pdf.length).padStart(10, "0")} 00000 n \n`);
		pdf += `${entries.length - 1} 0 obj\n${object}\nendobj\n`;
	}
	return pdf + `xref\n0 ${entries.length}\n${entries.join("")}trailer\n<< /Size ${entries.length} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`;
}

// A text-layer PDF for offline citation tests. Each page uses the same
// built-in font. Long books put their bibliography on the very last page.
export function makeReferencePDF(references, { pages = 1, body = "" } = {}) {
	const kids = Array.from({ length: pages }, (_, index) => (3 + 2 * index) + " 0 R");
	const font = 3 + 2 * pages;
	const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [" + kids.join(" ") + "] /Count " + pages + " >>"];
	for (let index = 0; index < pages; index++) {
		const text = typeof body === "function" ? body(index) : body;
		const lines = [text || "Reading sample, page " + (index + 1)];
		if (index === pages - 1 && references.length) lines.push("References", ...references);
		const rows = lines.flatMap(referenceLines);
		if (rows.length > 58) throw Error("Reference fixture needs a shorter page");
		const stream = "BT /Body 9 Tf 11 TL 40 748 Td\n" + rows.join("") + "ET\n";
		objects.push(
			"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 792] /Resources << /Font << /Body " +
				font + " 0 R >> >> /Contents " + (objects.length + 2) + " 0 R >>",
			"<< /Length " + stream.length + " >>\nstream\n" + stream + "endstream"
		);
	}
	objects.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
	return serialize(objects);
}

function referenceLines(value) {
	const plain = String(value).normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
		.replace(/[^ -~]/g, " ").trim();
	const rows = [""];
	for (const word of plain.split(/\s+/)) {
		if (rows.at(-1).length + word.length > 82) rows.push("");
		rows[rows.length - 1] += word + " ";
	}
	return rows.map(row => "(" + row.trim().replace(/[()\\]/g, "\\$&") + ") Tj T*\n");
}
