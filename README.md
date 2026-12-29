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

## Try Landmarks on this branch

Zoom from 3,000 papers to a single article and back. The papers stay in the same places as in Constellation. As you zoom in, more labels and citation arrows come into view.

[![Landmarks in Zotero, from an overview of 3,000 papers to one article and back](docs/landmarks.webp)](docs/GRAPH-DENSITY.md#1-landmarks)

[Start the demo](scripts/try-native-graphs.command) to explore the generated library. The menu beside Desk also includes Citation communities and Reading lens. These experiments are local to this branch. [See the comparison and test results](docs/GRAPH-DENSITY.md).

## Install

1. Download [Citation Graph 0.8.0 (.xpi)](https://github.com/julianschelb/zotero-citation-graph/releases/download/v0.8.0/citation-graph-0.8.0.xpi) for Zotero 8–11.
2. In Zotero, go to Tools → Plugins, click the gear, then choose Install Plugin From File… and select the .xpi.
3. Right-click a collection and choose Show Citation Graph. If it has more than 100 papers, [choose a smaller set in the overview](docs/USER-GUIDE.md#start-with-a-collection).

When prompted, choose Look Up Citations or press Escape to browse offline. To try the view above, choose Layout → Bundled Citation Wheel, click PDF and select a paper with a local PDF.

## Three views of your collection

<table>
<thead><tr><th align="left">View</th><th align="left">Preview</th></tr></thead>
<tbody>
<tr>
<td width="56%"><a href="docs/SCREENSHOTS.md#graph-layouts">Graph</a><br>Follow a paper’s references and see who cited it. Choose from four graph layouts.</td>
<td><a href="docs/screenshot-wheel-dark.png"><img src="docs/screenshot-wheel-dark.png" width="320" alt="Papers grouped by collection in the citation wheel"></a></td>
</tr>
<tr>
<td width="56%"><a href="docs/SCREENSHOTS.md#desk">Desk</a><br>Arrange papers side by side, turn PDF pages and add your own notes or show notes from Zotero.</td>
<td><a href="docs/screenshot-desk-notes-dark.png"><img src="docs/screenshot-desk-notes-dark.png" width="320" alt="PDF cards and notes arranged on the Desk"></a></td>
</tr>
<tr>
<td width="56%"><a href="docs/SCREENSHOTS.md#timeline">Timeline</a><br>Trace an idea by year. Select a paper to highlight its references and the later papers that cite it.</td>
<td><a href="docs/screenshot-timeline-selected-dark.png"><img src="docs/screenshot-timeline-selected-dark.png" width="320" alt="Papers arranged by year with the selected paper’s citations highlighted"></a></td>
</tr>
</tbody>
</table>

[User guide](docs/USER-GUIDE.md) · [PDF reader](docs/PDF-READER.md) · [Screenshots and shortcuts](docs/SCREENSHOTS.md) · [Privacy](docs/USER-GUIDE.md#privacy) · [Changelog](CHANGELOG.md) · [Development](docs/DEVELOPMENT.md) · [License](LICENSE)
