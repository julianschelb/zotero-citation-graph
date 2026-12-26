// A small ASCII PDF with two different pages, so the attachment test is self-contained.
export function makePDF() {
	const objects = ["<< /Type /Catalog /Pages 2 0 R >>", "<< /Type /Pages /Kids [3 0 R 5 0 R] /Count 2 >>"];
	for (const x of [30, 120]) {
		const stream = `${x} 80 50 50 re f\n`;
		objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Resources << >> /Contents ${objects.length + 2} 0 R >>`,
			`<< /Length ${stream.length} >>\nstream\n${stream}endstream`);
	}
	let pdf = "%PDF-1.4\n";
	const entries = ["0000000000 65535 f \n"];
	for (const object of objects) {
		entries.push(`${String(pdf.length).padStart(10, "0")} 00000 n \n`);
		pdf += `${entries.length - 1} 0 obj\n${object}\nendobj\n`;
	}
	return pdf + `xref\n0 ${entries.length}\n${entries.join("")}trailer\n<< /Size ${entries.length} /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF\n`;
}
