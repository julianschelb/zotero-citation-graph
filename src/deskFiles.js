/* The native reader and local reference extraction share attachment identities. */
/* global Zotero, IOUtils */
"use strict";

var CitationGraphDeskFiles = {
	/** Resolve a PDF attachment or the best attachment of a regular item. */
	async attachment(itemID) {
		let item = Zotero.Items.get(parseInt(itemID));
		if (!item) return null;
		if (item.isRegularItem()) item = await item.getBestAttachment();
		return item && item.isPDFAttachment() ? item : null;
	},

	async pdfInfo(attachment) {
		const path = await attachment.getFilePathAsync();
		if (!path) return null;
		const info = await IOUtils.stat(path);
		if (!Number.isFinite(info.lastModified) || !Number.isFinite(info.size)) return null;
		const version = `${attachment.libraryID}-${attachment.key}-${Math.trunc(info.lastModified)}-${info.size}`;
		return { path, size: info.size, version, modified: info.lastModified };
	}
};
