# One workspace for the web and offline use

## Dashboard datasets and filters

Keep the authoring boundary inside one dashboard. A dataset is a named, read-only SELECT over saved Gold views. Validate with the existing worker parser, bind without running on reopen, and check the returned schema and Gold dependencies against the saved definition. Compile it as a subquery for each consumer. Never install dashboard SQL as a catalog object or let a dataset access another dashboard, session view, file reader or interpreter. Review a preview before applying a change. Preserve the previous design on failure.

Project format 20 records only an explicit dashboard applyMode of "manual". Absence means immediate filtering. The read-only dashboard view can stage a set of choices while widgets, active filter indicators, inspection and export inputs keep the last applied values. Block export and design changes until Apply or Cancel. Applying swaps the set and requests one refresh. Restoring a project or leaving the active board drops pending choices. A missing saved value stays restrictive until explicitly cleared. Reset restores authored defaults, Clear all removes restrictions. Saved report scopes and disconnected files remain independent of temporary controls.

Project format 19 adds dashboard-local SQL, filter modes and field mappings, reviewed default values and richer chart settings. Continue writing the earliest compatible format for older designs. Keep preview rows out of the project. A filter has one controlling field and optional bindings on other sources. Expand those bindings to source-specific restrictions at query time, preserving explicit widget targets and keeping an empty selection distinct from a missing value. Date endpoints include the whole day. A default or an explicitly saved export can retain private filter choices. Ordinary interactions remain transient.

The offline report receives only reviewed aggregate values and explicit linked states. Keep private SQL, mappings, filters, notes and raw marks outside recipient HTML. Changing a dataset used in a saved export requires an explicit review. Reuse the existing worker, SVG renderer and project size limit. No new package, persistence mechanism or network access.

## Distribution

Publish a small static landing page at `https://datavibes.apf.fyi/` from this repository's GitHub Pages project. Load the workspace only when a visitor chooses to launch it. The page can link to the repository, release downloads, and documentation. Keep the application independent of the portfolio build and its navigation.

Serve the single document as `app/index.html`. Offer the same build as `datavibes.html` with a SHA-256 checksum on versioned GitHub Releases. Pages follows tested changes on main, so a newer browser build can precede the next tagged download. Stage an explicit list of public files in CI. Do not commit generated builds or publish the source tree as the site.

Opening the hosted workspace requires a request to the host, which sees ordinary request metadata. Other pages on the same HTTPS host share its origin. Review the code delivered by that origin and keep the file download available for people who want a fixed copy they can check and run disconnected. The browser path adds no app API, third-party embeds, telemetry, service worker, or default project storage. Verify both the hosted subpath and the local file with synthetic data. Check network activity separately from browser storage.

## Decisions

