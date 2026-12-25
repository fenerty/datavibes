# Run a trusted local Python task

Use Python for a transformation that needs a library or file format outside the SQL workspace. The task publishes one CSV or Parquet input. Downstream Silver and Gold queries, dashboard bindings, SQL checks and catalog expectations still go through the regular [CLI](CLI.md) and DuckDB-Wasm worker.

## Trust and data flow

Use the explicit `python` command with `--trust` or a confirmed run in the [local Jobs window](LAUNCHER.md) to start an interpreter. Review the script, installed packages and workspace first. A project file, SQL, browser session, job history, build, dbt import or grading run can never opt into Python execution. Keep the executable and dependencies outside the project. Nothing installs packages automatically.

**Python runs as your operating system user.** Its code can access your files, processes and network. The [isolated mode flag](https://docs.python.org/3/using/cmdline.html#cmdoption-I) leaves the script directory and user site packages off the import path. It does not sandbox code. Use a trusted virtual environment. Use a separate, restricted environment for tasks requiring isolation. Never grant this permission to a submission from a learner or to a script you have not reviewed.

The CLI starts a local interpreter directly, with no shell, from the project directory. The script receives an absolute temporary output filename in `sys.argv[1]` and any declared Bronze input paths in `sys.argv[2:]`, in order. Treat those inputs as read-only. The process gets a small set of home, temporary directory, locale and Windows system variables. Never embed secrets or record values in task names. The command discards the script's terminal output. Debug your script directly in a private environment.

## Try it with five rides

After [setup](CLI.md#setup), create a new example using `node cli/datavibes.cjs init .work/ride-task --example rides`. Save this script as `.work/ride-task/prepare.py`. It writes one row per ride ID and preserves the original text identifiers.

```python
import csv
import sys

seen = set()
with open(sys.argv[2], encoding="utf-8", newline="") as source, \
     open(sys.argv[1], "w", encoding="utf-8", newline="") as output:
    rows = csv.DictReader(source)
    writer = csv.DictWriter(output, fieldnames=rows.fieldnames)
    writer.writeheader()
    for row in rows:
        if row["ride_id"] not in seen:
            seen.add(row["ride_id"])
            writer.writerow(row)
```

The example keeps the first row for each ID. Check for conflicting records before applying that rule to other data.

```sh
node cli/datavibes.cjs python .work/ride-task --file prepare.py --table bronze.first_rides --input bronze.rides --trust --json
node cli/datavibes.cjs query .work/ride-task --sql "SELECT count(*) AS rides, sum(CAST(miles AS INTEGER)) AS miles FROM bronze.first_rides"
node cli/datavibes.cjs run .work/ride-task --json
```

Expect five rides and 91 miles. Open `ride-task.datavibes.json` and reconnect `data/rides.csv` and `data/python/first_rides.csv`. Open **Jobs** to review the Python task and the SQL run. The original cycling dashboard still uses its original source. Select **Catalog → Bronze → first_rides** to explore the Python output or build a new pipeline on it.

A script can also create the first Bronze table after a blank `init`. Omit `--input` and generate the records in Python.

## Task settings

- `--file` must name a reviewed, regular `.py` file up to 1 MB under the project root. Use forward slashes for subdirectories.
- `--table bronze.name` declares the new output. The default format is CSV with a header row. Use `--format parquet` for typed data and write actual Parquet bytes using a package in your trusted interpreter.
- `--input bronze.a,bronze.b` declares dependencies. It passes the corresponding files in that order. It cannot limit what a script can access.
- `--python` accepts an absolute path to a local Python 3 executable. Otherwise the CLI searches absolute directories on the caller's PATH for Python outside the project. Use the explicit option for a virtual environment or if Windows points to a Store shortcut.
- `--replace` refreshes an existing generated mapping in `data/python/` with the same table name and format. Keep an independent backup. The browser does not refresh an already open session automatically. Rebuild and reopen with the refreshed file.
- `--trust` is required on every run, including refreshes. A successful invocation returns the row count, mapping and format. Job history records the task and its declared dependencies.

## Publication and failure

The CLI allows 60 seconds for the Python process. A nonzero exit, missing or empty output, invalid input file, broken downstream view, failing expectation, failed SQL check or invalid dashboard prevents publication. The worker scans the full candidate through a temporary view. Results and source rows stay out of the task history. For comparison, `validate` operates on the last published mapping.

The CLI stages the candidate in the same directory as the destination. New mappings publish the file before updating `datavibes.json`. If the manifest update fails, the CLI attempts to remove only its own new file. Refreshes replace one file and leave the mapping unchanged. A crash between writes can leave an orphan file. Use one writer and check the directory before retrying. Changes made directly by a Python program or its child processes cannot be rolled back by datavibes.
