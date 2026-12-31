// A reproducible library of related articles. Similar titles, repeated authors
// and close publication dates exercise the matcher without any real metadata.
import { makeReferencePDF } from "./fixture-pdf.mjs";

const methods = [
	"Satellite estimates of", "Long-term patterns of", "Regional trends in", "Field measurements of",
	"Hydrological controls on", "Seasonal variation in", "An ensemble forecast of", "An experimental study of",
	"Community observations of", "A mechanistic model of"
];
const topics = [
	"nitrogen export", "coastal erosion", "plankton growth", "winter runoff", "algal blooms", "carbon storage",
	"sediment transport", "bacterial diversity", "wetland recovery", "groundwater salinity", "flood risk",
	"oxygen loss", "fish migration", "organic carbon uptake", "forest regeneration", "stream temperature",
	"soil respiration", "surface water quality", "methane cycling", "drought resilience"
];
const sites = [
	"the western Alps", "the Bay of Fundy", "the Great Lakes basin", "the Danube delta", "eastern Tasmania",
	"the Colorado plateau", "the Ganges plain", "the Loire valley", "western Ireland", "the upper Nile",
	"the Niger basin", "coastal Patagonia", "the Rift Valley", "the Volga delta", "the Baltic region",
	"northern Japan", "the Rhine valley", "the southern Andes", "the Great Plains", "the Congo basin",
	"the Mekong delta", "southern Sweden", "the eastern Mediterranean", "the Amazon basin", "southern New Zealand"
];
const authors = [
	"Lopez, Maria", "Wilson, Anne", "Taylor, Ben", "Singh, Aliya", "Garcia, Daniel", "Brooks, Ed",
	"Tanaka, Jun", "Silva, Joana", "Kruger, Kai", "Chen, Zhong", "Dubois, Liam", "Weber, Paul",
	"Rossi, Marta", "Kumar, Madhu", "Sato, Emi", "Nowak, Ewa", "Liu, An", "Tran, Linh", "Yu, Min"
];
const groups = ["Field studies", "Forecasts", "Long-term observations", "Regional comparisons", "Experimental studies"];

function paper(index) {
	// Permute the full cross product, so the first 300 are a varied sample.
	const key = (index * 7919) % 5000;
	const method = methods[key % methods.length];
	const topic = topics[Math.floor(key / methods.length) % topics.length];
	const site = sites[Math.floor(key / (methods.length * topics.length))];
	return {
		title: method + " " + topic + " in " + site,
		authors: [authors[index % authors.length], authors[(index + 7) % authors.length]],
		year: 1994 + index % 31, doi: "10.5555/cg-environment-" + String(index).padStart(4, "0"),
		group: groups[key % groups.length], venue: "Journal of Regional Ecology"
	};
}

export function scaleLibrary() {
	const items = Array.from({ length: 5000 }, (_, index) => paper(index));
	const additional = {
		title: "Validation of passive sampling methods for chlorophyll in remote catchments",
		authors: ["Torres, Clara"], year: 2005, doi: "10.5555/cg-chlorophyll"
	};
	// One nearby target, one in another collection and one far down the library.
	const targets = Array.from({ length: 300 }, (_, index) => [
		(index + 1) % 300, index + 301, 4999 - index
	]);
	return { name: "Watershed studies", groups, items, additional, targets };
}

function articleBody(item, page) {
	const season = ["winter", "spring", "summer", "autumn"][page % 4];
	const paragraphs = [item.title + ". Section " + (page + 1) + "."];
	for (let region = 1; region <= 5; region++) {
		const sites = (item.year + page * 31 + region * 7) % 43 + 8;
		paragraphs.push(
			"We sampled " + sites + " stations in region " + region + " during the " + season + " survey.",
			"Upstream and downstream samples were collected at the same time of day to account for daily variation.",
			"Samples from the main channel were compared with measurements at the nearest tributary after rainfall.",
			"The median difference between paired observations was " + (sites / 10) + " percent.",
			"Uncertainty was highest at stations near the boundary of the study area, where stream flow records were incomplete."
		);
	}
	return paragraphs.join(" ");
}

function reference(item) {
	return item.authors[0].split(",")[0] + " (" + item.year + "). " + item.title + ". doi:" + item.doi;
}

export function scalePDF({ items, targets, additional }, index) {
	const references = targets[index].map(target => reference(items[target]));
	// A new item should match one previously unknown citation on a later pass.
	if (!index) references.push(reference(additional));
	for (let i = 0; i < 10; i++) {
		const year = 1980 + (index + i) % 17;
		const site = sites[(index + i) % sites.length];
		references.push("Baker (" + year + "). Seasonal lake sampling in " + site + ". Regional Water Surveys, " + (i + 1) + ", 91-107.");
	}
	return makeReferencePDF(references, { pages: 6, body: page => page === 5 ? "Acknowledgments." : articleBody(items[index], page) });
}
