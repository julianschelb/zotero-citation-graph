#!/usr/bin/env node
// A few made-up reference lists, to keep the matcher honest while it changes. node check.mjs
import assert from "node:assert/strict";
import { candidate, citationsIn, cleanTitle, nearestStretch, referenceHeading, squash } from "./references.mjs";

const paper = (key, title, authors, date, doi = "") => ({ key, title, date, doi, creators: authors.map(lastName => ({ lastName })) });
const library = [
	paper("SBERT", "Sentence-BERT: Sentence Embeddings using Siamese BERT-Networks", ["Reimers", "Gurevych"], "2019"),
	paper("POINTER", "Pointer Networks", ["Vinyals", "Fortunato", "Jaitly"], "2015"),
	paper("EVA20", "Overview of the EvaLatin 2020 Evaluation Campaign", ["Sprugnoli", "Passarotti"], "2020"),
	paper("PARA", "What Is a Paraphrase?", ["Bhagat", "Hovy"], "2013", "10.1162/COLI_a_00166"),
	paper("SMT", "The Mathematics of Statistical Machine Translation: Parameter Estimation", ["Brown", "Della Pietra", "Mercer"], "1993"),
	paper("DB", "&ldquo;A Database of Intertexts in Valerius Flaccus&rsquo; Argonautica 1&rdquo;", ["Dexter"], "2024")
].map(candidate);
const found = text => Object.fromEntries(citationsIn(text, library, "OWN").map(hit => [hit.key, hit.how + "/" + hit.certainty]));

assert.equal(squash("Sentence-BERT:\nSen-\ntence  Embeddings"), "sentencebertsentenceembeddings");
assert.equal(cleanTitle("&ldquo;A <i>Database</i>&rsquo; &#38; more"), "\u201cA Database\u2019 & more");
assert.deepEqual(nearestStretch("structured", "xx stuctured yy".replace(/ /g, ""), 2), { edits: 1, start: 2, end: 11 });

// A reference as a paper prints it: broken over lines, hyphenated, in another case.
const list = `Some text about pointer networks in general.
References
Nils Reimers and Iryna Gurevych. 2019. Sentence-
BERT: Sentence embeddings using Siamese BERT-
networks. In Proceedings of EMNLP.
Oriol Vinyals, Meire Fortunato, and Navdeep Jaitly. 2015. Pointer networks. In NeurIPS.
R. Bhagat and E. Hovy. Squibs. Computational Linguistics 39(3), https://doi.org/10.1162/COLI a 00166
Dexter et al. 2024. A database of intertexts in Valerius Flaccus' Argonautica 1. Journal.`;
assert.deepEqual(found(list), { SBERT: "title/certain", POINTER: "title/likely", PARA: "doi/certain", DB: "title/certain" });
assert.ok(referenceHeading(list) > 0);

// A short title in running text is no citation, and the overview of another year is another paper.
assert.deepEqual(found("We train pointer networks on the data.\nSprugnoli, Passarotti. 2022. Overview of the EvaLatin 2022 evaluation campaign."), {});
// A scan with misread letters still names the paper, with its authors and year beside it.
assert.deepEqual(found("Brown, Della Pietra, and Mercer. 1993. The Mat,hema.tics of Statistical Machine Translatiom: Parameter Estimatiom."), { SMT: "near title/likely" });
// A reference that runs over a page break has the page number between its lines.
assert.deepEqual(found("Brown, Della Pietra, and Mercer. 1993. The mathematics of statistical machine\n\n\f5156\ntranslation: Parameter estimation."), { SMT: "title/certain" });
// A long title without author or year nearby is found, but not for sure.
assert.deepEqual(found("see also sentence-bert: sentence embeddings using siamese bert-networks"), { SBERT: "title/likely" });
console.log("ok - titles, DOIs and near titles are found and graded as intended");
