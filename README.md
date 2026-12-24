# datavibes

A personal SQL workspace for local files by [Austin P. Fenerty](https://apf.fyi/).

**How much did you ride last week?** Two overlapping exports can put you over a hundred miles even when the rides add up to 91. datavibes lets you inspect both files, decide what counts, and save the result. The same workflow can turn grocery receipts, energy readings, or activity logs into tables you can use again.

This project grew out of the [SQL workspace in Present on Admission: Standard Error](https://apf.fyi/poa-se/site/catalog.html). It takes inspiration from the Databricks SQL editor and uses DuckDB-Wasm. It is an independent hobby project with no affiliation with Databricks.

![The cycling example in the local SQL editor, showing 104, 91, and 78 miles under three counting rules](docs/workspace.png)

## Try it

This is an early local build. Start with the synthetic cycling example or [seven public datasets](docs/DATASETS.md). Use public or synthetic data while evaluating it. There has been no independent security audit.

Build with Node 24 and pnpm 11.25.0 from the repository root.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
```

Open **dist/datavibes.html** in a desktop browser. The first build needs the package registry and DuckDB extension host. The resulting file includes the engine, extensions, fonts, and notices. You can disconnect before opening it. No local server is required.

1. Run the cycling example. Choose **Which ride appeared twice?** from the query menu. Look at the ride IDs for Thursday and Sunday. Select **Lineage** to see the view and its inputs.
2. Choose **Import files** or drop one or more CSV or Parquet files. The first import replaces the example. Check the table names. CSV files need a header row and start as text so codes like `001` survive. Existing Parquet types are preserved.
3. Select a table and **Query table**, or write a query using a two-part name such as `bronze.rides`. Run with Ctrl+Enter or ⌘+Enter. Use **Save as view** to keep the calculation in Silver or Gold. Edit a saved view from its catalog entry.
4. For overlapping exports, **Check repeats** proposes editable SQL. Select matching tables, a key, and a numeric measure. Review `dv_status` before saving. **Summarize** can then group, sum, average, or count accepted rows and produce a Gold view.
5. **Parquet** reruns the entire query, including any explicit SQL limit. **Project → Save project** saves the input schema, aliases, and saved SQL definitions. It omits raw input files, result rows, and unsaved drafts. Review the JSON for private information. Reopen it and reconnect the original files to reproduce the work.

## Know what counted

The repeat check compares all original columns of records with the same trimmed key. Identical copies get one accepted row. Different records with the same key are marked as conflicts. Missing keys and unusable measures are flagged. Nothing is deleted. The numeric helper accepts plain decimals with up to 18 whole and six fractional digits. Use explicit SQL to handle currency symbols, other number formats, or special rules.

The editor accepts one read-only SELECT or WITH query using approved functions. Previews and charts display up to 200 rows and 150 columns. The measured query plan reruns a bounded query. Stop ends the worker. Run reconnects the selected files. Large queries can hit memory or the 60-second time limit. Save your project before closing or refreshing.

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
