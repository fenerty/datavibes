# datavibes

A personal SQL workspace for local files by [Austin P. Fenerty](https://apf.fyi/).

**How much did you ride last week?** Two overlapping exports can put you over a hundred miles even when the rides add up to 91. datavibes lets you inspect both files, decide what counts, and save the result. The same workflow can turn grocery receipts, energy readings, or activity logs into tables you can use again.

This project grew out of the [SQL workspace in Present on Admission: Standard Error](https://apf.fyi/poa-se/site/catalog.html). It takes inspiration from the Databricks SQL editor and uses DuckDB-Wasm. It is an independent hobby project with no affiliation with Databricks.

## Project status

Early development. This first commit records the design and privacy boundaries. No release has been approved for sensitive data.

- [Product scope](docs/PRODUCT.md) explains the first workflow and what belongs in the workspace.
- [Architecture](docs/ARCHITECTURE.md) defines how a local session runs.
- [Security and privacy](SECURITY.md) describes the trust boundaries and how to report a problem.
- [Contributing](CONTRIBUTING.md) describes the review and release process.
