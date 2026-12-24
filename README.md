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
5. **Save project** downloads aliases, input schemas, and saved view SQL. Review the JSON first. Names and SQL literals can expose private information. Reopening restores saved SQL, without unsaved drafts or control settings. Reconnect the original files to rerun it. **Parquet** exports all rows and columns from the chosen query, including any limit written into the SQL.

Editing a step's SQL pauses its controls. Run with Ctrl+Enter or ⌘+Enter. Continue with the edited query or choose **Use controls** to return to generated SQL. The edited query remains a draft in **SQL editor** for this session. Use **Lineage** on a saved view to inspect its inputs and edit its definition.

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
