# Working on datavibes

Start with [the brief](docs/PRODUCT.md), [architecture](docs/ARCHITECTURE.md), and [security boundaries](SECURITY.md). Explain the user problem before adding a feature. If the proposal changes data flow, execution privileges, persistence, or dependencies, record the decision and tradeoffs first.

Use a short-lived branch from main. Make focused commits. Open a pull request with the reason, user-visible behavior, checks run, and known gaps. Keep generated builds, source data, projects, profile traces, secrets, and private screenshots out of Git. Use deterministic fixtures or synthetic rows in tests. Record upstream terms before introducing third-party assets.

## Review checklist

- For UI or UX changes, complete the [visual guide review](#visual-guide) in the same change. Include the affected chapters in the PR or commit.
- Test everyday use before following the guide. Ask a reviewer to complete one adjacent task without scripted clicks. Try the expected shortcut, edit after success, make a mistake, inspect prior output, undo, retry, switch tabs and return. Check focus, visible actions and stale data at each transition. Record untested steps and gaps in the PR. Add a regression for each fix.
- Follow the [design direction](docs/PRODUCT.md#design-direction). For a changed interaction, cite the relevant Databricks documentation or describe the observed comparison. Check where the action lives, what it affects and what stays visible afterward. Name any deliberate difference and the user benefit or constraint. Document unresolved gaps and any comparison you could not perform.
- Test on desktop and at narrow widths, with keyboard navigation, visible focus and both themes. Inspect error and empty states. For changes to examples or data workflows, also try unrelated synthetic input such as an orders file. Check that an example's column names, teaching steps and visual conventions do not become accidental requirements.
- Reconcile input, accepted, excluded, and exported counts. Preserve leading zeroes and exact decimals. Exercise duplicates, conflicting identifiers, missing values, cancellation, invalid SQL, and results longer than the preview.
- Compare dashboard figures to the full source queries, including groups outside the preview. Test linked filters, fixed comparisons across pages, keyboard selection, edits, reset, folder refresh, and project reopen. Check that only explicitly saved export restrictions and linked groups persist. Test a group that changes rank and another that disappears. Keep temporary filter choices, results, and generated HTML out of the project.
- Inspect a downloaded dashboard in a fresh offline browser. Compare all views to the reviewed values, including any linked or clipped groups. Verify that unique markers from private rows, SQL, filter options, and omitted widgets are absent from the entire HTML. Test markup in titles and labels.
- Test with network access disabled and inspect requests and storage separately. Confirm that resets clear session state, imports cannot execute code, and no rows appear in logs or URLs.
- For saving changes, check that a fresh profile creates no recovery or recent workspace database. Exercise file autosave, recovery and remembering a workspace independently and together. Check a committed draft before an abrupt close, reconnect, paused writes, a second writer, deletion and cancellation. Test startup with and without connection permissions, changed inputs, and Forget. Check for raw data in storage. Record when native pickers were simulated.
- Build from a clean checkout with locked dependencies. Review runtime versions and notices, and record what actually ran. Do not label a release verified when a required check is missing.

Keep the app small. Avoid speculative abstractions, unused controls, bundled personal datasets, and new dependencies for functions already provided by the browser. Update examples and user-facing limitations alongside behavior.

## Visual guide

Check [the guide](site/guide/index.html) whenever controls, steps, layouts, defaults, or visible results change. Update the affected instructions and image descriptions. Capture any changed screen from the current build. If a change has no visible guide impact, state why in the PR or commit. No need to regenerate unrelated images.

1. Set `DV_BROWSER` to the executable for Chrome or Edge as for the tests. Run `pnpm build`.
2. Choose the affected examples below. Combine groups in one command or run `pnpm guide:capture` for all browser-only examples. The runner uses offline browser contexts, synthetic exercise data and a simulated folder picker. The two native groups require separate, explicit commands.
   - Run `pnpm guide:capture home workspace` for the first visit, [Cycling](site/guide/index.html#build), dashboard editing, saving and sharing. Use `pnpm guide:capture cycling` for [the offline report](site/guide/index.html#offline-report). It checks both distance groups and Reset using the same download as the landing page.
   - Run `pnpm guide:capture gate` for the [required refresh example](site/guide/index.html#quality-gate). Check the three-order dashboard after a duplicate ID, then retry with four distinct orders. Check chapters 9–11 together when changing refresh or export policy.
   - Run `pnpm guide:capture jsonl` for the [JSON Lines recovery example](site/guide/index.html#json-lines). Confirm that the incomplete third line blocks import and replacing just that file preserves the destination.
   - Run `pnpm guide:capture importing` to [import two ride CSVs](site/guide/index.html#pipeline) from a blank Home screen. Use `pnpm guide:capture schemas` for file tables and views in separate schemas.
   - Use `pnpm guide:capture pipeline` for the [standalone file exercise](site/guide/index.html#starter) and [sales and refunds](site/guide/index.html#join-sales). It appends the first two [ride files](site/guide/index.html#ride-files), checks repeats and verifies 91 miles after two refreshes with a renamed field. The join example checks how a left join adds a row and how Sum before join restores one row per sale.
   - Use `pnpm guide:capture formulas` for [calculated order lines](site/guide/index.html#calculated-columns). Verify the price rename, six lines, a $50 total and two excluded amounts.
   - Use `pnpm guide:capture detail branches` for [a filtered view](site/guide/index.html#detail-view) and [the two-store exercise](site/guide/index.html#pipeline-branches). Check the joined row counts, both summaries and the named reuse label.
   - Use `pnpm guide:capture objects git` for [workspace folders, tabs, SQL comparison and versions](site/guide/index.html#objects) and [Git review](site/guide/index.html#git-review).
   - Use `pnpm guide:capture resume protection` for [remembering a workspace](site/guide/index.html#resume), [autosave and recovery](site/guide/index.html#protect). The resume exercise starts with the saved Short rides query, remembers the workspace, verifies an edited query and its selection after reload, and captures the settings dialog and Home. It then forgets the browser copy. Test access to linked files separately on an isolated origin.
   - Use `pnpm guide:capture browser scope` for the inline catalog and [query schema](site/guide/index.html#query-schema). Run `pnpm guide:capture editor` for [SQL editing](site/guide/index.html#editor). It fixes a missing column with completion, runs a selected statement with two distance limits, checks the 36 and 91 mile totals and inspects query history. It filters five rides to two, checks a 55-mile selection and its 27.5-mile average, measures a fresh plan and reopens both a successful and a failed statement. It also creates a [query snippet](site/guide/index.html#snippets) from a selection, visits its defaults and checks the 54-mile total. The same group captures [Date range](site/guide/index.html#date-range) in the editor and [Run job](site/guide/index.html#job-dates). It checks two February trips, a reversed range, one leap-day trip and fresh job inputs without any native code.
   - Run `pnpm guide:capture notebook` for [SQL cells](site/guide/index.html#notebook), the failure state and [Databricks SQL import](site/guide/index.html#import-notebook). Use `pnpm guide:capture inputs` for [a parameter shared by two SQL cells](site/guide/index.html#notebook-inputs).
   - Use `pnpm guide:capture catalog impact` for [exact tag search](site/guide/index.html#catalog-tags) and [descriptions, tags, column lineage and expectations](site/guide/index.html#catalog), plus [saved consumers and run references](site/guide/index.html#workspace-impact).
   - Use `pnpm guide:capture direct transfer` for [a dashboard from a file](site/guide/index.html#direct-dashboard) and [a chart from SQL](site/guide/index.html#chart-to-dashboard). The transfer example checks the opening Cycling query’s three grouped totals in an independent dashboard.
   - Run `pnpm guide:capture calendar visuals taxi` for [date drill-down](site/guide/index.html#calendar-drill) and other date axes. Check both sides of New Year and both leap-day timestamps.
   - Run `pnpm guide:capture calculations` for the [tip rate and demand example](site/guide/index.html#dashboard-calculations). Compare 15.15% overall to 14.13% on busy days and verify reset.
   - Use `pnpm guide:capture threshold` for the [typed dataset example](site/guide/index.html#dataset-parameters). Verify the 3,023 default and 1,142 temporary total before resetting. Check the private project separately from reviewed HTML.
   - Run `pnpm guide:capture reports` for [the two-page rides exercise](site/guide/index.html#dashboard-pages). Use `pnpm guide:capture datasets visuals` for [Borough trips](site/guide/index.html#dashboard-data), mapped filters, [a fixed comparison](site/guide/index.html#widget-filters), [dependent choices](site/guide/index.html#filter-choices), pending changes, reset to defaults and charts.
   - Run `pnpm guide:capture folder parsing` for [monthly imports, refresh and reopen](site/guide/index.html#monthly-folder) and [semicolon-separated exports](site/guide/index.html#reader-options). Check the folder field review and test the downloadable samples against the capture fixtures.
   - Run `pnpm guide:capture repair` for a [failed workspace quality check](site/guide/index.html#repair), targeted repair and full verification. Use `pnpm guide:capture workflows` for the [branching job and five-run matrix](site/guide/index.html#job-designer). Check [Task details → Attempts](site/guide/index.html#job-attempts) for two failures in the fifth run. Then [clone Filter distance](site/guide/index.html#clone-task), check both branches and [disable the original](site/guide/index.html#disable-task). Verify the seventh run has three disabled tasks and no parameter prompt. Use `pnpm guide:capture conditions` to check [If/else conditions](site/guide/index.html#job-condition) against the Cycling example. Confirm that 30 and 25 select opposite routes. These examples run entirely in the browser.
   - Use `pnpm guide:capture taxi` for [NYC after dark](site/guide/index.html#nyc-taxi) using the five synthetic trips in the capture script. Keep public downloads out of automation and screenshots.
   - Use `pnpm guide:capture cli` for [generated projects and SQL edits](site/guide/index.html#cli) including the [Long rides query](site/guide/index.html#cli-datasets) from the CLI reference, `pnpm guide:capture evals` for [High Street and refund reconciliation](site/guide/index.html#evals), or `pnpm guide:capture training` for [assigning and grading](site/guide/index.html#training) High Street, Parcel Run and Daylight.
   - To capture the optional [Python notebook](site/guide/index.html#native-python), review [the synthetic cells](scripts/capture-python.cjs), set `DV_GUIDE_PYTHON` to an absolute path to a trusted interpreter and run `pnpm guide:capture python`. This explicitly launches native code with your permissions. Set `DV_TEST_PYTHON` separately to opt into the kernel and real notebook tests after reviewing the fixtures.
   - The optional `pnpm guide:capture jobs` runs the [native order example](site/guide/index.html#orders-lab) in a fresh temporary directory. Review [its script and dbt project](cli/jobs-example.cjs) first. Set `DV_GUIDE_PYTHON` and `DV_GUIDE_DBT` to absolute, trusted executable paths with [these dependencies](docs/JOBS-EXAMPLE.md). Only this explicit group launches Python and dbt. It verifies the exception rows, partial repair, comparison and complete totals. It also opens isolated Jobs windows for the combined plan and both standalone plans. It copies only the generated synthetic Parquet file to the dbt starter and verifies fresh tests separately from SQL replay. Check launch, cancellation, a changed definition and the ordinary SQL-only flow separately. The runner never opens an existing personal project.
3. For a new screen, add a capture to the matching script and [image list](scripts/guide-images.cjs), then use it in the guide. Review each changed PNG for legibility, private details, and correct results. Use only the synthetic examples.
4. Run `pnpm build` again to stage the guide. Check `dist/pages/guide/index.html` on desktop and at a narrow width. Follow the changed steps, check full-size image links, and run `pnpm test`. Commit guide changes alongside the feature.

The existing Pages test checks public files, links, and image loading. It never regenerates screenshots or compares pixels.

## Test maintenance

- Before adding a case, search nearby tests and guide fixtures. Name the failure it should catch. Prefer checking several related outcomes from one setup where failures stay diagnosable. Use a new test for an independent behavior or isolation requirement.
- Keep deterministic transformations and edge cases in small model tests. Exercise browser behavior in the existing offline harness. Share a browser within a file when safe, with a fresh context per test. Skip sample startup when a blank workspace suffices. Use observable state instead of sleeps.
- Check the existing Actions summaries when touching a slow path, moving files between jobs or adding expensive setup. Compare successful full runs on the same event. Look at the slowest job, summed runner seconds, lane imbalance and retries. A few long browser flows can matter more than many small assertions.
- If the last three comparable full runs are consistently about 15% above a healthy baseline in elapsed or runner time, inspect the slowest files and repeated setup. Also investigate recurring flakes or unusually large one-off jumps. Treat this as a prompt for judgment. Record material tradeoffs in the PR and verify equivalent findings after consolidation. Do not silently weaken isolation, skip failures or increase timeouts.
- Use a short note in the normal PR description for changes affecting test coverage. Routine prose edits need no extra report. No new CI job, test-count ceiling or calendar review.

## Verification

Run the [build and browser tests](README.md#development) with Node 24. CI uses a frozen lockfile, disabled install scripts, read-only repository permissions, and two builds with a hash comparison. The tests cover synthetic inputs only. Do not upload real workspaces or raw user errors to CI.

CI compares the exact checkout with its first parent. Only ordinary edits to the [listed prose files](scripts/ci-plan.cjs) qualify for reduced checks. These still cover two matching builds, test selection, licenses, the Pages and guide checks and a real offline worker run. New and deleted files, mixed changes, unknown history, site content and executable examples take the full path. Remove a file from the list before using it as a runtime, build or test input.

Full checks distribute all test files across three jobs. Timing estimates influence scheduling only. The required check verifies success and a matching offline checksum before publication. A new push to the same PR cancels superseded checks. Main independently selects and builds its own revision. It never downloads a PR artifact or infers that a green PR tested the final tree.

The timing summary adds top-level test time within each file. Files can overlap, so use the test runner's total duration for elapsed time.

For ordinary UI tests, `tests/helpers/browser.cjs` shares one sandboxed browser process per file. Each call creates an offline context and registers teardown on the test. Never reuse a page, storage, routes or workers across tests. Keep tests of browser lifecycle, permissions and profile recovery on dedicated launches. When repeated setup is costly, exercise the real storage or engine boundary directly between representative UI actions and assert the resulting state.

To reproduce the optional public checks, use the [dataset guide](docs/DATASETS.md). Place the January 2024 green taxi Parquet, household appliance CSV, and extracted Jersey City ride CSV in the ignored `.work/examples/` directory. Name them `taxi.parquet`, `energy.csv`, and `rides.csv`. Optionally add January 2024 yellow taxis as `yellow.parquet`. Run `node tests/public-data.cjs` with `DV_BROWSER` set. This uses the real importer and the guide’s SQL in a browser context with networking disabled.

Before releasing, inspect the network panel during import, queries, errors, exports, and reset with synthetic markers. Verify reload and history restoration. Check Chrome and Edge, another browser engine, keyboard use, and a physical narrow device. Record browser versions, artifact hash, known gaps, and dependency review. A pull request passing CI is only one part of this process.

### Reproducing a CI result

Use the revision that failed. From the repository root, install the locked dependencies, configure the browser and build as shown in [Development](README.md#development). Choose the command that matches the job.

| Question | Command |
| --- | --- |
| Which files take the most time across the full suite? | `pnpm test:timed` |
| Can I reproduce Workspace tests (2)? | `node scripts/test-suite.cjs 2` (use `1` or `3` for the other jobs) |
| Which tests run on a prose edit? | `node scripts/test-suite.cjs prose` |
| Does one affected file reproduce the failure by itself? | `node --test tests/objects.test.cjs` (substitute the failing file) |

The local job commands run tests against the existing build. CI also installs dependencies, builds, checks hashes and gates publication. Use the full suite after investigating a failure. If files pass alone and fail together, check for shared state, teardown and timing assumptions.

For a timing comparison, keep the browser, inputs, machine and concurrency fixed. Compare the same test names and expected skips. Measure elapsed time from the first check starting to the required check finishing. Sum running job durations separately to compare compute use. Publish time and retries belong in separate totals.

Before accepting a shortcut, replay a known failure on a disposable copy of the same revision. Verify that each suite passes on the clean copy and fails on the broken copy at the intended assertion. A timeout or browser launch error does not count as detection.

### Command line

Read [the CLI reference](docs/CLI.md) and keep its examples runnable. Preserve the browser's worker, query restrictions, catalog semantics, dashboard bindings, and project serializer. Keep the runner out of Pages and browser downloads. Never open project-provided executable code or traverse a data directory looking for files. The tests use temporary synthetic files. Include invalid input and failure recovery alongside the happy path. Test generated projects by opening, editing, saving, and reopening in the actual browser app. Keep catalog validation, quality SQL, and lineage shared between entry points. Exercise an unseen value beyond the preview and verify unsupported lineage is marked partial. CLI-only changes that affect the walkthrough need the same guide review.

## Publishing

Use the dedicated Pages custom domain `datavibes.apf.fyi` with HTTPS enforced. Keep the origin exclusive to datavibes because pages on the same origin can access remembered workspaces and file links. Pull requests run read-only checks. On a push to main, the workflow tests a clean build, verifies the list of public files, and uploads only `dist/pages/` for deployment. The deploy job alone can publish Pages. Keep local builds, sample inputs, and saved projects out of Git.

1. Check the [landing page](https://datavibes.apf.fyi/) and launch the workspace. Inspect the initial request, then try the cycling example, synthetic imports, and exports. Verify the deployed document matches the checked build.
2. To publish an offline version, download the **datavibes-offline** artifact from that successful main run within seven days. Extract it and check `sha256sum -c datavibes.html.sha256`. For Windows, compare `Get-FileHash .\datavibes.html -Algorithm SHA256` with the checksum file.
3. Draft a GitHub Release with a new version tag at the exact tested commit. Attach `datavibes.html` and `datavibes.html.sha256` under those names so the latest download links keep working. Include the checks run and known gaps. Publish it as the latest release only after both assets are ready.
4. Download the published HTML through the landing page, verify its hash again, and try it with networking disabled. Keep past releases intact.
