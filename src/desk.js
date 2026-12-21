/* Citation Graph — what a view keeps between sessions, and the PDFs behind the cards.
 *
 * One JSON file per scope in <data dir>/citation-graph/desks/ holds the state of its tab: the
 * view that was open, the positions of the papers, and everything the user put on the desk
 * (links drawn by hand, notes, groups). Page thumbnails are cached as JPEG files separately.
 * The PDF bytes and the PDF engine (the pdf.js that ships with Zotero) are handed to the page,
 * which renders them without privileges.
 */

/* global Zotero, IOUtils, PathUtils, CitationGraphResolver */

"use strict";

var CitationGraphDesk = {
	MAX_STATE: 8 * 1024 * 1024,
	MAX_THUMB: 600 * 1024,
	MAX_PDF: 80 * 1024 * 1024,
	_lib: null,
	_saves: new Map(),

	get dir() {
		return PathUtils.join(CitationGraphResolver.dir, "desks");
	},

	get thumbDir() {
		return PathUtils.join(CitationGraphResolver.dir, "thumbnails");
	},

	file(key) {
		return PathUtils.join(this.dir, `${String(key).replace(/[^\w.-]/g, "_")}.json`);
	},

	/** The stored state of a scope as a JSON string, or null. */
	async load(key) {
		try {
			let file = this.file(key);
			if (await IOUtils.exists(file)) return await IOUtils.readUTF8(file);
		}
		catch (e) {
			Zotero.logError(e);
		}
		return null;
	},

	async save(key, json) {
		json = String(json);
		if (json.length > this.MAX_STATE) throw new Error("the view state is too large to store");
		JSON.parse(json); // Never store state that cannot be read back.
		let file = this.file(key);
		let previous = this._saves.get(file) || Promise.resolve();
		// A failed write must not prevent a later save from running. Each caller still
		// receives the result of its own write, and writes for this file stay in order.
		let write = previous.catch(() => {}).then(async () => {
			await IOUtils.makeDirectory(this.dir, { ignoreExisting: true });
			await IOUtils.writeUTF8(file, json, { tmpPath: `${file}.tmp` });
		});
		this._saves.set(file, write);
		try {
			await write;
		}
		finally {
			if (this._saves.get(file) === write) this._saves.delete(file);
		}
	},

	/** The PDF attachment behind a card: the attachment itself, or the best one of a regular item. */
	async attachment(itemID) {
		let item = Zotero.Items.get(parseInt(itemID));
		if (!item) return null;
		if (item.isRegularItem()) item = await item.getBestAttachment();
		return item && item.isPDFAttachment() ? item : null;
	},

	thumbFile(attachment, page, version) {
		return PathUtils.join(this.thumbDir, `${attachment.libraryID}-${attachment.key}-${version}-p${parseInt(page) || 1}.jpg`);
	},

	async pdfInfo(attachment) {
		let path = await attachment.getFilePathAsync();
		if (!path) return null;
		let info = await IOUtils.stat(path);
		if (!Number.isFinite(info.lastModified) || !Number.isFinite(info.size)) return null;
		let version = `${attachment.libraryID}-${attachment.key}-${Math.trunc(info.lastModified)}-${info.size}`;
		return { path, size: info.size, version };
	},

	/** A cached page thumbnail (JPEG bytes) or null. */
	async thumb(itemID, page) {
		try {
			let attachment = await this.attachment(itemID);
			if (!attachment) return null;
			let info = await this.pdfInfo(attachment);
			if (!info) return null;
			let file = this.thumbFile(attachment, page, info.version);
			if (await IOUtils.exists(file)) return await IOUtils.read(file);
		}
		catch (e) {
			Zotero.logError(e);
		}
		return null;
	},

	async saveThumb(itemID, page, bytes, version) {
		let attachment = await this.attachment(itemID);
		if (!attachment || !bytes) return false;
		let data = new Uint8Array(bytes);
		// The page is unprivileged content. Check the size and JPEG signature before writing.
		let isJPEG = data.length >= 4 && data[0] === 0xff && data[1] === 0xd8;
		if (!isJPEG || data.length > this.MAX_THUMB) return false;
		let info = await this.pdfInfo(attachment);
		if (!info || info.version !== version) return false;
		await IOUtils.makeDirectory(this.thumbDir, { ignoreExisting: true });
		await IOUtils.write(this.thumbFile(attachment, page, version), data);
		return true;
	},

	/** The bytes of the PDF behind a card, or null (no PDF, file not on this computer, too large). */
	async pdf(itemID) {
		let attachment = await this.attachment(itemID);
		if (!attachment) return null;
		let info = await this.pdfInfo(attachment);
		if (!info) return null;
		if (info.size > this.MAX_PDF) return null;
		let bytes = await IOUtils.read(info.path);
		let infoAfterRead = await this.pdfInfo(attachment);
		if (!infoAfterRead || infoAfterRead.version !== info.version) throw new Error("PDF changed while being read");
		return { bytes, version: info.version };
	},

	/** The source of the pdf.js that ships with Zotero: the page loads it from a blob, since a
	 *  content page cannot import across resource: origins. */
	async pdfLib() {
		if (!this._lib) {
			this._lib = {
				lib: await Zotero.File.getContentsFromURLAsync("resource://zotero/reader/pdf/build/pdf.mjs"),
				worker: await Zotero.File.getContentsFromURLAsync("resource://zotero/reader/pdf/build/pdf.worker.mjs")
			};
		}
		return this._lib;
	},

	async clearThumbs() {
		try {
			await IOUtils.remove(this.thumbDir, { recursive: true, ignoreAbsent: true });
		}
		catch (e) {
			Zotero.logError(e);
		}
	}
};
