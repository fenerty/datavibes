# Security and privacy

Use public or synthetic data while evaluating this project. There has been no independent security audit. Do not treat the workspace as an approved environment for regulated records, credentials, or confidential financial data.

## What the design protects

The browser workspace and offline download run entirely from a single document. Neither should send filenames, schemas, SQL, rows, results, errors, or usage events to a service. There is no data account or hosted query processor. Files enter through user selection. Queries run in a dedicated worker. Project state belongs to the tab. Saving a table, copying SQL, or saving a project is an explicit action.

## Opening the workspace

The [landing page](https://apf.fyi/datavibes/) and [web app](https://apf.fyi/datavibes/app/) use GitHub Pages. GitHub [logs visitor IP addresses](https://docs.github.com/en/pages/getting-started-with-github-pages/what-is-github-pages#data-collection). Following an external link or downloading a release makes an ordinary request to that host. The app itself needs only the initial document. Refreshing it can load a newer version and discard unsaved work.

The web version shares a browser origin with other pages at `https://apf.fyi`. A path does not isolate scripts or storage. You rely on the code served when you open it. For a fixed version, download `datavibes.html` from a [tagged release](https://github.com/fenerty/datavibes/releases), compare its SHA-256 digest with the release checksum, and open the file directly while disconnected. The checksum checks file integrity. It cannot protect against a compromised publisher.

## What it cannot guarantee

- A download host can see normal web request metadata. A tampered build can change behavior. Obtain the build from a trusted source and verify it before opening files.
- Browser extensions, operating system caches, crash recovery, clipboard managers, backups, and sync software may retain copies. Closing a tab or clearing the workspace cannot guarantee forensic erasure.
- A synced folder or network drive can transfer bytes outside the device. Check where downloads go. A full workspace is a plaintext file. It includes table aliases, column names, filters (including disabled ones), original and edited SQL, earlier pipelines, and inactive drafts. Text removed from the active query can still be present in the original. Review the download before sharing it. A definitions-only export can also contain private SQL literals and aliases.
- Reconnecting validates names and types, then restores the saved column order. It cannot verify that a same-schema file is the intended source. Review the mapping before running queries. Keep the original inputs if you need to reproduce earlier results.
- Full projects include dashboard names, titles, data sources, field names, and filter definitions. Temporary filter choices and results are excluded. Choosing **Edit SQL** on a filtered widget explicitly copies those choices into an editor draft. Check the draft before saving or sharing a project.
- **Save settings** and **Replace settings** explicitly keep the export's titles, selected widgets, linked group labels, and exact applied filter values in the full project. These can identify people or reveal a private selection even if the HTML omits the restriction itself. **New export** can use different filters. Check which scope is active before downloading. Removing the settings and saving again cannot change older files.
- Select a dedicated folder. The browser can grant access to more files than a rule matches. Some pickers supply a list that includes nested entries. datavibes filters to direct children, reads matched bytes, and keeps snapshots, content digests, and any directory handle in the tab. It requests read access only. Browser permission settings and folder sync remain outside the app. A saved filename pattern can reveal a filename. Check patterns and matches before opening a project from someone else.
- Treat files and SQL as untrusted. Use only sources you can evaluate. Malformed or expensive inputs may exhaust the tab. Do not assume SQL is safe solely because it begins with SELECT. See [DuckDB's security guidance](https://duckdb.org/docs/stable/operations_manual/securing_duckdb/overview).

## Using an external agent

**Design with agent** prepares a request for your chosen Bronze inputs or one Gold view. Datavibes makes no connection to an agent. **Copy request** puts the displayed text on your clipboard. **Download JSON** saves it as a plaintext file. Review your goal, row description, field descriptions, and units before sharing. The app includes broad field types, temporary IDs, instructions, and an example. It leaves out the local name mapping, filenames, join keys, records, counts, results, SQL, and project settings. Clipboard history and synced folders may retain your copy.

Give the agent only the reviewed request. Keep project files, data folders, screenshots, and local previews private. Use a conversation without access to your files or tools. An external service may retain messages or attachments. Datavibes cannot control permissions you grant separately or remove a copy you have shared.

Treat the reply as untrusted. Pasting or choosing a file runs no queries. **Preview dashboard** checks the current request, fields, and design, then runs app-generated queries locally. Check the titles, units, and totals before choosing **Add dashboard**. An accepted layout and its titles can appear in your saved project and subsequent exports. The request and response documents are excluded. A reply cannot authorize an export or replace an existing dashboard.

For a pipeline, you control the Source step. The reply cannot read more files, submit SQL, or choose additional inputs. **Preview pipeline** builds new views and a dashboard in a separate local session. The repeat check compares all original fields, including unselected ones, before projecting the selected columns. Unselected fields can therefore affect conflict counts. Check the results locally. Never send an error or preview containing real data to your agent. **Add pipeline and dashboard** applies the reviewed design together. Closing the review keeps your previous session.

See [both agent walkthroughs and response formats](docs/AGENT-WORKFLOWS.md).

## Sharing dashboard snapshots

**Export HTML** creates an unencrypted copy of selected chart labels, aggregate values, titles, display settings, and optional linked views. It records the export time and whether a filter applied. It excludes source files, the SQL engine, project configuration, detail tables, filter lists, and other dashboards. All included views are inspectable, even if a recipient never opens them in the interface.

Review the complete inventory. Titles may come from private field names. An identifier used for grouping can be a raw value. Small groups, minima, maxima, and differences between views can identify a person or disclose their records. Omit sensitive widgets or regroup the data before exporting. Anyone with a copy can forward or modify it. There is no revocation. Open HTML only from sources you trust.

## Reporting

Report suspected vulnerabilities privately through [GitHub private vulnerability reporting](https://github.com/fenerty/datavibes/security/advisories/new). Never post personal data, credentials, or a working exploit. A browser version, build identifier, and synthetic reproduction help verify a fix.