1. Ship a self-contained HTML document. Build it from separate, reviewable sources, pinned DuckDB-Wasm, licensed fonts, the original datavibes mark, and signed extensions. A local session needs no web server, account, API key, CDN, telemetry, or persistent browser database. Keep build traffic separate from runtime. Do not ship the feasibility experiment as the product.
2. Preserve the interaction model of the SQL workspace from [Present on Admission: Standard Error](https://apf.fyi/poa-se/site/catalog.html). The left rail changes tools. The catalog selects a table. The right pane holds the editable query, its bounded result, and inspection views. Keep the wave, DM Sans, DM Mono, density, theme support, shortcuts, and restrained medallion colors. datavibes is independent. Do not copy vendor branding or imply endorsement.
3. The tab owns a list of source files and ordered view definitions. A disposable worker owns the database. Adding sources or changing definitions builds a candidate worker from the full list. Commit that change only when all definitions bind. On failure, retain the previous project. Stop terminates an active query. Rebuild from the in-memory list. Reset releases the list as well.
4. Bronze maps each selected CSV or Parquet file to a read-only relation. Read CSV columns as text by default to protect identifiers. Only convert fields explicitly selected in CSV options. Let explicit Silver SQL perform conversion, checks, unions, and joins. Gold represents measures and comparisons. Save views as SQL, materialize a complete chosen result as Parquet on request, and keep the preview limit independent. A project describes transformations. Reproducing a prior answer also requires the corresponding input versions.
5. Only application code may create views, open files, and write an export. Enforce both engine settings and the parsed statement policy. Treat file contents, headers, queries, and project documents as untrusted data. Render text as text. No user-controlled URLs, external SQL functions, automatic extension downloads, imported scripts, or arbitrary writes.

## Guided editing

The pipeline builder shares the editor, worker, catalog, and project format. Source choices generate a SELECT. Prepare wraps the validated source query and uses its actual output columns. Summarize reads the saved Silver view. Only an explicit save adds a view. Never silently replace another view. The source files stay read-only.

Editing SQL takes ownership of that step until the user explicitly returns to the controls. Invalidate previews on every query change. Do not infer control settings by parsing arbitrary SQL.

### File and pipeline review

When a standalone input fails schema validation during project or remembered workspace review, the browser may request the column names and types from that failed binding. Display the existing replacement controls inline only when a compatible mapping is possible. Discard choices on file change and require another explicit open. Retry the full staged installation against the original schema, including existing view and dashboard checks. Folder snapshots still require consistent headers. Never mutate the incoming project or retain failed candidate data.

Preview one selected file at a time in a short-lived worker. Use the same reader, schema and preview limits as the workspace. Release it on selection changes, submission or dismissal. Keep the active project untouched until the normal candidate install succeeds. The first table starts the pipeline. Combining files is an explicit choice. Show which tables participate, their original filenames in this session, and the path from those inputs to the Silver and Gold views. Use the actual query dependencies after a custom edit runs.

For generated joins, measure matching rows per left record using the same key comparison as the generated SQL. Aggregate the right side by key before counting extra matches. Run this check on the full sources with the existing worker and cancellation path. Show unmatched and multiplied rows alongside the result. Do not infer a business key, discard a match, or persist these measurements.

The optional right-side sum groups by the exact comparison key before joining. Keep the left grain for a left join, or keep only matching left rows for an inner join. Include a match count and a count of invalid or missing amounts. A group with any invalid amount returns a null total. Store the selected right-side measure in version 12 workspaces. Ordinary joins keep their previous behavior and format.

Refresh standalone files through explicit replacements. Review the replacement schemas and row counts. On Apply, stage the entire project and check saved views, expectations and pipeline bindings before replacing the session. Keep the previous session on a mismatch or cancellation. Replacing file contents is separate from connecting a folder and never writes the original files. Preserve the logical Bronze schema when reviewing renamed fields. Only use mappings explicitly chosen by the user, with unique matching names and exact types.

Version 12 adds optional `renames` pairs of [saved column, physical field] to standalone inputs only. A mapping can replace a missing column with a new name of the same type. Validate against the entire saved schema and recheck against the file in the worker. Apply the projection in saved column order before binding views. Include these pairs in both definitions and full projects. Omit paths, file selections and measurements. Keep the earliest applicable version when neither renamed fields nor grouped joins are present.

## Returning to a workspace

Version history is a separate per-workspace opt-in. Never create its IndexedDB store during ordinary startup, saving or recovery. Use random, device-local history keys and explicit attachment. IDs in project files only identify saved queries, notebooks, cells and dashboards. They cannot authorize a read, write, reconnect or native action. Check the expected history revision atomically and fail closed on stale or deleted histories. Bound each history to 25 versions and 10 MiB of encoded content. Surface retention limits and failure independently of project saving.

Store a versioned manifest of approved object sources, preserving order within documents and excluding query drafts, parameters' values, permissions, previews, run logs, file patterns and publication settings. Labels, comments, SQL and filter literals may still be sensitive. Checkpoint on explicit saves and before object deletion while attached. Show deleted objects through the same retained versions. Review a comparison before copying one object into the active folder. Validate the candidate workspace, name, table dependencies and byte limits before mutation. Opening history, importing an archive or copying a definition never executes SQL, restores file grants or rewrites a source project.

Remembering a workspace is a separate, per-browser opt-in. Store a bounded full project snapshot and a small index of open documents, caret positions and scroll offsets atomically in IndexedDB. Reuse project validation, coalesced writes and stale-writer protection. Keep this separate from crash recovery and disk autosave. Never serialize handles or session state into a portable project, definition, job or export. Never store input bytes, previews or native command authority. Forget removes the remembered entry and its connections without touching disk or other opt-ins. Startup discovery must not create a database on first visit.

Only offer persistent read handles on an isolated app origin. The shared portfolio origin and file URLs support remembered definitions and tab state with manual input selection. Provide a dedicated local static launcher with a stable browser origin and no data or job endpoints. The temporary native Jobs profile does not participate. Recheck permission without prompting at startup. If permission needs renewal require a gesture. Keep connection consent scoped to the selected sources. Review changed or missing inputs and allow manual repair without discarding other connections. Never enable unattended disk writes on reopen.

Use the existing staged installation with preview disabled. Bind the reviewed views and inputs, leave SQL drafts and notebook cells idle, and restore tabs only after a successful open. Never silently replace a live session. On failure preserve the last good checkpoint and show Home with a way to reconnect, open a different project or forget the workspace.

## Workspace objects

After an editor draft opened through Edit definition successfully replaces its own view, advance that draft's Reset baseline to the committed SQL. Reopening the same definition can reuse the clean draft. Keep independent queries, notebook cells, saves under another name and failed changes separate.

On the first file or folder import from the cycling example, offer to keep the workspace folder tree and current location. Start checked for a fresh example and unchecked for a named example project. Carry only folder IDs, names and parent links into the new session when the import succeeds. Clear the example's documents, including inactive notebooks, along with its data and results. A folder in Workspace never grants access to a filesystem directory. Opening another project and clearing the workspace still replace the entire tree.

Folders organize a project's named queries, notebooks and dashboards independently of the catalog. Version 10 adds an optional `workspace.organizer` containing `folders` (positive integer id, parent id, name), the current folder id and inactive `notebooks`. Folder 0 is the implicit project root. Reject missing parents, cycles, dangling placements and conflicting sibling names. Keep the active notebook in the version 9 field. Place notebooks and dashboards via an optional `folder` id. Keep dashboard names unique across the project for the existing dashboard picker. Store only whitelisted fields within the existing 2 MB limit. Older workspaces open at the root. Preserve the oldest applicable format on save.

An editor draft becomes a named query by explicitly saving it to a folder. Its `title` is the name, `folder` is always present, even at the root, `original` is the most recently saved SQL and `sql` is the editable working text. A duplicate has independent source. Restore changes only the working text. Opening a named query never executes it. Saving a query never creates a catalog view or writes to disk by itself. Full project downloads and opted-in checkpoints include both texts. Definitions-only exports and grading exclude workspace objects. Only remembered workspaces can retain open tabs, cursors and selections. Previews remain in memory. No data snapshots or revision service.

### Optional Git review

Keep repository access outside the browser. Project saved queries, notebook cells and dashboard designs into stable, generated UTF-8 paths only after the author opens Git changes. Reuse the source version reader and document identities. Offer an empty starting point, a retained version or a chosen local version file. Compare to saved definitions, require explicit document selection, and review every included addition, removal and changed line before downloading a unified patch. Preserve independent edits by requiring an exact base check with installed Git in a clean, dedicated tree. The browser never runs Git, discovers a checkout, stages files or contacts a remote. Store no second history. Save the full project to preserve IDs and keep a matching source version alongside a successful handoff.

## SQL editing, parameters and history

Give a desktop SQL document more visible source lines by grouping short parameter names beside their values and tightening the space between actions. Keep input order, the resizable editor, line height, keyboard hints and result rows intact. Use the available width and height to fall back on smaller screens. Keep pipeline previews, notebook cells and plan dialogs independent of editor sizing.

Interactive SQL can preflight up to ten read-only statements in the worker before running them serially. Bind values separately for each statement. Keep bounded result tabs in memory and stop on the first failure. Map diagnostics to source offsets. A user can explicitly name a read-only session view in this worker. No arbitrary writes or session dependencies in saved views. Replacing or stopping the worker discards these views. Sort, filter, chart, copy and CSV operate only on the labeled preview. Full Parquet reruns the selected statement. Treat spreadsheet formulas as text on copy and CSV download.

Plain-text notes support a safe Markdown subset. Notebook exchange reads SQL, Python and Markdown source. Use the language and supported cell markers to interpret code. Ignore outputs and other metadata and never execute imports. Version 15 carries optional chart preferences and local revision identities. IDs refer to definitions, never to a permission or automatic history connection.

For a single SQL result, keep the visualization definition separate from the active result view. The existing chart object stores the kind and measure. Its optional boolean `table` is true only when the table should open first. Older readers ignore this preference and retain the chart. Use a matching, unambiguous numeric field or show the table. Never replace a missing measure on rerun. Only an explicit chart change or removal should replace a retained definition. Keep selection and batch visualizations temporary. Record the view preference in source comparisons without changing the execution revision or storing result rows.

Match repeat runs by the exact submitted SQL across source names, selections and notebook cells. Keep the name recorded at execution time. The same-SQL filter compares text alone and never captures bindings. It replaces the other filters on activation and clears when its last matching entry leaves the session.

Keep the existing plain text editor and the worker's single read-only statement policy. Offer keyboard completion from the current catalog and SQL vocabulary. An explicit selection in the SQL editor runs only the selected text. Keep the complete document intact. Pipeline steps, view definitions and automatic previews have separate execution paths.

Use named `:markers` for scalar values in editor queries and notebook SQL cells. A bounded lexical scan identifies names outside comments and quoted text. The worker must independently validate types, marker positions and the parsed statement, translate only the markers and bind values with DuckDB prepared statements. Never splice values into SQL or use markers as identifiers. Keep supported types small (Text, Number and Date). Preserve prepared execution for profiling and explicit Parquet export or reject unsupported operations. Views require self-contained SQL.

Use version 11 only for workspaces containing parameter definitions. Keep names and types with the full workspace, including the saved version of a named query and notebook definitions. Read older projects unchanged. Parameter values live only in the open session, separately from the model. Invalidate results when bindings change. Open parameterized drafts idle and require fresh values. Keep values, outputs, history and profiles out of downloads, recovery, recent workspaces and the CLI project.

Maintain a bounded in-memory query history for this workspace. Record the exact SQL submitted by the user, source, timing, status and bounded preview counts. Reopen in a new draft without running or replacing an edit. Keep errors and measured execution plans local. Before dispatching a measured rerun from results or history, show the submitted statement, current-data scope and 201-row output limit. The query may scan every input row. Results reuse the executed bindings. History requests fresh values. Cancel leaves the worker idle. Clear on demand, on workspace replacement and on close. Do not record automatic previews, Jobs, export work or internal helper queries as user runs.

## Notebooks

Each notebook is separate from editor drafts and saved views. Switching notebooks releases the outgoing cell DOM and previews. Keep the source, active cell and session selection. Version 9 adds an ordered list of 1–100 SQL or plain text cells, their source (up to 16,000 characters each), a name and an active index to the full workspace. Apply the existing project byte limit and the same validation to downloads and optional checkpoints. Omit all notebooks from definitions-only exports. Treat every field as untrusted text. Never run cells during open, recovery, refresh or generated workspace validation. An explicitly started custom job may run pinned SQL notebook cells. Projects before version 9 open without a notebook.

Run one cell at a time through the existing read-only worker and bounded preview. Stop the sequence at the first failure or cancellation. Keep outputs, errors and execution state in memory only. Invalidate old results when their source or catalog changes and label skipped cells explicitly. Stop terminates the active worker and the next run reconnects through the normal session path. Only an explicit Save as view can promote SQL into a catalog definition. A note is plain text and has no execution path.

### Optional Python notebook window

Version 16 adds inert Python source to active or inactive notebooks. Earlier versions retain their original schema. Keep native execution out of the web page, SQL worker, Jobs launcher and ordinary project open. The explicit notebook launcher serves only the built workspace in one isolated offline browser context with no listener. A private capability belongs to its original main frame. A fresh live notebook identity, a bounded source review and one trusted confirmation authorize a frozen ordered set of Python cells for a single run. No implicit grants on import, changes, recovery or subsequent runs. The first confirmed cell starts one local CPython child. Reset on notebook switch, workspace replacement, input refresh, restart, cancellation or lost window. Keep text and table outputs bounded, inert and transient. Leave all dependencies in the user's chosen environment.

Use a single checked SQL read for an explicit result handoff. Derive both the visible preview and the typed rows from that one result. Carry at most 10,000 rows, 32 columns and 4 MiB as typed scalar strings or nulls. Preserve numbers, dates and identifiers without a JavaScript floating-point round trip. Only the selected snapshot goes to Python as `sql_rows`. The explicit `publish(rows)` helper can replace a notebook-only `python.result`. Validate the entire return before replacement. Never automatically bind this table in saved views, Jobs or other notebooks. Editing the SQL source or its parameters invalidates the published table and requires a new handoff or restart. Ordinary SQL execution never silently changes Python variables. A confirmed Parquet download copies the full validated temporary table with a fixed path and clears the worker buffer. Reject 128-bit integer exports to prevent rounding. Require ordinary Bronze import before reusing the file outside the notebook. Python is an opaque lineage boundary. Keep native authority, paths, runtime state and outputs out of project files and Git.

## Local saving and crash recovery

Treat the named SQL revision and the lifetime of its working edits as separate states. Show the existing per-destination queues beside the active query, including the debounce interval. A full project download is a request the browser can cancel. Keep only its request time in this session, clear it on workspace replacement and never infer a committed file write. Views-only exports do not include drafts. Checking status must never create a checkpoint destination or read a file.

Use two independent, explicit opt-ins. A user may protect their current work before choosing a file. Reuse the existing bounded, validated Entire workspace project for both destinations. Never cache source records, results, file handles, permissions, or a command to run on startup. Plaintext drafts and settings may contain private values. Explain that browser recovery is visible to the same origin and profile, may be cleared, and is separate from the user's project file.

- File autosave uses a trusted picker and a tab-only writable handle. Use the open picker to inspect an existing project before replacement. The new-file picker can truncate a user-confirmed overwrite before handing control to the app. Suggest an unused name, warn before opening that picker, serialize writes, and stop on conflicting changes or lost permission. No periodic downloads. Keep manual download available everywhere.
- Recovery stores a limited set of independent, revision-checked checkpoints in IndexedDB. Never create a database on a first visit without consent. Offer review and deletion. Parse and review the selected project, then reconnect local inputs through normal validation. Never execute restored project SQL on startup. Do not let an older tab silently overwrite or resurrect another tab's deleted checkpoint.
- Save changes after a short pause with a bound for continuous editing. Flush on hide as a best effort. Keep the last successful checkpoint on invalid edits or errors. Detach destinations when replacing or clearing a project. Keep refreshes within the same project. On the first import from the example, tell the user that active recovery starts a separate copy and file autosave stops. A crash can lose work since the last completed write. Do not infer consent from a project document.

## Local project files

Version 2 adds a named workspace to the version 1 recipe. The default explicit download includes source aliases and expected schemas, ordered view definitions, editor drafts and their reset text, visual pipeline settings and custom SQL, and the current selection. Keep version 1 readable as a definitions-only project. Exclude file handles, raw source files, results, status counts, plans and errors from project files. Project files are plaintext. Show the contents and warn about SQL, filters, and names before download. Keep all automatic saving options off until explicitly enabled.

On open, review the project and map each Bronze alias to an original or replacement file. Check the selected files against the expected schema before binding dependent views. Validate the workspace and rebind references in a candidate session before replacing the existing tab state. Reconstruct generated queries from typed settings. Preserve custom SQL as text and require Run for uncommitted edits. Use the worker's statement policy for metadata checks as well as previews. Never promote a draft into a saved definition on open. Recompute previews from the newly selected inputs.

Reordered inputs use a projection in the saved column order, including after a worker restart. Use the same schema checks for both opening modes. Opening without preview skips the active preview and its counts. Folder projects still reconcile records and evaluate all saved views. The controls still need metadata for a completed Source. A draft's original text is also untrusted. Reset restores the text and requires Run unless the text exactly matches the application-generated table query.

Store the current pipeline separately from the others. Keep the previous workflow when editing an earlier step. Rebind affected steps when editing a saved view through the SQL editor. Preserve unrelated workflows. If replacing a definition would invalidate a pipeline, require a different view name. Removing a table can invalidate its pipeline and requires explicit confirmation.

Result panes own a transient list of typed predicates on column positions. Combine them with search before sorting, drawing charts, selecting cells and exporting preview rows. Use actual nulls and comparable numeric values, including exact decimal strings, for predicates and range summaries. A rerender discards selection coordinates. Keep feedback separate from preview limits. Neither these conditions nor the selection change saved SQL, full downloads or project format.

Guided previews count the full query separately from the bounded sample. The counts describe the output after filters. A status filter changes the preview only. Show that scope and keep it separate from the saved SQL. Repeated scans can differ for volatile queries or changing files. A failed scan must leave the editor available and block advancing with stale data.

## Local catalog

Optional `annotations` attach descriptions, tags, and declarative expectations to a qualified relation and optionally an exact column. Keep one entry per target. Validate types, limits, and bindings against the candidate catalog before replacing anything. Save annotations in project version 6 or 7, including definitions-only projects. Continue emitting earlier versions when there is no metadata. Never serialize observed counts, rows, or generated lineage. The CLI manifest uses the same entries. Its explicit annotate command edits that manifest only.

Use the regular worker to evaluate generated read-only expectation queries over complete relations. Report how many rows fail each rule. In the browser allow inspection and repair of failed records. In the CLI require expectations to pass before publishing. Invalidate checks when definitions or inputs change. Expectations are data, never executable code. A tag such as "sensitive" has no effect on file permissions or exports.

Derive direct column inputs from the parsed SQL of saved views. Follow value expressions and aliases, keeping table dependencies separate from column origins. Row selection, join predicates, and grouping can affect a result without supplying a projected value. Indicate partial coverage when an expression cannot be traced. Build the upstream and reverse walks from this session only. Do not infer lineage from name similarity, persisted hints, or sample records.

### Exploring a column

Keep the selected field and navigation trail in the current catalog session. Search names, descriptions and tags locally. Only an explicit profile request scans a column for statistics and frequent values. Resolve identifiers against the current schema and run bounded, read-only queries through the existing worker. Support Stop. Discard observations on navigation or rebinding and keep them out of the project, history, startup, recovery and exports. Route a saved profile tab back to Overview on reopen.

Use the same profiling query in the CLI. Return only counts by default. Exposing the minimum, maximum and frequent values requires an explicit request. Profile values can identify people even when the caller only sees a few distinct groups.

Share the impact walk between the CLI and Catalog. Follow qualified references through saved views, then attach catalog expectations and dashboard bindings, including indirect and reference-side uses. Distinguish known value inputs from potential effects on which rows survive. Show incomplete traces and stop at files, including outputs of native jobs. Never infer how Python or a materialized dbt step produced those files. Navigation to checks and dashboards uses current project objects. Derive these links on demand without executing the dependent assets or introducing a project version.

## Folder refresh

Version 3 adds `pattern` and `recordKey` only to folder inputs. A null key means compare all columns. A named key must exist in the saved input schema. Support definitions alone or a full workspace and allow single-file inputs alongside the rules. Continue to emit versions 1 and 2 for projects without folder tables.

One user-selected folder can supply several Bronze tables. Map each to a non-overlapping filename rule and a CSV or Parquet schema. Only direct children qualify. Keep a read-only directory handle in this tab where supported. Otherwise ask for a new directory selection on refresh. Persist rules in a versioned download. Keep handles, paths, scanned file lists, digests and records out of downloads. With separate connection consent, retain the read handle and a single fingerprint of the approved matches in the browser.

Rebuild a snapshot from the full current set on demand. Read matched bytes into bounded, session-only files so a correction on disk cannot mutate the working snapshot. Compare file contents within a table to skip copies. For records, keep the highest number of identical occurrences in any one file. Alternatively, an explicit key counts identical records once and blocks refresh on blank keys or conflicting values. Never guess a key or choose a winning correction by modification time. Rules act independently per table.

Stage every affected table, saved view, and workspace binding in a candidate session. Compare each file with the saved schema and preserve column order. Validate saved view results as well as definitions. Review changes and counts, including removals, before replacing the session. A failed or cancelled refresh leaves the current worker, controls, and answers intact. The app never watches a folder or writes to it.

Scan every new standalone input in the candidate before adding it or replacing the current project. A sample cannot rule out a late parser failure. Report the affected table without forwarding a failing row from the parser.

## Consistency across workflows

Keep each SQL document’s native editing history isolated. A duplicate can have exactly the same text as its source. A blank draft can also follow a deletion. Reattach the shared textarea at document switches and when restoring or regenerating text. Keep its listeners and let normal typing use the browser’s Undo stack. Preserve the position in each notebook cell after the new cells have been laid out.

For a standalone CSV, examine at most the first 64 KiB for the header delimiter. Pin unambiguous separators so dialect detection cannot skip the header or collapse malformed records into one field. Delegate record parsing to DuckDB. Pin the folder separator (comma by default) and preserve distinct quoted empty strings. Require users to review headers and samples. The app cannot determine whether the first row was intended as data.

Use the same blank-key test in new Prepare steps, folder checks and Catalog expectations. Retain older generated SQL on reopen only when the earlier generator reproduces the saved step exactly. An existing annotation keeps its task position on edit so a change to its rule can be repaired without manufacturing a change to the dependency graph.

## Gold dashboards

### Session-local Gold tables

A dashboard can scan the same joins and groups once per filter and widget. On first use, try to materialize the **unfiltered** Gold view once in the current DuckDB worker. Use it for generated dashboard queries and reviewed HTML export queries. A saved Gold view with explicit reuse can also supply its own pipeline preview and Catalog sample by key. The worker resolves the key to the saved SQL. Validate the original SQL first. Resolve the single Gold source from DuckDB's parser and substitute only that exact relation at its parsed byte offset. Keep the saved SQL, dependencies, types, editable queries and lineage unchanged. SQL, Jobs, quality checks and evaluation trials still use the original views.

Keep at most four tables. Limit each attempt to 16,385 rows and 32 supported scalar columns. Discard the entire candidate if the extra row exists or the retained tables would exceed an estimated 16 MiB of data in total (16 bytes per cell plus UTF-8 strings). This estimate excludes DuckDB overhead and temporary work during the build. The worker's memory limit and timeout still apply. Skip clocks and samples through the dependency graph. On a miss or failed build, run the original query, which may legitimately need only a subset of the columns. Never serve a prefix as a complete table.

Retain named tables through ordinary pipeline reads and dependency checks. Release tables for interactive SQL, notebook execution, exports of raw results and other workloads. If a dashboard query fails while tables are resident, release them and try the original query once with the full budget. If the worker stops during a dashboard query, run subsequent dashboard queries live for this project snapshot, including a user-initiated Retry. Report the source used in the widget inspector.

The worker owns one immutable project snapshot. A successful refresh, saved view change, project switch or restart replaces that worker and all its tables. Rebuild on the next dashboard read, including automatic refresh of the visible dashboard. A rejected candidate leaves the previous project intact. Never poll files, write a cache to disk, include it in project JSON or send full tables to the page.

### Queries and layout

Resolve current widget sources and their full upstream dependency graph, including join inputs. Include checks on either operand of a relationship or reconciliation once. Scope each review to the chosen widgets across pages. Read the same in-memory results as Catalog. A previous full run is historical context only. A missing check is unverified. Existing expectations are advisory. Version 14 adds an explicit requirement that a check pass before exporting affected widgets. This is an authoring aid for HTML exports, never access control. Checks remain editable and diagnostic queries remain available. Keep private notices and rule settings outside the recipient serializer.

Dashboards are a workspace tool. Bind each widget to a saved Gold view or dashboard dataset and allowlisted columns, operations, and layout choices. Generate read-only SQL and use the existing worker policy and session lock. Perform filtering and aggregation over the full Gold relation before limiting marks and table rows. Counter values use the requested aggregate at Gold grain. Counts refer to Gold rows. A mapped filter applies separately to each linked source. Cap filter suggestions and make truncated views explicit. Provide exact underlying values as well as chart geometry.

Version 4 adds dashboard definitions and active dashboard selection to full workspaces with dashboards, including those with folder rules. Keep existing downloads compatible. Extract explicit fields only. Never serialize query results, unsaved filter selections, or menu options from the data. An explicit copy of a query into a saved SQL draft follows the usual project rules. Definitions-only downloads omit dashboards.

Validate dashboard bindings before replacing a catalog. Keep existing designs on additive changes, require repair before removing required fields, and clear data on reset. On a successful refresh, recompute the visible board from the new worker. Inactive boards query that worker when selected. Never represent prior rows as current after a failed widget query. A cancelled candidate cannot change the displayed board.

### Pages and filter scope

Keep the ordered widget array as the single source for layout, CLI validation, catalog links and exports. A page is a named view of that array. Version 13 adds optional page names, the active page, widget page positions and explicit filter targets. Emit it only for designs or saved exports using those additions. Existing boards open as one page. Keep up to eight pages within the existing limit of sixteen widgets and four controls per dashboard.

By default a filter follows its Gold source across pages. A custom scope binds a nonempty set of same-source widgets. Match a chart selection to the same field and scope as its control. Preserve bindings by widget identity through edits and reordering. A deleted target cannot turn a restricted control into an unrestricted one. Query each distinct SQL statement once per refresh across all pages. Switching pages and arranging cards reuse the current answers. Keep selections transient unless explicitly included in an export setup.

For a new HTML export, start with the current page. Let authors include other visualizations deliberately in the reviewed report. Preserve exact restrictions and linked targets independently of later dashboard edits. Publish only approved aggregates and display labels. Never copy workspace page names, unselected pages, query text or scopes to the recipient. Keep the standalone file a snapshot.

## Command line and the browser

A person or an agent with terminal access can build the same views and dashboards without an open workspace. Keep AI providers, prompt handoffs, and credentials out of the product. The browser stays self-contained. Existing saved designs are normal views, controls, and dashboards and remain readable. Retire the transient request and response formats.

The optional CLI runs from a trusted checkout and build. It reads a versioned manifest in an explicitly chosen directory. Use one named file per Bronze alias, ordered Silver and Gold SELECT files, optional assertions and dashboard definitions. Keep bindings local to the directory. Reject unknown fields, file escapes, ambiguous names, and unsupported settings. No manifest commands, hooks, URLs, imported JavaScript, database extensions, or implicit file discovery. Use synthetic data for examples.

Run a fresh offline headless browser with the built worker and the same query policy, types, limits, and dashboard compiler. Validate the entire set of views and evaluate checks and chart queries before writing a project. Expose structured failures and a bounded SQL preview. Treat all output as visible to the caller. Explicit output operations write only to a chosen new local file, with deliberate replacement required for a rebuild. A failed check must leave the last good project intact.

Use the regular project serializer and reader. Open directly to a dashboard or SQL editor with catalog, lineage, and editable definitions. Keep arbitrary SQL in the editor. Do not reconstruct visual steps by guessing SQL intent. The project excludes source paths, records, previews, and credentials. Users reconnect original or replacement files on open. Browser saves are snapshots and never write back into the source directory. The CLI does not automatically publish dashboards.

The CLI is a local tool with the caller's file privileges. Its inputs, diagnostics, and results can reach an external agent. An isolated exercise needs a separate trusted runner and withheld inputs outside the agent's access. User-authored checks help debug work and cannot independently grade a submission. See [security boundaries](../SECURITY.md).

## Local jobs and task history

[Local jobs](LOCAL-JOBS.md) separates trusted native execution from SQL replay. The CLI's explicit Python task has the same permissions as its caller. Browser projects cannot define executable Jobs scripts or shell commands. Python notebook source has no connection to Jobs. The dbt importer accepts compiled artifacts as data, maps only supported relations and validates resulting SQL with the worker. Job checks and bounded task history require at least version 8. Keep earlier documents readable. Only explicit job runs may evaluate the new checks. History is descriptive, never an instruction to execute code.

### Saved SQL jobs and run evidence

Keep generated workspace validation independent of user-authored jobs. Full project version 17 carries job graphs and extended task records. Use opaque document identities and a digest of the reviewed source. Derive inputs from pinned, saved query text or a reviewed SQL notebook. A change requires an explicit pin update. Never run draft SQL, Markdown or Python cells from a job. An imported graph is inert. Validate bounds, identities, names, dependencies, conditions, retries and cycles at load and again before execution. Resolve every pin against the current project, collect fresh typed values, then execute one task at a time through the existing read-only worker. Saved queries and SQL notebook tasks use the editor’s 1,024-column limit and preview at most 150 columns. They cannot reference session views. Only read tasks can retry. Use one active worker and the existing Stop action.

On request, the impact operation parses saved statements in the worker and returns bounded references without running or describing the query. Trace join, filter and grouping effects separately from projected values. Expose unsupported expressions, stale pins and opaque native inputs honestly. Separate static impact from completed SQL references. Record task identity, definition digest, attempts, successful relation references and outcomes in the bounded history. These references identify relations in completed statements, not physical scan counters or exhaustive column provenance. Never store run values, row data or raw diagnostics in history. Preserve names and revisions as recorded when resolving current definitions. A missing or changed source requires review. Reuse requires evidence from the live failed attempt, identical verified inputs, unchanged bindings and a compatible graph. Invalidate on refresh and workspace change. Partial runs cannot establish workspace-wide success.

Include applied dashboard dataset queries in the same on-demand parse, even on inactive boards and without a chart. Keep one result per dataset with its folder, board and name. Group task evidence by the parent dashboard’s workspace ID. A pinned validation can depend on a dataset definition without scanning any of its rows. Keep unresolvable SQL and stale task revisions visible for review. Show SQL only on explicit inspection. Never return it in the chart or task summary.

### SQL repair in Jobs

Use the existing saved SQL views as the task graph. A saved view or Boolean check depends on the relations its SQL actually reads. Get those inputs from the restricted worker. Reject cycles and missing dependencies before switching the catalog. Keep the keyboard list and graph on the same task selection.

Only an ordinary failed full SQL run in this open workspace can establish a repair plan. Keep one short-lived baseline of task identities, inputs and outcomes. Verify the same file objects and contents, schema and folder rules before reuse. Invalidate on a replacement or refresh. Compare current saved definitions and edges. Rerun failed, blocked and changed tasks and their downstream dependents. Fall back to a full SQL run when the graph changes, records are incomplete or evidence is unavailable. Reuse only successful validation outcomes. No cached tables, SQL from logs or copied quality results.

Always revalidate dashboards that define private SQL datasets, including on an unchanged file snapshot. Both workspace repair and saved workflows use the structured dashboard definition for this decision. Do not infer determinism from the query text. Propagate the rerun through workflow dependents and keep the eligibility decision local to the live plan.

Keep the original and record a separate, visibly partial attempt with skipped tasks and its original run ID. A stopped run cannot certify a baseline. Save bounded history using the existing job format. Historical records, including ones loaded from disk, confer no execution rights. Repair only uses the local SQL session. Python and dbt still require an independent, confirmed launcher run.

## Visual guide

The visual guide lives beside the landing page. Capture only synthetic workflows in an isolated browser. Stage only reviewed guide files. Use the contribution checklist and local capture scripts to keep it current without a separate CI workflow.

## Standalone dashboard snapshots

Treat a shareable HTML file as an explicit publication of everything inside it. Build a separate offline viewer with a fixed script and restrictive content security policy. Never export the running workspace, its DOM, the query engine, or a hidden copy of a dataset. Insert escaped inert JSON into a fixed template. Render all text as text. The viewer needs no network, storage, worker, file picker, or access to the author's computer.

Start from the active dashboard's current filtered answers. Select only counters and grouped charts. Exclude detail tables, failed answers, filter menus and selections, identifiers for source views and fields, queries, previews beyond the display limit, other boards, and project settings. Rebuild each published object from allowed presentation fields, labels, and exact aggregate numbers. Preserve missing values and disclose clipped charts. Offer editable public titles separately from the workspace.

Optional linked views must be explicitly chosen from visible groups on one included chart. Use the same validated queries and active restrictions to precompute the other selected summaries for each approved group. Keep other sources and out-of-scope widgets fixed. Reject contradictory linked groups when the same field already restricts a target. Never compute new data in the recipient's browser. A failed or interrupted preparation cannot silently widen the selection or publish partial answers. Before download, show the complete projected values for each included view. Download that exact payload. Group names, small groups, extreme values, and comparisons can disclose private facts. No anonymity or revocation guarantee is possible.

## Reusable dashboard exports

Version 5 is reserved for full projects with at least one explicitly saved dashboard export. A dashboard can own one optional `exportSettings` object. Store the public title, included widget references and public titles, an optional controlling chart, exact selected group labels, and exact filter constraints for included sources. This is the only exception to the version 4 rule about interactive selections. Make the plaintext disclosure visible when saving. Never store results, unselected label lists, generated export SQL, or rendered files. Continue emitting the earliest applicable project version without saved exports.

Bind widget references to dashboard positions and remap them on reorder or removal. New widgets start excluded from saved exports. Require a deliberate decision before destroying a selected binding. Validate all references, limits, and filter columns, including on inactive dashboards. Match groups by exact text or null, independently of rank. Keep missing and empty distinct. A missing, ambiguous, or clipped group requires repair. Do not substitute another group, broaden a restriction, or silently drop an unavailable widget.

Rebuild on request from the current session using the saved scope. Do not apply that scope to the private dashboard. Distinguish current and saved filters when they differ. The author can change or remove the settings and can still export once without changing them. A refresh or project open must never publish anything. Every download uses a newly reviewed snapshot. The project has to be saved explicitly to carry the settings into another session.

## Worker contract

A failed browser start with expected inputs may also return `mismatch` containing the affected standalone table name and the bounded physical schema. Only send this metadata when the caller requested header review. No row values or worker references are included.

One message at a time per worker. Each request receives one reply, either the payload below or `{error: string}`. Ignore results from retired workers. Lowercase ASCII table aliases match `[a-z_][a-z0-9_]{0,62}`. Use quoted identifiers in generated SQL. Dependencies use two-part names such as `bronze.rides`.

| Request | Reply |
| --- | --- |
| `{op:"start", core, parquet, json, sources, views, expected?}` | `{version, catalog}`. Core is gzip bytes. Extensions are plain bytes. Standalone sources are `{name, file, format, columns?, renames?}` with a File and format csv or parquet. Views are ordered `{layer, name, sql}` definitions in silver or gold. Optional expected input schemas come from the reviewed project. |
| `{op:"describe", sql}` | `{canonicalSql, allColumns}` after the same statement checks as Run. Used to reconstruct Prepare from a previously completed Source without running a draft preview. |
| Folder inputs on start | Use `files: File[]` and `recordKey: string or null` instead of one file. Report `folderStats` per table. The optional `checkViews` flag requests full saved-view scans during refresh. |
| `{op:"run", sql, parameters?}` | `{fields, types, rows, more, ms, depends}` with at most 200 rows. Each row is an array. Render large integers and decimals without losing significant digits. |
| `{op:"dashboard", sql}` | Same validated preview as Run plus `materialization` with mode `built`, `reused` or `live`. Only the first two include `rows`, the full Gold row count before dashboard filters. |
| `{op:"run", sql, guided:true, inspectChecks?, status?}` | Also return validated `canonicalSql`, ordered `allColumns`, and `stats` with total rows. Request status counts only for a generated repeat check. Show up to 150 columns. |
| `{op:"profile", sql, parameters?}` | `{plan, ms}` for an explicit rerun of the validated statement, capped at 201 rows. Only the application supplies EXPLAIN ANALYZE. |
| `{op:"trial", trial, assertions, quality}` | CLI variations return scalar comparisons and failed check counts. Resolve explicit files in the CLI and run checks through the regular query policy. |
| `{op:"export", sql, parameters?}` | `{bytes}` containing the complete Parquet result for the same validated query. |

Interactive requests may include an array of up to 32 distinct `{name,type,value}` bindings. The worker independently validates every string value and translates markers into numbered placeholders with controlled casts. Check the parsed parameter nodes against the expected byte offsets. Only the prepared statement receives the values. Reject unknown, duplicate, positional and missing bindings. Keep the ordered catalog and automatic tasks free of parameter state.

Each catalog entry has `{layer, name, columns, depends}`. Columns are ordered pairs of name and DuckDB type. Views also have a `lineage` array in output order, with direct `inputs` and a `complete` flag per column. Dependencies describe direct references only. Restrict Silver to Bronze and earlier Silver views. Gold may also use earlier Gold views. Do not infer a dependency from a string match in SQL.

## Quality and repeatable evaluations

Version 7 adds accepted values, relationships, same-row balances, and per-key reconciliation to the shared catalog rules. Continue emitting earlier versions for older features. Bind both ends of a reference to real catalog columns before installing a project. Preserve exact identifiers and decimal amounts. Only generated SQL and the existing restricted SELECT path may evaluate expectations.

The CLI can load a separate, bounded, versioned evals.json file. A starter can be generated on explicit request. Validate the unchanged project first, including its view scans, dashboards, catalog expectations, and SQL checks. Run each variation independently against the same original inputs. Compare complete results as unordered multisets, or check exact count and sum changes. Support additional read-only SQL assertions. Report counts, deltas, and outcomes by case, excluding original records. A failed check, an empty suite, or a case that could not run cannot earn a passing result.

Keep the engine local. Only trusted worker code can stage temporary snapshots and substitute a Bronze relation in memory. Validate fields against the catalog, bind or quote values separately from identifiers, and roll back after each trial, including failures. Never write varied input files. Bound work per case and keep the existing session timeout and memory limits. No ambient setup scripts, model calls, external data access, or automatic evaluation on ordinary builds. Exercise files and reports are private and independent of browser projects.

## Training packages

A trusted CLI solution, a public BRIEF.md, and a private exercise.json define a grading directory. Author the output contracts and the complete held-out input mappings there. The only learner distribution is a newly generated directory. Use an explicit allowlist of mapped public inputs, the authored brief, an input-only project and manifest, public output requirements, instructions, and the offline application. Never copy an instructor directory recursively. Grade from the trusted checkout and original mappings. Learner-supplied paths, scripts, dashboards, input data, checks, and grading settings cannot choose the answer key.

Load only ordered view definitions from a submission. Run the reference and submission in separate disposable offline sessions per dataset. Compare complete output multisets in a third session with no submitted SQL, keeping transport in memory. Match by column name and compatible type. Do not truncate to the editor preview. Reject unsupported comparisons and fail closed on incomplete runs. Report status per required table and a weighted score across sample and private inputs. Keep raw differences, held-out records, and reference SQL out of reports. Each built-in example has a public implementation. Select examples through an explicit registry of trusted generators. Generate synthetic private inputs once per instructor directory, then reuse those files unchanged. Exercise-specific code never runs in a learner's workspace. Use independent projects and grading environments for confidential assessments.

## Runtime and portability

The build bundles DuckDB 2.0.1 using the pinned `@duckdb/duckdb-wasm` prerelease wrapper, the single-threaded base module, and matching signed JSON and Parquet modules. The core and extensions are checked against SHA-256 pins. The lockfile pins JS dependencies. The CSP allows the hashed UI script, local blob workers, local module blobs, inline styles, and embedded fonts and images. Review build source and dependencies before trusting a release. An inline script hash cannot establish the provenance of the file containing it.

The worker disables automatic extension loading, external access outside the virtual file allowlist, persistent spill, and the external file cache. Only user-selected files and a temporary export path enter that list. Stop and subsequent Run rebuild the worker without another download. The 256 MB DuckDB setting limits managed memory. Additional browser memory is necessary for the engine, result buffers, and copies during export and project replacement.

## Change policy

Before adding an output, identify its source, transformation, denominator, and failure behavior. Before adding any networking, persistence, or execution capability, document the new boundary and review it independently. Hosted computation, provider connectors, multi-user features, arbitrary notebooks, and distributed storage are outside this build.

### A launcher for a reviewed local job

A person who already has a Python and dbt project should be able to refresh it in Jobs without copying commands, reconnecting intermediate files or granting a website access to an interpreter. The optional `launch DIR --trust` command opens a dedicated Chromium window using the CLI's existing Playwright dependency. Only this process owns the native Jobs capability. Serve one fixed copy of the built application by intercepting navigation inside an offline context. No listening socket, localhost discovery, URL token, extension, native interpreter in the bundle or browser-supplied command. Reject other documents and frames. Revoke the capability when the window closes or navigates. A trusted user confirmation in Jobs starts one fixed plan. Never trigger it from project data, a refresh, history, a schedule or opening a window.

Pin the explicit scripts, manifest, mappings, SQL and dbt definitions from datavibes.job.json at launch. Refuse changed definitions. Re-read only approved CSV and Parquet inputs for each run. Stage a private working copy. Run reviewed Python steps in order, then a local dbt build with a generated in-memory DuckDB profile, import and check the resulting SQL, and validate the workspace. Python and dbt are trusted native code with the user's system permissions, including network access. Keep their logs and environment out of the UI. Only expose a fixed plan, stage progress, bounded run metadata and a selected successful result. Serialize execution and honor cancellation before publication.

Preserve original definitions and earlier successes. A successful run produces a new result folder containing a full project and Bronze snapshots. Ask before replacing the in-memory workspace. Reuse project validation, DuckDB-Wasm, job history and workspace checks. A failure leaves the last result usable. A launcher's temporary browser profile cannot provide durable crash recovery. Keep file saving available and explain the limitation. The normal HTML and hosted application remain independent of the launcher.

### Independent native tasks

A trusted launcher accepts the original combined plan or a version 2 disk plan with Python, dbt or both. Omitted stages are absent, never inferred from a workspace or prior run. The launcher exposes fixed task metadata and a definition fingerprint for review. The page can confirm one run, cancel or open that session’s result. It cannot select paths, change arguments, retry steps or attach a notebook runtime. Recheck the pinned files on every run and stage approved bytes with current declared inputs. Always validate in the existing SQL engine before publishing an isolated result, including a Python-only job.

Record fresh dbt data tests from the new build’s result artifact separately from local execution of the translated exception query. A native result has no editable local exception view. A SQL replay may expose that view, but cannot attest to a fresh build. Keep older histories readable and leave execution provenance unspecified if it is unknown. Only explicit launcher confirmation can produce a fresh build. User-imported history remains untrusted.

## Editable pipelines and input contracts

Use the existing pipeline steps and ordered saved views as the source of truth. A new summary branches from the same saved Silver definition and keeps its own settings and SQL. Only show a shared parent when the definition and bindings agree. Keep hand-written SQL visible as a separate mode. An upstream edit preserves the old path until the user explicitly saves a replacement. Validate replacements and all dependent branches together in a disposable candidate before retiring the active worker.

Use the existing task layout for keyboard-accessible graph selection. Keep transformation edges independent from job scheduling. Compare input and output on the same step. Label full cardinalities separately from bounded samples, and compare the same join keys and casts that generate the actual rows. Generate SQL from reviewed settings, including paired join keys, two conditions and secondary grouping. Preserve older SQL byte-for-byte when these settings are absent.

Ask where the import goes before replacing work. Keep text as the safe CSV default and persist only explicit parser and conversion choices. A folder refresh may project reviewed extra columns out of a stable Bronze schema. Missing, ambiguous or changed original fields must still fail closed. Show the affected consumers. Reuse the same contract on preview, open, refresh, resume and engine restart. Project format 18 carries these settings, extended transformations and explicit reuse preferences. A saved file cannot grant source access.

Keep optional Gold reuse bounded inside one worker. Only use it for eligible, reviewed readers of an unchanged saved definition. Discard it with the worker on replacement, cancellation or refresh. A rejected candidate cannot publish its results or replace the previous session. Preserve original query text, schema and lineage. Never serialize cached rows or allow cache access through arbitrary SQL.
