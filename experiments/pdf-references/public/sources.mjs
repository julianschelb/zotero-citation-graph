// Only these public collections have download routes. No URL or DOI comes from a user's library.
export const routes = {
	acp: {
		pattern: /^10\.5194\/acp-\d+-\d+-\d+$/,
		url: slug => "https://acp.copernicus.org/articles/" + slug.slice(4).replaceAll("-", "/") + "/" + slug + ".pdf"
	},
	elife: {
		pattern: /^10\.7554\/elife\.\d{5}$/,
		url: slug => "https://cdn.elifesciences.org/articles/" + slug.slice(-5) + "/" + slug.replace(".", "-") + "-v1.pdf"
	},
	acl: {
		pattern: /^10\.18653\/v1\/(?:[a-z]\d\d-\d+|\d{4}\.[a-z-]+\.\d+)$/,
		url: slug => "https://aclanthology.org/" + slug.replace(/^[a-z]/, letter => letter.toUpperCase()) + ".pdf"
	}
};
