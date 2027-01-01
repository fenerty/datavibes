# A local data engineering workspace for people and agents

One person can explore a file, a student can practice a transformation, and a coding agent can build the same lakehouse from a terminal. A reviewer should be able to open the result, inspect a surprising number, fix the rule that produced it, and rerun the work on another dataset. Keep that loop short and reproducible.

Two entry points share one project format and execution policy. The self-contained browser workspace supports visual editing and SQL without an installation. The optional CLI supports unattended authoring and validation from a trusted checkout. Neither requires an AI account. Keep the compact workspace focused on the data. Leave agent conversations in the user's own tools.

## A guided example with the current project format

1. Start with a working example or choose local files. No account or tutorial gate. Show a readable table name before importing each file.
2. Expose the original records in Bronze. Preserve text identifiers, make file boundaries visible, and never modify the source. A view of a mutable file is only as reproducible as the copy the user keeps.
3. Turn a question about duplicates or types into a Silver view. Make the rule visible and editable as SQL. Distinguish missing keys and conflicting records from identical repeats. Leave ambiguous choices to the user.
4. Summarize validated records in Gold. Show totals, groups, and assumptions. A chart must disclose when it shows preview rows. A download must use the full query.
5. Save results to a new Parquet file. Let people take the logic with them and reconnect it to files they choose. Never persist their work by surprise.

The reference case has six rows across two files. The sum is 104 miles. Counting the repeated Thursday ride once gives 91. Counting each distance once gives 78 because two different rides cover 13 miles. Use those three answers to test changes to the workflow.

## Workspace

Open Home in a temporary session unless the user chose automatic resume. Offer a blank query, import, opening a project and two optional examples. Cycling includes synthetic files. NYC after dark uses a pair of user-selected public CSV extracts, with a link to the online guide for anyone who needs them. Keep project replacement explicit and notebook cells idle until the reader runs them. Keep recent workspaces distinct from recently used objects and favorites in this project. Make creation available from the same places and explain when a task needs data first. Let people opt into remembering a named workspace on this device, restore their open documents and cursor positions, and choose a startup workspace independently. Keep recent work in Home. Ask separately before retaining read access to selected files or a folder. If a grant expires or an input changes, explain which connection needs attention and offer a way back. Leave unfinished SQL idle. Keep the browser copy easy to forget and the portable project free of local access grants.

Organize a project's named queries, notebooks and dashboards in folders. Keep Catalog separate from the workspace browser. Group tables and views by their schema. Resolve a saved view by the names in its SQL, regardless of creation order. Before replacing one, show which other views use it. Explain a cycle without losing the edit or replacing a working definition. Let people create a schema before adding an object. Preserve empty schemas and distinguish input tables from views even when they share a schema. Let users search across both, switch tabs without losing edits or their place, and close a tab without deleting its contents. Reopening the full project brings back the current folder and saved work. Tab layout and cursor positions are temporary.

Keep a working query and its most recently saved SQL together. Compare and restore should make an experiment reversible without running it or implying the underlying data was versioned. Promote a draft in place. Duplicate only by explicit request. Offer a plain SQL download for local review. Keep workspace names and edits out of definitions-only downloads.

Keep the active document visible in a Files sidebar with its siblings. Make favorites and recent objects reachable across folders. Offer local source history separately from recovery. Let a person review two versions, find removed objects and restore a single copy without replacing a working draft. A downloaded source version must also work in a second workspace with no browser retention. Check that dashboard dependencies fit before copying, and leave imported code idle.

## SQL editor and query history

Expose DuckDB behavior where a familiar query can give a different answer. SQL help compares Sunday numbering, logarithms and ascending null placement with Databricks SQL. Keep the reference available before connecting. Let the user try a self-contained example without replacing their draft, bindings or preview.

Show the preview limit near Run before execution. A change applies on the next run of this tab and leaves saved SQL alone. Make it clear when additional rows or columns exist, which rows are filtered, and which download reruns a full query. Never suggest a full count when only a preview ran.

