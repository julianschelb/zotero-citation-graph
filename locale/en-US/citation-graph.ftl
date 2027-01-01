# Citation Graph English strings (Fluent). Zotero registers this file automatically.

## Tools menu
citation-graph-tools-submenu =
    .label = Citation Graph
citation-graph-menu-open-selection =
    .label = Show Graph of Selected Collection or Library
citation-graph-menu-open-items =
    .label = Show Graph of Selected Items
citation-graph-menu-read-selection =
    .label = Extract References for Collection or Library
citation-graph-menu-read-items =
    .label = Extract References for Selected Items
citation-graph-menu-stop-reading =
    .label = Stop Extracting References
citation-graph-menu-fetch-selection =
    .label = Look Up References Online for Collection or Library…
citation-graph-menu-fetch-items =
    .label = Look Up References Online for Selected Items…
citation-graph-menu-extraction =
    .label = Reference Extraction…
citation-graph-menu-clear-cache =
    .label = Delete Stored Citation Data…
citation-graph-menu-preferences =
    .label = Citation Graph Settings…

## Collection and item context menus, toolbar
citation-graph-collection-open =
    .label = Show Citation Graph
citation-graph-collection-read =
    .label = Extract References from PDFs
citation-graph-collection-fetch =
    .label = Look Up References Online…
citation-graph-item-focus =
    .label = Show in Citation Graph
citation-graph-item-open =
    .label = Show Citation Graph of Selected Items
citation-graph-item-read =
    .label = Extract References from Selected PDFs
citation-graph-item-fetch =
    .label = Look Up References Online…
citation-graph-item-canvas =
    .label = Add to Canvas…
citation-graph-toolbar-open =
    .tooltiptext = Show or hide the Citation Graph and Canvas panel in the library
    .aria-label = Toggle Citation Graph
citation-graph-toolbar-pdf =
    .tooltiptext = Show or hide the PDF of the selected paper beside the list
    .aria-label = Toggle PDF
citation-graph-toolbar-back =
    .tooltiptext = Back to Citation Graph
    .aria-label = Back to Citation Graph

## The tab's item pane
citation-graph-pane-none =
    { $count ->
        [one] 1 item in this view
       *[other] { $count } items in this view
    }
citation-graph-pane-several = { $count } items selected

## Item pane section
citation-graph-section-header =
    .label = Citations
citation-graph-section-sidenav =
    .tooltiptext = Citations
citation-graph-section-button-open =
    .tooltiptext = Show in Citation Graph
citation-graph-section-button-read =
    .tooltiptext = Extract References from This Item’s PDF
citation-graph-section-button-fetch =
    .tooltiptext = Look Up This Item’s References Online
citation-graph-section-cites = References ({ $count })
citation-graph-section-cited-by = Cited by ({ $count })
citation-graph-section-possible = Possible PDF matches ({ $count }) · excluded
citation-graph-section-pdf-missing = No PDF on this computer.
citation-graph-section-pdf-empty = This PDF has no searchable text.
citation-graph-section-pdf-truncated = Only part of this PDF could be read.
citation-graph-section-pdf-error = This PDF could not be read.
citation-graph-section-evidence = Citation sources
citation-graph-section-evidence-for = Citation sources for “{ $title }”
citation-graph-section-match-doi = PDF (DOI)
citation-graph-section-match-title = PDF (title)
citation-graph-section-match-short = PDF (shortened title)
citation-graph-section-match-near = PDF (similar title)
citation-graph-section-unknown = No citation data yet.
citation-graph-section-incomplete = The last lookup was incomplete. Try again.
citation-graph-section-read = Extract References
citation-graph-section-lookup = Look Up References Online
citation-graph-section-total-references = Total References
citation-graph-section-total-citations = Total Citations
citation-graph-section-source = Source
citation-graph-section-last-checked = Last Checked
citation-graph-section-summary = { $cites } · { $citedBy }
citation-graph-section-outside-loading = Looking up references…
citation-graph-section-outside-head = References not in your library ({ $count })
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
citation-graph-progress-start =
    { $count ->
        [one] Looking up references for 1 item…
       *[other] Looking up references for { $count } items…
    }
citation-graph-progress-done =
    { $count ->
        [one] { $found } of 1 item found
       *[other] { $found } of { $count } items found
    }
citation-graph-progress-nothing = All items had been looked up already
# Each of these is one short line of Zotero's small progress window.
citation-graph-progress-no-openalex =
    { $count ->
        [one] 1 item is not in OpenAlex.
       *[other] { $count } items are not in OpenAlex.
    }
citation-graph-progress-not-found =
    { $count ->
        [one] 1 item is in neither OpenAlex nor Semantic Scholar.
       *[other] { $count } items are in neither OpenAlex nor Semantic Scholar.
    }
citation-graph-progress-throttled =
    { $count ->
        [one] { $services } limited requests. 1 item will be looked up again next time.
       *[other] { $services } limited requests. { $count } items will be looked up again next time.
    }
citation-graph-progress-incomplete =
    { $count ->
        [one] A service did not answer. 1 item will be looked up again next time.
       *[other] A service did not answer. { $count } items will be looked up again next time.
    }
citation-graph-progress-mixed-limit = Request limit reached. Retry { $retry }. No match for { $unknown }.
citation-graph-progress-mixed = Service unavailable. Retry { $retry }. No match for { $unknown }.
citation-graph-progress-write-failed = Cannot write citation data. Check disk space and permissions.
citation-graph-progress-see-log = See Zotero’s error log for details.
citation-graph-progress-failed = The lookup failed
citation-graph-clear-confirm =
    { $count ->
        [one] Delete catalogue data for 1 item, all PDF findings and excerpts, and all page thumbnails? Your library items and PDFs will stay in place.
       *[other] Delete catalogue data for { $count } items, all PDF findings and excerpts, and all page thumbnails? Your library items and PDFs will stay in place.
    }
citation-graph-reading = Extracting references · 0 of { $count }
citation-graph-reading-progress = Extracting references · { $done } of { $count }
citation-graph-reading-stop = Stop in Tools → Citation Graph
citation-graph-reading-done =
    { $links ->
        [one] 1 link · { $possible } possible
       *[other] { $links } links · { $possible } possible
    }
citation-graph-reading-stopped = Stopped · { citation-graph-reading-done }
citation-graph-reading-files = { $read } checked · { $cached } reused · { $skipped } incomplete
citation-graph-reading-failed = Could not extract references from PDFs
citation-graph-export-title = Export

## Local citation preview
citation-graph-preview-header =
    .label = Citation Graph
citation-graph-preview-sidenav =
    .tooltiptext = Citation Graph
citation-graph-section-preview-open = Open full graph
citation-graph-section-preview-none = No citation links to other papers in this library.
citation-graph-section-preview-more = and { $count } more
