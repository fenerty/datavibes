# Local jobs

A job answers a practical question. After replacing last month’s files, which transformations still work and what broke? Keep one record of the task, its inputs, output, duration and outcome across the terminal and workspace. Make it easy to open the relevant SQL or inspect an upstream table.

## Execution boundaries

- **Native execution** is available only in the [dedicated Jobs window](LAUNCHER.md). It runs one reviewed plan on disk with Python, dbt or both, checks the resulting SQL and saves each successful result separately. Use **Check workspace** for your open SQL edits. A shortcut can reopen the same job with updated data.

- The standalone Python command can run **one explicitly selected Python script** and register its output as a Bronze input. See [Python](PYTHON.md). Scripts run with the caller's permissions. No project can request execution on open, run or refresh.
- The **dbt importer** reads already compiled local artifacts. Map external reads to declared Bronze tables, compile supported models into editable local SQL views and expose compatible data tests as failing-row views and Boolean checks. See [dbt](DBT.md). Fail if the translation is unsafe or ambiguous.
- **Run now** and the CLI **run** command use the existing DuckDB-Wasm worker. Scan each saved view, run catalog expectations and SQL assertions, then validate dashboard queries. Surface failures and skip a downstream task on a failed dependency. Report only work actually performed. Opening an existing project never runs job checks automatically.
- **Jobs** shows history and links tasks to current definitions. Current SQL and the last recorded outcome can diverge. Opening a history file alone never imports executable definitions. No scheduler, access to a notebook kernel, remote service, additional runtime download, hosted secrets or new browser permission.

## Design a job in the workspace

In **Jobs** choose **+ Create job**, name the first task and pick a saved source. Add tasks from the **Tasks** tab. The project holds up to 12 jobs with 32 tasks each. Each task with a saved source pins a revision. Review changed sources and save each new pin before running. Replace missing sources explicitly. Job tasks use saved queries and SQL-only notebooks with optional notes. Unsaved query edits, Python cells and notebook session state stay out. Saved queries and SQL cells check the entire output, including columns beyond the preview. An explicit SQL LIMIT still applies. A query that previews successfully may fail here or take longer. Dashboard tasks check their queries. Tasks are read-only. Job history omits result rows and can record branch decisions.

### Branch on a query result

1. Add a **SQL query** task. Use one statement returning one row and one column, such as `SELECT count(*) FROM silver.rides WHERE dv_status = 'accepted'`.
2. Choose **+ Add task → Type → If/else condition**. Select the **SQL task** and set **Operator** and **Value**, for example `> 0`. Save with **Add task**.
3. Select the condition, then **+ Add task**. Under **Depends on**, keep **True** or choose **False**. Repeat for the opposite path. For an existing task, check the condition under **Depends on**. Each task can follow one condition. **Run if** applies only to additional dependencies.
4. Choose **Run now** and inspect the comparison. In **Runs → Matrix**, either decision counts as success. The other route is **Excluded**. Select a decision to follow the links to both routes.

Use an integer between −9,007,199,254,740,991 and 9,007,199,254,740,991 with `==`, `!=`, `>`, `>=`, `<` or `<=`. Use `==` or `!=` for Booleans. Match the SQL type. Cast a decimal explicitly if rounding is intended. A null, unsupported type, extra column, missing row or extra row fails the condition and opens neither path.

Disabling the condition closes both paths, even for **All done**. An enabled condition fails if its query is disabled. Repair recomputes the source query and decision before selecting a route. Use **Run now** after changing the comparison or links.

