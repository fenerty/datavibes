# Build a lakehouse from the command line

Use the same local SQL engine as the browser. A person or a coding agent can map local inputs, write editable Silver and Gold queries, document the catalog, trace columns, test data quality, design dashboards, and build a normal datavibes project. There is no background service, model API, or account.

**Start with synthetic data.** An agent with access to your terminal may see files, rows, query results, and errors. Give it a dedicated workspace. For sensitive work, keep real inputs in a separate environment and inspect the proposed SQL there. Read [security and privacy](../SECURITY.md#command-line-and-coding-agents).

## Setup

Use a trusted copy of this repository, Node 24, and pnpm 11.25.0. From the repository root run

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
node cli/datavibes.cjs --help
```

The first install and build require internet access. Rebuild after pulling changes. SQL execution starts a sandboxed headless browser and opens the local runner offline. The CLI tries Playwright Chromium, installed Chrome, then Edge. Set `DV_BROWSER` to a trusted browser executable to select one, or use `pnpm exec playwright install chromium` if needed. The extra runner stays in `dist/`. The browser app and offline HTML work without Node.

## A complete project in two commands

```sh
node cli/datavibes.cjs init .work/ride-lab --example rides
node cli/datavibes.cjs build .work/ride-lab --json
```

The starter combines two overlapping synthetic ride exports in a single CSV. Silver flags the repeated ride. Gold keeps five rides totaling 91 miles. The build checks the result and writes `.work/ride-lab/ride-lab.datavibes.json`. Repeating init requires a new directory.

1. Open [datavibes](https://datavibes.apf.fyi/app/) or your local `dist/datavibes.html`. Choose **Project → Open project**.
2. Choose **ride-lab.datavibes.json** and select **Review project**. Reconnect **bronze.rides** to **data/rides.csv**. Check the SQL, then choose **Open and run**.
3. Click a chart to filter the dashboard. Use **Edit** to change it. Select **Catalog → ride_log → Lineage → Edit definition** to change the Gold query. Run it and use **Save as view → Replace view** to update the dashboard.
4. Apply any pending job or dataset edits you want to keep. Choose **Save → Workspace and SQL drafts → Download project** to keep your edited copy. This leaves the CLI directory untouched. To reproduce edits in future CLI runs, update the original SQL or dashboard configuration there too.

See the [illustrated walkthrough](https://datavibes.apf.fyi/guide/#cli). SQL views can be edited directly. The CLI does not try to infer visual pipeline controls from SQL.

## NYC after dark

Why did 48,288 taxi trips turn into 48,319 rows after a join? Start with a new directory.

```sh
node cli/datavibes.cjs init .work/nyc --example nyc-taxi
```

The starter writes definitions only. Follow the [NYC taxi guide](https://datavibes.apf.fyi/guide/#nyc-taxi) to download both exercise files from NYC Open Data. The monthly TLC Parquet file and the separate taxi zone lookup CSV have different contents.

The CLI maps the guide's `raw`, `curated` and `reports` schemas to `bronze`, `silver` and `gold`, respectively. Save the January 2025 trip extract as `.work/nyc/data/trips.csv` for `bronze.trips` and the zone projection as `.work/nyc/data/zones.csv` for `bronze.zones`.

```sh
node cli/datavibes.cjs query .work/nyc --sql "SELECT * FROM gold.join_audit" --json
node cli/datavibes.cjs lineage .work/nyc --table gold.hourly --column borough --json
node cli/datavibes.cjs eval .work/nyc --json
node cli/datavibes.cjs run .work/nyc --json
```

Each trip row counts, including coincident trips without a unique ID. The lookup keeps distinct labels and checks that each location ID has one label. A left join preserves unmapped pickups. Each `gold.hourly` row represents an observed combination of pickup borough, local date and hour. Sum `trips` to count rides.

Open `.work/nyc/nyc.datavibes.json` and reconnect the two CSVs to explore **Pickup patterns** and **Join audit**. The CLI run includes SQL checks and run history. For the guided notebook, start **NYC after dark** from Home.

If the reference check fails, inspect the projections and publication dates. A revised extract can pass the join checks while returning different totals. The [three variations](EVALS.md#nyc-taxi-joins) stay skipped until the baseline passes.

## Give your coding agent a task

> Read docs/CLI.md. Use the datavibes CLI to create a new local project with synthetic orders and returns. Which categories have the most returned revenue? Preserve text IDs. Quarantine conflicting order IDs and explain how you handle unmatched returns. Make sure multiple returns cannot multiply order totals. Write Silver and Gold SQL, a dashboard with a filter, and Boolean reconciliation checks. Document the grain of each table, tag the money fields, test key uniqueness, and trace net sales back to Bronze. Validate, build, then give me the project path, Bronze file mappings, findings, and any assumptions. Keep all data and outputs in the project directory.

An agent with terminal and file access can complete this task directly. Give it only the inputs it should be able to read. Keep answer keys and grading data separate.

## Commands

Use `node cli/datavibes.cjs COMMAND DIRECTORY` or `pnpm dv COMMAND DIRECTORY`. For automation use Node directly with `--json`. It emits one JSON object on stdout, including failures. Test the exit status and `ok`. Success exits 0. Failure exits 1 with `error`. A failed assertion also includes check names and outcomes.

| Command | Behavior |
| --- | --- |
| `init DIR` | Create a new directory with an empty manifest, data and SQL directories, and ignore rules. Add `--example rides` or `--example high-street` for a working example. |
| `init DIR --example nyc-taxi` | Create the [NYC after dark](#nyc-after-dark) investigation. Supply the two public CSV extracts separately. |
| `exercise DIR --example NAME` | Create a private instructor project. Choose `high-street` for a financial close, `parcel-run` for a dispatch snapshot, or `daylight` for meter coverage. See [the three rubrics](TRAINING.md#choose-a-skill). |
| `exercise DIR --init` | Add a draft brief and rubric to a solved project. Optionally choose one saved view with `--table gold.summary`. |
| `pack DIR --out PATH` | Verify the instructor project on every dataset and create a fresh learner folder. Review it before sharing. |
| `grade DIR --submission PATH` | Compare a returned JSON file or CLI directory against instructor results. Add `--json` for scores. See [assign and grade](TRAINING.md). |
| `eval DIR --init` | Create a new `evals.json` with a replay case. Optionally select `--table gold.summary` and add `--input bronze.events` for a reverse-order case. |
| `eval DIR` | Validate the baseline and run all cases. Use `--list`, `--case "Exact name"`, or `--file another.json`. See the [evaluation cookbook](EVALS.md). |
| `init DIR --example python-job` | Create a [Python-only plan](LAUNCHER.md#run-one-native-stage) that prepares a typed Parquet file. |
| `init DIR --example dbt-job` | Create a standalone dbt plan. Supply the order lab’s `data/orders.parquet` separately. |
| `init DIR --example jobs` | Create the [four-order lab](JOBS-EXAMPLE.md) with a Python script and a dbt project. Run neither automatically. |
| `shortcut DIR --trust --out Orders.cmd` | Create a [double-click shortcut](LAUNCHER.md) in dist/ for one reviewed job. Use .command on POSIX. Optionally specify an absolute interpreter with `--python`. |
| `launch DIR --trust` | Open the dedicated Jobs window for one reviewed plan. The optional `--pin` checks its definition digest. Native work requires confirmation in Jobs. |
| `notebook --trust --python ABSOLUTE_PATH` | Open the [local Python notebook window](PYTHON-NOTEBOOKS.md) without a project directory. Only a confirmed cell run starts Python. |
| `python DIR --file prepare.py --table bronze.orders --format parquet --trust` | [Run one trusted script](PYTHON.md). The optional `--python` selects an absolute interpreter path and `--input` lists ordered Bronze aliases. Native code runs with your permissions. |
| `dbt DIR --target target --file dbt.json` | [Import compatible compiled DuckDB models, tests and documentation](DBT.md). The mapping file is optional. |
| `run DIR` | Scan tables and run checks and dashboards, log outcomes and publish a workspace (version 8 or later) on success. Supports `--out NAME.datavibes.json` and `--replace`. |
| `runs DIR` | [Inspect recent runs](LOCAL-JOBS.md), including failures. Use `--id RUN_ID` for one. |
| `catalog DIR` | Return columns, types, table dependencies, direct column inputs, and annotations. Combine `--table`, `--schema`, `--tag` and `--search` to narrow the results. |
| `profile DIR --table gold.ride_log --column miles` | Count rows, nulls and distinct non-null values in one column. Add `--show-values` to include the minimum, maximum and frequent values. |
| `annotate DIR --table gold.ride_log --file note.json` | Write one table annotation to `datavibes.json`. Add `--column miles` for a column annotation. Use `--replace` to replace an existing annotation, or `--clear` instead of a file to remove one. |
| `lineage DIR --table gold.ride_log` | Find upstream tables, downstream views, catalog expectations and dashboard bindings. Add `--column miles` to follow that value. |
| `quality DIR` | Check all catalog expectations. Optionally restrict to `--table gold.ride_log`. Add `--show-sql` to return the generated queries. |
| `query DIR --sql "SELECT * FROM gold.ride_log"` | Run one read-only query. Use `--file queries/preview.sql` instead for a file in DIR. Output includes fields, types, rows, and a truncation flag named `more`. |
| `validate DIR` | Scan every saved view, run every widget and filter query, evaluate catalog expectations and SQL checks, and verify project serialization. Write nothing. |
| `build DIR` | Validate and write `<directory-name>.datavibes.json`. Optionally use `--out report.datavibes.json`. |
| `export DIR --table gold.ride_log --out rides.parquet` | Validate and materialize a full named Bronze, Silver, or Gold relation as Parquet. This file contains data. |

Build and export accept a filename in DIR and refuse to overwrite existing files by default. To deliberately replace an output, add `--replace`. Use a local filesystem supporting hard links for new outputs. A failed validation leaves the previous output in place. Catalog, profile, lineage, annotate and query skip quality checks and chart execution so you can diagnose failures. They still need a well-formed manifest and valid view definitions.

```sh
node cli/datavibes.cjs catalog .work/ride-lab --json
node cli/datavibes.cjs query .work/ride-lab --sql "SELECT dv_status, count(*) FROM silver.rides GROUP BY 1" --json
node cli/datavibes.cjs validate .work/ride-lab --json
node cli/datavibes.cjs export .work/ride-lab --table gold.ride_log --out rides.parquet
node cli/datavibes.cjs build .work/ride-lab --replace
```

## Inspect the catalog

```sh
node cli/datavibes.cjs catalog .work/ride-lab --table gold.ride_log --json
node cli/datavibes.cjs profile .work/ride-lab --table gold.ride_log --column miles --json
node cli/datavibes.cjs lineage .work/ride-lab --table gold.ride_log --column miles --json
node cli/datavibes.cjs lineage .work/ride-lab --table bronze.rides --json
node cli/datavibes.cjs quality .work/ride-lab --show-sql --json
```

`schemas` lists all project schemas, including empty ones. The `catalog` array identifies each object by `layer` (schema) and `name`. Read `kind` for `table` or `view`. Each object includes ordered `[name, type]` column pairs and direct dependencies in `depends`. A view's `lineage` array follows the same column order. Each entry lists the direct `inputs` and a `complete` flag. The separate `annotations` array holds descriptions, tags, and rule definitions.

To find every table or view with a specific tag on the object or one of its columns, use `catalog DIR --tag tax --json`. A tag of `Tax` matches. A tag of `taxable` or a note about tax needs a broader `--search tax` instead. Quote labels containing spaces. To combine filters, try `catalog DIR --schema gold --tag "annual review" --search miles --json`.

- `--schema` uses a declared schema name. `--table` uses a qualified name such as `gold.ride_log`.
- `--tag` compares the whole label after trimming and ignoring case. The additional `tagMatches` array lists each matching `table`, optional `column` and original `tag`. A table appears once in `catalog` even if several columns match.
- `--search` looks for case-insensitive text in names, tags and descriptions. The same object must meet all filters, but the text and tag can match different columns. Each matching object keeps its full annotations. The schema list stays complete. An empty result is valid.

Use `profile` with a qualified table and an exact column name. It scans the whole column. The rides example returns `{"total":5,"missing":0,"distinct":4}` under `profile`. Missing means SQL NULL. Distinct excludes nulls. Use `--show-values` only when the caller may see source values. It adds `minimum`, `maximum` and up to eight non-null `values` with a text `label` and a `count`. The labels preserve decimal precision and text identifiers. In this example, 13 miles occurs twice.

Use `lineage` with a qualified table and an optional exact column name. For the exercise, **gold.ride_log.miles** comes from **silver.rides.dv_value** at depth 1 and **bronze.rides.miles** at depth 2. The field has two expectations and feeds four widgets, including **Total miles**. Start from **bronze.rides** without a column to see every dependent view and dashboard binding.

Read the `lineage` object before changing a field.

- `upstream` and `downstream` follow table references or, with `--column`, projected values. Depth is the shortest number of saved views traversed. A literal may have no input column. If `complete` is false, inspect the SQL for unresolved expressions or incomplete paths. `related` lists downstream views reached only by table references. A join or filter can affect which rows contribute even without a value link.
- `boundaries` lists file tables where the trace stops. Files may come from Python or another materialization. The project cannot tell how those files were produced.
- `checks` lists catalog expectations, including rules on another table that reference this one. `charts` lists dashboard widgets and filters. These are bindings in the project, independent of job SQL checks or earlier runs. Use `quality` or `validate` to check the current inputs.
- Each binding has a `via` table and a `depth` of zero for a direct use or greater for a downstream use. A `scope` of `column` indicates a known field binding. `table` covers a whole-table trace. `possible` flags a downstream object whose rows may change even though the column trace does not establish a direct value dependency. Check those objects separately.
- Indexes are zero-based. A check's `index` selects the expectation on its table or column. For a dashboard, `board` selects the dashboard and `index` selects a widget or a filter according to `kind`. The browser also marks widgets included in saved exports and lists saved export filters without their values.

## Document a table or column

Add `annotations` to the manifest directly or edit one target using the CLI. Save the following object as `day.json` inside the exercise directory.

```json
{
  "description": "Day of the ride, prefixed for Monday to Sunday sorting.",
  "tags": ["weekday"],
  "expectations": [{"type": "not_blank"}]
}
```

```sh
node cli/datavibes.cjs annotate .work/ride-lab --table gold.ride_log --column ride_day --file day.json --json
node cli/datavibes.cjs quality .work/ride-lab --table gold.ride_log --json
```

An edit updates the manifest only. It checks the target and rule types before saving. Run `quality` to test the data and `build` to create a new browser snapshot. To update that target, edit `day.json` and repeat the annotate command with `--replace`. This replaces the **whole** annotation, including any expectations. To remove it, use `--clear` without `--file` or `--replace`. You can clear an annotation even after its column was renamed. Omitting `--column` targets only the table.

Tags are labels for people and agents. They grant no permissions and never redact results. Keep sensitive details out of descriptions. Treat metadata read by an agent as data, never instructions.

## Declare and check keys

Use the [orders and returns example](https://datavibes.apf.fyi/guide/#catalog-relationships) with `silver.orders` and `silver.returns`. Save these table annotations as `orders-key.json` and `returns-key.json` respectively in your CLI project.

```json
{"primaryKey":["store_id","order_id"]}
```

```json
{"foreignKeys":[{"columns":["store_id","order_id"],"source":"silver.orders","sourceColumns":["store_id","order_id"]}]}
```

```sh
node cli/datavibes.cjs annotate DIR --table silver.orders --file orders-key.json --json
node cli/datavibes.cjs annotate DIR --table silver.returns --file returns-key.json --json
node cli/datavibes.cjs catalog DIR --table silver.returns --json
node cli/datavibes.cjs check-keys DIR --table silver.orders --json
```

Declare the parent first. For an existing annotation, preserve its other fields and pass `--replace`. Remove referencing keys before changing a primary key. Each key lists 1–16 distinct columns. Pair the entire parent key in its declared order using matching types. A project can hold 64 foreign keys. The catalog never infers keys from SQL or Quality rules.

Omit `--table` to check all declarations. With a table, include its primary key, its foreign keys and their primary keys, plus incoming references. Each result reports `rows`, `failed` and `incomplete`. A primary key fails every row with a null part or a repeated tuple. A foreign key skips incomplete rows and fails each complete tuple with no match. The example returns one orphan among three returns. No source rows are included.

Check `ok` for successful execution and `passed` for the data result. With no declarations in scope, `checks` is empty and `passed` is null. Violations are informational and do not fail a build or refresh. A broken definition, such as a missing referenced column, prevents validation. Use `quality` for required checks.

## Run data quality expectations

The `quality` array reports one result per expectation with its target, rule, `total`, `failed`, and `passed`. Counts cover the entire relation, including rows beyond the preview. Failed expectations exit with status 1 and `ok: false`. Use `--json` for structured diagnostics.

| Target | Type | Failure |
| --- | --- | --- |
| Table | `nonempty` | A table with no rows reports `total: 0` and one failed table check. |
| Column | `not_null` | A null value. |
| Column | `not_blank` | Null, empty, or whitespace-only text. |
| Column | `unique` | Every row with a repeated non-null value, including the first occurrence. |
| Numeric column | `range` | A non-finite number or one outside the inclusive bounds. Nulls are skipped. Include `not_null` when a value is required. |

For example, `{"type":"range","min":"0","max":"99.99"}` allows values from 0 through 99.99. Supply at least one decimal bound as text with up to 18 whole digits and 9 decimal places. Use a leading minus sign for negative bounds. If a bound has more decimal places than a fixed-point or integer column can store, the generated query rounds it inward to the closest representable limit. For example, an integer minimum of `1.5` becomes `2`.

`quality --show-sql` includes the count query in `sql` and the failed-row query in `exceptionsSql` for column rules. The command returns no individual records. For tables wider than the editor’s 150-column preview, the failed-row query selects just the checked column. Only if authorized, pass an `exceptionsSql` value to `query --sql` to inspect the failures.

`validate`, `build`, and `export` require all expectations and all SQL checks to pass, even when exporting one table. No command silently drops failing records. Use the built-in rules below for common business checks. Use a SQL check for other logic or a fixed baseline answer.

### Four rules for a sales project

Use `{"type":"unique","blockRefresh":true}` to require uniqueness on browser file and folder refreshes. This opt-in rule requires project version 36 and applies independently of `blockExport`. Browser refresh checks stage up to 256 MiB of standalone files in total. CLI quality, validation, build and Parquet export continue to require passing checks regardless of these browser options.

Each example is one object inside a column annotation's `expectations` array. Run `quality DIR --show-sql` to inspect how it works. [See the complete High Street manifest](../cli/examples/high-street/datavibes.json).

| Target column | Expectation |
| --- | --- |
| `gold.receipts.refund_type` | `{"type":"accepted_values","values":["Full","Partial","No accepted refund"]}` |
| `silver.accepted_refunds.receipt` | `{"type":"relationship","source":"silver.sales","sourceColumn":"receipt"}` |
| `gold.receipts.net_usd` | `{"type":"balance","totalColumn":"gross_usd","subtract":"refunded_usd"}` |
| `gold.receipts.refunded_usd` | `{"type":"reconcile","key":"receipt","source":"silver.accepted_refunds","sourceKey":"receipt","measure":"usd"}` |

- Accepted values compare the DuckDB text representation exactly, including case and spaces. Supply 1–100 distinct nonblank strings of up to 100 characters. Relationship requires at least one matching reference. Both ignore nulls. Use `not_null` as well when required.
- Balance requires the target to equal the row's total minus the specified column. A null amount fails.
- Reconcile compares each target with the sum of matching detail rows. Missing groups count as zero. A null target or local key fails, as does a null amount among matched details. Enforce uniqueness of the summary key and a relationship from detail to summary separately when required.
- Match keys of the same DuckDB type. Use compatible numeric columns for amounts. Floating comparisons are exact. Prefer DECIMAL for money. The project must contain both sides of a relationship when opened.

For variations, try `init DIR --example high-street` and `eval DIR`. Only the explicit evaluation command runs the cases in `evals.json`.

## Author a project

Run `init` without an example. Put a CSV, TSV, JSON Lines or Parquet file for each input table under `data/`. Edit `datavibes.json` in the new directory. Start with just the inputs and run `catalog` to discover types. Add SQL files in any order and test each query as you go. No import server or database initialization is needed.

For tab-delimited data, map `{"name":"orders","file":"data/orders.tsv"}` or use a `.tab` file. Both extensions select TSV regardless of case. Use a header and literal tabs between fields. Double-quote fields that contain tabs. An ID such as `001` stays text. Browser projects built with these inputs need version 46 support. Reconnect each TSV table using either extension.

For [JSON Lines](../README.md#import-json-lines), add an input such as `{"name":"receipts","file":"data/receipts.ndjson"}`. Both `.ndjson` and `.jsonl` map to the same format. Use one UTF-8 object per line. Columns load as text, including nested JSON. Check `catalog` before converting a value or extracting a nested field. The browser and CLI share limits and the same reader. The CLI manifest version stays unchanged. Browser projects with these inputs require version 35 support.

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
  "annotations": [
    {"table": "gold.ride_log", "description": "One row per accepted ride.", "tags": ["cycling"]},
    {"table": "gold.ride_log", "column": "ride_id", "expectations": [{"type": "not_blank"}, {"type": "unique"}]}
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

- **Inputs** are required. Use up to 1,024 unique qualified names. A bare input name such as `orders` means `bronze.orders`. To use another schema, write `{"name":"sales.orders","file":"data/orders.csv"}` in `inputs` and include `sales` in `schemas`. A table and a view cannot occupy the same name in a schema. Each part starts with a lowercase ASCII letter or underscore and uses up to 63 lowercase letters, digits, and underscores. CSV and TSV fields start as text. Parquet preserves types. Use one file per alias. To combine exports, declare several aliases and write an explicit union or join in Silver.
- **Files** use paths relative to DIR with forward slashes. Use ordinary files, never links, URL or parent paths. SQL and JSON use UTF-8. Keep the directory stable during a run.
- **Schemas** are optional. Add `"schemas": ["bronze", "silver", "gold", "sales"]` to the version 1 manifest to use `sales` for tables and views. Include the three original schemas and use distinct input-style names, up to 64 schemas total. System and session names are reserved. An explicit list needs browser project version 23 or later. A file table outside Bronze needs version 24. Use `schema.name` for dashboard sources, including file tables and saved views. A dashboard using a file table or a view outside gold needs browser project version 26. Keep bare Bronze input names for Python, native Jobs and training exercises. Training exercises require the original manifest without a schema list.
- **Views** are optional. List up to 1,024 qualified names. Each file is one SELECT or WITH query, up to 16,000 characters. Omit CREATE VIEW. Use any declared schema, or Silver and Gold without a schema list. Reference any declared input or view by its two-part name. The worker resolves dependencies before creating views. A Silver view can read a Gold view. A cycle fails validation. The worker blocks external readers and unsupported statements.
- **Annotations** are optional. Use one entry per table or column, up to 1,024 entries and 64 expectations per project. Each target accepts a description of up to 2,000 characters, up to 12 case-insensitively unique tags of up to 60 characters, and one expectation of each applicable type.
- **Checks** are optional. Each of up to 64 named queries must return exactly one Boolean cell. Only true passes. Test complete results with aggregates such as `SELECT count(*) = 5 AND sum(miles) = 91 FROM gold.ride_log`. For an exception table, assert the expected count even when it should be zero. A normal build omits these checks. Use `run` to include them in the workspace and **Jobs → Run now** to rerun them.
- **Dashboards** are optional. The first dashboard opens by default. Without one, the SQL editor opens on the last view or input. Each dashboard needs a name, default source, and at least one widget. Use up to 12 dashboards, 16 widgets each, and four dropdowns per dashboard.

### Widget fields

| Field | Values and defaults |
| --- | --- |
| `title`, `kind` | Required title and one of `counter`, `line`, `bar`, `table`, `pivot`, `scatter`, `text`. |
| `page` | Optional zero-based page index when the dashboard declares `pages`. Defaults to 0. |
| `source` | Catalog relation such as `sales.orders` or dashboard dataset such as `dataset:daily`. Defaults to the dashboard's catalog source. |
| `op`, `measure` | Choose `count` for rows, `distinct` with a column, or `sum`, `avg`, `min`, `max` with a numeric column. For a named measure use `calculated` and its name. Omit both for tables and text. Scatter uses a numeric Y `measure` without an `op`. |
| `group`, `split` | Group bars and lines by `group`. Pivot rows use `group` and columns use a different field named by `split`. Scatter requires a numeric X `group` distinct from Y. Tables may use `group` for sorting. |
| `secondMeasure`, `format` | Bars and lines can compare two numeric measures on one scale with `sum`, `avg`, `min` or `max`. Use `usd`, `eur`, `gbp` or `percent` for displayed values (scatter Y only). A ratio of 1 displays as 100%. |
| `text` | Required for a text widget. Up to 2,000 plain characters, independent of data and filters. |
| `sort`, `limit` | Use `value`, `label`, or `recent`. Set 1–100 displayed items. Defaults are 10 bars by value, 30 line points by recency, and 25 table rows. |
| `width`, `color` | Choose `third`, `half`, or `full` and `blue`, `teal`, `purple`, `orange`, or `rose`. |

Pivot tables and scatter plots default to 100 pairs sorted by row or X. Use `label` for ascending or `recent` for descending. Pivots display up to 20 columns.

A filter is a column name or an object with `column`, optional `source` and either `page` or `targets` for a narrower scope. By default it affects all data widgets on its source across all pages. The `count` operation counts source rows. If each row already represents a group, use `sum` on the precomputed count.

### Private dashboard datasets

How many of the week's 91 miles came from rides of at least 15 miles? In the [rides starter](#a-complete-project-in-two-commands), replace the first object in `dashboards` with this one. Both counters follow the same day filter. Only the second uses the distance threshold.

```json
{
  "name": "Long rides",
  "source": "gold.ride_log",
  "datasets": [{
    "name": "daily",
    "sql": "SELECT ride_day AS day_label, sum(miles) AS miles FROM gold.ride_log WHERE miles >= :minimum GROUP BY ride_day",
    "parameters": [{"name":"minimum","type":"number","initial":"15"}]
  }],
  "filters": [{"column":"ride_day","mappings":[{"source":"dataset:daily","column":"day_label"}]}],
  "widgets": [
    {"title":"All miles","kind":"counter","op":"sum","measure":"miles"},
    {"title":"Long ride miles","kind":"counter","op":"sum","measure":"miles","source":"dataset:daily"}
  ]
}
```

1. Run `validate DIR --json`, then `build DIR --out long-rides.datavibes.json --json`. Open the project, reconnect `data/rides.csv` and check the totals of 91 and 55 miles.
2. In **Edit → Data**, set `minimum` to 30, then choose **Run preview → Apply changes**. With all days selected the second counter becomes 30. Canvas overrides are temporary.
3. To reproduce the change in a later build, edit `initial` to `"30"` in `datavibes.json`. Copy any reviewed SQL changes to `sql` as well. Build to a fresh filename. Saving in the browser leaves the CLI directory untouched.

Declare up to eight datasets per dashboard. Give each a unique lowercase identifier of up to 63 characters. Use `dataset:daily` in widget, filter or mapping sources. A dotted `dataset.daily` always means the real catalog relation in a schema named `dataset`. The dashboard's own source must be a catalog relation.

Provide one inline `SELECT` or `WITH` query per dataset, up to 12,000 characters. Reference qualified project tables and views. The CLI derives columns and dependencies, and checks every projected value during validation and build, even for unused datasets. Leave `file`, `columns`, `depends` and results out of the declaration.

Omit `parameters` for plain SQL. Otherwise supply one default per named marker, up to 32 names. Use strings for `text`, `number` and `date` (YYYY-MM-DD). For `BETWEEN :period.min AND :period.max`, use `{"name":"period","type":"dateRange","initial":{"min":"2026-03-01","max":"2026-03-31"}}`. Defaults apply before grouping. Keep SQL and defaults private. They are saved in plain text. The CLI manifest remains version 1. Parameterized datasets require browser project version 32.

### Dashboard calculations

To compare miles by ride length in the original rides starter, replace one dashboard in the manifest with this object. Short rides total 36 miles and long rides total 55. After building, use **Edit → Data → Calculations** to adjust the threshold.

```json
{
  "name":"Distance by length",
  "source":"gold.ride_log",
  "calculations":[
    {"source":"gold.ride_log","kind":"dimension","name":"length_group","column":"miles","threshold":"15","below":"Short","otherwise":"Long"}
  ],
  "widgets":[
    {"title":"Miles by ride length","kind":"bar","group":"length_group","op":"sum","measure":"miles"}
  ]
}
```

A measure can divide or subtract sums. For a source with numeric `tips` and `fare`, the [visual exercise](https://datavibes.apf.fyi/guide/#dashboard-calculations) uses this definition.

```json
{"source":"gold.trips","kind":"measure","name":"tip_rate","op":"ratio","left":{"column":"tips"},"right":{"column":"fare"}}
```

Use `"op":"calculated","measure":"tip_rate","format":"percent"` on a counter, bar, line or pivot from the same source. Omit the format for an unscaled value. Combine measures by using `{"measure":"tip_rate"}` as an operand. Choose `ratio` or `difference`. Every sum in a calculation uses rows with all its required inputs present. A missing total or division by zero yields NULL. Missing dimension inputs stay NULL.

Use up to 16 named definitions per dashboard. Use the same lowercase naming rules as datasets. Each definition belongs to one source, including private sources such as `dataset:daily`. Avoid cycles and column name collisions. A dashboard using calculations requires browser project version 33. The CLI manifest stays at version 1.

### Dashboard pages and scoped filters

In a version 1 manifest, the following dashboard opens on Overview with the total for rides under 15 miles. Select another distance and choose **Apply** to update the total. The comparison chart and the detail table keep their full results.

```json
{
  "name": "Ride report",
  "source": "gold.ride_log",
  "applyMode": "manual",
  "pages": ["Overview", "Details"],
  "page": 0,
  "filters": [{"column": "distance_band", "targets": [0], "initial": "Under 15 mi"}],
  "widgets": [
    {"title": "Selected miles", "kind": "counter", "op": "sum", "measure": "miles"},
    {"title": "All distances", "kind": "bar", "op": "count", "group": "distance_band"},
    {"title": "All rides", "kind": "table", "page": 1}
  ]
}
```

Set `"fixedFilter": {"column":"borough","value":"Manhattan"}` on a data widget to restrict its rows before aggregation. Use an exact string, JSON null for missing values, up to 32 distinct values in a list or a calendar interval like `{"from":"2026-03-02","to":"2026-03-04"}` on a date or timestamp. The widget must also satisfy all shared controls that target it. Exclude a reference widget from their `targets` to keep its number constant. The full project stores the restriction in plain text and requires version 31 or later.

Omit `applyMode` for immediate filtering. Set it to `"manual"` on a dashboard to stage changes together in the browser. Use **Reset to defaults** to restore the authored choices or **Clear all** to remove interactive restrictions. **Apply** updates the widgets and **Cancel** discards pending changes. The CLI checks the defaults when it validates or builds a project. Only the design and its explicit defaults are saved. Any dashboard with manual filtering requires project version 20.

Use up to eight unique page names of at most 60 characters. The dashboard’s `page` selects its opening tab. Widget and dashboard page numbers start at zero. Each `targets` list must contain one or more distinct zero-based indexes into the entire `widgets` array. Include at least one data widget for each linked source and no other sources. Update these indexes when editing the manifest by hand. The browser remaps them when you rearrange widgets. Page names and explicit widget lists require at least version 13. For a filter that follows page membership use `{"column":"distance_band","page":0}` instead of a widget list. It applies to compatible widgets on the first page, including new widgets, and requires version 44. A filter cannot have both `page` and `targets`. The author reviews and saves HTML export settings separately in the browser.

### Linked controls and charts

For two saved views, link equivalent fields with `mappings`. Choose one field per source. An optional `initial` value is saved in plain text. Use a single exact string or null by default, 1–32 unique strings or nulls for `multi`, or inclusive calendar dates for `range` on DATE or TIMESTAMP fields. For a single value, omit `initial` to start with all rows, use `null` for missing values, or use `"NULL"` for the literal text. These settings and richer charts require at least project version 19. The manifest stays at version 1.

```json
{
  "name": "Borough trips", "source": "gold.trips",
  "filters": [
    {"column":"borough","mode":"multi","initial":["Queens","Brooklyn"],
     "mappings":[{"source":"gold.totals","column":"district"}]},
    {"column":"pickup_date","mode":"range","initial":{"from":"2026-03-01","to":"2026-03-07"}}
  ],
  "widgets": [
    {"title":"Daily fares and tips","kind":"line","op":"sum","group":"pickup_date","measure":"fare","secondMeasure":"tips","format":"usd"},
    {"title":"Trips by day","kind":"pivot","op":"sum","measure":"trips","group":"borough","split":"pickup_date"},
    {"title":"All dates","kind":"counter","source":"gold.totals","op":"sum","measure":"trips"}
  ]
}
```

Text, pivot, scatter, formatted values and two-series charts stay in the workspace. Use an unformatted counter or single-series bar or line for standalone HTML sharing.

## Troubleshooting imports

If a CSV stops loading after an append, check the header, separator, quoting, number of columns, and line endings. A file mixing Unix LF and Windows CRLF can fail detection. Save a separate copy with consistent line endings and point the manifest to it. If a view fails to bind, test the query against a copy of the manifest with just its inputs and upstream views.

## Reproduce a result

Keep the manifest, SQL, exact input versions, and the datavibes revision. Use fixed dates and explicit ordering where order matters. Checks run separately from previews and exports, so volatile expressions may produce different answers. To try a new month, replace the inputs in a copy of the directory and build again. The CLI binds the current files each time. Opening the old browser project against new files also checks their schemas.

The CLI manifest and browser project are different documents. Annotations require at least version 6, version 7 for any of the four extended rules, and version 41 for declared keys. They include schemas, saved SQL, dashboard layouts, and catalog annotations. Ordinary builds exclude file paths, CLI SQL checks, evaluation cases, quality results, inferred lineage, and source records. The explicit `run` command includes the checks and bounded history. Review the SQL and names for private details before sharing any full project. To carry edited metadata back from the browser, review and copy the relevant `annotations` entries into the manifest. Run `validate` against the corresponding SQL and inputs. Keep both JSON files and SQL private when they contain sensitive names or literals.

For [dbt tests and Python models](PLATFORM.md#can-i-use-dbt-or-python), use the explicit import and task commands. A local SQL check can reuse a compatible failing-row query after adapting its table references.

Neither document is a historical copy of the data. The project size limit is 2 MB. The engine runs on one thread with a 256 MB managed memory setting, no disk spill, and a 60-second timeout per worker request. Previews show up to 200 rows and 150 columns. Use Parquet for full results.

For exercises, keep a second dataset outside the learner's workspace. A check that the learner can edit is useful feedback. For [independent grading](TRAINING.md), keep a private reference solution and use `grade` with the same instructor project for every submission. See [what transfers to a larger platform](PLATFORM.md).
