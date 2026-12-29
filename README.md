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
</p>

[![Citation Graph in dark mode with the graph on the left, a PDF in the middle and the paper’s citations on the right](docs/citation-graph.png)](docs/PDF-READER.md)

## Install

1. Download [Citation Graph 0.9.0 (.xpi)](https://github.com/julianschelb/zotero-citation-graph/releases/download/v0.9.0/citation-graph-0.9.0.xpi) for Zotero 8 through 11.
2. In Zotero, open Tools → Plugins. Click the gear, choose Install Plugin From File… and select the downloaded file.
3. Right-click a collection and choose Show Citation Graph. When prompted, choose Look Up Citations or press Escape to work offline.

To try the view above, choose Layout → Bundled Citation Wheel, click PDF and select a paper with a local PDF.

## Three views of your collection

[![Zoom in on Malmi et al. (2019) and follow its citations in a collection of 32 papers](docs/constellation.webp)](docs/SCREENSHOTS.md#graph-layouts)

<table>
<thead><tr><th align="left">View</th><th align="left">Preview</th></tr></thead>
<tbody>
<tr>
<td width="56%"><a href="docs/SCREENSHOTS.md#graph-layouts">Graph</a><br>Follow a paper’s references and see who cited it. Choose from four layouts.</td>
<td><a href="docs/screenshot-wheel-dark.png"><img src="docs/screenshot-wheel-dark.png" width="320" alt="Papers grouped by collection in the citation wheel"></a></td>
</tr>
<tr>
<td width="56%"><a href="docs/SCREENSHOTS.md#desk">Desk</a><br>Arrange papers side by side, turn PDF pages and add notes. Pin pages side by side on a temporary <a href="docs/CANVAS.md">Canvas</a>.</td>
<td><a href="docs/screenshot-desk-notes-dark.png"><img src="docs/screenshot-desk-notes-dark.png" width="320" alt="PDF cards and notes arranged on the Desk"></a></td>
</tr>
<tr>
<td width="56%"><a href="docs/SCREENSHOTS.md#timeline">Timeline</a><br>Trace an idea by year. Select a paper to highlight its references and the later papers that cite it.</td>
<td><a href="docs/screenshot-timeline-selected-dark.png"><img src="docs/screenshot-timeline-selected-dark.png" width="320" alt="Papers arranged by year with the selected paper’s citations highlighted"></a></td>
</tr>
</tbody>
</table>

## Exploring a large collection

In Constellation, [Landmarks](docs/GRAPH-DENSITY.md) reveals more labels and arrows as you zoom in. Each dot is one paper. For very large collections, the graph starts with up to 10,000 papers. Use [Display → Overview and Filters](docs/LARGE-COLLECTIONS.md) to search the entire collection.

[![Zooming from 3,000 papers to one article and back in Zotero](docs/landmarks.webp)](docs/GRAPH-DENSITY.md)

[User guide](docs/USER-GUIDE.md) · [PDF reader](docs/PDF-READER.md) · [Screenshots and shortcuts](docs/SCREENSHOTS.md) · [Privacy](docs/USER-GUIDE.md#privacy) · [Changelog](CHANGELOG.md) · [Development](docs/DEVELOPMENT.md) · [License](LICENSE)
