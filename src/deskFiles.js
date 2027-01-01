/* Privileged PDF access for the Desk. Use Zotero's own reader for annotations.
 * The content page receives validated bytes and never receives local file paths.
 */
/* global Zotero, PathUtils, IOUtils */
"use strict";

var CitationGraphDeskFiles = {
	MAX_THUMB: 600 * 1024,
	MAX_PDF: 80 * 1024 * 1024,
	_lib: null,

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
		const path = await attachment.getFilePathAsync();
		if (!path) return null;
		const info = await IOUtils.stat(path);
		if (!Number.isFinite(info.lastModified) || !Number.isFinite(info.size)) return null;
		const version = `${attachment.libraryID}-${attachment.key}-${Math.trunc(info.lastModified)}-${info.size}`;
		return { path, size: info.size, version, modified: info.lastModified };
	},

	async pdfVersion(itemID) {
		const attachment = await this.attachment(itemID);
		const info = attachment && await this.pdfInfo(attachment);
		return info && info.size <= this.MAX_PDF ? info.version : null;
	},

	isThumbnail(data) {
		return data && data.length >= 4 && data.length <= this.MAX_THUMB
			&& data[0] === 0xff && data[1] === 0xd8
			&& data[data.length - 2] === 0xff && data[data.length - 1] === 0xd9;
	},

	/** A cached page thumbnail (JPEG bytes) or null. */
	async thumb(itemID, page, version) {
		try {
			if (!Number.isSafeInteger(page) || page < 1) return null;
			const attachment = await this.attachment(itemID);
			if (!attachment) return null;
			const info = await this.pdfInfo(attachment);
			if (!info || info.size > this.MAX_PDF || (version && info.version !== version)) return null;
			const file = this.thumbFile(attachment, page, info.version);
			if (await IOUtils.exists(file)) {
				const data = await IOUtils.read(file, { maxBytes: this.MAX_THUMB + 1 });
				if (this.isThumbnail(data)) return data;
			}
		}
		catch (e) {
			Zotero.logError(e);
		}
		return null;
	},

	async saveThumb(itemID, page, bytes, version) {
		const attachment = await this.attachment(itemID);
		if (!attachment || !bytes || typeof bytes !== "object"
			|| bytes.byteLength > this.MAX_THUMB || bytes.length > this.MAX_THUMB
			|| !Number.isSafeInteger(page) || page < 1) return false;
		const data = new Uint8Array(bytes);
		if (!this.isThumbnail(data)) return false;
		const info = await this.pdfInfo(attachment);
		if (!info || info.size > this.MAX_PDF || info.version !== version) return false;
		await IOUtils.makeDirectory(this.thumbDir, { ignoreExisting: true });
		await IOUtils.write(this.thumbFile(attachment, page, version), data);
		return true;
	},

	/** The bytes of the PDF behind a card, or null (no PDF, file not on this computer, too large). */
	async pdf(itemID) {
		const attachment = await this.attachment(itemID);
		if (!attachment) return null;
		const info = await this.pdfInfo(attachment);
		if (!info) return null;
		if (info.size > this.MAX_PDF) return null;
		const bytes = await IOUtils.read(info.path, { maxBytes: this.MAX_PDF + 1 });
		const infoAfterRead = await this.pdfInfo(attachment);
		if (bytes.byteLength !== info.size || !infoAfterRead || infoAfterRead.version !== info.version) {
			throw new Error("PDF changed while being read");
		}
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

	/** One of the files pdf.js reads only when a document needs it: the decoders for scanned
	 *  pages, character maps and the standard fonts. Like the library, the page cannot fetch
	 *  them itself. Null when this Zotero has no such file. */
	async pdfFile(kind, name) {
		const folders = { wasmUrl: "wasm", cMapUrl: "cmaps", standardFontDataUrl: "standard_fonts" };
		if (!Object.hasOwn(folders, kind) || !/^[\w-]+(\.[\w-]+)*$/.test(String(name))) return null;
		const url = `resource://zotero/reader/pdf/web/${folders[kind]}/${name}`;
		this._files ||= new Map();
		if (!this._files.has(url)) {
			this._files.set(url, Zotero.HTTP.request("GET", url, { responseType: "arraybuffer" })
				.then(request => new Uint8Array(request.response), () => null));
		}
		return this._files.get(url);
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
