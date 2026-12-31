/* Read only attachments already on this computer. The index knows the number
 * of pages it covered. Never change Zotero's own indexing preference or cache. */
/* global CitationGraphDeskFiles, IOUtils, PathUtils, Zotero */
"use strict";

var CitationGraphPDFText = {
	async files(paper, stopped) {
		const files = [];
		for (const id of paper.getAttachments()) {
			if (stopped()) return null;
			const attachment = Zotero.Items.get(id);
			if (!attachment?.isPDFAttachment() || attachment.deleted || attachment.libraryID !== paper.libraryID) continue;
			try {
				const info = await CitationGraphDeskFiles.pdfInfo(attachment);
				if (info) files.push({ attachment, ...info });
			}
			catch {
				// A locked file should not hide a second local copy.
				files.push({ attachment, error: true });
			}
		}
		return files;
	},

	// A replacement can retain its Zotero key while the index still describes
	// the previous file. Use the actual PDF until its new index is ready.
	async indexed(file) {
		const { attachment, modified } = file;
		const pages = await Zotero.FullText.getPages(attachment.id);
		if (!pages?.total) return null;
		const path = Zotero.FullText.getItemCacheFile(attachment).path;
		if (!await IOUtils.exists(path) || (await IOUtils.stat(path)).lastModified < modified) return null;
		return { path, cut: !(pages.indexedPages >= pages.total) };
	},

	async read(file, folder, summary, force) {
		// Keep an extra text only for documents without a complete Zotero
		// index. A later addition to the library must not reparse a book.
		const fallback = PathUtils.join(folder, file.version + ".txt");
		if (!force && await IOUtils.exists(fallback)) {
			try {
				return { text: await IOUtils.readUTF8(fallback) };
			}
			catch {
				// A damaged or removed copy can be recovered from the original.
			}
		}
		const indexed = await this.indexed(file).catch(() => null);
		if (indexed && !indexed.cut) {
			try {
				return { text: await IOUtils.readUTF8(indexed.path) };
			}
			catch {
				// Zotero can rebuild the index between the check and the read.
			}
		}
		summary.extracted++;
		let result;
		try {
			result = await Zotero.PDFWorker.getFullText(file.attachment.id, null);
		}
		catch (error) {
			if (!indexed?.cut) throw error;
			return { text: await IOUtils.readUTF8(indexed.path), cut: true };
		}
		if (result.extractedPages < result.totalPages) return { text: result.text, cut: true };
		if (indexed?.cut) summary.long++;
		try {
			await IOUtils.writeUTF8(fallback, result.text || "", { tmpPath: fallback + ".tmp" });
		}
		catch (error) {
			// Failure to keep an optional text must not lose a successful read.
			Zotero.logError(error);
		}
		return { text: result.text || "" };
	}
};
