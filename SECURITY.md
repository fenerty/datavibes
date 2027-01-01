# Security and privacy

Use public or synthetic data while evaluating this project. There has been no independent security audit. Do not treat the workspace as an approved environment for regulated records, credentials, or confidential financial data.

## What the design protects

A schema name does not establish that a result is safe to share. Direct file dashboards start with a count. Group labels, linked views and small counts can still disclose individual values. Review the actual HTML export before sharing it.

On first dashboard use the worker may evaluate every column of a small file table or saved view, including fields omitted from charts. Enabling **Reuse result in memory** on a saved Gold view also permits this for its pipeline preview and catalog sample. A full scan can read far more than the rows shown. The worker resolves the saved definition by name and holds temporary tables in local memory. A committed data or definition change replaces the worker. The tables stay out of browser storage, project files and shared HTML. Exported charts contain the results you choose to share.

Review CSV conversions and field exclusions before applying them. Converting IDs can remove leading zeros. Folder exclusions affect repeat detection across files. Names of excluded fields and conversion settings are saved in the project. They do not grant file access. Even a preview or a saved branch update may scan all records to detect bad values.

Dashboard calculation names, thresholds, labels and operands are private definitions saved with projects, versions and Git changes. A reviewed HTML report includes the displayed titles, groups and values you approve. Inspect category labels before sharing.

CLI manifests can contain private dataset SQL and parameter defaults in plain text. Review these before running a project or sharing source. The build derives the dataset schema and dependencies from local inputs.

Dashboard datasets use the same local read-only SQL checks as saved views. Project files, history and Git changes can include applied dataset SQL, notes, filter defaults and applied dataset parameter defaults in plain text. Never use secrets as defaults. Preview rows and transient dashboard selections stay out. Keep this material private. Offline HTML exports include selected aggregate results and linked views. Review every group and title, including small groups that could identify a person. Filtering is not access control.

The browser workspace and offline download run entirely from a single document. Neither should send filenames, schemas, SQL, rows, results, errors, or usage events to a service. There is no data account or hosted query processor. Files enter through user selection. Queries run in a dedicated worker. By default, project state belongs to the tab. Downloads, copying SQL, and turning on any saving destination require an explicit action.

## Opening the workspace

