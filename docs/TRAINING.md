# Assign and grade a lakehouse

Give a learner the business question, data they may use, and the shape of a correct answer. Get one file back. Run their saved SQL on the public sample and on fresh inputs they have never seen. Two people can solve the problem in completely different ways and both receive full credit.

[Walk through the handoff with screenshots](https://datavibes.apf.fyi/guide/#training) · [CLI setup](CLI.md#setup) · [Write your own](#write-your-own)

## Choose a skill

| Assignment | Use with `exercise DIR --example` | What you can assess |
| --- | --- | --- |
| [High Street](#high-street--close-the-month) | `high-street` | Financial reconciliation, refund policy, exact amounts |
| [Parcel Run](#parcel-run--rebuild-the-dispatch-board) | `parcel-run` | Change data capture, late arrivals, state at a cutoff |
| [Daylight](#daylight--measure-electricity-use) | `daylight` | Time series, interval coverage, gaps in telemetry |

Each assignment scores four saved views on a public sample and two private datasets. Use the same key for all submissions to one assignment. Compare solutions on the same task. The exercises have different difficulty and a score on one is not calibrated against the others.

### High Street · Close the month

A customer buys something in March and returns it in April. Finance wants a monthly statement for each store, including months when the only activity was a return. Exports overlap, requests can be invalid, and several individually valid refunds can exceed a sale together.

| Deliverable | What one row means | Points |
| --- | --- | ---: |
| `silver.sales` | One purchase | 15 |
| `silver.accepted_refunds` | One refund that can post | 25 |
| `gold.review` | One rejected request and its first applicable reason | 25 |
| `gold.monthly_close` | One active store and month, with counts, gross, refunds, and net | 35 |

The earlier `init --example high-street` is a [solved practice lab](EVALS.md) with editable tests. Use **exercise** for this new assignment.

### Parcel Run · Rebuild the dispatch board

A parcel was delivered on time, but its scan arrived after the shift ended. What could the dispatcher have reported then? The learner works with three CSVs. The manifest lists promised shipments, the scan feed records revisions and withdrawals, and the shift file sets the cutoff.

| Deliverable | What one row means | Points |
| --- | --- | ---: |
| `silver.scan_versions` | Latest revision known for one scan at the cutoff | 25 |
| `silver.active_scans` | One effective scan after withdrawals and time checks | 20 |
| `gold.dispatch` | One manifest shipment, including those without scans | 35 |
| `gold.depot_board` | One depot with counts by service outcome | 20 |

**Review question.** How would your result change if the scanner sent a correction tomorrow for an event that happened yesterday? Ask the learner to explain each timestamp and show how to reconcile the board to the manifest.

### Daylight · Measure electricity use

A meter did not move for an hour. Another meter went silent. Can the report distinguish zero consumption from an unknown amount? A schedule defines the expected UTC intervals. The second file contains cumulative watt-hour readings.

| Deliverable | What one row means | Points |
| --- | --- | ---: |
| `silver.readings` | One typed, distinct meter snapshot | 15 |
| `silver.intervals` | One scheduled interval with its measurement status | 35 |
| `gold.daily_usage` | One scheduled meter-day with observed usage and coverage | 25 |
| `gold.outages` | One continuous period without a reliable measurement | 25 |

**Review question.** If two households report the same measured energy, do they necessarily have the same usage? Ask the learner to check the duration actually measured, explain a reset, and follow a gap through midnight. An outage here means a gap in measurement. It does not establish a power failure.

## Run an assignment

### 1. Make a private key and a public handout

From a trusted, built checkout in the instructor environment, choose one example. For Parcel Run or Daylight, substitute `parcel-run` or `daylight` in the first line. Give each assignment its own key and handout paths.

```sh
node cli/datavibes.cjs exercise .work/key --example high-street
node cli/datavibes.cjs pack .work/key --out .work/handout
```

Use two fresh directories. The key holds the reference SQL, point values, public sample, and two additional synthetic datasets. Private data varies when you **create** a key. Keep that directory unchanged for every submission in a group. Repacking or grading reads the same inputs.

Open `handout/START-HERE.html`. Check the brief, public files, downloadable project, required fields, and points. The handout includes an offline workspace. Zip **only the contents of the handout folder**. Keep the instructor directory and repository outside the learner's environment. The repository contains the worked solutions. Use an independently authored, private exercise for a confidential assessment.

### 2. Collect one file

**For a person** — Extract the folder, open `START-HERE.html`, and choose **Open workspace**. Use **Project → Open project** to review `Starter.datavibes.json`. Map each Bronze table to its matching file in `data`, then **Open and run**. The starter has no saved views. Use **SQL editor → Run → Save as view** for each result and any helpers. Save dependencies first. Choose **Save → Saved views and schemas only → Download project**. A project with catalog annotations includes them in this option. Review the plain text for sensitive material before returning it.

**For an agent** — Grant access only to the handout and a place to write its answer. The agent can work from text files without a checkout. Use this prompt.

> Work only with the supplied handout. Read START-HERE.md, BRIEF.md, and assignment.json. Inspect the supplied inputs. Build all required views using the datavibes SQL rules. Validate your work against the sample if you have a local engine. Return one submission.json with the views in dependency order. Leave the original files unchanged. Do not search for solutions, request private data, or use the instructor's grader.

Here is the single-file format with one illustrative helper. Include all required views and any helpers, each with one DuckDB SELECT or WITH query. Use fully qualified table names. The learner handout keeps a stricter contract than ordinary projects. List prerequisites first. Silver may use Bronze and earlier Silver. Gold may also use earlier Gold.

```json
{
  "version": 1,
  "views": [
    {"name": "silver.example", "sql": "SELECT * FROM bronze.sales"}
  ]
}
```

An existing CLI user can add project-relative SQL files and `views` to the blank `datavibes.json`, then return a built browser project. The grader also accepts a dedicated CLI directory with `datavibes.json` and the declared SQL files. Prefer single-file handoffs. A manifest with paths alone is insufficient.

### 3. Grade the returned work

Review the submission and save a fixed copy as `.work/return.json`. Use a separate, disposable grading environment. Run one of these commands for a readable report or a single JSON object.

```sh
node cli/datavibes.cjs grade .work/key --submission .work/return.json
node cli/datavibes.cjs grade .work/key --submission .work/return.json --json
```

For example, a submission with a date cutoff passed all four sample outputs but missed a month on one private dataset.

```text
High Street · Close the month · 88.33/100

PASS   silver.sales · 15/15 · sample passed · private 2/2
PASS   silver.accepted_refunds · 25/25 · sample passed · private 2/2
PASS   gold.review · 25/25 · sample passed · private 2/2
REVIEW gold.monthly_close · 23.33/35 · sample passed · private 1/2
```

Ask the learner how they would test time boundaries and months with no purchases. They can fix their views and send another file without seeing private rows.

- Give each table the same weight on every dataset. Multiply its points by the proportion of datasets it passed, round that table to two decimal places, then sum. A table must match in full on a dataset to earn that share.
- Exit 0 and `ok: true` mean every table passed everywhere. Exit 1 with `tables` means a scored submission needs review. Inspect `score`, `possible`, `privateDatasets`, and each table's `sample`, `privatePassed`, and `earned`. An error without `tables` has **no score**. Check the submission format, key, or runtime before retrying.
- Sample statuses are `passed`, `missing_output`, `wrong_schema`, `wrong_rows`, and `submission_error`. A failure to load the submitted views can affect the whole dataset. A private result gives only a count of passes. The report leaves out row values, private dataset names, and reference SQL.
- The grader checks results. Assess clarity, reasoning, test coverage, and dashboard quality separately. For agent comparisons record the prompt, permitted tools, model, attempts, runner revision, and exact exercise version. Keep the same inputs across trials.

## Write your own

Start with a solved [CLI project](CLI.md#author-a-project) in a private folder. Use shareable sample files in its input mappings. Check the reference outputs by hand and run `validate`. For a complete small example, start with the rides project.

```sh
node cli/datavibes.cjs init .work/week --example rides
node cli/datavibes.cjs validate .work/week
node cli/datavibes.cjs exercise .work/week --init --table gold.ride_log
```

1. Edit `BRIEF.md` in the project. Describe the question, keys, treatment of missing and repeated records, time periods, rounding, and what a single output row represents. Include any edge-case rules that affect scoring. Use simple headings, lists, and tables.
2. Edit `exercise.json`. Choose 1–32 distinct Silver or Gold views. Assign positive whole points totaling 100. Without `--table`, the starter selects all Gold views, or the last Silver if there are no Gold views. Existing exercise files are preserved.
3. Supply 1–8 additional datasets. For each one map **every** Bronze alias to a project-relative file using the original format. You may reuse an unchanged lookup file. Vary at least one file per round. Keep columns, order, and types stable. In the rides example, copy the public CSV to the suggested private path, then change a distance and add a ride with a fresh ID. Check that the new rows actually change the expected result.
4. Review the reference on every input. Use deterministic queries and explicit public column aliases. Run `pack`, inspect its output, and grade the original solution as a sanity check. Then try a deliberately faulty solution. A sample-only constant or a duplicated join should lose points.

```sh
node cli/datavibes.cjs pack .work/week --out .work/ride-handout
node cli/datavibes.cjs grade .work/week --submission .work/week
```

A minimal `exercise.json` for a project with one Bronze input named `rides` looks like this.

```json
{
  "version": 1,
  "title": "Record my rides",
  "outputs": [{"table": "gold.ride_log", "points": 100}],
  "datasets": [{"name": "Another week", "inputs": {"rides": "private/rides.csv"}}]
}
```

**Authoring prompt for an agent with access to an approved synthetic reference project**

> Validate the solved project. Propose a clear deliverable and rubric. Use exercise --init to create the brief and exercise.json. Write a standalone brief that specifies behavior without disclosing SQL or expected rows. Create synthetic private inputs covering plausible mistakes. Pack a separate handout. Check its contents for disclosures. Grade the solved project and at least one plausible mistake. Show the score difference and explain what the tests still miss.

## What the grader trusts

- Only the instructor supplies input mappings, reference queries, and point weights. `pack` verifies exports on each dataset. It intentionally publishes the title, complete public sample files, brief, required names, types, and weights. Keep sample metadata safe. Use public output labels starting with a letter or underscore and containing letters, digits, spaces, or underscores. An unaliased SQL expression can disclose its own implementation.
- Only submitted view names, layers, and SQL are read for execution. Submitted data, checks, annotations, dashboards, file references in single-file submissions, and grader settings cannot supply the answer key. Up to 1,024 saved views, 16,000 characters per query, a 2 MB JSON file, and 2 MB of combined SQL. Use UTF-8, unlinked regular files, and forward slashes for relative paths.
- Each dataset runs in fresh offline sessions for reference SQL, candidate SQL, and comparison. Comparison checks the full results in both directions, including rows past the 200-row preview. Duplicate counts and nulls matter. Row order and column order do not. Match column names and case exactly. Integer widths may differ. Decimal scales may differ if the values match exactly. Other supported types are VARCHAR, BOOLEAN, DATE, TIME, TIMESTAMP, FLOAT, and DOUBLE. Use decimals for money. There is no floating-point tolerance.
- Keep datasets small. Each side has a 16 MiB compressed Parquet budget per dataset across all required outputs, plus normal [runner limits](CLI.md). Failed reference or comparison runs block scoring. Reference checks, annotations, and `evals.json` are separate authoring tools. Run them explicitly when preparing an exercise.
- Use synthetic data, review untrusted queries, and limit access to the grader. SQL runs on the hidden inputs. Repeated probes, resource usage, or feedback can reveal information. A local runner cannot enforce exam integrity or secure an agent's surrounding filesystem. See [security and privacy](../SECURITY.md#command-line-and-coding-agents).
