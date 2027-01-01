# Local Python notebooks

Try a Python calculation between two SQL cells without installing a new kernel service. You supply CPython. The normal web app and offline HTML can edit Python, save the project and exchange notebook source. They cannot start the interpreter.

## Launch a trusted window

1. Use a trusted checkout and complete the [CLI setup](CLI.md#setup) with Node 24 and a Chromium browser. Build the app after code changes. The Cycling example needs only the Python standard library.
2. Choose an interpreter you trust. A dedicated virtual environment can provide packages. Review the code and the [native execution boundary](../SECURITY.md#native-python-notebooks). Anyone who can change the checkout, interpreter or its libraries can change what runs.
3. From the checkout, replace the example path with an absolute path to the executable and run one command.

```powershell
node cli/datavibes.cjs notebook --trust --python "C:\path\to\venv\Scripts\python.exe"
```

```sh
node cli/datavibes.cjs notebook --trust --python "/path/to/venv/bin/python"
```

The dedicated window loads the built app offline. Leave the terminal open. A fresh Cycling notebook is ready to edit. To continue your own project, choose **Project → Open project**, review it and reconnect your files. The launcher takes no project directory. Opening the window or a project never runs Python.

**Treat every cell as a program on your computer.** Code can access your files, network and credentials. A virtual environment selects dependencies. It provides no security isolation. Use a disposable, separately isolated environment for untrusted work. Avoid private rows and secrets. The launcher starts Python with [isolated mode](https://docs.python.org/3/using/cmdline.html#cmdoption-I) and a temporary working directory. It never installs packages. Files written by your program can remain on disk after the session.

## Measure the average ride

Follow along with the [illustrated example](../site/guide/index.html#native-python). Choose **SQL** in the first cell. Use **⋯ → Run for Python**.

```sql
SELECT weekday, dv_value::INT AS miles
FROM silver.rides WHERE dv_status = 'accepted' ORDER BY ride_id
```

Choose **+ Code** twice to add two Python cells. Write the following in separate cells.

```python
total = sum(ride['miles'] for ride in sql_rows)
print(f'{len(sql_rows)} rides · {total} miles')
```

```python
publish([{'rides': len(sql_rows), 'miles': total}])
```

In the first Python cell choose **⋯ → Run All Below**. This includes the current cell. Python always runs whole cells. Review the interpreter, queued columns and both cells. Confirm **Run 2 Python cells**. The second cell uses the variable from the first. Add a SQL cell and run it.

```sql
SELECT miles, miles / rides AS average_miles FROM python.result
```

Expect 91 miles and an average of 18.2 miles. To reuse the table, choose **Python · Ready → Download Parquet**. Import that file as Bronze in a project of your choice. Save the entire Cycling workspace before importing your own files, since that import replaces the example. Keep the download private.

## What survives a run

- **Review** covers the exact Python source in the chosen run. Cancel leaves the run unstarted. Every subsequent Python run asks again. Confirm within two minutes. The first Python cell must start within two minutes of confirmation and each later Python cell within two minutes of the previous Python cell finishing. Intervening SQL counts toward this wait. Each Python cell can run for up to 60 seconds. Stop or timeout ends the interpreter. Prior filesystem or network effects cannot be reversed.
- **Variables** persist in the active notebook between runs. The final expression, printed text and errors appear as plain text, with captured output limited to 64 KiB per cell. A failed cell can still change variables. Choose **Restart Python** to clear the session. **Clear outputs** keeps variables and shared data.
- **SQL inputs** are explicit snapshots. The next approved Python run receives the queued result as a list of dictionaries called `sql_rows`. Accepting a new input clears the previous published table, even if the next Python cell only prints. A normal SQL run, including **Run all**, leaves that variable alone. Editing a previously transferred SQL cell or parameter makes the earlier result stale. Choose **Run for Python** again or restart. Rerun any calculations that depend on the changed rows.
- **Publication** accepts one nonempty collection of dictionaries per cell with identical column names and consistent types. A successful publication replaces the single notebook table `python.result`. A Python exception does not publish a partial table. The SQL editor, Jobs, dashboards and saved views cannot access this temporary table.
- **Limits** apply in each direction. Send up to 10,000 rows, 32 columns and 4 MiB of encoded data. The preview shows up to 200 rows. Aggregate in SQL first if necessary. Use plain text, integers, finite floats, decimals, booleans, dates, timestamps without time zones and nulls. Export 128-bit integers as strings to avoid losing precision in Parquet.
- **New session** follows a restart, Stop, changing notebooks, switching projects, refreshing data or closing the window. The temporary browser profile does not provide durable recovery. Save your entire workspace before closing.
- **Files** store source in plain text. Full projects containing Python require at least format 16, or 48 with titled cells. Notebook exchange supports a small version 4 `.ipynb` subset with Python, SQL, Markdown and optional cell titles. Mixed exports mark SQL with `%%sql`. No Jupyter server, shell magics, rich display objects, saved outputs or automatic execution. Review titles, literals, comments and code before sharing or exporting a Git patch.
