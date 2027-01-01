# datavibes

[![MIT License](docs/license.svg)](LICENSE)

A local data engineering workspace for people and coding agents, by [Austin P. Fenerty](https://apf.fyi/). Build a personal lakehouse, teach a transformation, or test the same pipeline against new inputs. Inspect and edit the SQL behind every saved view.

**How much did you ride last week?** Two overlapping exports can put you over a hundred miles even when the rides add up to 91. datavibes lets you inspect both files, decide what counts, and save the result. The same workflow can turn grocery receipts, energy readings, or activity logs into tables you can use again.

This project grew out of the [SQL workspace in Present on Admission: Standard Error](https://apf.fyi/poa-se/site/catalog.html). It takes inspiration from the Databricks SQL editor and uses DuckDB-Wasm. It is an independent hobby project with no affiliation with Databricks.

![The Prepare step with editable SQL, five accepted rides, and a highlighted repeat](site/guide/images/prepare.png)

## Try it

The landing page and visual guide start in your device’s light or dark mode. Use the moon or sun in either header to switch that page. The workspace has its own control. These choices stay on the current page.

**[Launch datavibes](https://datavibes.apf.fyi/app/)** · [Visual guide](https://datavibes.apf.fyi/guide/) · [Download for offline use](https://github.com/fenerty/datavibes/releases/latest/download/datavibes.html) · [Interactive example](https://datavibes.apf.fyi/)

Open the web app or download **datavibes.html** and open it in a desktop browser. The file includes the engine, extensions, fonts, and notices. For a fixed version and SHA-256 checksum, see [GitHub Releases](https://github.com/fenerty/datavibes/releases). The web app follows main and may include newer changes.

Your browser reads your files and runs the queries locally. The host sees ordinary requests when you visit or download. Save before closing or refreshing, or [choose local saving options](#protect-work-as-you-edit). Start with the synthetic cycling example or [seven public datasets](docs/DATASETS.md). Use public or synthetic data while evaluating this early version. There has been no independent security audit. Read about [privacy and limits](SECURITY.md).

Home starts with an empty workspace unless you selected automatic resume. Choose **Open project** for a local project file, **Import files** for new data or **SQL query** to work without files. **New** also creates notebooks, dashboards, folders, jobs and pipelines. Work in the current folder for documents and at the project level for jobs and pipelines.

For a guided example, choose **Home → Try Cycling**. Start with **Build this pipeline → Prepare data → Save Silver & continue → Save Gold**. The example stacks two cycling exports and counts the repeated Thursday ride once. Look for five accepted rides and 91 miles. Each step shows the query and its results. No typing is required.

**[NYC after dark](https://datavibes.apf.fyi/guide/#nyc-taxi)** starts with a harder question. Why did joining taxi zones add 31 pickups? Download two NYC Open Data extracts using the guide. In **Home → NYC after dark**, connect the trip and zone CSVs and review the project. Explore the dashboard, run the notebook and check the join under **Jobs → Workspace validation**. The December 2026 reference had 48,288 pickups, including 129 unmatched trips. Revised extracts can differ. Neither file is bundled or fetched by the app. For a local CLI project use `node cli/datavibes.cjs init nyc --example nyc-taxi` and follow [the CLI instructions](docs/CLI.md).

## Build with your own files

Choose **Pipeline** to work from a local table or saved view. From Catalog, open the table or view’s **••• → Start pipeline** menu to start a new path from that object. In **Flexible views**, choose **Prepare data** to reshape or filter rows. Choose the destination schema, enter a view name and **Save view**. Stop there, create a dashboard, or choose **Transform further** to use this view in a new path. **Summarize** is optional. **Save source as view** also lets you name a join or union before any preparation.

To [calculate a value on every row](https://datavibes.apf.fyi/guide/#calculated-columns), choose **Prepare data → + Add calculated column**. Give the result a new name, choose a field and operation, then a second field or number. Preview with **Run**. For example, multiply quantity by unit price and sum the result in **Summarize**. The inputs stay linked when you rename them or omit them from the output.

Add up to eight formulas per Prepare step. Each reads the original fields with the selected conversions. Numeric text accepts up to 18 whole and six fractional digits. Invalid input, overflow and division by zero yield NULL. Division uses floating-point arithmetic. To build on a calculated field, save the view and choose **Transform further**. Full projects containing formulas require a reader that supports version 34.

The optional **Medallion starter** keeps the guided steps used in Cycling and older projects. Switch **Pipeline type** at Source. The previous preview remains visible after an edit, Undo or failed run in the same step. Run again before saving an output, continuing or exporting those results. Changing source inputs or steps clears that preview.

1. Choose **New → Add data**, **Import files**, or drop local CSV, TSV, JSON Lines or Parquet files. Select each filename to check its sample and schema before importing. Keep **Separate tables** for unrelated inputs or [combine files](#combine-files-on-import) for one table. Choose a **Destination schema** and **Table name** for each destination, then import. Use **+ Create schema** inside the list to add a destination. If you opened the Cycling example, importing replaces it. In an existing project choose **Add to workspace** or save your work and choose **Start new workspace** before selecting files. CSV and TSV files need a header row and start as text so codes like `001` survive. Use **CSV options** or **TSV options** to set the separator or read specific columns as whole numbers, fixed decimals or dates. Invalid conversions stop the import. Use a consistent separator and the same number of fields in every record. Quote fields containing separators or line breaks. Parquet types are preserved.
2. **Source** starts with one file table. Check the selected count, expand an input to see its fields, then choose **Append both tables** for two matching exports. For a subset or a join, use **Combine tables**. Appending keeps all rows. A left join keeps unmatched left rows. An inner join keeps matches only. If an order number repeats between stores, use **+ Add join key** to match both the order and the store.
3. In **Prepare**, select column names under **Columns & types** to rename or convert them. A conversion that fails produces NULL. Filter the original values with one or two conditions. Choose whether all or any must match. You can also check for repeats. Select **Run** after changes. Review the full counts and select a status to inspect its rows. Saving the detail view keeps every row that passed the filter, including flagged rows.
4. In **Summarize**, choose a calculation and optionally a category or time period. Use **+ Add aggregation** to name up to eight outputs with the same grouping. Count rows includes every row. Count values ignores nulls and Count distinct also skips duplicates. Numeric measures skip missing or invalid values and report their count. Use **Then by** to split each group by a second field. A generated repeat check contributes only accepted rows. A custom query with similar column names needs an explicit choice. **Save view** (or **Save Gold** in the starter) adds the summary to the catalog in this tab.
5. **Save** downloads the workspace. **Parquet** exports all rows and columns from the chosen query, including any limit written into the SQL.

Editing a step's SQL pauses its controls. Run with Ctrl+Enter or ⌘+Enter. Continue with the edited query or choose **Use controls** to return to generated SQL. The edited query remains a draft in **SQL editor**. Use **Catalog → Lineage** on a saved view to inspect its inputs and edit its definition.

### Share a Silver step across reports

After saving Gold, choose **+ Branch**. Give the new summary a name, change its calculation and save Gold again. **Graph** shows both reports. Select a card to edit it or use the arrow keys and Enter. Compare **Input** and **Output** on a step. Choose **SQL** to see or edit its query. [Try the two-store exercise](https://datavibes.apf.fyi/guide/#pipeline-branches).

To change both reports together, edit their shared Silver step and run it. **Update silver.…** shows the affected views and the new SQL. Confirm **Update view** to validate and replace the saved definition. If a dependent branch fails, the old views stay available. Save under a different name to keep the old path alongside the new one. Choose **Workspace and SQL drafts** to keep the pipeline settings and SQL edits. **Project → Other pipelines** reopens earlier paths. You can keep 100 other paths. **Remove path** discards a selected path’s visual steps and unsaved edits while keeping its saved views and dashboards.

On a saved Gold summary, **Reuse result in memory** lets pipeline previews and catalog samples share an eligible result with dashboards. The label reports a build, reuse or a live query. The worker keeps at most four temporary tables, each up to 16,384 rows and 32 scalar columns, with an estimated 16 MiB shared data budget. A refresh, saved definition change or worker restart discards them. The next eligible read rebuilds from the current view. SQL editor and notebook queries still run live. Only the preference is saved.

### Check your join before adding up sales

A $12 sale with two refunds appears twice in a regular join. A second $6 sale with no refund appears once in a left join. Summing those three rows would give $30. The join notice measures all source rows, including those beyond the preview, and shows how many matched more than once.

To keep one row per left record, choose **Sum before join** in Source and select the refund amount. The right side contributes its total per key, match count and invalid amount count. A missing or invalid amount makes that group's total NULL. No match gives NULL and zero matches. The two sales now add up to $18. Duplicate keys on the left can still repeat the right-side sum. Check the intended row meaning on both sides. [Try the sales and refunds example without writing SQL](https://datavibes.apf.fyi/guide/#join-sales).

## Return to your workspace

Use **Project → Remember workspace** to keep a continuously updated copy in this browser profile. Name it, leave **Restore tabs and cursor positions** on, and choose **Open this workspace on startup** if you want to go straight back into it. Choose **Remember** and check the save status before leaving. Otherwise, pick a recent workspace from **Home** when you return. Choose **Home** in the sidebar or click the datavibes logo. **Recents** and **Favorites** open items in the current project. **Recent workspaces** switches projects. Save your work before switching. Use **Back to workspace** or Escape to return to the open document. Job stars and recent job links last for this session. You can also find a saved job by name with Ctrl or Cmd K. [Try the walkthrough](https://datavibes.apf.fyi/guide/#resume).

On the dedicated web app or [local launcher](docs/WORKSPACE-LAUNCHER.md), supported desktop browsers can also **Remember data connections**. Choose a folder with **Project → Connect folder**, or use **Link file** to select each original file once. If permission expires, allow read access again or select a replacement. Review changes to linked exports before opening. Unlinked inputs and direct HTML downloads require manual selection. Restoring checks the sources and saved views. Drafts and notebook cells wait for **Run**.

Home lists up to ten workspaces. **Workspace preferences** changes your choices. **Forget** removes the remembered copy and links. It leaves open work, browser permissions, recovery copies and disk files alone. Keep a separate **Save → Workspace and SQL drafts** download and the original data. Clearing browser storage can erase your work. Browser copies at the former portfolio address stay there. Reopen a project download to move to the new address.

## Organize your workspace

If you create folders in the cycling example before adding your own files, **Keep workspace folders** keeps the folder tree and your current location. Check this option when you import files or connect a folder. It starts selected for a fresh example and off for a named project. The example’s queries, notebooks, dashboards and data leave the tab on import. Save the entire example first to keep a separate copy.

Open **Workspace → Create → Folder**. Use **Create** inside the folder for a query, notebook or dashboard. Choose any imported table or saved view. Use **Ctrl+K** or **⌘+K** to find named items, open query tabs and catalog entries. Exact names come first. Choose **Code & notes** to find literal text in saved SQL or current notebook cells. Results include nearby source, the folder path, cell and line. Open a match to jump there without running anything. If your query has working edits, the saved match opens in Compare. If two saved queries have the same name, the one in the current folder appears first. Each item's **⋯** menu lets you rename, move or delete it. Empty a folder before deleting it. The [workspace walkthrough](https://datavibes.apf.fyi/guide/#objects) starts with the cycling example.

- **Save query** names a draft in the current workspace folder. On later saves it replaces the saved SQL. **Compare** shows that text beside your working edits. **Restore saved SQL** discards the edits without running anything. The status beside the query shows where edits go. **This tab only** opens Save project. Choose **Workspace and SQL drafts** and check Downloads before closing. **Download requested** means the browser received a request. **Download again** flags later changes. Version history keeps saved definitions separately and leaves out working edits. When automatic saving is on, wait for **saved** at the destination you need. **Saving…** includes queued edits. **Paused** means the latest edits may be missing there.
- **Undo** with Ctrl/⌘+Z and **Redo** with Ctrl/⌘+Shift+Z or Ctrl+Y in the SQL editor. Each open query keeps up to 32 recent edits across tab switches and saves, with 128 steps shared across the workspace. **Duplicate** starts fresh with a copy of the working SQL. Resetting, restoring saved SQL or closing the query clears its history. Project files leave out undo and redo history.
- **Save as view** creates or replaces a view in the chosen schema. Choose **Lineage** in the saved view preview to trace its inputs. Subsequent edits to your named query leave that view alone.
- **Save** or **Ctrl+S** / **⌘+S** saves the project. Choose the workspace to keep folders, saved SQL and unfinished SQL editor drafts. Closing a tab leaves the item in the workspace. Only a remembered workspace can restore open tabs and selections. Previews expire with the session.
- For Git review, use **⋯ → Download saved SQL**. Check the SQL for private values before committing it. This exports one plain-text query. The comparison covers a single saved version of the SQL and cannot restore past data.

A project supports up to 100 folders and 1,024 SQL drafts including named queries. Use distinct names within a folder for each item type. Dashboard names must be unique across the project. Names differing only by case count as the same.

### Find and recover earlier work

Star queries, notebooks and dashboards in **Workspace** to find them under **Favorites**. **Recents** lists the last 20 documents opened. The **Files** sidebar follows the active document. Starring a document or enabling version history lets the full project retain document IDs, favorites and recents. Without those IDs, recents last for this session.

**Workspace → Version history** is off by default. Choose **Turn on history** to keep source versions in this browser. Saving queries, finishing dashboard edits, renaming or moving documents and downloading a full project can add versions. Use **Save version** for a named, pinned checkpoint, including your current notebook edits. Each history can hold 25 versions or 10 MiB. The oldest unpinned versions expire first. When a history fills with pinned versions, remove one to make room.

- Pick any two versions, then choose **Changes**. **Restore as copy** puts a new document in the current folder. **Trash** finds deleted documents while a version still contains them. Restoring a definition leaves existing work intact. It cannot recover earlier input data.
- Save the full project after enabling history. After reopening it, choose **Version history → Open history**, review the matching entry and **Reconnect**. **Manage** lets you disconnect or delete a history. This storage is separate from remembered workspaces, autosave, recovery and query history. Clearing site data can remove it.
- Choose **Download object** or **Download version** to review and save source to a `.version.json` file. When history is off, start with **Export source**. Choose **Import version** to inspect one file or compare two by document ID without saving history. Select an object to restore as a copy. Dashboards need compatible source fields. Check SQL references before running any copied code.
- Source files can reveal private information through names, folder paths inside the project, SQL, chart fields and notes. They omit working query edits, file connections, query results, session inputs and dashboard publication settings. Applied dashboard dataset defaults are part of the source.

### Review changes with local Git

Under **Workspace → Git changes**, select a base, inspect the file changes and choose which documents to include. The first patch starts from an empty folder. Later, compare with the matching saved version or the previous Git base. Choose **Review patch → Download patch**. Save the full project after your first patch so document IDs survive reopening. See the [Cycling example](site/guide/index.html#git-review).

Keep downloads outside Git. Use a dedicated, clean local repository you control with LF files, no linked folders, filters, hooks or automatic conversions. For a new repository, run `git init` in an empty directory and `git config --local core.autocrlf false` there. From a trusted Datavibes source checkout with Node installed, substitute absolute paths for REPO and PATCH. Stop on **any** error. Keep both paths unchanged during review and application.

```sh
node cli/check-patch.cjs "REPO" "PATCH"
git -C "REPO" apply --check "PATCH"
git -C "REPO" apply "PATCH"
git -C "REPO" status --short
```

The local checker verifies paths and the old file contents of changes. [Git apply](https://git-scm.com/docs/git-apply) updates the working tree. Inspect the changed files in your Git client before staging or committing. **Download base** keeps the selected changes together with unchanged objects from the previous base. Save this private file outside the repository for the next comparison. If your checkout diverges, reconcile it before generating another patch. Datavibes does not connect to a remote or read Git history.

## Write and revisit SQL

Use **Schema** beside **Run** to resolve short table names for one query. Select **silver** and run `SELECT count(*) FROM rides` in the cycling example. Qualified names always keep their own schema. A local WITH name takes precedence. **Qualified only** keeps the original two-part behavior. Changing Schema preserves the previous result and never runs SQL. The 16,000-character limit applies after expanding short references.

**Copy SQL** copies the text as written. Include the schema when using short names elsewhere. History remembers the executed schema for opening or measuring a statement. **Save query** records the schema for the next pinned job revision. Views and dashboard copies expand short references so later changes to the selector cannot redirect them.

In the cycling example, choose **New → SQL query**. Try this query, or follow the [illustrated walkthrough](https://datavibes.apf.fyi/guide/#editor).

```sql
SELECT sum(dv_value)::INTEGER AS miles
FROM silver.rides
WHERE dv_status = 'accepted'
  AND dv_value < :max_miles
```

Choose **Number** beside **max_miles**, enter **15** and press **Run**. Look for **36** miles. Change the value to **31** and run again for **91**. Changing a value leaves the SQL intact.

- **SQL help → SQL dialect** compares DuckDB with Databricks SQL. A Sunday has different numbers in `dayofweek` and `weekday`, one-argument `log` uses a different base, and ascending nulls sort last here. Open the editable example in a new query and run it to compare explicit alternatives. Existing SQL stays unchanged.
- With a preview open, press Tab from SQL, then Enter on **Results ↓** to jump to the grid. From a data cell, Tab to **Back to SQL ↑** and press Enter. Both controls appear on compact screens and on keyboard focus. Enter in a parameter keeps the field in view and brings the first row into view when space permits.
- **SQL help → Shortcuts** shows editor commands. With SQL focused, press Escape then H for shortcuts. Use Alt/Option and + or − to change the editor font size, or Alt/Option+0 to reset. This applies only to the SQL editor for the current session.
- Press Escape then T from SQL to show the tab strip and focus the active title. Use Left/Right or Home/End to browse, Enter or Space to open, and Escape to return to the current query. Moving focus alone leaves your work in place.
- [**Snippets**](https://datavibes.apf.fyi/guide/#snippets) saves up to 50 SQL templates per full project. Select a fragment or start from scratch. Type the name and press **Ctrl+Space** to insert in a query or SQL cell. For `SUM(${1:miles}) AS ${2:total}`, Tab visits each default and Shift+Tab goes back. Escape ends navigation. Review the inserted text before running. Project files with snippets require version 29 or later. Keep sensitive values out of templates.
- **Ctrl+Space** suggests local tables, fields, keywords and common functions. Try `r.` in a query using `FROM silver.rides r`. Use arrows and Enter or Tab to accept a match. Escape dismisses suggestions. Completion recognizes common catalog aliases. It does not infer every subquery or CTE output.
- **Find** (Ctrl/⌘+F) searches the current SQL text. Enter and Shift+Enter cycle through matches. Select part of the query before opening Find to enable **Find in selection**. Expand the arrow or press Ctrl+H to replace one or all matches literally. An empty replacement deletes matched text. Escape returns to SQL. Undo a replacement with Ctrl/⌘+Z in the editor. An automatic search highlight alone does not choose a fragment to run.
- **Switch queries** to compare recent results without a rerun. The active tab and up to three others keep their statement, chart, search, filters, selected cells and scroll position in this session. Older or large previews can be released. Run again if prompted. Changing an input marks the visible result **Previous run**. Review the rows or rerun before copying, profiling or exporting. Restoring saved SQL or closing a query clears its preview. A data change or engine restart clears all query previews. The project file never includes rows.
- In **Run options**, choose **Run active statement** to use the cursor in this tab until you switch modes or close it. Ctrl/⌘+Shift+Enter runs it once. Only its parameters are required. Results and history show its position in the script. A deliberate selection always takes priority with either shortcut.
- **Run** (Ctrl/⌘+Enter) defaults to **Run all statements**. It checks up to ten read-only statements first and stops on the first execution error. Open a result tab to see its inputs, measure a fresh plan capped at 201 output rows or rerun it for a full Parquet download.
- **Session view** names a read-only query over saved tables for reuse as `session.my_result` in the current editor or notebooks. The view reruns its SQL. It cannot reference parameters or other session views. Stopping, refreshing, replacing the workspace or closing the tab clears these views.
- Search the result preview, restrict the search to a column or select a header to sort. Choose **Filter** to combine conditions on the displayed rows. **Is null** finds missing values. Text equality is exact and **Contains** ignores case. Select a condition to edit it. Click a cell and Shift-click another, use Shift and the arrow keys or tap **Extend selection**, then the last cell. The sum and average use numeric cells only. Nulls and skipped cells are counted separately. Choose **Copy selection** to copy that rectangle. Escape clears the selection. **CSV** includes filtered preview rows. CSV and Copy render both nulls and the text NULL as NULL. **Parquet** reruns the full statement with its original types. **Bar** and **Line** chart the preview in display order. Choose **Limit** beside Run to preview 50, 200 or 1000 rows on the next run in this tab. Wide results stop at 150 columns and 30,000 displayed cells. Changing the limit preserves the current result and saved SQL. Chart preferences can travel with the query or cell, without results.
- [**Date range**](https://datavibes.apf.fyi/guide/#date-range) inserts `:period.min AND :period.max` after `BETWEEN` for an input named `period`. Use lowercase `.min` and `.max`. Both dates are required, even if a statement uses one endpoint. For a timestamp use `pickup::DATE BETWEEN :period.min AND :period.max` to include the whole last day. Full projects with a range use version 30. They remember the name and type and ask for fresh dates on reopen.
- **+ Parameter** inserts a marker at the cursor. You can also type `:name` directly. Choose Text, Number or Date. Reusing a name within a query or across SQL cells of one notebook shares its input. Use up to 32 case-sensitive names per document. Start with a letter or underscore and use up to 63 ASCII letters, digits and underscores. Use parameters for values such as a date or an amount. Column names, table names and SQL fragments belong in the SQL. Saved views need self-contained SQL.
- **Save query** saves the full document and parameter types. **Compare** and **Restore saved SQL** include type changes. Download the workspace or remember it to keep the definitions across visits. Re-enter values after closing the document or reopening the workspace. SQL editor and notebook parameter values are excluded from the project. A full Parquet export can contain them.
- **Query history** lists the latest 100 editor and notebook runs in this session. Search by SQL or source. In Query details, choose **Show all … runs** to see identical SQL across saved names and notebooks. Remove **Same SQL ×** to return to the list. Combine status, source and duration. **Over 1 second** excludes exactly 1,000 ms. Choose **Over…** or **At most…** for a custom limit in whole milliseconds. **Clear filters** shows every run without deleting any. **Open in editor** opens the exact statement in a fresh draft. **Clear history** leaves your open work intact. Opening a different workspace or closing the browser tab clears history.
- **Query plan** beside a result and **Measure plan** in history show the exact statement before you rerun it. Results reuse the parameter values from that run. Enter fresh values in history. Choose **Rerun and measure** to profile current data or **Cancel** to leave it alone. DuckDB limits output to 201 rows and may read every input row. The plan separates measured counts from estimates.

## Work in a notebook

Choose **New → Notebook**. Name it, press Enter and run `SELECT * FROM gold.weekly_miles` in the cycling example. Add SQL with **+ Code** or write a note with **+ Text**. [Compare the three ways of counting rides](https://datavibes.apf.fyi/guide/#notebook) in the visual guide.

- Choose **⋯ → Add title** on a cell. Press Enter to keep it or Esc to cancel. Click the title to edit it or clear it to remove it. The outline shows titles. Full projects with titled cells require format 48 support. Titles also travel in exported `.ipynb` files.
- Use the chevron on a Markdown heading to collapse or expand its section. The first heading in a text cell groups the following cells up to the next heading of the same or higher level. **Notebook file** can collapse or expand all headings. Folded cells still run in document order. Jumping from the outline or Find, or reaching an error, opens the enclosing headings. Folds last only while the tab stays open.

- **Ctrl+F** or **⌘+F** searches SQL, Python and text in the current notebook. Use Enter and Shift+Enter to move between matches. Expand **Replace**, review changes, skip cells or matches, then replace the current or selected occurrences. After exclusions, changing the search requires selecting matches again. Above 200 matches, narrow the search first. Use **Undo** or Ctrl/⌘+Z immediately to restore the source. Rerun edited cells to refresh output.
- **Ctrl+Enter** or **⌘+Enter** runs the current cell. **Shift+Enter** runs and advances. **Run all** runs nonempty code cells in order until the first error or **Stop**. A skipped previous result is marked stale.
- In a SQL cell, **⋯ → Run selected text** or **Ctrl+Shift+Enter** (⌘+Shift+Enter on Mac) runs the selection without advancing. With no selection it runs the current line. Blank text runs nothing. Only whole-cell runs save chart preferences.
- Click cell numbers to select a group, or Ctrl/⌘+click outside the editors. Choose **Run selected**. Only selected code runs, from top to bottom. A failure or Stop leaves the remaining selected cells marked **Not run**. Repair the error and choose **Retry selected** to resume without filling the gaps.
- Press **Esc** in an editor for command mode. Use **↑/↓** to navigate, **Space** to toggle cells and **Shift+↑/↓** for a range. **Ctrl/⌘+Enter** runs the selected group in command mode. Inside an editor it still runs just that cell. **Esc** in command mode clears the group. Press **H** for shortcuts.
- **⋯ → Run All Above** stops before the current cell. **Run All Below** starts with it. In the editor or command mode use Alt + Shift + ↑ or ↓ for these ranges, or Alt + Shift + Enter to run all. Move the cell with Ctrl + Alt + ↑ or ↓. On Mac use Option for Alt and Control for Ctrl here. After a whole cell fails, fix it and choose **Run from here** above the cells to resume.
- The cell menu moves, inserts and deletes cells. Use **Save as view** to create a separate definition in a project schema from a query. The ordinary **Save** action keeps the notebook in your project.
- Use the outline to jump to a failed cell. Text cells render a limited Markdown subset. Use **Workspace → Create → Import notebook** or **Notebook file → Import notebook** for Jupyter (.ipynb) or [Databricks SQL source](https://docs.databricks.com/aws/en/notebooks/notebook-export-import) (.sql). Outputs are ignored. Imports never run.
- A SQL notebook starts with `-- Databricks notebook source`. Separate cells with `-- COMMAND ----------` on its own line. Use plain SQL or fully commented `-- MAGIC %md` and `-- MAGIC %sql` cells. Other directives are rejected. Review SQL for DuckDB compatibility. Download editable SQL, Python and Markdown source as .ipynb.
- Return to the current notebook with **Notebook** or choose another in **Workspace**. Each project supports up to 12 notebooks with up to 100 cells of 16,000 characters each. Open browser notebooks keep recent SQL results and errors in memory across tab switches. The time next to the status shows when the cell ran. Edits mark earlier results stale. Beside **Run all**, open **Run options → Clear all cell outputs** to clear just this notebook. Closing a tab releases its results. Reopening a project never restores output. In the native Python window, switching notebooks still clears results. Use one read-only SELECT or WITH statement per SQL cell. Every preview shows up to 200 rows. Large runs can clear earlier previews to limit memory. Run a cell again to see its results.
- On a full SQL result, choose **+** beside **Table** for up to six named Bar or Line charts. Use ←/→, Home or End on a tab to change views. The first column labels the chart. Pick a numeric measure with a unique name. Sorting and filtering affect every view of the preview. Choose **Edit visualization** to rename, repair or remove a chart.
- Projects with named charts require version 28 support. A project saves the definitions and active tab. Rerun the cell after reopening to see data. If a saved column is missing, the table stays available. Edit the chart to bind the new columns.

### Optional local Python

Select **Python** in a code cell to write and save it anywhere. Running Python requires a dedicated [local notebook window](docs/PYTHON-NOTEBOOKS.md). From a trusted, built checkout, choose your own absolute interpreter path and run

```sh
node cli/datavibes.cjs notebook --trust --python "PATH_TO_PYTHON"
```

The first approved run starts Python with your operating system permissions, including file and network access. Review every cell. To try the [Cycling notebook](https://datavibes.apf.fyi/guide/#native-python), use **⋯ → Run for Python** in a SQL cell, work with `sql_rows` in Python, then `publish(rows)` and query `python.result` in SQL. **Python · Ready** offers restart, clear outputs and a complete Parquet download. The standard browser app has no interpreter connection.

## Explore the catalog

To organize views, choose **+ Schema** in the Catalog header. Try `training`, then run `SELECT * FROM silver.rides` in the cycling example. Choose **Save as view**, select **training** under **Schema**, and name the view `rides`. Open `training.rides` beside the original. Each schema has its own names. A view cannot replace an input table. The project keeps empty schemas as well.

A project can have up to 64 schemas. An empty workspace starts with `default`. Older project files and Cycling keep bronze, silver and gold. Use up to 63 lowercase letters, digits and underscores, starting with a letter or underscore. Session, Python and engine namespaces are reserved. Use double quotes around SQL keywords such as `"select"."order"`. Reference any saved table or view by its two-part name, even across schemas or when the referenced view was created later. A cycle blocks the save and leaves the working views intact. Use a current build to reopen projects with forward references or Silver views that read Gold. File tables and saved views can share a schema. A table such as `sales.orders` can coexist with `returns.orders`. A qualified name can belong to only one object. The medallion starter adds its schemas on the first output save. Dashboards can use file tables and saved views in any project schema.

In SQL editor, filter the project's catalog by name or type. Expand a table or view to browse columns and types beside the SQL. Hover or Tab to a row. Use **Insert** to replace the editor selection or insert at the caret. **Copy** puts the SQL name on your clipboard. **Open in Catalog** shows details. On a phone, open the Catalog bar above the query. The previous output stays visible until you run again.

Open **Catalog** and select a table or view. In **Overview**, document what a row represents and add tags with **Edit details**. Use a column's pencil for a definition, unit, or identifier note. Click a tag or press **Ctrl+K** (**⌘K** on Mac) and choose a label under **All tags**. Use **All schemas** to narrow the results. An exact tag of `tax` excludes `taxable` and descriptions that mention tax. Free text still finds partial matches. [Try the example](https://datavibes.apf.fyi/guide/#catalog-tags). Tags never restrict access.

- **View relationships** in Overview opens the [key diagram](https://datavibes.apf.fyi/guide/#catalog-relationships). Declare the primary key on a table or view first. In a referencing object, choose **Add foreign key**, select the parent and pair each column. **Check keys** counts missing and duplicate parent keys and unmatched child rows. A partial child key is skipped and counted separately. These declarations document intended relationships. Use Quality for rules that block a refresh.
- **Sample data** shows up to five records. Search for a field such as `gold.weekly_miles.by_ride_id` to highlight it in Overview and Sample data. Wide samples include the selected field and up to nine others.
- **Profile** scans the selected column when you choose **Run profile**. Check the row count, nulls, distinct values, minimum, maximum and eight most frequent non-null values. The percentages use all rows. Text sorts as text, so an ID such as `003` keeps its leading zeros. A large scan can reach the browser worker's time or memory limit. You can stop a scan and run it again.
- **Quality** checks all rows for missing, blank, duplicate, or out-of-range values. It also checks accepted values, relationships, balances, and sums by key. A table can be required to contain rows. Select **Run checks** to see failures, **View SQL** to inspect the generated rule, or **View failed rows** to query the records. A check flags issues without removing rows.
- **Lineage** shows direct references and expandable indirect links. Follow a value through saved views, jump to an affected expectation or dashboard item and return to the same field. A possible row impact means the table contributes records but the selected value has no confirmed path to that item. Inspect the SQL for filters, joins and partial traces. The trace stops at input files.

![A Silver mileage column traced to two Bronze exports and three Gold calculations](site/guide/images/catalog-lineage.png)

Try the [illustrated catalog exercise](https://datavibes.apf.fyi/guide/#catalog). On the built-in `silver.rides` view, a **Unique** expectation on `ride_id` flags both entries with ID 003. The repeat rule in the pipeline still accepts one ride.

**Open and run** and file or folder refreshes recalculate expectations. Review the affected tables before applying a refresh. **Back to Quality** returns from the failed records to their rule. The [CLI](docs/CLI.md) can read and edit annotations, profile columns, trace table and column dependencies, and report failures as JSON. A failed expectation stops CLI validation, build, and Parquet export.

To [keep a bad refresh out of a report](https://datavibes.apf.fyi/guide/#quality-gate), select **Block data refresh** on an expectation. Checks are advisory by default. If any required check fails, the entire refresh stops. **Review** shows what failed and when the current inputs were loaded. Use **Retry** after correcting the files. **Block dashboard export** remains a separate choice.

Enable the rule before replacing files on disk. The tab keeps a working copy of individual files (256 MiB total limit) and uses the existing folder snapshots. Projects with a required refresh check need version 36 support. They save the rule only. Opening or reconnecting establishes a new baseline from your files, even if the check would fail.

## Build a dashboard

From a saved SQL query, run the whole statement and choose **Bar** or **Line → Add to dashboard**. Select a new or existing dashboard and page. Choose how to aggregate the measure by the first column. The dashboard uses all rows returned by the SQL, including any SQL limits, and displays up to 100 groups. Preview conditions and sorting stay in the editor. [Try the three cycling totals](https://datavibes.apf.fyi/guide/#chart-to-dashboard).

Use one parameter-free query over project tables and saved views. Adding a chart checks all rows and creates an independent SQL dataset. Edit the visualization in the inspector and its SQL under **Data**. Existing filters and saved exports keep their original scope. Link or include the new dataset explicitly.

Dashboards automatically keep small, eligible tables and views in the tab’s memory so filters and charts can reuse the same results. Open **&lt;/&gt;** on a widget to see how it ran and compare the unfiltered source row count with the query result. Larger tables and time-dependent queries read the source directly. Your SQL stays editable.

After changing a file on disk, choose **Refresh** and apply the change. The visible dashboard rebuilds automatically. Other dashboards pick up new data or saved SQL changes when you open them. The temporary tables stay out of project files and browser storage. There is no background file watcher.

Choose **Dashboards** in the cycling example. This adds a `gold.ride_log` view with one row per accepted ride and opens the cycling dashboard. Select the **Under 15 mi** bar to see the three rides that cover 36 miles. **Reset filters** returns to five rides and 91 miles.

![Cycling overview filtered to three short rides and 36 miles](site/guide/images/dashboard.png)

1. In **Catalog**, open a table or view and choose **Create dashboard**. In an empty workspace, choose **Dashboards → Import files** to start with your first table. You can also start from **Dashboards**, **Workspace → Create → Dashboard**, or **Save Gold** in the pipeline. File tables start with a count. Choose a grouping to chart values or add a table to see records. Check **Destination** to keep the current workspace folder or choose another. Pick a main metric and a grouping field for a suggested layout, or start with a blank canvas.
2. Choose **Edit → Add visualization**. Use the settings panel to change the dataset, chart type, calculation, and fields. Choose a width and color. Drag a handle or use **Earlier** and **Later** to rearrange widgets. Use **+** beside the page tabs to add a page, then **Move to page** in the inspector to move a visualization. **Page options** lets you rename, clone, reorder or delete the active page.
   - **Clone** makes an independent widget beside the original. It follows the same filters. Saved exports keep their existing selection. On a wide canvas, drag the lower-right corner to snap to a third, half or full width. Small screens stack cards.
   - Use **Undo** or **Redo** for the last 32 moves, width changes and clones, including moves between pages. Press **Ctrl+Z** or **Ctrl+Shift+Z** on the canvas (⌘ on Mac). Text inputs keep their usual shortcuts. Changing a visualization's content, refreshing the dashboard, editing the page structure or leaving Edit clears layout history. Save the project to keep the layout.
3. Choose **Add filter** or the sliders beside an existing filter. By default it applies across pages to all visualizations on the same dataset. Choose **One page** or **Only this page** to [filter that page](https://datavibes.apf.fyi/guide/#page-filter), including future matching widgets. Moving a card off the page removes that restriction. **Selected visualizations** follows those widgets across pages. Existing widget lists keep this behavior.
4. Choose **Done** and use the dropdowns or select a bar or line point with a click or Enter. Both use the same filter scope. Use arrow keys to inspect nearby points. A number in a widget header shows how many filters apply. **Fixed** means the widget ignores the current selections on its table. Select either indicator to see the details.
5. Use the **&lt;/&gt;** button on a data widget to inspect the data and generated SQL. **Edit SQL** opens a separate query draft with the current filters. Save a new view to use that query as a widget source.
6. Choose **Save → Workspace and SQL drafts** to keep the dashboards and active pages. Reopening applies only the defaults you specifically saved. Other choices are temporary. Use the dashboard name to switch between layouts. The menu beside it lets you rename a dashboard, change its default table, or delete it.

Check what one source row represents. If a row summarizes each month, **Count rows** counts months. To count rides, sum the monthly ride counts. Averaging monthly averages can misrepresent individual rides. A dataset needs the field you want to chart or filter, so keep the relevant grouping when saving it.

### Compare multiple datasets

Try the [illustrated Borough trips exercise](https://datavibes.apf.fyi/guide/#dashboard-data). On a dashboard, choose **Edit → Data**. Pick a table or view and keep the generated query or write a read-only SELECT across project tables and views. **Run preview** checks its fields and shows the first rows. **Create dataset** makes it available on this dashboard’s Canvas as `dataset.name`. Edit it later with **Run preview → Apply changes**. A draft stays in this tab until applied. Only applied definitions go into project files. Each dashboard can have eight datasets of up to 150 columns and 12,000 SQL characters apiece. Each use runs the query locally. Heavy joins are better candidates for a shared view.

[Create a reusable calculation](https://datavibes.apf.fyi/guide/#dashboard-calculations) under **Edit → Data → Calculations**. Use **Custom measure** for a difference or ratio of sums by group. Use a threshold dimension to categorize rows and filter or group charts. Keep up to 16 definitions per dashboard, scoped to one source each. You can edit the same definitions in the CLI manifest. Calculations require project version 33.

To [try a threshold before grouping](https://datavibes.apf.fyi/guide/#dataset-parameters), place the cursor where a value belongs and choose **+ Parameter**, or type `:minimum_fare`. Set **Number**, enter a default, preview and apply. Text, Number, Date and Date range use the same binding rules as the SQL editor. For a date range, insert after BETWEEN. A private dataset supports up to 32 named parameters. Turn off **Bind named parameters** if your SQL uses a colon as part of a native expression such as a list slice.

**Applied defaults are saved in plain text** in the project, dashboard versions and Git changes. Use the parameter control above the charts to try temporary inputs in this tab. Apply or cancel pending field filters first. **Reset parameters** returns to the defaults. Apply or discard Data drafts and reset temporary inputs before exporting HTML. Jobs use the saved defaults. Changing a shared dataset’s defaults requires a new export review.

Use **Add filter** to link fields with different names. Set the same scope on both sources without multiplying rows in a join. **Multiple values** accepts up to 32 exact labels, including a separate missing value. **Date range** includes both days for DATE and local timestamp fields. Choose an applied filter to see the widgets it affects or use × to clear just that selection. In Edit, **Save as default in this project** includes the selection in plain text. For a single-value control, choose **Edit filter → Default value**. A saved export keeps its own scope.

[Filter choices](https://datavibes.apf.fyi/guide/#filter-choices) follow the other applied controls. A menu includes values that match on at least one targeted visualization across linked datasets. A widget’s own fixed comparison stays separate. A conflicting choice stays selected so a refresh never silently widens the result. Clear it or pick a replacement.

Filters normally update immediately. In **Dashboard settings → Apply filters**, choose **With Apply button** to stage multiple changes in view mode. Select the pending count to compare changes. **Apply** updates the dashboard once. **Cancel** discards the edits. Finish or cancel before editing or exporting. Switching dashboards, leaving the view or refreshing the project drops unapplied choices. Saved projects retain the mode and authored defaults.

On a bar or line chart grouped by a date or timezone-free timestamp, [explore calendar levels](https://datavibes.apf.fyi/guide/#calendar-drill). Switch **Exact** to **Yearly**, **Monthly** or **Daily**. Choose a mark to drill into that period and narrow other widgets on the same source. **Drill up** steps back. **Reset date views** returns to Exact and keeps the other filters. Apply or cancel pending filters first. Reset these temporary views before editing or exporting. **Edit SQL** explicitly copies the grouped query and any period restrictions into a draft.

To [compare a selection to a fixed reference](https://datavibes.apf.fyi/guide/#widget-filters), edit a visualization and choose **+ Filter field** below Dataset. Pick values or a date range. Shared controls also apply where their scope includes this widget. Exclude the reference from those controls to hold it steady. Choose **Widget** on its heading to inspect the filter. Editing the filter removes that visualization from saved export settings until you review it again.

**Clear all** removes interactive restrictions. **Reset to defaults** restores authored choices, including missing values. A single or multiple selection absent from a complete suggestion list is flagged and retained. Check the dates and any selections outside the first 200 suggestions yourself. When there are no defaults, **Reset filters** in immediate mode clears the view.

Compare two measures on the same bar or line scale, inspect individual pairs with **Scatter**, cross-tabulate aggregates with **Pivot table**, or add a plain **Text** note. Number formats change display only. See [chart behavior and limits](docs/DASHBOARD-CHARTS.md).

Choose **View quality** beside the filters to inspect failures or missing checks on visible sources and their upstream inputs. The private HTML review checks just the charts you selected. Rules are advisory unless you choose **Block dashboard export** on an expectation. Required checks must pass before download. Reports contain no warning details. This helps authors review data and does not restrict access to the underlying tables.

Calculations use the complete filtered dataset. A widget can show up to 100 groups or records. Data inspection and filter suggestions show up to 200 rows. Type an exact value to filter beyond the suggestion list. Table previews include up to 150 columns. Projects support 12 dashboards, each with up to eight pages, 16 visualizations in total and four filter controls.

Try the [two-page rides exercise](https://datavibes.apf.fyi/guide/#dashboard-pages) with downloadable practice files. The walkthrough checks both a filtered total and a fixed chart, then adds a new month.

## Build from the terminal

[Build an editable dashboard from the command line](https://datavibes.apf.fyi/guide/#cli-datasets) with private SQL datasets, typed defaults and filters that link fields across sources. Keep the [manifest](docs/CLI.md#private-dashboard-datasets) private. Rebuilds read that file, so copy back any changes you want to keep from the browser.

A coding agent can use the [local CLI](docs/CLI.md) to build the same kind of project. Try the [visual walkthrough](https://datavibes.apf.fyi/guide/#cli) with synthetic records. After [setup](docs/CLI.md#setup), run these commands from the repository root.

```sh
node cli/datavibes.cjs init .work/ride-lab --example rides
node cli/datavibes.cjs build .work/ride-lab --json
```

Open **Project → Open project**, select `.work/ride-lab/ride-lab.datavibes.json`, and reconnect **bronze.rides** to **data/rides.csv**. Look for five rides and 91 miles. Use **Catalog → Lineage → Edit definition** to edit SQL, or **Edit** on the dashboard to change the charts.

For your own project, start with `init` in a new directory. Edit the generated manifest, map CSV, TSV, JSON Lines or Parquet files, and write queries, checks, and dashboard definitions. A build scans saved views, runs checks, and verifies the dashboard before writing a project. A browser save creates a separate snapshot. Keep source inputs alongside the project for reproducibility.

**Agent access matters.** Files, results, and errors visible to a coding agent can reach its provider. For private work, use synthetic inputs and run the reviewed solution in a separate environment. See [privacy and limits](SECURITY.md#command-line-and-coding-agents).

## Run local jobs

Open **Jobs → Run now** in the cycling example to scan every table, run saved checks and verify dashboards. Select a run to inspect its tasks, timings, dependencies and failures. Open the current SQL or follow a table link into the catalog. See the [visual guide](https://datavibes.apf.fyi/guide/#jobs).

Choose **+ Create job** to combine saved queries, SQL notebooks, table scans, quality checks, assertions and dashboard checks. Choose dependencies and a **Run if** condition and review each saved revision. [Check the branch rules](docs/LOCAL-JOBS.md#design-a-job-in-the-workspace) before running older jobs. An all-excluded branch stays excluded. When a task has other dependencies, excluded ones count as successes. **Runs → Matrix** compares task outcomes across runs. Follow the [weekly ride report](https://datavibes.apf.fyi/guide/#job-designer) to try it with no installation. Save the full project to keep your jobs.

To [clone a configured task](https://datavibes.apf.fyi/guide/#clone-task), open **Jobs → Tasks**, select a task in **Graph** or **List** and choose **Clone task**. Give the copy a name and select **Clone**. It starts with the same saved source, upstream dependencies, run condition and retry settings. Edit the copy to give it a different role.

To [branch on a query result](https://datavibes.apf.fyi/guide/#job-condition), add an **If/else condition** after a saved SQL task. Compare one count or Boolean and connect tasks to **True** or **False**. The matrix shows which path ran. Full projects keep the comparison and decision history.

To [run just part of a job](https://datavibes.apf.fyi/guide/#select-tasks), open the arrow beside **Run now**. Choose **Deselect all**, select a task, then optionally add upstream or downstream tasks. Only selected tasks contribute inputs. The saved job stays unchanged. Use a full run when you may need **Repair run**.

In **Run now**, [check which tasks share each input](https://datavibes.apf.fyi/guide/#job-inputs). Renaming a clone leaves its parameter names unchanged. To [use one query with different values](https://datavibes.apf.fyi/guide/#job-bindings), change **Job input name** on the copy and choose **Save task**. Enter values in **Run now**. SQL notebooks use the same controls. **Repair run** shows which tasks will rerun and which require the original input to verify reuse.

To [skip a branch temporarily](https://datavibes.apf.fyi/guide/#disable-task), select a saved task and choose **Disable task**. The graph and list show which downstream tasks will also skip the run. **All done** can still run. Choose **Enable task** to restore the task with its existing settings and history. Review any changed sources before running.

In **Runs → Matrix**, hover over or focus a cell to [compare task and run starts](https://datavibes.apf.fyi/guide/#task-start). The column header shows the run start. Each executed task shows its own local start and duration when recorded. Skipped tasks say **Did not run**. Older or imported tasks may say **Not recorded**.

To see why a task needed a second try, select its cell in **Runs → Matrix**. Under [**Task details → Attempts**](https://datavibes.apf.fyi/guide/#job-attempts), compare the start time, duration and outcome of each try. The retry count stays visible even when the task succeeds. A repair gets its own run.

Before changing a field, use **Catalog → Lineage → Find workspace uses** to trace saved consumers. A run reference identifies the task revision and tables referenced by completed work. [Try the column walkthrough](https://datavibes.apf.fyi/guide/#workspace-impact).

Switch between **Graph** and **List** to trace a failure. For a failed catalog expectation, **View quality** opens the current check if it can still be identified. Use **Edit task** to fix a saved view or check, then **Repair run** to review what needs to run again. Compare the partial attempt with the original and select **Run now** to verify every task. [SQL repair](docs/LOCAL-JOBS.md#repair-a-failed-sql-run) requires verified inputs from the same open session.

To run Python, a **real dbt build** or both, set up the optional [local Jobs window](docs/LAUNCHER.md) once. Double-click its shortcut and select **Run job**. Review the steps, confirm and open the latest result with its Bronze tables connected. Each success writes a separate project and data copies. Only trusted native code belongs in this workflow. The ordinary web and offline versions run SQL only.

You can also run the steps from a terminal. Run a [trusted local Python script](docs/PYTHON.md) to produce CSV or Parquet, or [import compiled dbt models and tests](docs/DBT.md) as editable views, checks and catalog metadata. The Python command and local launcher require explicit trust. Review code before running it. It has your operating system permissions. The browser remains a standalone SQL workspace.

To run just one stage, use the [Python and dbt starters](docs/LAUNCHER.md#run-one-native-stage). **Tasks** shows the plan revision. **Runs** distinguishes a fresh dbt test from replay of its translated SQL.

For a complete example, try the [four-order lab](docs/JOBS-EXAMPLE.md). For any existing CLI project, use `node cli/datavibes.cjs run DIR --json` to publish a workspace with SQL checks and [recent runs](docs/LOCAL-JOBS.md). If validation fails, keep using the last good project and open `datavibes.runs.json` under **Jobs → Open history**. Ordinary `build` still produces a project without job records.

## Test your lakehouse

Does a repeated receipt count once? Does a second purchase for the same price count twice? After a build, try both against a fictional retail project.

```sh
node cli/datavibes.cjs init .work/shops --example high-street
node cli/datavibes.cjs eval .work/shops
node cli/datavibes.cjs build .work/shops
```

Expect six passing cases. Open `shops.datavibes.json` and reconnect the two CSVs in its `data` folder. In **Catalog → Gold → receipts → Quality**, inspect the refund reconciliation. The [visual guide](https://datavibes.apf.fyi/guide/#evals) shows how to catch a $50 mistake even when the grand total balances.

For your own CLI project, use `node cli/datavibes.cjs eval DIR --init` to create a starter. Edit `evals.json` and run `node cli/datavibes.cjs eval DIR --json`. Variations run in memory. Ordinary builds and exports only run the baseline checks. See the [evaluation cookbook](docs/EVALS.md) for examples, limits, and a prompt for your agent.

## Assign a training exercise

Give a junior engineer or agent a blank project, synthetic data, and four required views. Choose the skill you want to assess.

| Assignment | Business question | Example name |
| --- | --- | --- |
| High Street | How much did each store keep after late refunds? | `high-street` |
| Parcel Run | Which deliveries did dispatch know about when the shift ended? | `parcel-run` |
| Daylight | How much electricity was measured while some meters went silent? | `daylight` |

After [CLI setup](docs/CLI.md#setup), use one example name to create a private instructor project, then make a separate handout.

```sh
node cli/datavibes.cjs exercise .work/key --example high-street
node cli/datavibes.cjs pack .work/key --out .work/handout
```

**Give the learner only the handout folder.** They can open `START-HERE.html` offline or follow `START-HERE.md` with an agent. Collect one JSON file and run the following command in your grading environment.

```sh
node cli/datavibes.cjs grade .work/key --submission .work/return.json
```

The score covers the public sample and two private datasets. Add `--json` for automation. Keep the instructor project outside the learner's reach. The examples' source is public. For confidential tasks, use a private reference project and separate environments. See the [illustrated handoff](https://datavibes.apf.fyi/guide/#training) or [turn your own project into an exercise](docs/TRAINING.md#write-your-own).

## Working with older projects

Open saved projects as usual. The separate agent request and reply dialogs have been retired. Accepted workflows remain editable as regular views, pipeline steps, and dashboards. Unapplied request or response files are not projects.

## Share a dashboard offline

1. Open **Dashboards**, finish editing, and apply any filters you want to keep. Choose **Export HTML**. A new export starts with eligible widgets on the current page. Check any others you want from across the dashboard and edit titles for this copy. The file presents one report without the workspace page tabs.
2. Leave **Overview only** to share the visible results. Readers can hover, pin a value, or switch a chart to **Values** for exact numbers. For a linked example, choose **Rides by distance** under **Interactive filter** and check **Under 15 mi**. Readers can switch between 91 miles overall and 36 miles in that group.
3. Choose **Review export** and check the titles, group labels, and numbers in every view. Use **Back** to make changes. **Download HTML** saves `dashboard.html`. Share that file on its own. Recipients can open it offline in a browser with JavaScript enabled.

The file is a dated snapshot. Refreshing the lakehouse leaves existing copies unchanged. You can include up to six linked groups from one chart. Each updates eligible widgets from the same dataset within the chosen filter scope. If a current filter conflicts with a linked group, reset that filter before exporting. The controlling chart and other datasets keep their overview values. Linked views can reveal additional groups in other charts. The published JSON is limited to 2 MiB.

**Everything in the file is readable.** Only counters and single-measure bar and line charts with the default Number format are eligible. The export excludes text, pivot tables, scatterplots, detail tables, project files, source queries, and filter menus. A title can contain a field name, and a group label or a total for one person can reveal individual data. Only include results you are comfortable sharing.

### Reuse an export next month

1. On **Review export**, choose **Save settings**. This keeps one setup on the dashboard in this tab. The public titles, included visualizations, filters, interactive chart, and linked groups are remembered. **Download HTML** alone creates a one-time copy.
2. Choose **Save → Workspace and SQL drafts → Download project** to keep the setup on disk. The private project includes the exact selected labels and filter values in plain text. Keep the project and the report separate.
3. Reopen the project, reconnect the inputs, and refresh your lakehouse. **Export HTML** on that dashboard now opens a fresh review with the saved settings. Check all views, then choose **Download HTML**. Refreshing alone never creates or sends a file.

The saved export keeps its own filters and which charts they affect, including selections made by clicking chart points. If a filter says January, it still means January after a refresh. To change it, filter the dashboard, choose **Export HTML → Edit settings → Use dashboard filters**, then **Review export → Replace settings**. Save the project again after changes. For a rolling report, put the period rule in the Gold view.

Linked groups follow their labels when rankings change. If a group vanishes or is outside the chart limit, review the available groups and choose a replacement or **Overview only**. A filter or linked label must match one distinct group in its source, even when two different values display the same way. You can save up to 64 filters with up to 4,096 characters per selected value or group.

New charts begin excluded. Moving a chart keeps its shared title. Changing a shared calculation or dataset requires confirmation and removes the affected visualization from the setup. **New export** starts from your current dashboard and leaves the saved setup intact unless you replace it. Use **Edit settings → Remove settings** to forget it.

## Combine files on import

Select 2–10 files of the same format, up to 256 MiB together. Choose **Combine into one table**. Review the destination, each file’s contribution and the combined sample before choosing **Import table**. Columns can be in different orders. Names and types must match. CSV or TSV options apply to the whole set. Use **Replace** beside a file to fix a mismatch.

Give each CSV or TSV column a unique, nonempty header without leading or trailing spaces. Combining stops if DuckDB changes a header, even when two files share the same spelling. This prevents a generated name from matching an unrelated column in another file.

Every row counts, including identical files and repeated records. [Try the two ride exports](https://datavibes.apf.fyi/guide/#combine-files). Use **Separate tables** for different readers or a folder to check overlaps. On open or resume, choose the saved number of files together. **Refresh files** replaces the entire set with 2–10 files. Include earlier files you still need. Repeating that refresh produces the same rows.

## Import tab-delimited files

Open a `.tsv` or `.tab` export directly. **TSV options** starts with **Tab** selected. Check the preview, leave codes such as `001` as text and convert only the columns you need. Put double quotes around a field containing a tab or a line break. Try the [two-file stock example](https://datavibes.apf.fyi/guide/#tab-files).

A saved standalone input can refresh or reconnect with either suffix. A folder pattern such as `stock-*.tsv` matches only that suffix, ignoring case. Use another rule for `*.tab` files. Projects with TSV inputs require a reader supporting project version 46. Existing CSV projects keep their reader settings.

## Import JSON Lines

Choose **Import files** and select a `.jsonl` or `.ndjson` file. Use uncompressed UTF-8 with one object per line. A blank line, duplicate key or broken record stops the import. Select the filename, check the line number and use **Replace file** to retry without losing other selections. [Try the three-receipt example](https://datavibes.apf.fyi/guide/#json-lines).

- Top-level fields become text columns in the order they first appear. Missing fields and JSON nulls give SQL NULL. Numbers retain their spelling, including long IDs. Objects and arrays remain JSON text. Convert values in **Prepare** or use SQL such as `json_extract_string(store, '$.name')`.
- Reconnect a table with either extension. Folder patterns still match the chosen suffix, for example `receipts-*.ndjson`. Keep column spelling consistent across files. When matching records by all columns, differences in text count, including numeric spelling and whitespace inside nested values.
- Across the loaded JSON Lines inputs, allow up to 64 MiB of original data, 64 MiB after the reader prepares it and 4 million cells (rows × columns per file). Each line can use up to 1 MiB and 32 levels including the outer object. Use up to 1,024 columns per file. Names must be nonblank, distinct ignoring case, and at most 256 characters without control characters.
- Saved projects with these inputs require version 35 support. Reconnect your data when opening a project. Use **Open project** for a saved `.json` workspace.

## Refresh individual files

Choose **Refresh** to replace one or more standalone files. When the project also uses a folder, use **Project → Refresh files** for individual tables and **Refresh** for the folder. Leave unchanged files blank. Choose **Review files**, verify the table names and row counts, and map any missing column to a new field of the same type. A replacement can reorder fields or rename up to 64 headers in this dialog. A change in the number of columns or their types needs a corrected file.

**Apply refresh** checks the replacement files, saved views and pipeline settings before switching. **Back** lets you fix a selection. **Cancel** leaves the workspace in place. Keep the original files separate until you trust the replacement. External edits can invalidate a browser's existing file reference. A new file needs to be linked separately if you remember connections.

A saved project keeps the mapping so the same new headers work on reopen. To restore the old names, refresh with the original headers and review the mapping removal. Use a folder for recurring additions that should build on previous months.

## Refresh monthly exports

1. Put your CSV, TSV, JSON Lines or Parquet exports in one dedicated folder. Choose **Project → Connect folder → Choose folder**. Keep older files there if their records should still count.
2. Map a filename pattern such as `rides-*.csv` to a table named `rides` in your chosen schema, for example `bronze`. Expand its file count to see what matched. **Add table** can map `stations-*.csv` to a second table in the same folder. To upgrade an existing single-file table, select **Replace bronze.rides** under **Destination** so your pipeline and SQL keep working.
3. Choose **Review files**. Select a rule under **Combine rows** for each table. If every ride has a unique identifier, choose **Match by ID** and select the column under **Match records by**. Choose **Recheck rows** after a change. Expand **Files** to compare counts and skipped copies. Then **Connect folder**, build your pipeline, and save the project.
4. Add next month's exports, then choose **Refresh**. Review additions, corrections, removals, and counts before **Apply refresh**. The entire folder is read again on request. Repeating a refresh does not append another batch. A failed or cancelled refresh leaves your last working tables in place. **Project → Manage folder** changes the rules.
5. When opening a project download, select the folder once for all its tables and reconnect standalone files individually. To reuse supported connections across visits, [remember the workspace](#return-to-your-workspace). Browsers without reusable folder access need a selection on each refresh. The app never watches the folder or writes into it.

Applying a refresh updates the visible dashboard and keeps its current filters. Other dashboards read the refreshed data when opened. A failed or cancelled refresh leaves the working dashboard intact. If you choose **Open without preview**, select **Load dashboard** when ready.

**What counts as a repeat?** Each table counts files with identical contents once, even if their names differ. Choose how to handle equal rows in files with different contents.

- **Overlapping snapshots** is the default for existing and new projects. If January contains two identical rows and February contains three, the result contains three. The breakdown credits the file with the most copies. Ties go to the first file listed.
- **Append events** keeps all five rows. Use it for separate purchases or readings that happen to look alike. When two entire files are identical but represent different months, add a date or batch column to distinguish them.
- **Match by ID** keeps one row per exact ID. The first file with that ID gets credit. Blank IDs or conflicting values for the same ID block the update. Spaces matter. Replace an incorrect export or resolve the conflict in the source files.

For a series of full snapshots, keep only the desired snapshot if old records should disappear. Joins, manual appends, and separate tables can still introduce repeats.

Only top-level files are matched. Patterns ignore case and use `*` for variable text. Use CSV or TSV with a header and a consistent separator (comma, semicolon, tab or pipe), JSON Lines with the same set of fields in each file, or Parquet with consistent types. Names starting with a dot or tilde, common temporary suffixes, and default `result.parquet` downloads including numbered copies are skipped. Keep renamed outputs outside the input folder. A file cannot match two rules. Limits are 32 folder tables, 10,000 entries, 128 matching files, and 256 MiB of matched input including copies. Large scans can exhaust memory earlier.

Folder CSV and TSV files need consistent line endings within each file. Quoted empty text and a missing value are distinct. DuckDB can accept an extra empty field after a trailing comma. File validation cannot guarantee that every record was entered correctly.

## Pick up next month

1. Choose **Save** or press Ctrl+S or ⌘+S. Name the project, keep **Workspace and SQL drafts** selected, review its contents, then choose **Download project**. You can save halfway through a step, even with an unfinished query.
2. Keep the downloaded `.datavibes.json` file and the original inputs separately. For a standalone table called `bronze.orders`, choose February's export for that same table when reopening. For a folder table, keep all the exports you want included.
3. In a fresh tab, choose **Project → Open project → Review project**. Match each file table to a file of the same format and types. Filenames and column order may change. When a standalone header changes, choose its new field under the affected input and open again. The same review works when reconnecting a remembered workspace. A folder can accept [extra fields after review](https://datavibes.apf.fyi/guide/#reader-options). Excluding them preserves the existing table columns. Excluded fields do not distinguish repeats. The choice is saved with the input. Missing required fields or incompatible types block refresh. Check the mapping yourself when several files have the same schema. A failed match leaves your current workspace intact.
4. Choose **Open and run** for a fresh preview or **Open without preview** to resume editing first. Both validate inputs and saved views. Unfinished custom SQL waits for **Run**. The saved views remain separate from your edits until you explicitly save them. Use **Project → Other pipelines** to switch among workflows.

The full workspace includes saved view definitions, visual settings, active step or editor selection, and original and edited SQL, including inactive drafts. Editing an earlier step keeps the prior downstream workflow under **Other pipelines**. Each download is a separate snapshot. All automatic saving options start off.

Project files are plain text, limited to 2 MB. They omit source files, rows, and cached results. Names, patterns, filters, code, and catalog annotations can still contain private values. Saving only definitions keeps views, schemas, and any annotations, and leaves out dashboards, export settings, visual steps, and drafts. This build reads project versions through 48. Notebook cell titles require version 48. Keep an untitled copy when sharing with someone using v0.4.0 offline. Combined file tables require version 47. TSV or TAB inputs require at least version 46. Retained task starts outside retry logs require version 45. Dashboard filters bound to a page require version 44. Retained history with a one-time task selection requires version 43. Folder inputs that keep every row require at least version 42. Declared primary and foreign keys require version 41, including definitions-only saves. Custom job input names require at least version 40. Jobs with If/else conditions or their recorded branches require at least version 39. Disabled tasks require at least version 38. Saved retry details require at least version 37. Flexible pipeline paths and independent schema lists use version 27. Otherwise dashboards using file tables or views outside gold require version 26, including private SQL that uses these sources. Otherwise a workspace with a selected query schema uses version 25. Without this setting, file tables outside bronze use version 24. Otherwise creating a schema or saving a view in bronze uses version 23. Keep a previous download for use in older builds. Otherwise jobs using **At least one succeeded**, **None failed** or **All failed** require version 22. Version 21 stores a list of named pipeline aggregations. Otherwise version 20 is used when a dashboard waits for Apply. Version 19 stores dashboard datasets, mapped or advanced filters, saved defaults and additional chart settings. Version 18 stores explicit reader settings, approved exclusions, Graph mode, two-key joins, compound filters, second grouping fields or named Gold reuse. Version 17 stores saved jobs and revision-aware task records. Version 16 stores Python cell source as plain text. Version 15 supports chart preferences and revision IDs. Version 14 preserves required export rules. Version 13 records dashboard pages or explicit filter targets, including saved export targets. Version 12 records renamed fields or a grouped join setting. Version 11 keeps query and notebook parameter definitions. Without those features, a full workspace with folders, named queries, multiple notebooks or the Workspace browser open uses version 10. Other saves keep the earliest applicable version, including version 9 for a single notebook. Definitions-only saves omit workspace items and jobs. Opening or recovering a project never runs named queries or notebook cells. Check the full workspace for private names, checks and run details before sharing.

## Protect work as you edit

**Only in this tab** lists any pending dashboard dataset and job task edits. This includes other dashboards and panels. Return to the editor from Save project, workspace preferences or Autosave and recovery. Choose **Create dataset**, **Apply changes**, **Add task** or **Save task** before leaving. A download, file autosave or browser copy includes SQL editor drafts and the last applied datasets and tasks. Closing the tab loses pending form edits.

Choose **Project → Autosave and recovery** or use the link under **Save**. Each option saves the workspace, even if you last downloaded just the definitions. You can use either or both. See the [illustrated walkthrough](https://datavibes.apf.fyi/guide/#protect).

- **Turn on recovery** before your first save. No file is required. The browser keeps a local copy after you close the tab. At the next visit in the same profile and location, choose **Review copies → Review**. Check the SQL, reconnect your files and choose **Open without preview**. Check **Continue crash recovery** if you want to keep updating that copy. Manage up to ten copies under **Project → Recovery copies**. Turning recovery off or clearing the workspace leaves the last copy available until deleted or cleared by the browser.
- **Choose new file** to save to an unused `.datavibes.json` filename in a browser that supports direct writes. For a file you intend to replace, choose **Use existing project**, inspect the name and approve replacement. Confirming an overwrite in the new-file picker can erase a file immediately. File access ends for the app when the project closes. Choose a destination again when reopening. **Download project** remains available without direct writes.
- Opening another project stops the previous project's saving. If you enable recovery on the cycling example and then import your first files, a separate recovery copy starts for them. File autosave stops. Refreshing a connected folder keeps the same destinations.

Check the times at the bottom of the workspace. Recovery normally writes after half a second without changes, file autosave after five seconds. During continuous editing they try every two and fifteen seconds respectively. Click the toolbar status if saving pauses. You can lose changes since the last completed save, including work in an unconfirmed dialog. Browser copies can disappear and other pages on the same origin can read them. Keep your original data and a separate backup. See [privacy and limits](SECURITY.md#optional-local-saving).

## Know what counted

The repeat check compares all original columns of records with the same trimmed key. Identical copies get one accepted row. Different records with the same key are marked as conflicts. Missing keys and unusable measures are flagged. New checks treat IDs made entirely of whitespace or byte order marks as missing. Existing saved SQL keeps its original behavior. Nothing is deleted. The numeric helper accepts plain decimals with up to 18 whole and six fractional digits. Use explicit SQL to handle currency symbols, other number formats, or special rules.

The editor accepts up to ten read-only SELECT or WITH statements using approved functions. Previews and charts default to 200 rows and display up to 150 columns. The SQL editor can request up to 1000 rows within the cell and text budgets. Pipeline counts run over the full result in a separate pass. Changing inputs and time-dependent queries can give different results between passes. The measured query plan reruns a bounded query. Stop ends the worker. Run reconnects the selected files. Large queries can hit memory or the 60-second time limit. Save your project before closing or refreshing.

## Development

The UI, worker, and standalone dashboard viewer build from separate source modules. The DuckDB 2.0.1 core uses the pinned prerelease JavaScript wrapper listed in [package.json](package.json). Tests exercise the actual browser and Node Wasm engines. The local workspace does not require a portfolio checkout.

Build with Node 24 and pnpm 11.25.0 from the repository root. The first build needs the package registry and DuckDB extension host. Open `dist/datavibes.html` directly for offline use. The Pages site is staged separately in `dist/pages/`.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
pnpm exec playwright install chromium
pnpm test
```

Alternatively, point the `DV_BROWSER` environment variable at a local Chrome or Edge executable. Rebuild before testing changes. For a full run that also lists the slowest test files, use `pnpm test:timed`. See [the test procedure](CONTRIBUTING.md#verification) to reproduce a CI job, check public inputs or run manual checks.

- [Command line](docs/CLI.md) includes examples, project layout, and an agent task.
- [What a lab can teach](docs/PLATFORM.md) compares local exercises with Unity Catalog, Delta Lake, and Spark.
- [Product scope](docs/PRODUCT.md) explains the first workflow and what belongs in the workspace.
- [Architecture](docs/ARCHITECTURE.md) defines how a local session runs.
- [Security and privacy](SECURITY.md) describes the trust boundaries and how to report a problem.
- [Contributing](CONTRIBUTING.md) describes the review and release process.

## License

Austin P. Fenerty's original datavibes code and documentation are available under the [MIT License](LICENSE). Bundled libraries and fonts retain their own licenses. In the app, select **About and privacy → Open-source notices** to download the full notices.
