# An order register from Python to dbt to Jobs

A shop wants totals per order. Six item lines represent four receipts. Pricing only one line per order understates revenue. Adding prices without multiplying by quantity does too.

For independent stages, the [standalone starters](LAUNCHER.md#run-one-native-stage) use the same order lines and reconcile the same four receipts.

In this exercise a reviewed Python script creates a typed Bronze table. A local dbt build calculates order totals and checks them against four register receipts. Import the compiled SQL into datavibes, verify the same rule in the browser's SQL engine, then open the editable project and its task history.

**Prefer using Jobs?** Follow the [launcher setup](LAUNCHER.md) to run all three stages in a dedicated window with the same example. The manual steps below show how each stage works separately.

## Set up once

Follow the [CLI setup](CLI.md#setup). Use a trusted Python environment **outside** the new project with DuckDB and [dbt-duckdb](https://github.com/duckdb/dbt-duckdb) installed. This example uses the adapter's in-memory database. No warehouse account, server or connection string is required.

If needed, create a virtual environment with Python 3.12 and activate it. In that environment, install the dependencies with `python -m pip install dbt-core==1.12.0 dbt-duckdb==1.12.0 duckdb==1.5.6`. Installation needs package registry access. The exercise itself uses local files. Keep this environment active for every step.

## Create and check the data

Start from the datavibes checkout. Use a fresh directory.

```sh
node cli/datavibes.cjs init .work/order-lab --example jobs
```

Review `prepare.py`, the SQL under `models/` and `tests/`, and the dbt configuration in the new directory. [Python](PYTHON.md) and dbt run with your operating system permissions. Supply `--trust` only for code you reviewed.

```sh
node cli/datavibes.cjs python .work/order-lab --file prepare.py --table bronze.orders --format parquet --trust --json
```

This writes six rows to `data/python/orders.parquet` and registers `bronze.orders` as the first input. If your interpreter is outside PATH, append `--python` with its absolute filename.

Run dbt from inside the example directory so its relative file references resolve correctly. In PowerShell, use `Set-Location .work/order-lab`, then `dbt build --profiles-dir .`, then `Set-Location ../..`. In a POSIX shell, use a subshell to return to the checkout automatically.

```sh
(cd .work/order-lab && dbt build --profiles-dir .)
```

Expect one successful model and one passing test. From the datavibes checkout, import the compiled dbt artifacts, run the SQL tasks, and inspect recent runs.

```sh
node cli/datavibes.cjs dbt .work/order-lab --target target --file dbt.json --json
node cli/datavibes.cjs run .work/order-lab --json
node cli/datavibes.cjs runs .work/order-lab --json
```

The [dbt mapping](DBT.md) binds the compiled Parquet read to the existing Bronze table and publishes `gold.order_totals`. The test becomes `gold.order_totals_match_exceptions` plus a check that expects no failure rows. The Python task, dbt import and SQL run each leave a record. Running the local SQL again uses the existing Parquet input.

## Inspect and investigate

Choose **Project → Open project**. Select `.work/order-lab/order-lab.datavibes.json`, review the SQL, and reconnect `.work/order-lab/data/python/orders.parquet`. Open **Jobs** to inspect the run history. In **Catalog**, inspect the definition and column lineage for `gold.order_totals`. Try this in the SQL editor.

```sql
SELECT order_id, units, order_total
FROM gold.order_totals
ORDER BY order_id
```

| Order | Units | Total in USD |
| --- | ---: | ---: |
| 001 | 5 | 18.00 |
| 002 | 2 | 5.50 |
| 003 | 2 | 30.00 |
| 004 | 2 | 24.50 |

There are 11 units and $78.00 in revenue. The exceptions view should be empty.

## Practice a SQL repair

1. In Jobs, select the imported Gold model and choose **Edit task**. Change `sum(quantity * unit_price)` to `sum(unit_price)`. Choose **Save task → Run now**.
2. Select **Graph** or **List** and inspect the failed check. Choose **View exceptions**. Orders 001, 002 and 004 disagree. Order 003 still matches because both lines sold one unit each.
3. Return to Jobs and select `gold.order_totals`. Choose **Edit task**, restore the multiplication and **Check dependencies**. The input should be `bronze.orders`. Save the task. This leaves your original dbt files unchanged.
4. Choose **Repair run**. Verify the three tasks to rerun and the one successful Bronze validation to reuse. Confirm and use **Compare runs** to see the failed check pass.
5. Choose **Run now** to scan every table and run the check again. Verify the four orders, 11 units and $78.00 with the query above. Try **Stop run** on a longer job. A stopped run cannot supply a repair baseline.

Refreshing or reconnecting inputs, changing the dependency graph or reopening a project requires a full SQL run. See [when validation can be reused](LOCAL-JOBS.md#repair-a-failed-sql-run).
