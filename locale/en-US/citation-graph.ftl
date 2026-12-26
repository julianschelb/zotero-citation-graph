# Citation Graph — English strings (Fluent). Zotero registers this file automatically.

## Tools menu
citation-graph-tools-submenu =
    .label = Citation Graph
citation-graph-menu-open-selection =
    .label = Show Graph of Selected Collection or Library
citation-graph-menu-open-items =
    .label = Show Graph of Selected Items
citation-graph-menu-fetch-selection =
    .label = Look Up Citations of Selected Collection or Library…
citation-graph-menu-fetch-items =
    .label = Look Up Citations of Selected Items…
citation-graph-menu-clear-cache =
    .label = Delete Stored Citation Data…
citation-graph-menu-preferences =
    .label = Citation Graph Settings…

## Collection and item context menus, toolbar
citation-graph-collection-open =
    .label = Show Citation Graph
citation-graph-collection-fetch =
    .label = Look Up Citations…
citation-graph-item-focus =
    .label = Show in Citation Graph
citation-graph-item-open =
    .label = Show Citation Graph of Selected Items
citation-graph-item-fetch =
    .label = Look Up Citations of Selected Items…
citation-graph-toolbar-open =
    .tooltiptext = Show Citation Graph of This Collection
citation-graph-toolbar-back =
    .tooltiptext = Back to Citation Graph
    .aria-label = Back to Citation Graph

## The tab's item pane
citation-graph-pane-none = { $count } items in this view
citation-graph-pane-several = { $count } items selected

## Item pane section
citation-graph-section-header =
    .label = Citations
citation-graph-section-sidenav =
    .tooltiptext = Citations
citation-graph-section-button-open =
    .tooltiptext = Show in Citation Graph
citation-graph-section-button-fetch =
    .tooltiptext = Look Up the Citations of This Item
citation-graph-section-cites = Builds on ({ $count })
citation-graph-section-cited-by = Built on by ({ $count })
citation-graph-section-unknown = The citations of this item have not been looked up yet.
citation-graph-section-incomplete = The last lookup of this item got no answer. It will be tried again.
citation-graph-section-lookup = Look Up Citations
citation-graph-section-footer = { $references } references and { $citations } citations known ({ $sources }, { $date }). Only items of your library are listed.
citation-graph-section-summary = { $cites } · { $citedBy }
citation-graph-section-outside = { $count } more references are not in your library — show them
citation-graph-section-outside-loading = Looking up the titles…
citation-graph-section-outside-head = Not in your library ({ $count })

## Looking up citations
citation-graph-progress-title = Citation Graph
citation-graph-progress-start = Looking up { $count } items…
citation-graph-progress-done = { $found } of { $count } items found
citation-graph-progress-nothing = All items had been looked up already
citation-graph-progress-not-found = { $count } items are in neither OpenAlex nor Semantic Scholar. They stay in the view, without links of their own.
citation-graph-progress-throttled = { $services } limited the number of requests: { $count } items are incomplete and will be looked up again next time. An API key (Settings → Citation Graph) raises the limit.
citation-graph-progress-incomplete = A service did not answer: { $count } items are incomplete and will be looked up again next time.
citation-graph-progress-failed = Failed: { $error }
citation-graph-clear-confirm = Delete the stored citation data of { $count } items and all page thumbnails? Nothing in your library is changed.
citation-graph-export-title = Export
