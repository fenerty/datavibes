# Working on datavibes

Start with [the brief](docs/PRODUCT.md), [architecture](docs/ARCHITECTURE.md), and [security boundaries](SECURITY.md). Explain the user problem before adding a feature. If the proposal changes data flow, execution privileges, persistence, or dependencies, record the decision and tradeoffs first.

Use a short-lived branch from main. Make focused commits. Open a pull request with the reason, user-visible behavior, checks run, and known gaps. Keep generated builds, source data, projects, profile traces, secrets, and private screenshots out of Git. Use deterministic fixtures or synthetic rows in tests. Record upstream terms before introducing third-party assets.

## Review checklist

- For UI or UX changes, complete the [visual guide review](#visual-guide) in the same change. Include the affected chapters in the PR or commit.
- Compare the workflow with the portfolio on desktop and check narrow layouts, keyboard use, and both themes. Inspect error and empty states.
- Reconcile input, accepted, excluded, and exported counts. Preserve leading zeroes and exact decimals. Exercise duplicates, conflicting identifiers, missing values, cancellation, invalid SQL, and results longer than the preview.
- Compare dashboard figures to full Gold queries, including groups outside the preview. Test linked filters, fixed comparisons across pages, keyboard selection, edits, reset, folder refresh, and project reopen. Check that only explicitly saved export restrictions and linked groups persist. Test a group that changes rank and another that disappears. Keep temporary filter choices, results, and generated HTML out of the project.
- Inspect a downloaded dashboard in a fresh offline browser. Compare all views to the reviewed values, including any linked or clipped groups. Verify that unique markers from private rows, SQL, filter options, and omitted widgets are absent from the entire HTML. Test markup in titles and labels.
- Test with network access disabled and inspect requests and storage separately. Confirm that resets clear session state, imports cannot execute code, and no rows appear in logs or URLs.
- For saving changes, check that a fresh profile creates no recovery or recent workspace database. Exercise file autosave, recovery and remembering a workspace independently and together. Check a committed draft before an abrupt close, reconnect, paused writes, a second writer, deletion and cancellation. Test startup with and without connection permissions, changed inputs, and Forget. Check for raw data in storage. Record when native pickers were simulated.
- Build from a clean checkout with locked dependencies. Review runtime versions and notices, and record what actually ran. Do not label a release verified when a required check is missing.

Keep the app small. Avoid speculative abstractions, unused controls, bundled personal datasets, and new dependencies for functions already provided by the browser. Update examples and user-facing limitations alongside behavior.

## Visual guide

Check [the guide](site/guide/index.html) whenever controls, steps, layouts, defaults, or visible results change. Update the affected instructions and image descriptions. Capture any changed screen from the current build. If a change has no visible guide impact, state why in the PR or commit. No need to regenerate unrelated images.

1. Set `DV_BROWSER` to the executable for Chrome or Edge as for the tests. Run `pnpm build`.
2. Run `pnpm guide:capture workspace` for manual pipelines, dashboard editing, and sharing, `pnpm guide:capture reports` for the two-page rides exercise in chapter 2, `pnpm guide:capture datasets visuals` for the Borough trips dashboard, mapped filters, pending changes, reset to defaults and charts, `pnpm guide:capture notebook` for the SQL notebook and its failure state, `pnpm guide:capture objects` for workspace folders, tabs and SQL comparison, `pnpm guide:capture protection` for autosave and recovering an unfinished query, `pnpm guide:capture folder` for import, refresh, and reopen, `pnpm guide:capture cli` for generated projects and SQL edits, `pnpm guide:capture catalog` for descriptions, tags, column lineage, and expectations, `pnpm guide:capture evals` for High Street and refund reconciliation, or `pnpm guide:capture training` for assigning High Street, Parcel Run, and Daylight and returning a graded project. Combine groups or omit them for all browser-only examples. The runner uses offline browser contexts, synthetic exercise data, and a simulated folder picker.
   - Use `pnpm guide:capture impact workflows` for the saved consumers and run references in chapter 6 and the branching job and five-run matrix in chapter 9.
   - Use `pnpm guide:capture resume` for chapter 12. It repeats the cycling exercise from chapter 11, remembers the workspace, verifies an edited query and its selection after reload, and captures the settings and Home dialogs. It then forgets the browser copy. Test access to linked files separately on an isolated origin.
   - Use `pnpm guide:capture editor` for chapter 13. It fixes a missing column with completion, runs a selected statement with two distance limits, checks the 36 and 91 mile totals and inspects query history. The walkthrough filters five rides to two, checks a 55-mile selection and its 27.5-mile average, measures a fresh plan and reopens both a successful and a failed statement.
   - Use `pnpm guide:capture branches parsing` for the two-store branch exercise and the semicolon-separated monthly exports. Check the joined row counts, both summaries, the named reuse label and the folder field review. Test the downloadable samples against the capture fixtures.
   - Use `pnpm guide:capture pipeline` for chapter 14. It imports the first two ride files from chapter 4, appends them, checks for repeats and verifies 91 miles after two standalone refreshes with a renamed field. A separate sales and refunds example checks how a left join adds a row and how Sum before join restores one row per sale.
   - To capture the optional Python part of chapter 10, review [the synthetic cells](scripts/capture-python.cjs), set `DV_GUIDE_PYTHON` to an absolute path to a trusted interpreter and run `pnpm guide:capture python`. This explicitly launches native code with your permissions. The standard capture skips both native groups. Set `DV_TEST_PYTHON` separately to opt into the kernel and real notebook tests after reviewing the fixtures.
   - The optional `pnpm guide:capture jobs` runs the native order example in a fresh temporary directory. Review [its script and dbt project](cli/jobs-example.cjs) first. Set `DV_GUIDE_PYTHON` and `DV_GUIDE_DBT` to absolute, trusted executable paths with [these dependencies](docs/JOBS-EXAMPLE.md). Only this explicit group launches Python and dbt. It verifies the exception rows, partial repair, comparison and complete totals in chapter 9. It also opens isolated Jobs windows for the combined plan and both standalone plans. It copies only the generated synthetic Parquet file to the dbt starter and verifies fresh tests separately from SQL replay. Check launch, cancellation, a changed definition and the ordinary SQL-only flow separately. The runner never opens an existing personal project.
3. For a new screen, add a capture to the matching script and [image list](scripts/guide-images.cjs), then use it in the guide. Review each changed PNG for legibility, private details, and correct results. Use only the synthetic examples.
4. Run `pnpm build` again to stage the guide. Check `dist/pages/guide/index.html` on desktop and at a narrow width. Follow the changed steps, check full-size image links, and run `pnpm test`. Commit guide changes alongside the feature.

The existing Pages test checks public files, links, and image loading. It never regenerates screenshots or compares pixels.

## Verification

Run the [build and browser tests](README.md#development) with Node 24. CI uses a frozen lockfile, disabled install scripts, read-only repository permissions, and two builds with a hash comparison. The tests cover synthetic inputs only. Do not upload real workspaces or raw user errors to CI.

To reproduce the optional public checks, use the [dataset guide](docs/DATASETS.md). Place the January 2024 green taxi Parquet, household appliance CSV, and extracted Jersey City ride CSV in the ignored `.work/examples/` directory. Name them `taxi.parquet`, `energy.csv`, and `rides.csv`. Optionally add January 2024 yellow taxis as `yellow.parquet`. Run `node tests/public-data.cjs` with `DV_BROWSER` set. This uses the real importer and the guide’s SQL in a browser context with networking disabled.

Before releasing, inspect the network panel during import, queries, errors, exports, and reset with synthetic markers. Verify reload and history restoration. Check Chrome and Edge, another browser engine, keyboard use, and a physical narrow device. Record browser versions, artifact hash, known gaps, and dependency review. A pull request passing CI is only one part of this process.

### Command line

Read [the CLI reference](docs/CLI.md) and keep its examples runnable. Preserve the browser's worker, query restrictions, catalog semantics, dashboard bindings, and project serializer. Keep the runner out of Pages and browser downloads. Never open project-provided executable code or traverse a data directory looking for files. The tests use temporary synthetic files. Include invalid input and failure recovery alongside the happy path. Test generated projects by opening, editing, saving, and reopening in the actual browser app. Keep catalog validation, quality SQL, and lineage shared between entry points. Exercise an unseen value beyond the preview and verify unsupported lineage is marked partial. CLI-only changes that affect the walkthrough need the same guide review.

## Publishing

Use the dedicated Pages custom domain `datavibes.apf.fyi` with HTTPS enforced. Keep the origin exclusive to datavibes because pages on the same origin can access remembered workspaces and file links. Pull requests run read-only checks. On a push to main, the workflow tests a clean build, verifies the list of public files, and uploads only `dist/pages/` for deployment. The deploy job alone can publish Pages. Keep local builds, sample inputs, and saved projects out of Git.

1. Check the [landing page](https://datavibes.apf.fyi/) and launch the workspace. Inspect the initial request, then try the cycling example, synthetic imports, and exports. Verify the deployed document matches the checked build.
2. To publish an offline version, download the **datavibes-offline** artifact from that successful main run within seven days. Extract it and check `sha256sum -c datavibes.html.sha256`. For Windows, compare `Get-FileHash .\datavibes.html -Algorithm SHA256` with the checksum file.
3. Draft a GitHub Release with a new version tag at the exact tested commit. Attach `datavibes.html` and `datavibes.html.sha256` under those names so the latest download links keep working. Include the checks run and known gaps. Publish it as the latest release only after both assets are ready.
4. Download the published HTML through the landing page, verify its hash again, and try it with networking disabled. Keep past releases intact.
