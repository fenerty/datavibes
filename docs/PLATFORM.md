# What a datavibes exercise can teach

Suppose a store sends sales and refunds each month. Two identical sales overlap. A receipt has two partial refunds. An analyst needs net sales by store. A trainee or agent can solve the business problem locally and a reviewer can inspect the result in datavibes. Moving the solution into a shared production system raises additional questions.

## Who can see which data?

The datavibes catalog tree lists actual DuckDB relations. It shows descriptions, tags, expectations, and the sources of column values through saved views. The layers are local schemas. A table called `gold.receipts` is meaningful only inside this session and the project that recreates it.

In Databricks, **Catalog Explorer** is the user interface. [Unity Catalog](https://docs.databricks.com/aws/en/data-governance/unity-catalog/) applies governance across interfaces. A shared catalog can hold `retail.gold.receipts` with owners, grants, storage locations, and access rules that apply when someone queries it. It also supports audit records and [lineage down to individual columns for supported workloads](https://docs.databricks.com/aws/en/data-governance/unity-catalog/data-lineage).

A datavibes learner can trace a refund total back to a view. Testing whether a junior analyst can see only their store, whether a service account can write a table, or who queried a particular field last week requires an environment with identities and enforced permissions. Hiding a column in a dashboard does not restrict access to the file.

### When would a permissions exercise help?

For one person inspecting their own exports, the catalog can answer what a column means, how it was calculated, and which records need review. Adding roles would create extra setup for the same person who controls all of the files.

An instructor might instead ask a learner to prepare three different outputs from the same synthetic retail project.

| Intended reader | Appropriate output | Mistake a reviewer could catch |
| --- | --- | --- |
| Store manager | Their store's net sales by month | A filter that includes the other stores |
| Finance analyst | Gross sales, refunds, and net sales for all stores | Counting a sale twice when two refunds match |
| Public reader | Approved aggregate totals | A receipt ID in a chart label or a drill-down |

This exercise can use saved views and separate checks against the published output. A learner with the original files can still inspect every row. A role simulator would be useful only for a lesson on policy behavior, such as predicting an allow or deny decision. Actual enforcement and auditing need an independent security boundary.

## Which version of a sale is correct?

datavibes can read Parquet, compare versions of records, label conflicts, and recompute results from replacement files. A saved project records the SQL and expected schemas. If someone corrects the January sales file in February, reproducing January's original report requires the original input version.

[Delta Lake](https://docs.databricks.com/aws/en/delta/) adds a transaction log to data files. It records which files belong to each committed table version. Writers can [merge changes](https://docs.databricks.com/aws/en/delta/merge) into a table while readers see consistent snapshots. [Querying an older version](https://docs.databricks.com/aws/en/tables/history) depends on retaining the necessary log and data files.

Teaching a rule for late refunds works well locally. Testing two writers correcting the same receipt, incremental change processing, or recovery of an earlier table version calls for the real storage protocol. A standalone Parquet export has no corresponding history.

## Will the same job behave the same way?

DuckDB-Wasm executes the local SQL in a single worker. You can test join cardinality, handling of missing IDs, decimal arithmetic, window functions, grouping, and whether a refresh counts a transaction twice.

[Spark](https://docs.databricks.com/aws/en/spark/) also has its own DataFrame APIs, SQL behavior, optimizer, and distributed execution model. An exercise using PySpark, a streaming checkpoint, or a skewed join across partitions depends on that runtime. Even small tables can expose differences in casts and errors under different [SQL settings](https://docs.databricks.com/aws/en/sql/language-manual/sql-ref-ansi-compliance). Verify translated SQL, types, and execution plans on the target engine before making compatibility or performance claims.

## Can I use dbt or Python?

Yes. For exploration, the [local notebook window](PYTHON-NOTEBOOKS.md) runs reviewed Python cells with state between runs. Choose a SQL result to send and publish a table back. A downloaded Parquet file can become Bronze. There is no managed runtime, remote compute, shared cluster, package installer or automatic Python execution on refresh.

For repeatable jobs, try the [four-order lab](JOBS-EXAMPLE.md) with [dbt and the DuckDB adapter](https://github.com/duckdb/dbt-duckdb). An agent can invoke [one reviewed Python script](PYTHON.md), import [compiled dbt SQL and compatible tests](DBT.md), run the job and publish an editable workspace. In **Jobs**, follow task dependencies, select a failing assertion, inspect current SQL and try a change. Each CLI job updates a local history file. There is no hosted orchestrator.

Python runs in your own interpreter. It can access files, credentials and the network with your privileges. The optional [Jobs window](LAUNCHER.md) runs reviewed Python scripts, a native dbt build or both in temporary working directories. Jinja and project hooks run with that same trust. You install packages separately. A materialized output starts a new column lineage boundary. Job records can show the declared inputs to a Python task but cannot determine what arbitrary Python did with each column. The browser runs local SQL only.

A [dbt data test](https://docs.getdbt.com/docs/build/data-tests) typically returns failing records. For example, to find missing ride IDs in the editor, run `SELECT * FROM silver.rides WHERE ride_id IS NULL` against a table with that column. To make the same rule a [CLI check](CLI.md), return a single Boolean.

```sql
SELECT NOT EXISTS (
  SELECT 1 FROM silver.rides WHERE ride_id IS NULL
) AS ok
```

For an existing test, inspect the compiled **failure query**, map its table references to the local views, and check functions, types and null behavior. Confirm the result with both a passing input and a deliberately broken one. The wrapper applies to zero-failure rules. Keep custom thresholds, warnings, dbt unit tests, snapshots, hooks and incremental behavior in the original dbt build. A SQL replay only checks the translated assertion against the inputs you supply.

## A fair evaluation

Give every solver a clear definition of a sale and a refund. Hold out a second dataset where the sales leader changes after refunds, then compare full accepted and rejected rows, cent totals, and the dashboard's data source. Record the task, engine, agent configuration, and input versions. Repeat trials. Report the result as a test of local data engineering logic. Measure Spark execution, Delta concurrency, and catalog governance separately on the platforms that implement them.