Choose a schema per query to use short table or view names. The default keeps explicit two-part references. A schema change never runs SQL. A saved query and a pinned task retain their previous meaning until an explicit save and pin update. Reopen a historical query in its original schema.

Browse tables, views, column names and types beside the query. Insert a reference at the caret, replace a selection, copy a name or open its Catalog details. Preserve the editor and previous results while browsing and make these actions available on touch and by keyboard.

Let people search and replace text in one SQL query or a selected section, with visible matches, keyboard navigation and one-step undo. Keep the result visible and label it as previous after an edit.

Let people switch between open queries and undo or redo recent SQL edits independently in each. Keep history local to the open session. An edit after Undo discards Redo only in that query. Restoring saved SQL, resetting or closing the query ends its history.

Return to a recent SQL tab with the same filtered grid, selected range or chart. Preserve the distinction between the current query and a previous run. Never spend compute automatically to recreate an evicted result. Keep these previews transient and bound their combined size.

Let people discover SQL commands where they type. They can enlarge the editor independently of the results, browse open items by keyboard and return to their place without executing SQL or changing the draft. Preserve the distinction between the focused tab and the document they have open.

Default to running up to ten checked statements in sequence. Let people run the statement at the cursor once or keep that choice for an open tab. Bind only its inputs and identify its position in results and history. A deliberate selection takes priority in either mode. Keep earlier results visible after a failure and show which input tables were actually read. Use one bounded preview grid in the editor and notebook, with keyboard selection, filtering, export and chart preferences. Search and combine typed conditions within the preview, then select a rectangle by keyboard, mouse or touch to see its numeric count, sum and average. Distinguish SQL nulls from text during filtering and explain skipped cells. Name a temporary read for reuse in this session. Keep the last chart and measure when switching to Table. Removing the chart is a separate action.

Help a person find the right field in the catalog while typing. Run an explicitly selected statement from a longer document without losing the rest of the draft. Show which result came from a selection. Make it possible to answer the same question for a new period, amount or category by changing a typed input. A saved query keeps the SQL and parameter types. Let notebook cells share inputs within a notebook.

Keep a reusable SQL snippet library inside each full project. Offer the same templates from autocomplete in SQL queries and SQL notebook cells. Make insertion a single undoable edit, preserve the previous preview, and let people navigate numbered defaults without turning those defaults into Run selection. Editing or deleting a template leaves past insertions alone.

Treat one date interval as a single parameter with two labeled calendar inputs. Let queries and SQL notebook cells share that pair within a document. Accept same-day ranges. Explain incomplete or reversed dates at the relevant control. Keep the last successful rows visible while any input changes and prevent stale exports. History and jobs ask for fresh values.

Allow people using large SQL text and long parameter names to run a query and reach its results by keyboard on compact screens. Keep both names legible and preserve focus on the field that needs attention.

Make failed and successful work easy to find in Query history. Combine search, run status, SQL editor or notebook origin, elapsed time and exact SQL. Keep resetting the filters separate from clearing the session's history. A person should be able to inspect a run, open exactly what ran in a new tab, repair an error, or measure a fresh plan against current inputs. Identify preview limits and separate estimates from actual operator counts. Keep input values and history out of project files and local checkpoints.

## Jobs and lineage

Let an author trace the likely effects of a field change, review actual job runs separately, and build several named validation workflows. Keep a dependency graph, a compact task inspector and a task-by-run matrix. Make it possible to block one report on a failed check while a diagnostic task continues. Require review when saved code changes. Preserve the built-in check of the whole workspace and show when a repair covers only part of a run.

## Notebooks

Create a named notebook from New or Workspace. Return to the active one via Notebook. A person can write a question in a text cell, compare several SQL approaches and inspect the results directly below each query. Keep the compact catalog and familiar shortcuts in reach. Let people compare recent SQL results across open browser notebooks with the original run time and visible stale status. Put Clear all cell outputs in the Run menu. Preserve source, charts, parameters and other notebooks when clearing. Run one cell, a range, a nonadjacent selection or all code. Distinguish selected cells from highlighted SQL. Show the selection count and keep skipped cells outside the batch untouched. Focus the first failure and offer a retry within the chosen scope. Saving a workspace keeps notes and unfinished editor SQL. Name pending dataset and task editors even on other tabs. Let people resume them before closing. Keep unapplied forms out of every saved copy. Save as view adds a definition to the chosen project schema.

