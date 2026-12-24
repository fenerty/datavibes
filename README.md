# datavibes

A personal lakehouse for local files by [Austin P. Fenerty](https://apf.fyi/). Build with controls and edit the SQL whenever you want.

**How much did you ride last week?** Two overlapping exports can put you over a hundred miles even when the rides add up to 91. datavibes lets you inspect both files, decide what counts, and save the result. The same workflow can turn grocery receipts, energy readings, or activity logs into tables you can use again.

This project grew out of the [SQL workspace in Present on Admission: Standard Error](https://apf.fyi/poa-se/site/catalog.html). It takes inspiration from the Databricks SQL editor and uses DuckDB-Wasm. It is an independent hobby project with no affiliation with Databricks.

![The Prepare step with editable SQL, five accepted rides, and a highlighted repeat](docs/workspace.png)

## Try it

This is an early local build. Start with the synthetic cycling example or [seven public datasets](docs/DATASETS.md). Use public or synthetic data while evaluating it. There has been no independent security audit.

Build with Node 24 and pnpm 11.25.0 from the repository root.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
```

Open **dist/datavibes.html** in a desktop browser. The first build needs the package registry and DuckDB extension host. The resulting file includes the engine, extensions, fonts, and notices. You can disconnect before opening it. No local server is required.

Start with **Build this pipeline → Prepare data → Save Silver & continue → Save Gold**. The example stacks two cycling exports and counts the repeated Thursday ride once. Look for five accepted rides and 91 miles. Each step shows the query and its results. No typing is required.

## Build with your own files

1. Choose **Import files** or drop local CSV or Parquet files. The first import replaces the example. Check the table names. CSV files need a header row and start as text so codes like `001` survive. Parquet types are preserved.
2. In **Source**, use one read-only Bronze table, append matching exports, or join two tables by a pair of columns. A left join keeps unmatched left rows. An inner join keeps matches only. Multiple matches can multiply rows.
3. In **Prepare**, select column names under **Columns & types** to rename or convert them. A conversion that fails produces NULL. Optionally filter the original values or check for repeats. Select **Run** after changes. Review the full counts and select a status to inspect its rows. Saving Silver keeps every row that passed the filter, including flagged rows.
4. In **Summarize**, choose a calculation and optionally a category or time period. A generated repeat check contributes only accepted rows. A custom query with similar column names needs an explicit choice. **Save Gold** adds the summary to the catalog in this tab.
5. **Save** downloads the workspace. **Parquet** exports all rows and columns from the chosen query, including any limit written into the SQL.

Editing a step's SQL pauses its controls. Run with Ctrl+Enter or ⌘+Enter. Continue with the edited query or choose **Use controls** to return to generated SQL. The edited query remains a draft in **SQL editor**. Use **Lineage** on a saved view to inspect its inputs and edit its definition.

## Refresh monthly exports

1. Put your CSV or Parquet exports in one dedicated folder. Choose **Project → Connect folder → Choose folder**. Keep older files there if their records should still count.
2. Map a filename pattern such as `rides-*.csv` to a Bronze table named `rides`. Expand its file count to see what matched. **Add table** can map `stations-*.csv` to a second table in the same folder. To upgrade an existing single-file table, select **Replace bronze.rides** under **Destination** so your pipeline and SQL keep working.
3. Choose **Review files**. Check row counts and skipped copies. If every ride has a unique identifier, select it under **Match records by** and choose **Recheck rows**. Then **Connect folder**, build your pipeline, and save the project.
4. Add next month's exports, then choose **Refresh**. Review additions, corrections, removals, and counts before **Apply refresh**. The entire folder is read again on request. Repeating a refresh does not append another batch. A failed or cancelled refresh leaves your last working tables in place. **Project → Manage folder** changes the rules.
5. After closing the tab, open the saved project and select the folder once for all its tables. Browsers without reusable folder access need a folder selection on each refresh. Standalone inputs still need separate files on reopen. The app never watches the folder or writes into it.

**What counts as a repeat?** Each folder table handles its own files. Identical file contents count once. With **All columns**, if January contains two identical rows and February contains three, the result contains three. Different values in any column count separately. Without an ID, identical records from different months can be indistinguishable. Include an event date or ID when the distinction matters.

With a **unique ID**, identical rows count once even within one file. Blank IDs or conflicting values for the same ID block the update. IDs use exact values, including spaces. Replace an incorrect export or resolve the conflict in the source files. For a series of full snapshots, keep only the desired snapshot if old records should disappear. Joins, manual appends, and separate tables can still introduce repeats.

Only top-level files are matched. Patterns ignore case and use `*` for variable text. Use comma-separated CSV with a header or Parquet with matching columns and types. Names starting with a dot or tilde, common temporary suffixes, and default `result.parquet` downloads including numbered copies are skipped. Keep renamed outputs outside the input folder. A file cannot match two rules. Limits are 32 folder tables, 10,000 entries, 128 matching files, and 256 MiB of matched input including copies. Large scans can exhaust memory earlier.

Folder CSV expects consistent line endings within each file. Quoted empty text and a missing value are distinct. DuckDB can accept an extra empty field after a trailing comma. File validation cannot guarantee that every record was entered correctly.

## Pick up next month

1. Choose **Save** or press Ctrl+S or ⌘+S. Name the project, keep **Entire workspace** selected, review its contents, then choose **Download project**. You can save halfway through a step, even with an unfinished query.
2. Keep the downloaded `.datavibes.json` file and the original inputs separately. For a standalone table called `bronze.orders`, choose February's export for that same table when reopening. For a folder table, keep all the exports you want included.
3. In a fresh tab, choose **Project → Open project → Review project**. Match each Bronze table to a CSV or Parquet file of the same format, column names, and types. Filenames and column order may change. Check the mapping yourself when several files have the same schema. A failed match leaves your current workspace intact.
4. Choose **Open and run** for a fresh preview or **Open without preview** to resume editing first. Both validate inputs and saved views. Unfinished custom SQL waits for **Run**. The saved views remain separate from your edits until you explicitly save them. Use **Project → Other pipelines** to switch among workflows.

The full workspace includes saved view definitions, visual settings, active step or editor selection, and original and edited SQL, including inactive drafts. Editing an earlier step keeps the prior downstream workflow under **Other pipelines**. Downloads are separate snapshots. Save again to keep subsequent changes. There is no automatic browser storage.

Project files are plain text, limited to 2 MB. They omit source files, rows, and cached results. Names, patterns, filters, and SQL can still contain private values. **Saved views and schemas only** leaves out visual settings and drafts. Folder projects use version 3 and include filename patterns and record matching rules. Version 1 and 2 projects still open.

## Know what counted

The repeat check compares all original columns of records with the same trimmed key. Identical copies get one accepted row. Different records with the same key are marked as conflicts. Missing keys and unusable measures are flagged. Nothing is deleted. The numeric helper accepts plain decimals with up to 18 whole and six fractional digits. Use explicit SQL to handle currency symbols, other number formats, or special rules.

The editor accepts one read-only SELECT or WITH query using approved functions. Previews and charts display up to 200 rows and 150 columns. Pipeline counts run over the full result in a separate pass. Changing inputs and time-dependent queries can give different results between passes. The measured query plan reruns a bounded query. Stop ends the worker. Run reconnects the selected files. Large queries can hit memory or the 60-second time limit. Save your project before closing or refreshing.

## Development

The UI and worker build from separate source modules. The DuckDB 2.0.1 core uses the pinned prerelease JavaScript wrapper listed in [package.json](package.json). Tests exercise the actual browser and Node Wasm engines. The local workspace does not require a portfolio checkout.

```sh
pnpm exec playwright install chromium
pnpm test
```

Alternatively, point the `DV_BROWSER` environment variable at a local Chrome or Edge executable. Rebuild before testing changes. See [the test procedure](CONTRIBUTING.md#verification) for public inputs and manual checks.

- [Product scope](docs/PRODUCT.md) explains the first workflow and what belongs in the workspace.
- [Architecture](docs/ARCHITECTURE.md) defines how a local session runs.
- [Security and privacy](SECURITY.md) describes the trust boundaries and how to report a problem.
- [Contributing](CONTRIBUTING.md) describes the review and release process.
