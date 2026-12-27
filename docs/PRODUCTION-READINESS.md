# Citation Graph production readiness plan

**Decision to make** • Can someone use this build on their everyday Zotero library, understand the evidence behind a citation, and recover their work after interruption? Which library sizes and layouts have we actually verified?

**Status** • This is the original test plan for 0.4.0. See the [production review](PRODUCTION-REVIEW.md) for the measured results and release decision. The [test matrix and study protocol](READINESS-TEST-MATRIX.md) define the cases to run.

## What to test first

Start with three experiments before changing the implementation. Each separates a different risk.

1. **Can I lose a week's reading notes?** Edit a note, move a card and close the tab immediately. Reopen, restart and compare the saved desk with the last edit. Repeat while the same collection is open in a second window. The page currently waits 500 ms before saving.
2. **Does opening one paper get slower as my library grows?** Keep a 20-paper collection identical inside libraries of 20, 1,500, 10,000 and 100,000 papers. Separately open one selected paper, the collection and the whole library. Measure first interaction and opening the Citations pane. This distinguishes library traversal from drawing cost.
3. **Can I trust the arrows?** Give two papers the same author and year, one paper two collection memberships and one external work two catalogue IDs. Reorder the records and repeat the lookup. Verify the exact citing and cited item keys in every view, the item pane and exported data.

Use failures here to prioritize fixes. A fast graph that sends a researcher to the wrong paper fails the review.

## Builds and evidence

