# Write a reusable evaluation

Start with a question about a change. If a payment appears twice, should revenue go up? If two different payments have the same amount, should they both count? The difference is the payment ID. One small test for each situation can catch a mistake a grand total misses.

datavibes runs these tests locally. You can use the same files to check your own SQL, give feedback to a student, or compare work from different agents. No model or API key is required. See the [visual walkthrough](https://datavibes.apf.fyi/guide/#evals) and [CLI setup](CLI.md).

## Run a complete example

From the repository root after a build, use a new project directory.

```sh
node cli/datavibes.cjs init .work/shops --example high-street
node cli/datavibes.cjs eval .work/shops
node cli/datavibes.cjs build .work/shops
```

Expect **28 quality expectations, 3 SQL checks, and 6 passing cases**. The sample creates real files you can edit. [Read all six cases](../cli/examples/high-street/evals.json). Open `shops.datavibes.json` in datavibes to inspect the solution. Reconnect sales and refunds to the two matching CSVs in `data/`.

| Try this change | Expected behavior |
| --- | --- |
| Read the same data again | The full receipt, exception, and store totals tables match. |
| Reverse sales rows | Receipts and store totals match. Source row numbers can change. |
| Repeat receipt 0002 | The review queue grows by one. Neither sales nor totals change. |
| Give the same purchase a new receipt ID | Market gains $89.99, bringing it to $579.99. |
| Clear the amount on receipt 0002 | One sale moves to the review queue and net sales fall by $89.99. |
| Add another partial refund | Accepted refunds rise $3.25 and net sales fall $3.25. |

**Try breaking it.** In the new exercise's `gold/store_totals.sql`, replace `sum(net_usd)` with `sum(DISTINCT net_usd)`. Run the command below. The original data passes. A second purchase at the same price adds $0.00 where $89.99 was expected. Restore the original SQL and rerun the suite.

```sh
node cli/datavibes.cjs eval .work/shops --case "New receipt at the same price"
```

## NYC taxi joins

[Set up NYC after dark](CLI.md#nyc-after-dark) with both public CSVs. Run `node cli/datavibes.cjs eval .work/nyc --json` to check the original extract and [three variations](../cli/examples/nyc-taxi/evals.json).

| Change | Expected behavior |
| --- | --- |
| Repeat zone 75 | The distinct zone labels and every hourly total stay the same. |
| Reverse the zone file | The hourly results and the join audit stay the same. |
| Repeat the first trip | The pickup table gains one row and the sum of hourly trip counts increases by one. |

Zone 75 matched 8,064 pickups in the reference extract. If it no longer selects exactly one zone record, investigate the lookup before choosing another key with pickups. The trip projection has no unique ride key, so repeating any trip must add a ride. The January reference check applies only to the original files.

## Start with your own dataset

1. Use a [CLI project](CLI.md#commands) with a `datavibes.json` manifest. Start with an approved sample. Inspect `catalog` for exact input names and fields.
2. Pick the table you care about. Run the first command below with your directory and table names. This writes a new `evals.json` next to the manifest. Omit `--input` to start with replay only. Include it when the result should survive reversed input order.
3. Run the second command, then add one case at a time. Keep a case only when you know what its result should mean. A time series that relies on input order may need an explicit sort.

```sh
node cli/datavibes.cjs eval .work/my-project --init --table gold.summary --input bronze.events
node cli/datavibes.cjs eval .work/my-project
```

Without `--table`, the starter chooses the first dashboard's source or the last declared view or input. It never overwrites an existing suite. Use `--file tests/monthly.json` to run another project-relative file.

### Copy this pattern

This complete suite works in High Street. Save it in that directory as `my-tests.json`. Use `eval .work/shops --file my-tests.json` to run it. Replace the table, ID, and measure names to use the pattern for workouts, payments, or orders.

```json
{
  "version": 1,
  "cases": [
    {
      "name": "A repeated receipt counts once",
      "input": "bronze.sales",
      "change": "duplicate",
      "match": {"receipt": "0002"},
      "expect": [{"unchanged": "gold.receipts"}]
    },
    {
      "name": "Two customers can spend the same amount",
      "input": "bronze.sales",
      "change": "copy",
      "match": {"receipt": "0002"},
      "set": {"receipt": "0021"},
      "expect": [
        {"table": "gold.receipts", "rowsDelta": 1},
        {"table": "gold.store_totals", "sum": "net_usd", "delta": "89.99"}
      ]
    }
  ]
}
```

### Choose a change

| `change` | What to include | Behavior |
| --- | --- | --- |
| `replay` | Just `name` and `expect` | Requery the original inputs in the same session. |
| `reverse` | `input` | Reverse the scan order of a Bronze input with at least two rows. |
| `duplicate` | `input` and a selector | Append an exact copy of one record. |
| `copy` | `input`, selector, and `set` | Append a copy with one or more fields changed. |
| `update` | `input`, selector, and `set` | Change fields on an existing row in memory. |

A selector is either `"match":{"receipt":"0002"}` or `"row":2`. Match compares each named column as exact DuckDB text, or use JSON `null` for a missing value. Supply multiple fields to match a composite key. Zero or multiple matches are errors. Row numbers start at one in the input scan, excluding the header. Prefer a stable key when files can change order.

Use text for replacement values, including IDs and numbers. Use `"set":{"amount":null}` for a missing amount. CSV fields are text. For Parquet, values must fit their column types. Use ordinary decimal notation for integers and fixed-point amounts. A copy or update that changes no values is an error. No input is modified on disk.

### Choose what must hold

Combine any of these objects in the case's `expect` list. Each must pass.

| Pattern | Meaning |
| --- | --- |
| `{"unchanged":"gold.receipts"}` | Compare all rows in both directions, ignoring order and retaining duplicate counts. Reports rows removed and added. |
| `{"table":"gold.receipts","rowsDelta":-1}` | The full row count falls by one. Use zero for the same number of records. |
| `{"table":"gold.receipts","sum":"net_usd","delta":"-3.25"}` | The new sum minus the original sum must equal the exact decimal string. Nulls are skipped. An empty or all-null sum counts as zero. |
| `{"file":"checks/market.sql"}` | Run one approved SELECT against the varied data. Exactly one Boolean true must come back. See the [Market check](../cli/examples/high-street/checks/market.sql). |

Sum changes support DECIMAL, signed integers through HUGEINT, and unsigned integers through UBIGINT. Cast floating measures in a saved view when exact rounding matters. Totals alone can hide mistakes. Pair a sum with a check per group or a [reconciliation rule](CLI.md#run-data-quality-expectations).

## What runs and what gets saved

- **Baseline** runs the regular validation on the original project, including full view scans, widget queries, catalog expectations, SQL checks, and serialization. Failed rules or checks skip variations. A broken setup can stop the command before it produces case results.
- **Each case** starts from the original data. The worker captures the requested comparison results, stages the change in memory, scans saved views, runs the selected comparisons and case SQL, and reapplies all catalog expectations. The change is rolled back, including after a failure. Fixed baseline SQL checks stay on the original data unless explicitly listed in a case.
- **Reports** show outcomes and aggregate differences. Keep reports private. Names, aggregates, and input overrides can disclose information. A case never writes changed rows or a new project. Normal builds and exports enforce baseline checks only. Run `eval` explicitly before publishing.
- **Scope** covers SQL outputs. A replay re-reads views in one local session. It does not exercise a folder picker, a new deployment, or the dashboard rendering. Browser downloads have their own editable catalog rules. To rerun an edited browser solution from the CLI, apply the same SQL and annotation changes to the source project.
- **Limits** per suite are 256,000 bytes and 32 uniquely named cases. Use 1–16 checks per case, at most 64 fields each for `match` and `set`, and text values up to 4,000 characters. Each case has the worker's 60-second request timeout and 256 MB managed memory setting. Use smaller samples or fewer unchanged tables if needed. An unavailable worker can require a rerun.

## Give this to your agent

> Use the datavibes CLI and only the approved project directory. Read the catalog and current checks. State the unit of each output row, which fields identify an event, and which totals should change. Create an evals.json if missing. Write one case for a repeated record and another for a distinct record with the same measure, if these assumptions fit. Test a missing value. Run the suite with --json. Report failures and assumptions. Preserve my input files, answer keys, and existing cases. Build an editable project after validation and evaluation succeed.

Use `eval DIR --list --json` for case names and `eval DIR --case "Exact name" --json` for one case. Exit 0 and `ok: true` require all selected cases to pass. Failures, errors, and skipped cases are separate outcomes. Inspect `baseline`, `summary`, and each case's `status`, `results`, and `failedQuality`. A command-level error may only have `ok` and `error`.

To [assign and grade a solution](TRAINING.md), use `exercise` and `pack` on your private reference project. Give the learner only the resulting handout. Run `grade` against their returned views and the original instructor inputs. Keep the reference project and grader outside their accessible environment. `eval` remains useful for local feedback on checks the author can edit.