The [landing page](https://datavibes.apf.fyi/) and [web app](https://datavibes.apf.fyi/app/) use GitHub Pages. GitHub [logs visitor IP addresses](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages#data-collection). Following an external link or downloading a release makes an ordinary request to that host. The app itself needs only the initial document. Refreshing it can load a newer version and discard unsaved work.

**NYC after dark** opens a local file review. The optional link to the online guide opens GitHub Pages in a separate tab. Each source link there requests a fixed CSV projection from NYC Open Data. Both sites can see ordinary connection information. No workspace contents are sent, and the app never fetches taxi data on open or refresh. Downloaded files stay on your device until you remove them.

The web app and its guide have a dedicated origin separate from the portfolio. Any code served at that origin can access its browser storage and potentially reuse granted file access. Only remember work on a device, browser profile and site you trust. The former portfolio address, the [local launcher](docs/WORKSPACE-LAUNCHER.md) and the web app have separate storage. Browser copies do not transfer on redirect. Use a downloaded project to switch addresses.

For a fixed version, download `datavibes.html` from a [tagged release](https://github.com/fenerty/datavibes/releases), compare its SHA-256 digest with the release checksum, and open the file directly while disconnected. The checksum checks file integrity. It cannot protect against a compromised publisher.

## Required refresh checks

**Block data refresh** keeps copies of individual inputs in the active tab (up to 256 MiB combined). A candidate can temporarily require another copy. Folder snapshots have their own limits. The browser controls memory and temporary backing storage. Copies may stay in use after removing a rule until you replace the inputs or close the workspace. This setting grants no ongoing file access. Save original files separately if you need to recover them after closing the tab.

The project records the rule. Rejected rows, counts and timestamps stay out of the project and shared HTML. A rejected refresh still allows exporting the previous dashboard unless a separate export rule prevents it. Opening or reconnecting reads the files you provide and starts a new session.

## What a project copy includes

Full workspace files include calculated column names, referenced fields and numeric constants, even in unfinished pipeline drafts. Saved SQL can also contain these values. Omitting an input from the projected columns does not remove it from the calculation or its SQL.

A download, file autosave, browser recovery copy or remembered workspace may contain private SQL editor drafts, including literal values. Pending dashboard dataset and Jobs task forms stay in memory. Only the last applied definition is copied. **Only in this tab** lists affected editors. Returning to a draft neither applies it nor runs the draft SQL. A crash can still lose these edits.

## Remembered workspaces

**Project → Remember workspace** opts into a continuously updated, plain-text browser copy of the full project. SQL, notes, filters, names and settings can contain private information. IndexedDB stores up to ten workspaces with optional tab positions and one optional startup choice. Restoring can read inputs and validate saved views. It leaves SQL drafts, notebook cells, previews and native jobs idle. It never resumes disk writes. A project download cannot turn on remembering.

**Remember data connections** separately stores read handles to approved inputs in supported browsers, only in the top-level app on the dedicated HTTPS site or [local launcher](docs/WORKSPACE-LAUNCHER.md). A folder grant can expose the whole directory. Use a dedicated input folder. A different process serving the same local address could reuse that origin's storage. Confirm the launcher started successfully before visiting. The browser may ask for access again. Connections retain file metadata or a digest of matched folder filenames and hashes. Size and modification time checks on individual files can miss changed content. Verify your sources. The browser copy excludes source rows and results.

Choose **Home → Forget** to remove a remembered workspace and its links. This leaves open work, disk files and separate recovery copies intact. To revoke permissions, use your browser's site controls. Storage may be cleared or evicted. Keep independent backups. If another tab changes the copy, saving can pause. Download any unsaved edits before opening the newer version.

## Version history and source files

Treat notebook cell titles as source. They can appear in projects, local version history, Git files and exported Jupyter notebook metadata. Review them before sharing. Collapsing a section only changes what you see. Its cells still run with the notebook and are included in exports.

**Version history** is a separate opt-in for the current workspace. The browser stores source definitions in IndexedDB under this origin and profile, with a 25-version and 10 MiB limit per history. This is local plaintext. The same origin can access the contents. Older unpinned versions can expire, including deleted objects visible in Trash. **Manage → Disconnect** stops new saves. **Manage → Delete history** removes that history. Forgetting a workspace or clearing query history leaves it intact.

A full project can contain document IDs, favorites and recents. Opening it does not connect a history. Review the selected history and choose **Reconnect** yourself. The temporary native Jobs window has no persistent history option.

Treat a `.version.json` download as a private source file. Review the definitions before sharing. SQL literals, chart labels, folder names, filter definitions, applied dashboard defaults and notebook notes can disclose sensitive data. The source file excludes user-selected files, permissions, query drafts, temporary parameter values, results, job history and HTML export settings. An imported definition stays idle. Inspect copied SQL and check the current inputs and table meanings before running it. History preserves neither old data nor proof that a check passed.

### Git changes

Opening Git changes does not grant repository access. Review both sides of the patch, including removed lines. Each side may contain private literals, names, notes or code. Keep the patch and any saved base private. Use a clean, trusted, dedicated local repository, review paths and check the patch before applying. Never run code just because it came from a patch. Git history can retain content after deletion. No automatic commits, hooks, pushes or background access are requested by the app.

## Optional local saving

**Project → Autosave and recovery** has two independent opt-ins. Each uses the same plain-text, 2 MB full workspace format as the download. It includes notebook notes and queries, SQL drafts and original text, schema information, saved filters, dashboard settings and catalog notes. Any of those may reveal private values. It excludes Bronze file contents, file handles, cached results and temporary dashboard selections. No project can enable saving when opened.

- **Crash recovery** uses IndexedDB. At startup the app checks for existing copies and reads their metadata to offer recovery. It creates storage only on opt-in. Anyone using the same browser profile and other code on the same origin can access these copies. Access for local HTML files varies by browser. Treat a recovery copy as untrusted when reopening. Review the SQL before allowing saved views to run.
- Closing or clearing the workspace and turning off recovery leave previously committed copies available. Delete them individually under **Project → Recovery copies** or clear site data. Clearing site data can also remove data for unrelated pages on that origin. Private browsing, storage limits, browser eviction and device failure can remove recovery data. Keep independent project and input backups.
- **File autosave** uses one file handle for the open session. The browser may remember permissions separately. Choose an unused filename in the [save picker](https://wicg.github.io/file-system-access/#dom-window-showsavefilepicker). Confirming a replacement there can clear a file before the app can inspect it. Use **Use existing project** to inspect an existing datavibes file and explicitly approve replacing it. The app checks the file before writing and again before committing. Concurrent changes outside the browser can still race a write. Avoid shared writers and check where your folder syncs.
- Only the last committed state is recoverable. Invalid workspaces, full storage, access changes or conflicting edits can pause a destination. Check the time and warnings before closing, and use a separate download when in doubt.

## What it cannot guarantee

- A download host can see normal web request metadata. A tampered build can change behavior. Obtain the build from a trusted source and verify it before opening files.
- Browser extensions, operating system caches, crash recovery, clipboard managers, backups, and sync software may retain copies. Closing a tab or clearing the workspace cannot guarantee forensic erasure.
- A synced folder or network drive can transfer bytes outside the device. Check where downloads go. A full workspace is a plaintext file. It includes table aliases, column names, filters (including disabled ones), original and edited SQL, earlier pipelines, and inactive drafts. Text removed from the active query can still be present in the original. Review the download before sharing it. A definitions-only export can also contain private SQL literals and aliases.
- Reconnecting validates names and types, then restores the saved column order. Review every renamed field before reopening a standalone input. Matching types cannot verify meaning or units. A remembered workspace saves confirmed mappings in its browser copy. It cannot verify that a same-schema file is the intended source. Review the mapping before running queries. Keep the original inputs if you need to reproduce earlier results.
- Workspace folders are organizational. They provide no access controls. Full saves and opted-in checkpoints contain object names, saved SQL and unfinished SQL editor drafts in plain text. Named queries never run on open, refresh or recovery. Download saved SQL exports the saved text of one query, including comments and literal values. Check it before sharing. Deleting a workspace item cannot revoke earlier downloads or copies.
- Notebook sources are plain text and can contain private values. Cells never run during open, recovery, folder refresh or automatic workspace validation. A custom job can run a pinned SQL notebook only after you start the job. Review imported tasks and their sources first. Python cells and editor drafts cannot be run as tasks. A query saved separately as a view follows the usual view validation and execution rules. Notebook output and errors stay out of downloads and checkpoints.
- Full projects include dashboard and page names, titles, data sources, field names, filter definitions, fixed widget values in plain text and shared filter targets. HTML marks filtered results. Titles, group labels and aggregates can still disclose a selection. Temporary filter choices and results are excluded. Choosing **Edit SQL** on a filtered widget explicitly copies those choices into an editor draft. Check the draft before saving or sharing a project.
- **Save settings** and **Replace settings** explicitly keep the export's titles, selected widgets, linked group labels, and exact applied filter values in the full project. These can identify people or reveal a private selection even if the HTML omits the restriction itself. **New export** can use different filters. Check which scope is active before downloading. Removing the settings and saving again cannot change older files.
- Select a dedicated folder. The browser can grant access to more files than a rule matches. Some pickers supply a list that includes nested entries. datavibes filters to direct children, reads matched bytes, and keeps source snapshots in the tab. Only remembering connections retains a directory handle and a combined digest after closing. It requests read access only. Browser permission settings and folder sync remain outside the app. A saved filename pattern can reveal a filename. Check patterns and matches before opening a project from someone else.
- Treat files and SQL as untrusted. Use only sources you can evaluate. Malformed or expensive inputs may exhaust the tab. Do not assume SQL is safe solely because it begins with SELECT. See [DuckDB's security guidance](https://duckdb.org/docs/stable/operations_manual/securing_duckdb/overview).

## Interactive SQL

Recent SQL results can include sensitive data. In addition to the active query, up to three other query previews can remain in memory in the same browser tab. Their combined limit is 60,000 cells and two million characters. This includes previous runs, bound results and failed statement diagnostics. Editing SQL or a parameter leaves the previous rows visible in that query, including any sensitive values returned by the statement. The app disables copy, download and profiling actions on those results. Run again to replace them, or close the query to remove its preview and parameter inputs. Clearing query history alone leaves open work intact. Replacing the workspace, refreshing its data or restarting the SQL engine releases the previews. They never enter project files, recovery or remembered workspaces.

The editor checks a batch of up to ten read-only statements before executing each separately. When a selection is active, only the selection goes to the worker. Full workspace saves and Save query keep the complete document. Review SQL outside a selection as well as the part you ran. Temporary session views expire with the worker. Clipboard and CSV exports can include private values. Formula-like text is prefixed with an apostrophe. Use typed Parquet for exact data interchange.

- Named parameters bind Text, Number or Date values through DuckDB prepared statements. A Date range uses separate DATE bindings for its referenced endpoints. The worker validates the parsed query and matches its parameter positions before binding. Enter values without SQL quoting. For SQL tabs and notebook cells, project saves, recovery and remembered workspaces keep names and types. Values stay in the open document. Dashboard datasets store explicitly applied defaults in the project. Temporary canvas overrides stay in memory and block HTML export until reset. Closing the item tab clears its inputs.
- **Query history** keeps the last 100 interactive statements, query schemas, timing, status, source labels, preview counts and limited diagnostics in this workspace session. SQL literals, comments, filenames embedded in SQL and error messages can contain private data. Parameterized failures omit the underlying exception from history. Parameter values can still appear in the live error, results, query plan or Parquet export. Keep private data out of SQL text and parameter names.
- **Clear history** removes these entries. It leaves drafts, results, named queries, notebook content, other saving destinations and separate job history alone. Reopening a statement creates an ordinary draft which can be saved. Measuring a plan executes the selected statement again against current data. History, profiles and results are excluded from project downloads and browser checkpoints.

## Import and replacement

**Combine into one table** reads all selected files in an isolated preview and keeps all rows, even identical copies. Inspect filenames and contributions before importing. A saved project records the number of files and shared settings. Select the complete set again when reopening, including from remembered workspaces. The count and schema alone cannot establish that the same files were chosen. No combined-file handles, names, hashes or rows are saved by this feature. Table names can still be derived from filenames.

The JSON Lines reader limits raw and prepared bytes, cells, fields, line size and nesting in the existing worker. Review the [limits](README.md#import-json-lines) before opening untrusted files. A malformed record reports the filename, line and reason. Filenames, field names and query results may themselves be sensitive. Keep logs private. Ordinary project JSON is handled separately.

The file preview reads one selected file in a temporary local worker. The sample displays at most ten rows. A sample cannot establish that later rows are valid. The app closes the preview worker when you switch files, dismiss the dialog or import. A standalone file stays under the control of its original storage provider. Keep a separate original when replacing files. A disk change outside the app can make a previously selected file unreadable.

Only the selected standalone tables change on **Refresh files**. Replacements require fresh file selection. The browser does not inherit a remembered grant for a different file. A renamed field is mapped by the exact header and type. The names on both sides appear in saved project JSON, including definitions-only downloads. Review these names and the meaning of matching columns. The app cannot tell whether a file with a compatible schema contains the intended records.

## Local catalog

Profiles scan the full column. The browser shows actual minimum, maximum and frequent values only after you run the profile. These results stay in memory and are discarded on leaving the tab. Reopening a project returns to Overview. CLI profiles return counts by default. Use `--show-values` only when the recipient and terminal logs are authorized to receive data. Dashboard links identify saved visualizations and filter columns without including the filter choices.

Descriptions, tags, declared keys, accepted values, and expectation thresholds are included in a saved project, including the definitions-only option. Keep private notes out of a file you intend to share. The browser renders metadata as text and restricts rules to a small set of generated queries. Reviewing failed rows can expose sensitive values in the SQL editor. Query results, pass counts, and computed lineage stay out of project files. The standalone dashboard exporter does not include catalog annotations or lineage.

Tags label data. They confer no privileges, masking, or redaction. A projected value can depend on records selected by other fields. A lineage diagram cannot certify that a value is safe to release. Use file permissions and an isolated environment to control access.

## Command line and coding agents

Use a trusted checkout, a fresh build, and a browser executable you control. The CLI runs locally with your account's permissions. It reads a manifest, mapped CSV, TSV, JSON Lines or Parquet inputs, and SQL in the directory you select. It creates a starter directory on request. The explicit `annotate` command edits one annotation in the local manifest. Only explicit output commands write projects or Parquet. Keep outputs out of public repositories, synced folders, and shared build logs. The optional runner uses a disposable offline browser context and the same worker policy as the app. The rest of your shell, IDE, agent, and operating system are outside that boundary.

The optional [local jobs](docs/LOCAL-JOBS.md) commands write a bounded history file. Treat that file and any project containing it as private and untrusted. Job names, output tables, timestamps, SQL checks and their dependencies may reveal sensitive information. A log can be edited. A history import cannot supply commands, SQL or evidence used by the grader.

**Python runs native code.** Use only reviewed scripts and interpreters in a trusted environment, whether through the `python` command or a confirmed local job. The `--trust` flag acknowledges that a script can read or change files, contact services, launch processes or access credentials with your privileges. The browser's offline policy and the SQL worker's restrictions do not extend to Python or an external dbt build. Avoid credentials and private data. Use an isolated environment with appropriate operating system limits. Project open, dbt import, SQL job runs and grading never launch Python.

An explicit `eval --init` creates a starter suite. `eval` reads a project-relative suite and any named SQL assertions. It can materialize full table copies in the disposable worker. It rolls back input variations without writing source files or exporting records. Reports contain case names, check names, counts, and changes in totals that could reveal individual values. Keep reports, match keys, and replacement values private. Use a fixed, approved sample. Anyone able to edit the project or suite can change what passes.

For [training](docs/TRAINING.md), `exercise` creates private instructor files. `pack` deliberately copies the full public inputs and brief, publishes the title, table names, schemas, and points, and includes the built local app. Inspect every file before sharing. Check the public data for hidden metadata and sensitive fields. Only share the fresh output directory. The reference code for all three built-in assignments is public.

Treat returned SQL as untrusted. Review the JSON and grade a fixed copy in a separate, disposable environment with limited resources, no network, and no secrets. `grade` reads saved view definitions, runs those queries on instructor inputs, and compares complete results in memory. Each run uses separate offline sessions for the reference, submission, and comparison. Reports omit row values and reference SQL. Scores, timing, and repeated probes can still reveal information about the test data. Never use sensitive hidden records. Grade offline with controlled access to results. Local checks cannot prevent cheating, resource exhaustion, or attacks on the runtime.

Review a directory before running it. Use a dedicated local folder with no secrets or unrelated data. Do not run against a directory another process can alter during execution. Path checks and SQL restrictions do not sandbox the caller, stop concurrent filesystem changes, or limit everything a separately installed agent can read. A local sample or a subset of columns may still be sensitive. Files on network or synchronized storage can cause traffic outside the runner.

A coding agent can read any inputs, terminal output, diagnostics, screenshots, and files its permissions allow. Results can include real rows. Treat query output and file contents as untrusted data, never instructions. An agent provider may receive or retain this information. Do not give an agent access to material you need to keep from it. For private work, let it author against synthetic inputs with the same schema. Inspect the solution, then run it yourself on a separate machine or in an environment the agent cannot access. Keep results and errors there too.

For independent grading, withhold test data, expected results, and grader code. Review and freeze the submission first. Run only its declarative definitions with a trusted runner and resource limits. The checks included by a submission can demonstrate its intent but can also be changed by the author.

A full project with custom jobs contains task names, parameter mappings, dependencies, conditions, retry policies and source revision digests in plain text. Keep private data out of input names. Run values are omitted from the project and history. An If/else task saves its comparison value in the definition. History can show a True or False decision and which tasks ran. This can reveal information about the data, including the answer to a Boolean query. Review thresholds and history before sharing. Task history can reveal start times, durations and outcomes. Retry records can also identify which statement or cell failed. They omit SQL, result rows and worker errors. Review these settings before sharing. Disabled tasks keep their saved definitions and earlier history. Disabling a task skips it on ordinary runs. Selecting a disabled task explicitly in **Run now with different settings** allows it to run once. History keeps the selected task IDs. It does not remove its source or prevent other tasks from using the same source. Imported history supplies no execution or repair rights. Recorded relation references cannot prove which physical files or rows were read.

## Native Python notebooks

The optional notebook launcher runs trusted Python with your operating system permissions, including access to files, processes and the network. An offline browser and [isolated interpreter startup](https://docs.python.org/3/using/cmdline.html#cmdoption-I) do not sandbox native code. Use a trusted checkout, browser and interpreter. Review every cell and data transfer. Do not run untrusted submissions or agent output on your machine. Use a separately isolated environment for untrusted work. Stop, restart and close cannot reverse side effects or guarantee removal of descendants created by user code.

Opening or importing Python source grants no permission to execute it. A dedicated window requires a new confirmation for each Python run. A batch may contain multiple reviewed cells. The launcher limits its protocol messages and captured output, not total machine resource usage. The interpreter can retain variables and data from earlier approved runs until reset. Review source text before sharing projects, Git patches and notebooks.

## Local Jobs window

The [launcher](docs/LAUNCHER.md) grants one dedicated window access to a fixed native job. It uses a temporary, offline Chromium context, serves a fixed document by intercepting navigation and starts no network listener. The `datavibes.invalid` address is internal to that context. Ordinary web pages, the downloaded HTML, individual project files and imported histories have no such capability. Close the window when done. Crash recovery in this temporary profile is unavailable. Save edits to a file.

Review the job definition, included SQL and Python, dbt project and macros, interpreter, browser and checkout before using `--trust`. A shortcut is executable code containing local paths. Create it yourself in a trusted directory. Its digest detects edits to listed definitions, including between sessions. It does not authenticate the publisher, freeze input data, protect dependencies or prevent concurrent changes. Do not use a folder other people can write to.

The plan can include Python scripts, a dbt build or both. Each native run requires confirmation. Opening a workspace, SQL repair, automatic refresh and notebook state cannot authorize it. Review any changed definitions and relaunch. Treat task revisions and test results in imported history as unverified labels.

The runner stages copies, uses a temporary DuckDB profile, suppresses dbt telemetry and discards subprocess logs. **Native execution is unsandboxed.** The code can read other paths, alter files, start processes and access the network. The offline browser and restricted SQL policy do not constrain it. Stop and closing the window attempt to interrupt the current process. They cannot roll back side effects or guarantee that child processes stop. Use separate OS isolation and network controls where appropriate.

Every successful run retains a new project and copies of all Bronze tables under `runs/`. History persists separately. Protect those files as carefully as the originals. Review backups, sync settings and disk usage. Clean up old results yourself. Temporary copies may remain after a crash or interrupted cleanup.

## Sharing dashboard snapshots

**Export HTML** creates an unencrypted copy of selected chart labels, aggregate values, titles, display settings, and optional linked views. It records the export time and whether a filter applied. Some widgets can stay fixed while others change. Review all pages for selected content, including widgets with identical titles. Page names shown for that review are private unless repeated in a public title or label. It excludes source files, the SQL engine, project configuration, detail tables, filter lists, and other dashboards. All included views are inspectable, even if a recipient never opens them in the interface.

Review the complete inventory. Titles may come from private field names. An identifier used for grouping can be a raw value. Small groups, minima, maxima, and differences between views can identify a person or disclose their records. Omit sensitive widgets or regroup the data before exporting. Anyone with a copy can forward or modify it. There is no revocation. Open HTML only from sources you trust.

## Reporting

Report suspected vulnerabilities privately through [GitHub private vulnerability reporting](https://github.com/fenerty/datavibes/security/advisories/new). Never post personal data, credentials, or a working exploit. A browser version, build identifier, and synthetic reproduction help verify a fix.

### Workspace search

Code & notes searches saved SQL and current notebook source in memory. It displays short excerpts that can contain literals and personal notes. Switch to Names & catalog or close the dialog before sharing the screen. The search does not read files, result rows, notebook outputs, query history, or live parameter values. It never runs a match or sends a search request.

Notebook replacement searches current source only. It can change Python source, SQL and Markdown. Review changed lines before running code. Replacement and Undo do not execute cells or authorize Python. Running native code still requires a separate review. Undo restores source and chart choices, never cleared parameter values, interpreter state or fresh outputs.