| Track | Purpose | Evidence |
|---|---|---|
| Published v0.3.0 | Reference for current behavior and upgrade tests | Install the [release XPI](https://github.com/julianschelb/zotero-citation-graph/releases/tag/v0.3.0) and record its digest. Use the matching tag for profiling. |
| Navigation preview | Evaluate the local changes separately, including Go To, history and linked Desk notes | Freeze a source snapshot including untracked files. Record a content digest and compare it with the release. The checkout can still report 0.3.0. |
| Candidate | Verify fixes, with the preview included only if chosen for release | Record the commit, package version, XPI digest and change list. Test installation and upgrade with the exact package intended for distribution. |

Use separate disposable profiles **and data directories** with sync disabled. Seed a clean offline library, shut Zotero down, then clone that fixture for each run. Refuse to seed a real or unrecognized data directory. Use generated PDFs, dummy credentials and contrived metadata. Isolate optional live lookups to the existing three public papers. No bulk requests to live providers.

Save each run outside `build/` to keep evidence separate from packaged files. Keep the build ID, OS, hardware, Zotero version, fixture and seed, view, settings, cache state, action log, timings, expected and actual data changes, redacted errors and screenshots together. Record skipped and timed-out cases explicitly. Save the smallest reproducible failing fixture.

## Work sequence

| Order | Work and lead responsibility | Completion evidence |
|---|---|---|
| 1 | Test engineering freezes both inputs and validates the runner against a known pass, deliberate failure and missing report. | Reproducible baseline, trustworthy report parser and independent expected results for the three experiments. |
| 2 | Reviewer covers all production files and audits the tests in parallel with fixture development. | File inventory, reviewed paths, remaining uncertainties, prioritized findings and a reproduction or targeted check for each serious risk. |
| 3 | Test engineering runs the [library matrix](READINESS-TEST-MATRIX.md#library-matrix), integrity tests, failure injection and profiling. An independent facilitator runs the [simulated study](READINESS-TEST-MATRIX.md#simulated-user-study). | A task-by-build results table, first failure size per view, saved-state comparisons, timing traces and reduced cases. |
| 4 | Developer fixes correctness and recovery first, then the most expensive measured steps. Reviewer checks each change. | One failing regression case before each fix, passing after, paired performance results and explicit trade-offs. |
| 5 | Test engineering repeats affected tasks on new seeds, runs the full suite, then verifies the packaged candidate on clean and upgraded profiles. | Compatibility table, supported scale by view, known limitations and recovery instructions. |
| 6 | Release owner reviews the evidence and decides to ship, restrict the scope or hold. | Signed-off checklist below. Publishing is a separate action. |

Make the first three experiments, baseline automation and high-risk code review the first milestone. Defer broad visual polish until library correctness, recoverability and responsiveness are understood.

## Full code review

Start from the release tag, then review the preview diff and all new files. Inventory tracked files and local additions. Give every production file a reviewer, disposition and linked test or justification. Trace each user action from native event to model, screen, saved state and error path. Read source and tests independently to catch shared assumptions.

| Area | Inspect | Questions to resolve |
|---|---|---|
| Startup, host and tabs | `bootstrap.js`, `src/plugin.js`, manifests, preferences, localization | What survives disable, reload, window close or partial startup? Can a stale callback select the wrong tab? Check sender, allowed host methods, arguments, library identity, edit permissions, safe link handling and error reporting. |
| Scope and relationships | `src/model.js`, `src/resolver.js` | Follow collection traversal, duplicate membership, scope keys, parent items, match precedence, provenance, edge direction, cache invalidation, retries and partial writes. Check same names and same keys in different libraries. |
| Saved work and files | `src/desk.js`, state merge/save in `content/app.js`, editor and undo in `content/deskview.js` | Distinguish irreplaceable notes, links, groups and positions from replaceable thumbnails. Trace close-before-save, failed writes, schema upgrades and simultaneous windows. Check the last good copy stays recoverable. |
| Shared UI and navigation | `content/app.js`, `content/navigation.js`, HTML, CSS, preferences and Fluent strings | Verify selection, filtering, keyboard focus, menu races, history, sizing, contrast, missing data, plain-text rendering of imported text and CSV/PNG scope. Inspect both mouse and keyboard paths. |
| Computation and rendering | `content/analysis.js`, `graphlayouts.js`, `graphview.js`, `viewport.js`, `deskview.js` | Trace worst-case work, synchronous ticks, label placement, geometry, hit testing, undo copies, PDF jobs, object URLs and teardown. Check layout changes preserve saved positions. |
| Supply and distribution | `content/lib/`, icons, licenses, `dev/`, `scripts/`, workflow, package metadata, update feed and documentation | Verify vendored dependency provenance and license, generated assets, reproducible inputs, test blind spots, compatibility claims, packaging allowlist and upgrade path. Check README descriptions against observed behavior. |

For each finding record severity, affected build and users, trigger, expected vs actual behavior, evidence, proposed fix, reviewer and regression case. Distinguish observed failures from risks identified during reading. Keep formatting and refactors separate from behavior changes. Review naming, module boundaries, repeated work and error handling during the second pass.

## Performance measurements

Use the same machine and profile copies for paired comparisons. Record CPU, RAM, display scale and background load. Include a lower-memory machine. Alternate build order. Time startup separately from fixture generation. Compare first open with citation data preseeded and no layout or thumbnail cache, warm reopen, and empty citation cache offline. Measure network latency separately.

Instrument the checkout, then repeat user-visible timings on the unmodified XPI. Start the clock at the user's command. Stop at the first correct, painted view that accepts a selection and displays its result. For an empty scope require a usable empty state. Measure thumbnail completion, metadata lookup and layout settling separately. A spinner alone does not count.

| Proposed budget on the recorded reference machine | Target |
|---|---|
| 49 papers, all views | Median first usable view ≤1 s, warm ≤0.5 s |
| 1,500 papers, ordinary sparse fixture, all views | Median first usable view ≤3 s, warm ≤1.5 s |
| 20-paper collection in a 100,000-paper library | Warm open ≤2 s and report the slowdown against the same 20 papers alone |
| Filter, select, follow a local citation or return, up to 1,500 papers | 95th percentile input to visible response ≤150 ms, cached destination shown ≤500 ms |
| Pan and zoom for 10 seconds at ordinary scale | 95th percentile frame interval ≤33 ms, no plugin-induced pause over 500 ms |
| 10,000+ active papers or unusually dense relations | Within 1 s show usable results or progress with a responsive way to cancel or narrow the scope. No silent truncation, indefinite lockup or loss of work. Report the largest fully interactive size separately. |
| 30 open/use/close cycles and a two-hour session | No accumulating tabs, detached documents, active jobs, event handlers or URLs. Investigate retained memory rising more than 10% after warm-up and equivalent idle intervals. |

Use at least five paired launches per condition and report median and worst. Collect at least 100 repeated interactions per action and condition before quoting p95. Record raw counts and failures. Recheck any regression over 10% and 50 ms on an independent run. Explain or fix confirmed regressions before approval. Calibrate proposed budgets once against baseline hardware and record any changes **before** comparing fixes. Record both total library size and active nodes, edges, shared-reference candidates and visible cards. A single item-count limit will miss dense cases.

### What happens when a library is too large?

Assign each tested combination of view, size and relation density one of the following results. Record the measurements behind the decision. Treat the fallback behavior as a proposed design to implement and test if needed.

| Result | User experience required | Release consequence |
|---|---|---|
| Fully interactive | All requested data and actions work within the agreed budgets. | State the verified size, density and hardware. |
| Usable with a narrower scope | The plugin predicts excessive work before allocating large structures. It offers a searchable item list and lets the user open a collection or selection, cancel or return to Zotero. It states how many records are shown and which relations are deferred. | Report this separately. Reopening the tab must not repeat a failing full layout. Preserve the original desk and make export scope explicit. |
| Unsafe or unusable | A freeze, crash, silent omission, corrupted state or no practical way to continue. | Hold release until the failure is fixed or prevented and the recovery path passes. |

For example, a 100,000-item library may pass the small-collection test while its full citation wheel needs a narrower scope. Record both outcomes. For a missing PDF, keep a usable metadata card. For a failed lookup, retain known links and show what remains unknown. For a failed save, keep the unsaved edit accessible and offer retry or recovery before it can be discarded.

## Optimization experiments

Profile collection traversal, attachment reads, edge generation by layer, serialization, parsing, layout, DOM creation, first paint, selection, thumbnail queue and state writes separately. Measure bytes, allocation peaks, long stalls and work left after cancellation. Use the first expensive stage to choose an experiment.

| If the trace shows… | Experiment | Preserve |
|---|---|---|
| Repeated subtree scans or serial attachment waits in `collect` and `build` | Traverse once with a visited set and stable IDs. Try bounded reads or defer unnecessary attachment details. | Exact membership, group order, edit permissions and selected item identity. |
| Shared references dominate time or memory | Count candidate pairs before expansion. Compare a sparse exact implementation and deferred work for unused layers. | Reference implementation on small graphs, topic inputs and all exported links. Toggling a layer cannot silently change the dataset. |
| Small selections require repeated library-wide scans | Index incoming and outgoing relations per library and invalidate affected entries on changes. | Fresh results after merge, cache clear, library change or lookup. |
| Force ticks, labels or thousands of SVG elements block input | Test cancellable batches, layout reuse, viewport-aware labels and a clearly disclosed overview for large graphs. | Stable positions, accurate hit targets, searchable items, selection, accessible list and explicit coverage. |
| PDF thumbnails or undo snapshots dominate Desk | Prioritize visible pages, cancel obsolete jobs, bound retained resources and compare incremental undo with full snapshots. | Correct page and file version, undo fidelity, note text and card placement. |
| Imports or edits cause repeated redraws and saves | Scope notifications, discard obsolete refresh results and flush or journal edits on close. | Newest data wins, recoverable errors and no writes to unrelated scopes. |

Change one variable per comparison. Keep a change when it resolves a measured problem, passes correctness checks and improves the affected workload without a material regression elsewhere. Verify against a second seed and a different library shape. Document rejected experiments too.

## Automation and release decision

- **Every change** • Run `npm run check`, `npm run lint`, `npm test`, invariant tests on small fixtures, and an isolated package check. Add reproducible lint dependency installation. The current workflow runs syntax checks, tests and build.
- **Scheduled or pre-release** • Run the offline Zotero scenarios, selected stress and failure cases, then the soak. Parse `status.json` and `dev/report.json`. Require the expected build, scenario, completed steps, no startup errors and no failed or missing steps. The runner catches step failures, so a successful process exit alone is insufficient.
- **Compatibility** • The manifest declares Zotero 8.0 through 11.*. Exercise each available supported major on macOS, Windows and Linux. Prioritize full runs on 10 and 11, including the dedicated toolbar and multiple-library-tab scenarios. Include the oldest supported build, Windows display scaling, a narrow Linux window and macOS light/dark mode. Mark unavailable combinations unverified and decide coverage explicitly before release.
- **Package** • Build in a clean disposable directory. Verify plugin ID, versions, compatibility range, update URL, allowed files, licenses, dependencies and absence of test fixtures, credentials or development helpers. The release job currently rebuilds the package. Change it to promote the tested artifact, verify its digest and stage the update feed against that file. Use an external test driver for the XPI, which omits `dev/`.
- **Upgrade and recovery** • Open saved v0.3.0 profiles containing notes, manual links, positions, tags, PDFs and multiple open tabs. Upgrade, edit, restart, disable and re-enable. Test recovery with the previous XPI and a copy of pre-upgrade data. Document any incompatible saved-state changes and rehearse restoring from backup before approving migration.

### Go / hold checklist

- [ ] Every production path has a review record. Every confirmed critical or major issue has a regression test and verified fix.
- [ ] No data loss, unintended library writes, cross-library disclosure, wrong-paper actions, incorrect known citations, crashes, hangs or blocked core workflows. One reproducible instance blocks release.
- [ ] Core tasks in the [study protocol](READINESS-TEST-MATRIX.md#simulated-user-study) pass deterministic checks. Repeated misunderstandings have been fixed and retested or explicitly resolved with evidence.
- [ ] Measured budgets, supported sizes by view and safe behavior beyond those sizes are documented. No missed, failed or flaky required runs are counted as passes.
- [ ] Clean install, upgrade, restart, rollback and the update feed pass for the exact candidate. Record verified platforms, unverified combinations, remaining lower-priority issues, owners and mitigations.
- [ ] Release owner records **ship**, **hold** or **reduce scope and retest**. If a build is later published, verify the downloaded file against the tested digest and smoke-test an update in a disposable profile. For a serious regression, halt rollout, preserve affected data and prepare a corrected higher version.

The final review packet should contain the decision, issue list, paired benchmark results, study observations, compatibility matrix, before/after screenshots and reproducible cases. Never attach private libraries, full logs containing sensitive fields or API credentials.