Projects with these tasks or their history use at least version 39. Comparisons are saved in plain text. A decision can disclose a Boolean result or whether a threshold was crossed. [Try both paths with Cycling](https://datavibes.apf.fyi/guide/#job-condition).

### Clone a task

In **Tasks**, select a saved task in **Graph** or **List**, then choose **Clone task**. Accept the suggested name or enter a unique one and choose **Clone**. Save or cancel unfinished edits first. The 32-task limit applies to copies too.

The copy keeps the job input names, upstream tasks, **Run if**, retry policy and delay. It points to the same saved source revision. Editing a shared query can require review on both tasks. To change only the copy, point it to a separate source and choose **Save task**. Downstream tasks stay connected to the original. The new task has no past results. Choose **Run now** for the changed graph before attempting a repair. [Try this with the weekly ride report](../site/guide/index.html#clone-task).

### Disable and enable a task

In **Jobs → Tasks**, select a task in **Graph** or **List**. Save or cancel edits first. **Disable task** takes effect immediately. The task keeps its source, links, retry policy and earlier runs. A clone of a disabled task also starts disabled. Save the full project to keep the setting across sessions. Only projects with a disabled task require version 38.

**Upstream disabled** means the required condition is disabled or the saved **Run if** rule cannot be met. Select the task to follow its disabled dependencies. These downstream states are computed from the graph. Only the tasks you disabled directly need **Enable task**.

| Run if | When a parent is disabled |
| --- | --- |
| All succeeded, All failed | Skip the task. A disabled parent counts as neither a success nor a failure. |
| At least one succeeded, At least one failed | Another parent must supply the matching outcome. |
| None failed | At least one parent must participate and none may fail. |
| All done | The task can run even if every parent is disabled. |

**Run now** omits inputs used only by disabled tasks. It requires at least one eligible task. Select a **Disabled** cell in the matrix to see why it skipped. Enabling keeps the saved revision, so review a changed source or replace a missing one before running. When the disabled settings differ from a failed run, run the full job again. A local repair cannot override disabled tasks. [Try this in the weekly ride report](../site/guide/index.html#disable-task).

### Run selected tasks once

Open the arrow next to **Run now** on a saved workspace job. Choose **Deselect all**, select the task to test, then choose **Add upstream**, **Add downstream** or both. Each action expands from the same task. Use **Undo** to step back. The graph and list share the selection. **Select enabled** restores the initial selection.

Only selected tasks need current sources and input values. Review the unselected dependencies. **Run if** uses only selected parents. With none, a task runs independently. To run an If/else branch include its condition and SQL query. Expansion skips explicitly disabled tasks. Select one by hand to include it once. A disabled parent does not block an independently selected task.

Choose **Run**. The saved job stays unchanged. In **Runs**, a successful selection is **Partial**, even if you select every task. Look for **Not selected** in the task list or matrix. This differs from a condition that excluded a branch. Starting a new run replaces the previous opportunity to repair. Only a failed full run can start a repair.

### Review job inputs

Choose **Run now** and check the task names above each field. By default, a saved query and a SQL notebook using the same parameter name and type share one value, even after cloning. Expand **Shared by** for lists of five or more tasks.

To run the same monthly query three times in one job, clone it twice. Under **Tasks**, select each task and set **Job input name** beside `:month` to `january`, `february` or `march`. Choose **Save task** after each edit. Choose **Run now**, enter 1, 2 and 3 in the corresponding fields, then choose **Run job**. [Try two thresholds with Cycling](../site/guide/index.html#job-bindings).

Use up to 63 letters (A–Z or a–z), digits or underscores. Start with a letter or underscore and omit the colon. Names are case-sensitive. Clear the field and save to restore the source name. Matching input names must have the same type. Map a whole Date range once. A task can use up to 32 source parameters and a job can ask for up to 32 distinct inputs across enabled tasks.

Custom input names are visible in the full project and require version 40. Keep private values out of the names. Run values stay out of the file. A changed mapping requires a full run.

Each enabled task appears once for that input, even for repeated markers and date range endpoints. Dependencies and branch outcomes still decide what runs. **Repair run** separates **Rerun** from **Verify for reuse**. Re-enter the original values, including those used only to verify earlier successes. Choose **Run now** to change them. [Try a two-task repair](../site/guide/index.html#job-inputs).

### Run a saved job

A saved query or SQL notebook using `:period.min` and `:period.max` asks for one [Date range](../site/guide/index.html#job-dates) in **Run now**. Supply both dates, even if a task uses only one. Each run starts blank. A repair needs the original pair. If either date changes, start a new run. Job history omits the dates.

Dependencies control ordering. Choose **Run if** after selecting dependencies. **All succeeded**, **At least one succeeded** and **None failed** mark a blocked task **Upstream failed**. **At least one failed** and **All failed** mark an unused handler **Excluded**. **All done** accepts either outcome. When every parent is excluded, the task is always excluded. Otherwise, excluded parents count as successes and upstream failures count as failures. This also applies to jobs saved in earlier versions, which could run an excluded branch or skip a valid one. Old run records retain their original labels. Stop cancels the whole job. No cleanup task runs after Stop. Independent branches continue. Cycles and dangling edges are rejected. Table scans, SQL queries and SQL notebooks can repeat up to twice with up to five seconds between attempts. Parameter values are typed at run time, shared by name and type and omitted from history. Choose **Workspace validation** for the generated checks across the whole workspace.

Use **Runs → Matrix** to compare tasks by stable ID, even after a rename. Hover over a column header or reach it with Tab for **Run start**. A cell shows **Task start**, the local time of its first execution. Press Escape to dismiss the timing card. On touch, tap the cell and read **Task details**. **Did not run** means the task had no execution. **Not recorded** means the record lacks its own start, as in older and CLI histories. The browser makes no estimate from other task durations.

Select a cell to see [attempts](../site/guide/index.html#job-attempts), links and the recorded revision.

For a task with a retry policy, **Task details → Attempts** shows **Initial** and each retry that started. Each row shows local start time, execution duration and outcome. A failure can identify the statement or notebook cell. The task total includes the delay. Stopping while waiting keeps the last failure. Reused tasks have no new attempts. Older records may show only a count. Save the full project to keep recent history. Projects containing attempt details require version 37 support.

**Catalog → Lineage → Find workspace uses** inspects current saved definitions separately from recorded table references. References describe completed statements or explicit scans, not physical access counts or proof that every row was read. Native internals, dynamic references and some SQL expressions cannot be resolved. Inspect the source before deciding a column is safe to change.

A dashboard task binds the dataset defaults that were applied in **Edit → Data**. A temporary value on the canvas affects only that view. Changing a default changes the dashboard source revision. Update the task’s source in the job before running again. Repair rechecks private datasets.

After a failure, **Repair run** rechecks eligibility against the live session, including file identity and content, settings, source revisions and the original parameter values. Failed or changed tasks, dashboards with private SQL datasets and their downstream tasks are marked for rerun. Each task still has to meet its run condition. Reused tasks are marked and a successful repair is partial. Use **Run now** for a complete pass, after a refresh or reopen, or whenever the inputs cannot be verified. Saved history cannot authorize reuse.

## Fresh tests and replay

A **Fresh dbt test** comes from the staged build’s own result artifact. Select its row to inspect the outcome and plan revision. **SQL replay** evaluates a translated exception query in DuckDB-Wasm. It has a local exception view. A CLI import or **Check workspace** alone does not run dbt. Warnings and skipped tests cannot count as fresh passes. Treat all imported records as claims from their author. See [standalone and combined jobs](LAUNCHER.md#run-one-native-stage).

## Storage and sharing

When saving would exceed the 2 MB project limit, the workspace keeps editable definitions first and includes the newest complete run records that fit. The Save dialog reports omitted runs. These remain in this tab until ordinary history limits apply. Opening the saved copy restores only the included history.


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

Choose **Graph** or **List** for the same tasks. Select a name to see recorded inputs, downstream links and the current saved SQL. Follow input links into the catalog. **Edit task** changes the open workspace only. Use **Check dependencies** to inspect the actual tables referenced by the SQL. A saved view can use any project table or saved view, including a view created later in another schema. A cycle or invalid view leaves the old catalog intact. A saved assertion must produce one Boolean when the job runs. To create another view, use **Save as view** in the SQL editor.

Choose **Repair run** on the failed workspace run. Review which tasks would run again and confirm. A repair always uses the current SQL. It reruns failed, blocked and changed tasks, their dependents potentially time-dependent queries and dashboards with private SQL datasets. Even an unchanged dataset query can return a different result as time passes. Reuse means skipping a previously successful validation. DuckDB can still read an upstream table while evaluating a downstream view. Skipped quality checks do not supply fresh catalog results.

**Compare runs** shows a partial attempt alongside its original while both remain in history. Repeat repairs use that original as their baseline. **Run now** (or **Check workspace** in the launcher) verifies everything again. **Stop run** interrupts the worker. A stopped attempt counts as failed and cannot certify a new baseline. A repair never invokes Python or dbt.

Only the latest failed full SQL run in this tab can supply reusable results. Its task definitions and file fingerprints stay in memory. Datavibes checks the same file objects and their contents again at repair time, up to 256 files and 128 MiB total. It uses the files already connected to the workspace. Refresh to include new files on disk. A refresh, reopen, different input, changed dependency graph, oversized or incomplete record, or unverifiable plan requires a full SQL run. A history file or saved project cannot restore this permission.

## Limits and recovery

- Keep the most recent 25 runs within 500 KB. Very large runs retain up to 200 task records, including the first failure, and up to 32 dependencies per task. The UI reports omissions. Opening a log merges records by ID and recency. It can displace older runs. Use a clean workspace to review an unrelated project.
- A local job lock serializes CLI job commands. If a process stops unexpectedly, confirm that no jobs or other writers are active before removing a stale `.datavibes-job.lock`. Avoid concurrent edits. Each file is published separately. A log write can fail after a successful output write. Inspect the reported output before retrying when `historySaved` is false.
- To refresh with new data, rerun the relevant trusted upstream task explicitly, then run the SQL job. Use `--replace` only when you intend to overwrite the chosen output. Projects in the browser never sync edits back into the CLI directory.