Run All Above excludes the current cell. Run All Below includes it. Let a person try selected SQL or the current line without advancing, changing the cell’s saved chart or executing any other code. Identify partial results and reserve Run from here for a failed whole cell.

Import a notebook into the current Workspace folder or beside the open notebook. Keep Jupyter source support and recognize Databricks SQL source with its notebook header, command separators and wrapped Markdown. Open editable cells with no results. Reject unsupported directives before creating a copy. Never run imported cells automatically.

Let people edit and exchange Python source from any notebook without installing a runtime. Run Python only in a dedicated [opt-in local window](PYTHON-NOTEBOOKS.md) with the user's interpreter. Keep the familiar cell controls, explicit code review, session variables, a bounded typed SQL exchange and a deliberate way to keep the published table as Parquet. Project files carry code without results or authority. Never require Python for the SQL experience.

Let people compare a table and named charts from one SQL cell. Keep the same preview rows, search, filters and sort when switching tabs. Keep definitions through reruns and saved projects. Never substitute a different field when a query changes.

## File review

Accept tab-delimited exports directly alongside CSV in [file review](https://docs.databricks.com/aws/en/ingestion/create-or-modify-table). Both .tsv and .tab start with Tab selected. Show the actual column split and let people correct the separator or convert individual fields before import. Keep identifiers such as 0012 as text by default. Carry the choices through folder refreshes and project reopen.

Let someone inspect an export one file at a time and fix a bad record without restarting a batch. Keep JSON Lines in the same [file review](https://docs.databricks.com/aws/en/ingestion/create-or-modify-table) workflow as CSV, TSV and Parquet. Start with [one object per line](https://docs.databricks.com/aws/en/query/formats/json). Keep every value as text until the user chooses a conversion, so changing samples cannot change an identifier. Expose the missing field as NULL and point to the physical line for a bad record without displaying its contents.

## Pipeline builder

Let a person calculate a new field from two columns or one column and a fixed number in Prepare. Show the row expression, generated SQL and last preview together. Follow column identity through renames, require a unique output name and leave missing amounts distinguishable from zero. Summarize the new field, save both views and return to the formula after reopening.

A user can compare a step’s inputs and output, match two keys, combine two conditions and group by two fields. Let one saved Silver preparation feed several independently editable Gold summaries. Make replacing a shared step an explicit, reviewed choice. Keep an editable draft when the proposed update fails. Graph edges represent data inputs. Job edges control execution. Only show custom SQL dependencies the engine can verify.

Default CSV and TSV fields to text. Offer explicit separators, numeric types and date formats. Explain the effect of excluding new folder fields on downstream results and repeat detection. Never silently discard an unexpected field. Keep named reuse local and opt-in. A saved project can request a fresh build of an eligible Gold result and must never carry its cached rows.

Make the first decision visible. Let the user inspect one file's rows and types at a time before import, see how many tables are selected, and append compatible exports in one explicit action. Let them revisit each built step and see which inputs feed it. Show how a join changes the row count, including multiple matches and misses. Offer an explicit right-side sum to avoid repeating left-side amounts. Keep unmatched and invalid totals distinguishable.

A first-time visitor should be able to reproduce 91 from the original exports without typing SQL or naming any views. Keep the generated SQL in the normal editor throughout. On a fresh import, start with one file. Let the user stack matching exports or join two tables explicitly, select and convert fields, filter records, check repeats, and summarize by a category or calendar period. Show which records contribute to an answer and offer a way to inspect exceptions beyond the first page. Never guess that two personal exports should be combined or that a field is a unique key.

## Protect work before the first save

Offer crash recovery in this browser independently of file autosave. Both start off. Show the last completed save and any interruption where people already save their project. Let them review a recovery copy, reconnect its inputs, and resume unfinished work without running a draft. Provide a way to stop each feature and remove individual browser copies. Keep the ordinary download and a fully transient session available.

## Next month

Save from any step, even halfway through writing a query. In a fresh tab, open the downloaded project, choose the new files by their roles, and return to the same step or editor draft. Changing a filename should require no edits to the workflow. Keep unfinished changes distinct from saved views. A file mismatch should identify the affected input, let the user retry, and leave the existing workspace intact.

## Refresh a folder

For individual files, review explicit replacements together. Allow renamed fields to be matched to saved Bronze names with the same type. A later refresh or reopen should reuse those mappings. Preserve open edits and current parameter inputs while refreshing the same workspace. Keep folder refresh available for repeated monthly additions.

Let a person drop monthly exports into one folder and update all related tables together. Show which files are in scope, how repeats are handled, and how the new totals compare. Refreshing the same files twice should leave the answer unchanged. A renamed copy, two equal events in distinct files, overlapping records, and a changed record with the same ID are different cases. Default to overlapping snapshots. Let each table opt into appending events or matching by ID. Preview the contribution of each file before accepting the result. Preserve the last working project until the person accepts a successful refresh. On reopen, request the folder once for all its tables.

## Dashboards

Make layout changes reversible during canvas editing. Let users clone a widget with its interactive filter scope, move it between pages and resize it with a handle or the inspector. Keep the clone private until it is explicitly included in an export. Keep Undo and Redo available to keyboard and touch users, with text fields retaining their own editing shortcuts.

Let a person start a dashboard directly from a local file table or saved view, regardless of its schema. Keep the choice to share individual results separate from the choice to explore data locally. Support more than one named dashboard. In Edit, provide field and calculation choices, counters, comparisons, trends, and detail tables. Keep the layout and source of each visualization visible. Allow inspection of the generated query and a path into the SQL editor. Make filters work across visualizations using the same table. Show scope, missing values, and display limits clearly.

Keep date exploration local to the current dashboard. Let people drill a date chart from years to months to days and return one level at a time. Preserve their other controls and the original date axis. Offer the selector in the chart heading for keyboard and touch access. Keep the saved dashboard and its reviewed export independent of the exploration.

Let an author compare a rate across groups without rewriting the dataset query. Define a ratio or difference once, display its formula and recompute it for each filtered group. Use a numeric threshold to group and filter by a named category. Keep definitions local to the dashboard. Require a fresh review before sharing results after an affected definition changes.

Let a dashboard author bind a typed input inside the dataset query before aggregation. Use the SQL editor’s insertion and validation controls. Require a preview and an explicit apply for plain-text defaults. Allow a session-only override on the canvas with a visible return to those defaults. Keep Jobs on the applied definition. Require a clean, up-to-date dashboard before sharing.

Let an agent define these datasets, typed defaults and mapped filters in source. Bind against the project and reject invalid results before writing a new build. Browser edits remain independent until the author updates that source.

Separate dataset authoring from layout on Data and Canvas. Let a beginner select a table or view and preview the generated read-only query. Let an analyst refine the same query privately, share it across charts within this dashboard, and apply a checked change. Support two measures with units, pivot tables, scatterplots and plain text. Keep each preview bounded. Make missing pairs visible.

Let an author fix a comparison on one visualization while keeping its dataset reusable. Show the restriction in the canvas and inspector. Intersect it with in-scope controls before aggregation. Keep it when clearing the viewer’s selections. The public report identifies filtered results without copying private filter definitions.

Narrow suggestions with the other applied filters. Leave each control’s own alternatives available. Keep choices that still apply to any of the control’s targets. Preserve an unmatched selection with a warning. Distinguish a full list with no match from a capped set of suggestions.

Let a date range or a set of exact values apply to different fields in different datasets. Show affected charts and fixed comparisons. Allow clearing one selection or all of them. Only keep defaults the author explicitly saves. Keep reviewed HTML exports independent of later interactive changes.

Use page tabs within a dashboard to separate a summary from its details. Keep the current selection when switching pages. Offer all pages, a single named page or selected visualizations. A page control stays with its page as cards move. Identify its page in the active filter bar. An explicit comparison follows the chosen widgets across pages. A field can belong to one interactive filter. A chart on another page cannot change that field’s page filter. Explain the effect of each filter on the visualization and in its SQL. Support the same design through the CLI.

Refresh the visible dashboard with the rest of the lakehouse. Reopening a project should restore the dashboard designs and active selection without storing chart data. A failed refresh, cancelled change, or incompatible view replacement must leave the last working dashboard available.

## Build from the terminal

Start with a named project and a dedicated input directory. Declare read-only file inputs, named views that can reference each other across schemas, dashboard bindings, and checks. Make it easy to discover a schema, test an assumption, and correct a failing query. An agent should be able to do all of this without operating a browser UI. Preserve meaningful exit codes and machine-readable results.

Build a normal project that opens in the workspace. A person can follow lineage, change SQL, edit charts, refresh the data, and save their own copy. Previous projects must keep their visual steps, drafts, dashboards, and export settings. Retire both request and reply dialogs. Document CLI and UI changes together and keep a separate visual guide with real synthetic examples.

## Jobs

When a SQL run fails, follow its inputs and blocked dependents in a graph or keyboard-accessible list. Correct the current SQL, review the affected tasks, and compare the partial repair with the original. Offer a full SQL run whenever the open session cannot verify a previous success. Keep native work separately authorized.

Let people clone a configured task from Graph or List. Ask only for a distinct name. Select the new task so the author can adjust it immediately. Keep the same source reference and upstream dependencies. Leave downstream connections and past results with the original.

Let a saved query decide which branch runs. Follow the [If/else task pattern](https://docs.databricks.com/aws/en/jobs/tasks/if-else) with a single whole number or Boolean. Show both routes in the graph and distinguish a successful False from failure or exclusion. Keep rows inside the local worker. Recompute decisions during repair.

Let a user run one saved SQL query or notebook with different inputs in the same job. Follow the [Databricks task editor](https://docs.databricks.com/aws/en/jobs/task-parameters) and show the SQL parameter alongside its job input name. Preserve same-name sharing by default. Ask for values at run time to keep them out of local projects. Show which tasks share a job parameter before the user enters a value. Make the effect of cloning clear even when task names suggest different months. Explain which tasks a repair will rerun and which earlier successes depend on the original input. Keep the list accessible by keyboard and the values out of run history.

Let people disable and enable a task without deleting it. Distinguish the explicit choice from downstream tasks unable to meet their saved run conditions. Keep both selectable, link to the affected dependencies and show the impact before running. Preserve previous attempts and the saved source revision. Require review of changed sources before execution resumes.

When a saved SQL job retries a task, indicate retries alongside the final outcome, even after success. Show the start, duration and outcome of each attempt in Task details with a statement or cell number when known. Keep this evidence in project history without saving input values or error text. A repair gets its own run.

A person or their agent can prepare an input with trusted local Python, import supported dbt SQL and tests, then run and inspect the project. Bring the same task names, outcomes and dependencies into Jobs. Allow a dedicated [Jobs window](LAUNCHER.md) to start a reviewed local plan after confirmation. Allow Python-only, dbt-only and combined plans. Distinguish a fresh native test from a replay of compiled SQL. Preserve edits and the last successful output when a new run fails. Keep historical outcomes separate from the current SQL and make both inspectable.

## Catalog

Use [View relationships in Overview](https://docs.databricks.com/aws/en/catalog-explorer/entity-relationship-diagram) to follow a declared foreign key to its parent. Show the ordered column pairs and both directions of navigation. Include local saved views because these often hold a project's prepared datasets. Let the user declare a key and check the current data without changing the SQL. Keep these informational keys separate from transformation lineage, row-level quality rules and refresh requirements.

Select a relation and see what one row represents, its columns, their descriptions and tags, quality expectations, and upstream and downstream dependencies. A learner should be able to explain a metric, find unexpected records, follow a renamed field through a join, and inspect the defining SQL. Keep the same metadata and checks accessible from a terminal. Search descriptions and tags alongside names.

Carry the selected field across the schema, a small sample and an explicit full-column profile. Let a person inspect both copies of a duplicate, return to the failed rule, fix a saved definition and verify the result. Before changing a measure, show the checks, filters and charts that use it. Distinguish a traced value from a possible change in which rows contribute. Stop at files and mark uncertain paths.

This is a local dictionary for one workspace. Tags describe data. They never grant or restrict access. Keep roles, identity management, and governance simulations out of the everyday interface. If a future exercise requires permissions, isolate that exercise and make its trust boundary explicit.

## Training and evaluation

Start with a repeatable exercise, an inspectable solution, and a second input that can expose a mistaken rule. A training author should be able to vary the data without changing the assignment. Compare accepted and rejected rows and Gold figures, including records beyond the preview. Preserve leading zeros and exact monetary amounts.

For independent scoring, freeze the submitted solution and test it against separate withheld inputs and an instructor's reference results. Record input, runner, and task versions and repeat agent trials. Keep private data and the grading environment outside the solver's access. A sample from production can still identify a person.

## Share a dashboard

Let the author review and download one dashboard as an interactive, self-contained HTML snapshot. Let the recipient inspect and compare published chart values and switch between explicitly approved filtered views offline. Make the date and fixed scope clear. Keep detail rows and the underlying lakehouse out of the file. Start a new report on the active page. Let the author include charts from other pages and rename titles for sharing. Keep page names private. Remember which widgets respond to each saved restriction, even when the author later edits the dashboard. Show every value being shared, including optional views. Exporting never sends a file or grants access to the live project.

Copy a saved query chart over persistent local sources into a new or existing dashboard. Explain grouping and aggregation before copying. Preserve the query, create an independently editable dataset, and keep preview rows, temporary filters and unsaved SQL out of the transfer.

Let the author choose immediate filtering or one Apply action for several changes. Keep the current charts and applied choices visible until Apply. Show the differences, allow Cancel, and keep pending choices out of saves and exports. Restore saved defaults separately from clearing filters. Retain missing selections across refresh to avoid silently widening the result.

Keep one optional export setup per dashboard in the full project. The author should be able to reopen the project, refresh, and review a new copy with the same public titles, selected charts, filters, and linked groups. Adding a widget or reordering groups must never include it in a saved export by accident. Keep one-time exports available. Every download requires a fresh review.

## Reusable evaluations

Let a person describe a valid record, a relationship between tables, and how a total should reconcile from the Quality tab or a manifest. Keep these expectations with the project. Explain the check in plain language and show its SQL. A failed expectation should help the author locate records needing attention.

Keep browser refresh advisory unless the author marks an expectation **Block data refresh**. Before applying replacement files or folder updates, evaluate the whole project. A required failure keeps current tables, views, open work and dashboards usable. Label the last applied data, explain the failed rule and counts and offer a retry. A successful retry clears the warning for the updated inputs. Dashboard export has its own policy. A fresh open lets the author investigate bad data.

Give agents and instructors a separate local CLI exercise. Start with a working project, choose an output, and specify what should happen if a row repeats, its values change, or an equally priced second sale arrives. Grade the results across all rows. Accept different correct SQL implementations. Report the exact case and condition that failed. Keep exercise inputs and grading instructions out of browser downloads. Editable tests support practice. Independent grading also requires trusted cases and isolation controlled by the evaluator.

## Assign and grade an exercise

An instructor can turn a trusted, working CLI project into a practice assignment. Let them choose the public sample and written brief, define required Silver or Gold outputs and point weights, and keep the reference transformations and extra datasets private. Provide a fresh High Street month-end close assignment with its own business question, public records, and privately generated test data.

Offer three distinct problems. High Street tests financial reconciliation. Parcel Run asks learners to rebuild an operational snapshot from corrected and withdrawn events using only information available at a cutoff. Daylight tests time-series engineering by turning cumulative meter readings into consumption and reporting gaps in coverage. Give each problem a standalone brief, a public sample, and two fixed private rounds. Score intermediate results as well as the final report.

A learner gets a self-contained local workspace, a starter with Bronze tables, clear requirements, and no answer key. They can return saved views from the browser or an agent. A grader should accept any implementation that produces the specified data, preserve repeated rows and exact amounts, and report which deliverables need work without returning private rows. Treat this as local training feedback. A published worked example, a shared directory, or repeated access to a grader cannot provide exam security.

## Design direction

When a single export arrives in pieces, let people review one combined table, its destination and each file’s row count before importing. Make repeated rows explicit. Keep separate tables available for unrelated inputs. On refresh, replace the complete selection together so replaying it cannot add rows to a previous import.

Start from the familiar Databricks workflow for each supported task. Use the [workspace navigation](https://docs.databricks.com/aws/en/workspace/navigate-workspace), [catalog hierarchy](https://docs.databricks.com/aws/en/database-objects) and [SQL editor](https://docs.databricks.com/aws/en/sql/user/sql-editor/write-queries) as references. Compare names, density, placement, defaults, keyboard commands and what happens to the user's work after each action. Keep the datavibes name and visual identity. Describe local execution accurately.

A difference should protect the user, solve a concrete local problem or reflect a real technical boundary. For example, a separate review before running native code protects files on the user's machine. Retain useful teaching tools by choice. A past layout, a familiar example or a color convention alone cannot justify a restriction. Record gaps honestly until the workflow has been tested.

Choose a destination schema for each local file or folder rule. Make same-named inputs distinguishable on save, reconnect and refresh. [Medallion architecture](https://docs.databricks.com/aws/en/lakehouse/medallion) is a useful pattern to teach. Keep it available as a starter. New projects can use their own schemas for files, views, pipelines and dashboards. Preserve existing projects and SQL as these defaults evolve. Keep generated SQL visible and editable, and never use a layer name as evidence of quality or permission to share.

Retain drafts when inspecting a table. Make keyboard navigation, visible focus, dark mode, narrow screens, long names, and useful empty states part of each feature. Prefer a small working tool to a disabled control for a future idea. Keep promotional and social links out of private sessions.

## Boundaries

Start with one local workspace or CLI run and explicitly chosen files. Keep the source, SQL, and results under the user's control. No remote job service, clusters, account system, shared catalog, remote query endpoint, AI service, or compatibility claims about Spark or Delta Lake. This is a single-device analytical workspace.

## What would make this worth keeping?

Observe people trying it with public or synthetic data. Can they explain why a total changed within a minute, create a view without help, and rerun an analysis without recreating the steps? Fix friction in those tasks before adding a connector. Measure through voluntary feedback and reproducible tests. Do not instrument private work.

### Compare measures at the same level of detail

Let an author start at a table or saved view and choose where to save a row-level result. A flexible pipeline can end at a join, projection or filter, then supply a dashboard or another transformation. Keep the previous preview labeled while editing, with a fresh run required to use the new definition. Offer the original guided layers as a starter.

A visual summary can show several named results side by side. Let a new user calculate sales, distinct orders and average line amount without writing SQL. Make grouping, null handling and the effect of duplicate lines clear. Preserve custom SQL, older summaries and separate pipeline branches.

### Find a definition

Keep quick navigation by name. Under **Names & catalog**, let people choose a complete tag and a schema to focus on tables and views. A tag on a column should open the matching field. Click any tag in Catalog Overview to reuse it across schemas. Keep the sidebar filter broad and let **Clear filters** preserve the search text.

Choose **Code & notes** in the same dialog to search saved queries and notebook cells, including those without open tabs. Show the matching line and location. Keep any unsaved SQL, and never run code on navigation.

### Organize a notebook

Give SQL, Python and text cells short titles without changing their source or results. Show titles in the outline and keep the cell number available for group selection. Fold a section under a Markdown heading to skim a long notebook. Preserve execution order, disclose hidden selections, and open the relevant section when someone jumps to a match or a cell fails.

### Review notebook edits together

Find text across the current notebook with Ctrl/⌘+F or the notebook menu. Show each match in its cell, with a preview of literal replacements. Let the user exclude cells and occurrences, apply one change or a selected group, and undo the whole group once. Show which existing results need a rerun. Never run a cell as part of a search, edit or undo.
