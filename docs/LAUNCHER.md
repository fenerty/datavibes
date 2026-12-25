# Run Python, dbt and SQL from Jobs

Use this when you want to refresh one reviewed project repeatedly. Set up a shortcut once. After that, double-click it, select **Jobs → Run job**, review the plan and confirm. Each run uses the latest files at the approved input paths.

The [web workspace](https://apf.fyi/datavibes/app/) and standalone HTML can run the SQL portion with **Run now**. Native steps require the dedicated local window. No local server, browser extension, listening port or cloud account is required.

## Try the order lab

1. Follow [CLI setup](CLI.md#setup) in a trusted checkout. Use the [order lab Python environment](JOBS-EXAMPLE.md#set-up-once) outside the job directory. The tested environment uses Python 3.12, DuckDB 1.5.6, dbt-core 1.12.0 and dbt-duckdb 1.12.0. Activate it first. Nothing installs automatically.
2. From the repository root, create the synthetic project in a new directory.

```sh
node cli/datavibes.cjs init .work/orders --example jobs
```

3. Review `datavibes.job.json`, `datavibes.json`, `prepare.py`, the dbt settings, mappings, models and tests. **Python, dbt macros, hooks and dependencies can access your files and network with your permissions.** Use trusted code in a dedicated folder that others cannot change. Keep secrets out. See [security](../SECURITY.md#local-jobs-window).
4. Create a shortcut. On Windows run the following command. On macOS or Linux use `Orders.command` in place of `Orders.cmd`. If your environment is outside PATH, append `--python` and the absolute path to your trusted Python executable.

```sh
node cli/datavibes.cjs shortcut .work/orders --trust --out Orders.cmd
```

5. Open the resulting file in `dist/`. On Linux choose to run it as a program. A terminal may stay open behind the Jobs window. Leave it open until you close the workspace. For a single session without a shortcut, run `node cli/datavibes.cjs launch .work/orders --trust` instead.

See the [illustrated walkthrough](https://apf.fyi/datavibes/guide/#local-job). The first run has five tasks including Python, a real dbt build, a Bronze scan, the model and a data test in DuckDB-Wasm. Select **Open latest result → Open result**. The files connect automatically. Expect four orders, 11 units and $78 in sales.

## What to click next month

- **Run job** uses the selected job on disk, even when a different project is open. Check the folder name and expand **Job files**. The native steps work in a temporary copy with a generated in-memory DuckDB profile. Successful local validation writes `runs/<run ID>/workspace.datavibes.json` and a copy of each Bronze input beside it. No automatic deletion. Keep or remove older folders yourself according to your storage and privacy needs.
- **Stop run** interrupts the current direct process or worker. A stopped run counts as a failure. Stopping cannot reverse writes or other effects of trusted native code, or guarantee that a child it launched also stops. Check for remaining activity before rerunning.
- **Open latest result** opens the last success from this window, including after a failed retry. It replaces the workspace only after confirmation and validation. Save unsaved edits first. To reopen an older run, choose **Project → Open project** and reconnect the adjacent Bronze files. A run log alone cannot authorize opening arbitrary files.
- **Check workspace** scans the current workspace and tests saved SQL edits without running Python or dbt. Browser edits stay in that project. Save them to a separate file. To change what the full job does, edit and review the source definitions, then make a new shortcut.
- The window uses a temporary browser profile. Use file autosave where available or download a project before closing. Crash recovery is unavailable here. Use the ordinary app for browser recovery. The history file records up to 25 recent local runs including failures. Protect the project, history and copies of data together.

## Configure your own job

Use a dedicated CLI project. Start with a normal [manifest](CLI.md#author-a-project), then add `datavibes.job.json` next to it. This example matches the order lab.

```json
{
  "version": 1,
  "name": "Order refresh",
  "python": [
    {"file": "prepare.py", "table": "bronze.orders", "format": "parquet"}
  ],
  "dbt": {
    "profile": "order_lab",
    "files": ["dbt_project.yml", "models/order_totals.sql", "models/schema.yml",
              "tests/order_totals_match.sql", "dbt.json"]
  }
}
```

Python steps run in order. Use one to sixteen scripts. Add `"inputs": ["bronze.orders"]` to a later step to pass a mapped table or a previous output. Up to 32 distinct inputs are allowed per step. The [script](PYTHON.md) receives its output filename first, then input filenames in order. Outputs are available to dbt under `data/python/NAME.parquet` or `data/python/NAME.csv`. The source manifest can omit these generated mappings. Existing mappings must match.

Declare any extra CSV or Parquet files read by the scripts with a top-level array such as `"data": ["raw/orders.csv"]`. Paths are relative to the job directory. Ordinary nongenerated manifest inputs are already included. Replace their contents between runs. New filenames or changed schemas may require updated definitions. The launcher never searches for new files. Use up to 128 extra inputs. The limit is 256 MB total for staged data and 256 MB total for published Bronze snapshots.

List the dbt sources explicitly, including `dbt_project.yml`, [dbt.json mappings](DBT.md), SQL and YAML under models, tests and macros. The temporary build has a single DuckDB target named `local`. Your profiles.yml, prior target, package cache and user credentials are excluded. Use self-contained models and compatible tests. No dependency installation, native Python dbt models or arbitrary command strings. Project SQL, visualizations and expectations are validated against the newly generated tables. Existing dbt-import definitions must match the fresh import. Compare changed models in a fresh project to avoid silently discarding SQL edits.

## Troubleshooting

- **Changed definitions** — Review the changes, close the window and create a new shortcut with an unused name. The shortcut checks a digest of the reviewed definitions. Data can change. Job configuration, mappings, models, tests, Python and saved SQL must match. A shortcut embeds local paths and depends on your trusted installation. Recreate it if paths or environments move. Never run a shortcut supplied by another person.
- **Failed task** — Inspect it under Jobs. A failed dbt build can name the model or test. Logs and native output stay out of the workspace. Check your environment or run the original tools separately in a private terminal for more detail. Failed work never replaces earlier successful results.
- **Job unavailable** — Check permissions, free space, file limits and any other running job. Follow [lock recovery](LOCAL-JOBS.md#limits-and-recovery) after an abrupt termination. Do not edit source files during a run.
