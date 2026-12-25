# Local jobs

A job answers a practical question. After replacing last month’s files, which transformations still work and what broke? Keep one record of the task, its inputs, output, duration and outcome across the terminal and workspace. Make it easy to open the relevant SQL or inspect an upstream table.

## Execution boundaries

- **Run job** is available only in the [dedicated Jobs window](LAUNCHER.md). It runs one reviewed Python and dbt plan on disk, checks the resulting SQL and saves each successful result separately. Use **Check workspace** for your open SQL edits. A shortcut can reopen the same job with updated data.

- The standalone Python command can run **one explicitly selected Python script** and register its output as a Bronze input. See [Python](PYTHON.md). Scripts run with the caller's permissions. No project can request execution on open, run or refresh.
- The **dbt importer** reads already compiled local artifacts. Map external reads to declared Bronze tables, compile supported models into editable local SQL views and expose compatible data tests as failing-row views and Boolean checks. See [dbt](DBT.md). Fail if the translation is unsafe or ambiguous.
- **Run now** and the CLI **run** command use the existing DuckDB-Wasm worker. Scan each saved view, run catalog expectations and SQL assertions, then validate dashboard queries. Surface failures and skip a downstream task on a failed dependency. Report only work actually performed. Opening an existing project never runs job checks automatically.
- **Jobs** shows history and links tasks to current definitions. Current SQL and the last recorded outcome can diverge. Opening a history file alone never imports executable definitions. No scheduler, notebook kernel, remote service, additional runtime download, hosted secrets or new browser permission.

## Storage and sharing

Confirmed launcher runs and explicit CLI job commands (`python`, `dbt`, `run`) write `datavibes.runs.json` in the chosen project directory. Record successful and failed attempts. Guard against links, malformed history and overlapping writers. The separate `runs` command reads history. Ordinary validation, project builds, evaluation and grading retain their existing behavior.

A successful CLI job run writes an editable full project with reviewed SQL checks and recent outcomes. A failed run leaves an existing project untouched. Use **Jobs → Open history** to review a newer local run log, including failures. History records contain names, table dependencies, times and statuses. Never record source paths, SQL, row samples, script bodies, process output or exception text in the history. Names themselves can be private. Treat imported history as unverified evidence, never as grading authority.

Keep browser runs in the project in memory. Explicit whole-workspace downloads, file autosave and crash recovery include them. Preserve the existing 2 MB project limit. Definitions-only saves and shared HTML exclude run history and job checks. Catalog and dashboard behavior in older projects must stay intact.

## Run and inspect

For a new project, start with the [order exercise](JOBS-EXAMPLE.md). For an existing CLI directory, substitute its own path for DIR and choose an unused output name.

```sh
node cli/datavibes.cjs run DIR --out Review.datavibes.json --json
node cli/datavibes.cjs runs DIR --json
node cli/datavibes.cjs runs DIR --id RUN_ID --json
```

Open **Project → Open project**, review the workspace and connect the files. Select **Jobs**. The trigger shows whether the work ran from the CLI or the current tab. Filter by outcome or search by task, table or run ID. **Copy run ID** supplies the argument for `runs --id` for terminal runs. Open the current view or assertion in the editor before changing it. A selected historical run cannot recover an old version of the SQL or its input files.

A SQL job scans all values of each Bronze table and saved view. A failed scan skips dependent scans and validations. A failed assertion marks the run failed but leaves independent diagnostics available. Durations measure local wall time including setup. Tasks run sequentially. The bars compare task durations within one run. A dbt import shows the time to verify local data and SQL, separate from the upstream dbt build. A Python task includes the time to validate and publish its output.

## Repair a failed SQL run

Choose **Graph** or **List** for the same tasks. Select a name to see recorded inputs, downstream links and the current saved SQL. Follow input links into the catalog. **Edit task** changes the open workspace only. Use **Check dependencies** to inspect the actual tables referenced by the SQL. A saved view can use earlier tables or views in the project. A cycle or invalid view leaves the old catalog intact. A saved assertion must produce one Boolean when the job runs. To create another view, use **Save as view** in the SQL editor.

Choose **Repair run** on the failed workspace run. Review which tasks would run again and confirm. A repair always uses the current SQL. It reruns failed, blocked and changed tasks, their dependents and potentially time-dependent queries. Reuse means skipping a previously successful validation. DuckDB can still read an upstream table while evaluating a downstream view. Skipped quality checks do not supply fresh catalog results.

**Compare runs** shows a partial attempt alongside its original while both remain in history. Repeat repairs use that original as their baseline. **Run now** (or **Check workspace** in the launcher) verifies everything again. **Stop run** interrupts the worker. A stopped attempt counts as failed and cannot certify a new baseline. A repair never invokes Python or dbt.

Only the latest failed full SQL run in this tab can supply reusable results. Its task definitions and file fingerprints stay in memory. Datavibes checks the same file objects and their contents again at repair time, up to 256 files and 128 MiB total. It uses the files already connected to the workspace. Refresh to include new files on disk. A refresh, reopen, different input, changed dependency graph, oversized or incomplete record, or unverifiable plan requires a full SQL run. A history file or saved project cannot restore this permission.

## Limits and recovery

- Keep the most recent 25 runs within 500 KB. Very large runs retain up to 200 task records, including the first failure, and up to 32 dependencies per task. The UI reports omissions. Opening a log merges records by ID and recency. It can displace older runs. Use a clean workspace to review an unrelated project.
- A local job lock serializes CLI job commands. If a process stops unexpectedly, confirm that no jobs or other writers are active before removing a stale `.datavibes-job.lock`. Avoid concurrent edits. Each file is published separately. A log write can fail after a successful output write. Inspect the reported output before retrying when `historySaved` is false.
- To refresh with new data, rerun the relevant trusted upstream task explicitly, then run the SQL job. Use `--replace` only when you intend to overwrite the chosen output. Projects in the browser never sync edits back into the CLI directory.
