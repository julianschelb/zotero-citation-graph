<h1 align="center">
  <img src="content/icons/icon96.png" width="80" alt=""><br>
  Citation Graph for Zotero
</h1>

<p align="center">See how papers in your Zotero library cite each other while you read and annotate their PDFs.</p>

<p align="center">
  <a href="https://github.com/julianschelb/zotero-citation-graph/releases/latest"><img src="https://img.shields.io/github/v/release/julianschelb/zotero-citation-graph" alt="Latest release"></a>
  <a href="https://github.com/julianschelb/zotero-citation-graph/actions/workflows/build.yml"><img src="https://img.shields.io/github/actions/workflow/status/julianschelb/zotero-citation-graph/build.yml?branch=main" alt="Build status on main"></a>
  <a href="https://github.com/julianschelb/zotero-citation-graph/releases"><img src="https://img.shields.io/github/downloads/julianschelb/zotero-citation-graph/total" alt="Total release downloads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT license"></a>
  <a href="https://zoteroplugins.org/p/zotero-citation-graph--julianschelb"><img src="https://zoteroplugins.org/badge/zotero-citation-graph--julianschelb.svg" alt="Zotero Plugins grade"></a>
</p>

[![Zotero in dark mode with the item list, the graph of the collection below it, the PDF of the selected paper and its citations in the sidebar](docs/citation-graph.png)](docs/SCREENSHOTS.md#library-panel)

## Install

1. Download [Citation Graph 0.12.2 (.xpi)](https://github.com/julianschelb/zotero-citation-graph/releases/download/v0.12.2/citation-graph-0.12.2.xpi) for Zotero 8 through 11.
2. In Zotero, open Tools → Plugins. Click the gear, choose Install Plugin From File… and select the downloaded file.
3. Choose a collection with papers and click Citation Graph beside New Note in Zotero’s toolbar.
4. Citation Graph automatically extracts references from local PDFs. Choose Look Up References Online for additional links and citation counts.

Click the progress bar to see results for each paper. In the [extraction window](docs/SCREENSHOTS.md#reference-extraction) you can repeat local extraction or replace local matches with API results.

PDFs and excerpts stay on your computer. An online lookup sends titles or DOIs to OpenAlex and, if enabled, Semantic Scholar. [Citation sources and privacy](docs/USER-GUIDE.md#citation-sources)

To try the view above, choose Below list in the panel, select a paper with a local PDF and click the PDF button beside the Citation Graph button.

The panel has two tabs. Citation Graph shows your item list as a Graph or a Timeline, and Canvas holds a board that you arrange yourself. [See both in use](docs/SCREENSHOTS.md#library-panel).

## Three views of your collection

[![Zoom in on Malmi et al. (2019), select it to see its citations and zoom out again in a collection of 32 papers](docs/constellation.webp)](docs/SCREENSHOTS.md#graph-layouts)

<table>
<thead><tr><th align="left">View</th><th align="left">Preview</th></tr></thead>
<tbody>
<tr>
<td width="56%"><a href="docs/SCREENSHOTS.md#graph-layouts">Graph</a><br>Follow a paper’s references and see who cited it. Choose from four layouts.</td>
<td><a href="docs/screenshot-wheel-dark.png"><img src="docs/screenshot-wheel-dark.png" width="320" alt="Papers grouped by collection in the citation wheel, in a graph tab"></a></td>
</tr>
<tr>
<td width="56%"><a href="docs/SCREENSHOTS.md#timeline">Timeline</a><br>Trace an idea by year. Select a paper to highlight its references and the later papers that cite it.</td>
<td><a href="docs/screenshot-timeline-dark.png"><img src="docs/screenshot-timeline-dark.png" width="320" alt="Papers by year in the panel beside the item list, with the selected paper’s citations highlighted"></a></td>
</tr>
<tr>
<td width="56%"><a href="docs/SCREENSHOTS.md#canvas">Canvas</a><br>Put papers from any collection on a named <a href="docs/CANVAS.md">canvas</a>. Pin PDF pages and connect notes and images. Each canvas saves automatically.</td>
<td><a href="docs/screenshot-canvas-tab-dark.png"><img src="docs/screenshot-canvas-tab-dark.png" width="320" alt="Three papers, a pinned page and a connected note on a canvas in its own tab"></a></td>
</tr>
</tbody>
</table>

[User guide](docs/USER-GUIDE.md) · [PDF reader](docs/PDF-READER.md) · [Canvases](docs/CANVAS.md) · [Screenshots and shortcuts](docs/SCREENSHOTS.md) · [Privacy](docs/USER-GUIDE.md#privacy) · [Changelog](CHANGELOG.md) · [Development](docs/DEVELOPMENT.md) · [License](LICENSE)
