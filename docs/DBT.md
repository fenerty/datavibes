# Import a compiled dbt project

To run Python, dbt build and SQL from **Jobs**, see the [local launcher](LAUNCHER.md). The following instructions cover importing existing artifacts.

Use your trusted dbt environment to compile or build the project. The local CLI reads the resulting artifacts and creates ordinary editable SQL files, catalog notes and checks. The browser needs only the saved project and the Bronze inputs you choose. No Python runtime, dbt packages, macros, credentials or profiles ship with the workspace.

## Import a model

1. Follow [CLI setup](CLI.md#setup) and run `node cli/datavibes.cjs init .work/orders`. Declare your inputs in `datavibes.json` using the [project format](CLI.md#author-a-project). For this example use `{"name":"orders","file":"data/orders.parquet"}` in the inputs array and place that Parquet file in `data/`.
2. Put the trusted build's [manifest.json](https://docs.getdbt.com/reference/artifacts/manifest-json) and, if available, the matching [run_results.json](https://docs.getdbt.com/reference/artifacts/run-results-json) in `.work/orders/target/`. Review the compiled SQL and documentation. Artifacts can include private SQL, comments, filenames, environment details and identifiers. Keep the directory private.
3. Map the source and optionally choose a different output layer in `.work/orders/dbt.json`. Use the full unique IDs from the manifest. Omit unused entries.

```json
{
  "sources": {"source.shop.raw.orders": "bronze.orders"},
  "models": {"model.shop.order_totals": "gold.order_totals"}
}
```

4. From the datavibes checkout run

```sh
node cli/datavibes.cjs dbt .work/orders --target target --file dbt.json --json
node cli/datavibes.cjs validate .work/orders --json
node cli/datavibes.cjs run .work/orders --json
```

Open the resulting `orders.datavibes.json` under **Project → Open project** and reconnect the Parquet input. Choose the model in **Catalog** to inspect documentation, lineage and the editable definition. A data test creates an inspectable Gold exceptions view. Any returned row fails its CLI check. A dashboard can count those rows directly. Select **Jobs** to see the import, follow dependencies or rerun the checks against replacement inputs. In **Jobs**, compare the imported data test with a later workspace run. The import reports its Gold exceptions scan and Boolean check as a single test. A normal workspace run lists the scan and check separately.

## What transfers

- The importer targets compiled DuckDB SQL views and tables in manifest schemas v9 through v12. Use a complete build or compile. If you supply run results, their invocation ID must match and every node must have succeeded. A successful compile only establishes that dbt compiled the SQL. The import runs the tests locally even if dbt already ran them. A table becomes a view on your current inputs. Each model defaults to `silver.<alias>`. Use `models` to choose a Silver or Gold name. Either schema can read the other when the mapped dependencies agree with the manifest and contain no cycles. Use qualified dbt relations in FROM and JOIN clauses and explicit `sources` mappings. Map each source to an existing local file table by its qualified name, such as `sales.receipts`. Native Jobs still require bare Bronze input aliases in the project manifest.
- To replace a simple literal `read_parquet('exports/orders.parquet')` table reference, add `"parquet":{"exports/orders.parquet":"bronze.orders"}` to the mapping file. The exact string serves only as a lookup key. The importer never opens that path. It reads the corresponding file declared in `datavibes.json`. Omit `--file` if no mappings are needed.
- Supported [data tests](https://docs.getdbt.com/docs/build/data-tests) count failures and require zero rows. Custom thresholds, warning semantics, limited results, hooks, incremental models, seeds, snapshots, Python, unit tests and unsupported SQL need their original environment. Keep these in your own dbt build. Unsupported node types, uncompiled nodes and nonstandard [failure settings](https://docs.getdbt.com/reference/resource-configs/severity) block import. A local pass only covers the mapped SQL and the selected inputs.
- Each data test becomes `gold.<test name>_exceptions` and a CLI check. The first 52 characters of the test name determine the view name. The check uses up to 63 characters. Give long, similar tests distinct names to avoid collisions.
- Model and column descriptions and tags become catalog annotations. Actual dependencies and column lineage come from the workspace engine. Inspect partial column traces before relying on them.

## Trust and publication

Reordering view entries in the project manifest alone does not prevent a repeat import. Keep the generated files, name mappings and checks intact. Datavibes refuses to overwrite local edits.

Use a dedicated local directory. Keep the manifest under 32 MB, run results under 16 MB and mapping file under 1 MB. Use at most 1,024 views including up to 64 data tests. The shared 2 MB project limit also applies. Artifact ingestion never runs dbt or executes Jinja. Explicit mapping, a bounded artifact size and the ordinary offline query policy limit what is accepted. The CLI checks dependencies, local tests and the resulting project before replacing its manifest. The generated SQL lives under `dbt-import/`. A failed check leaves your previous manifest intact. Reimporting identical definitions verifies the current inputs. For changed definitions, import in a new directory and compare with your edited SQL before adopting them. To refresh only the data, use your normal workspace or CLI refresh workflow.
