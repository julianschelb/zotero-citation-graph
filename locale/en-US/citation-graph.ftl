# Citation Graph English strings (Fluent). Zotero registers this file automatically.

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
    .tooltiptext = Show or hide Graph, Timeline and Desk in the library
    .aria-label = Toggle library graph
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
citation-graph-section-cites = References ({ $count })
citation-graph-section-cited-by = Cited by ({ $count })
citation-graph-section-unknown = No citation data yet.
citation-graph-section-incomplete = The last lookup was incomplete. Try again.
citation-graph-section-lookup = Look Up Citations
citation-graph-section-total-references = Total References
citation-graph-section-total-citations = Total Citations
citation-graph-section-source = Source
citation-graph-section-last-checked = Last Checked
citation-graph-section-summary = { $cites } · { $citedBy }
citation-graph-section-outside-loading = Looking up references…
citation-graph-section-outside-head = Not in your library ({ $count })
citation-graph-section-show = Show all
citation-graph-section-hide = Hide
citation-graph-section-show-first = Show first { $count }
citation-graph-section-next = Show next { $count }
citation-graph-section-retry = Lookup failed. Try again
citation-graph-section-unavailable =
    { $count ->
        [one] OpenAlex has no title for one reference.
       *[other] OpenAlex has no titles for { $count } references.
    }
citation-graph-section-sort = Sort citations
citation-graph-section-sort-oldest = Oldest first
citation-graph-section-sort-newest = Newest first
citation-graph-section-sort-author = Author
citation-graph-section-sort-title = Title
citation-graph-section-new-tab = Open in New Tab
citation-graph-section-add = Add to library or collection
citation-graph-section-add-paper = Add “{ $title }” to your library or a collection
citation-graph-section-add-library = Add to Library
citation-graph-section-add-collection = Add to Collection
citation-graph-section-add-here = Add to This Collection
citation-graph-section-online = Open in Browser
citation-graph-section-untitled = Untitled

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

## Local citation preview
citation-graph-preview-header =
    .label = Citation Graph
citation-graph-preview-sidenav =
    .tooltiptext = Citation Graph
citation-graph-section-preview-open = Open full graph
citation-graph-section-preview-title = Citation Graph
citation-graph-section-preview-none = No citation links to other papers in this library.
citation-graph-section-preview-empty = No citation links within this collection.
citation-graph-section-preview-large = Open the graph to explore this collection.
citation-graph-section-preview-sample = { $shown } of { $total } links
citation-graph-section-connected = Most connected paper · { $title }
