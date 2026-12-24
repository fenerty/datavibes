# Build a lakehouse from the command line

Use the same local SQL engine as the browser. A person or a coding agent can map Bronze inputs, write editable Silver and Gold queries, run checks, design dashboards, and build a normal datavibes project. There is no background service, model API, or account.

**Start with synthetic data.** An agent with access to your terminal may see files, rows, query results, and errors. Give it a dedicated workspace. For sensitive work, keep real inputs in a separate environment and inspect the proposed SQL there. Read [security and privacy](../SECURITY.md#command-line-and-coding-agents).

## Setup

Use a trusted copy of this repository, Node 24, and pnpm 11.25.0. From the repository root run

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
node cli/datavibes.cjs --help
```

The first install and build require internet access. Rebuild after pulling changes. Each data command starts a sandboxed headless browser and opens the local runner offline. The CLI tries Playwright Chromium, installed Chrome, then Edge. Set `DV_BROWSER` to a trusted browser executable to select one, or use `pnpm exec playwright install chromium` if needed. The extra runner stays in `dist/`. The browser app and offline HTML work without Node.

## A complete project in two commands

```sh
node cli/datavibes.cjs init .work/ride-lab --example rides
node cli/datavibes.cjs build .work/ride-lab --json
```

The starter combines two overlapping synthetic ride exports in a single CSV. Silver flags the repeated ride. Gold keeps five rides totaling 91 miles. The build checks the result and writes `.work/ride-lab/ride-lab.datavibes.json`. Repeating init requires a new directory.

1. Open [datavibes](https://apf.fyi/datavibes/app/) or your local `dist/datavibes.html`. Choose **Project → Open project**.
2. Choose **ride-lab.datavibes.json** and select **Review project**. Reconnect **bronze.rides** to **data/rides.csv**. Check the SQL, then choose **Open and run**.
3. Click a chart to filter the dashboard. Use **Edit** to change it. Select **Lineage → ride_log → Edit definition** to change the Gold query. Run it and use **Save as view → Replace view** to update the dashboard.
4. **Save → Entire workspace** downloads your edited copy. It leaves the CLI directory untouched. To reproduce edits in future CLI runs, update the original SQL or dashboard configuration there too.

See the [illustrated walkthrough](https://apf.fyi/datavibes/guide/#cli). SQL views can be edited directly. The CLI does not try to infer visual pipeline controls from SQL.

## Give your coding agent a task

> Read docs/CLI.md. Use the datavibes CLI to create a new local project with synthetic orders and returns. Which categories have the most returned revenue? Preserve text IDs. Quarantine conflicting order IDs and explain how you handle unmatched returns. Make sure multiple returns cannot multiply order totals. Write Silver and Gold SQL, a dashboard with a filter, and Boolean reconciliation checks. Validate, build, then give me the project path, Bronze file mappings, findings, and any assumptions. Keep all data and outputs in the project directory.

An agent with terminal and file access can complete this task directly. Give it only the inputs it should be able to read. Keep answer keys and grading data separate.

## Commands

Use `node cli/datavibes.cjs COMMAND DIRECTORY` or `pnpm dv COMMAND DIRECTORY`. For automation use Node directly with `--json`. It emits one JSON object on stdout, including failures. Test the exit status and `ok`. Success exits 0. Failure exits 1 with `error`. A failed assertion also includes check names and outcomes.

| Command | Behavior |
| --- | --- |
| `init DIR` | Create a new directory with an empty manifest, data and SQL directories, and ignore rules. Add `--example rides` for a working example. |
| `catalog DIR` | Bind inputs and views. Return columns, types, and direct dependencies. |
| `query DIR --sql "SELECT * FROM gold.ride_log"` | Run one read-only query. Use `--file queries/preview.sql` instead for a file in DIR. Output includes fields, types, rows, and a truncation flag named `more`. |
| `validate DIR` | Scan every saved view, run every widget and filter query, test checks, and verify project serialization. Write nothing. |
| `build DIR` | Validate and write `<directory-name>.datavibes.json`. Optionally use `--out report.datavibes.json`. |
| `export DIR --table gold.ride_log --out rides.parquet` | Validate and materialize a full named Bronze, Silver, or Gold relation as Parquet. This file contains data. |

Build and export accept a filename in DIR and refuse to overwrite existing files by default. To deliberately replace an output, add `--replace`. Use a local filesystem supporting hard links for new outputs. A failed validation leaves the previous output in place. Catalog and query skip checks and chart execution so you can diagnose failing assertions. They still need a well-formed manifest and valid view definitions.

```sh
node cli/datavibes.cjs catalog .work/ride-lab --json
node cli/datavibes.cjs query .work/ride-lab --sql "SELECT dv_status, count(*) FROM silver.rides GROUP BY 1" --json
node cli/datavibes.cjs validate .work/ride-lab --json
node cli/datavibes.cjs export .work/ride-lab --table gold.ride_log --out rides.parquet
node cli/datavibes.cjs build .work/ride-lab --replace
```

## Author a project

Run `init` without an example. Put a CSV or Parquet file for each Bronze table under `data/`. Edit `datavibes.json` in the new directory. Start with just the inputs and run `catalog` to discover types. Add SQL files in dependency order, testing each query as you go. No import server or database initialization is needed.

The following smaller manifest works with the files from the rides exercise.

```json
{
  "version": 1,
  "name": "Rides by distance",
  "inputs": [{"name": "rides", "file": "data/rides.csv"}],
  "views": [
    {"name": "silver.rides", "file": "silver/rides.sql"},
    {"name": "gold.ride_log", "file": "gold/ride_log.sql"}
  ],
  "checks": [{"name": "Weekly total", "file": "checks/weekly.sql"}],
  "dashboards": [{
    "name": "Weekly miles",
    "source": "gold.ride_log",
    "filters": ["distance_band"],
    "widgets": [
      {"title": "Miles", "kind": "counter", "op": "sum", "measure": "miles"},
      {"title": "Rides by day", "kind": "bar", "op": "count", "group": "ride_day", "sort": "label"}
    ]
  }]
}
```

- **Inputs** are required. Use up to 1,024 unique aliases. Each starts with a lowercase ASCII letter or underscore and uses up to 63 lowercase letters, digits, and underscores. CSV fields start as text. Parquet preserves types. Use one file per alias. To combine exports, declare several aliases and write an explicit union or join in Silver.
- **Files** use paths relative to DIR with forward slashes. Use ordinary files, never links, URL or parent paths. SQL and JSON use UTF-8. Keep the directory stable during a run.
- **Views** are optional. List up to 1,024 qualified names. Each file is one SELECT or WITH query, up to 16,000 characters. Omit CREATE VIEW. Silver can read Bronze and earlier Silver views. Gold can also read earlier Gold views. The worker blocks external readers and unsupported statements.
- **Checks** are optional. Each of up to 64 named queries must return exactly one Boolean cell. Only true passes. Test complete results with aggregates such as `SELECT count(*) = 5 AND sum(miles) = 91 FROM gold.ride_log`. For an exception table, assert the expected count even when it should be zero. These checks belong to the CLI directory and do not run in a browser project.
- **Dashboards** are optional. The first dashboard opens by default. Without one, the SQL editor opens on the last view or input. Each dashboard needs a name, default Gold source, and at least one widget. Use up to 12 dashboards, 16 widgets each, and four dropdowns per dashboard.

### Widget fields

| Field | Values and defaults |
| --- | --- |
| `title`, `kind` | Required title and one of `counter`, `line`, `bar`, `table`. |
| `source` | Qualified Gold name. Defaults to the board's source. |
| `op`, `measure` | Choose `count` for rows, `distinct` with a column, or `sum`, `avg`, `min`, `max` with a numeric column. Omit both for a table. |
| `group` | Required grouping column for bars and lines. Optional table sort column. Omit for counters. |
| `sort`, `limit` | Use `value`, `label`, or `recent`. Set 1–100 displayed items. Defaults are 10 bars by value, 30 line points by recency, and 25 table rows. |
| `width`, `color` | Choose `third`, `half`, or `full` and `blue`, `teal`, `purple`, `orange`, or `rose`. |

A dropdown is a column name or an object with `source` and `column`. It affects widgets on that source. A counter counts Gold rows, so use a sum of a precomputed count when each Gold row represents a group.

## Troubleshooting imports

If a CSV stops loading after an append, check the header, separator, quoting, number of columns, and line endings. A file mixing Unix LF and Windows CRLF can fail detection. Save a separate copy with consistent line endings and point the manifest to it. If a view fails to bind, test the query against a copy of the manifest with just its inputs and upstream views.

## Reproduce a result

Keep the manifest, SQL, exact input versions, and the datavibes revision. Use fixed dates and explicit ordering where order matters. Checks run separately from previews and exports, so volatile expressions may produce different answers. To try a new month, replace the inputs in a copy of the directory and build again. The CLI binds the current files each time. Opening the old browser project against new files also checks their schemas.

The CLI manifest and browser project are different documents. The latter carries schemas, saved SQL, and dashboards and excludes file paths, checks, and source records. Keep both JSON files and SQL private when they contain sensitive names or literals. Neither document is a historical copy of the data. The project size limit is 2 MB. The engine runs on one thread with a 256 MB managed memory setting, no disk spill, and a 60-second timeout per worker request. Previews show up to 200 rows and 150 columns. Use Parquet for full results.

For exercises, keep a second dataset outside the learner's workspace. A check that the learner can edit is useful feedback. Independent grading requires separate trusted expectations. See [what transfers to a larger platform](PLATFORM.md).
