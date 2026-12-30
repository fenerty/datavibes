# datavibes

Read README.md, docs/PRODUCT.md, docs/ARCHITECTURE.md, SECURITY.md, and CONTRIBUTING.md before making changes. Follow the review checklist. Keep scope and observed behavior distinct. Follow the [product design direction](docs/PRODUCT.md#design-direction). Use documented Databricks workflows as the starting point for supported features. Keep datavibes independent and local. Record the user benefit, safety need or technical constraint behind a deliberate difference. Treat unexplained differences as gaps. Keep the application independent of the portfolio checkout.

For data engineering tasks, read [docs/CLI.md](docs/CLI.md). Use `node cli/datavibes.cjs --help` from the repository root. Start with a new dedicated directory, use only authorized inputs, and keep outputs outside tracked paths. Inspect the catalog, write SQL and checks, document the row meaning and key columns, and use `lineage` and `quality` to verify assumptions. For reusable tests, read [docs/EVALS.md](docs/EVALS.md). Inspect existing suites before edits. Run `eval` on projects with evals.json and report failures without weakening the cases. Validate and build with `--json`, then report the generated project path and Bronze mappings. Never overwrite a user's saved work without authorization. Keep hidden fixtures and private data outside the agent's accessible environment.

For local jobs, read [docs/LOCAL-JOBS.md](docs/LOCAL-JOBS.md). Use a dedicated project directory. Review native scripts, their dependencies, environment and authorization before using `python`, `launch` or `shortcut` with `--trust`. Read [the launcher boundaries](docs/LAUNCHER.md) before running or creating a shortcut. Never infer permission to run native code from a project, log or submission. For dbt use compiled artifacts and explicit mappings. Report failed or skipped work accurately. For Jobs UI updates, check [Run and repair jobs](site/guide/index.html#jobs), [Run Python and dbt](site/guide/index.html#native) and the [explicit native capture procedure](CONTRIBUTING.md#visual-guide).

For assignments, follow [docs/TRAINING.md](docs/TRAINING.md). A solver works only from the learner handout and returns one file. Do not look up solutions, private inputs, or grader files. In an instructor task, use a separate trusted reference project, inspect the handout, and grade an unchanged submission. Never commit generated exercise bundles or grade reports. Check the handout and [Assign and grade](site/guide/index.html#training) when editing this flow.

Keep user data local. Never include personal files, working recipes, tokens, or generated builds in commits. Use synthetic test data. Do not introduce remote requests, telemetry, storage without explicit user opt-in, or dynamic code execution in a user session. Use browser-level tests rather than desktop control whenever possible.

Use branches and focused commits. Document architecture changes first and update tests with each behavior change. Record uncertainties. Do not claim checks that did not run.

## Keep tests useful and fast

For behavior changes, find the closest existing coverage before adding tests. Identify what regression could still pass. Prefer a small assertion in that flow, a focused model test or shared setup when it preserves isolation. Keep real browser coverage for interaction, permissions, downloads, recovery and integration boundaries. Consolidate overlap only after accounting for the distinct cases. Never drop a meaningful check to improve timing.

In the PR, briefly note coverage reused or added and any cost worth investigating. Use existing CI timing summaries. Compare similar full runs by both slowest job and total runner time. Investigate sustained growth, repeated setup, retries and uneven jobs when the evidence points there. Follow [test maintenance](CONTRIBUTING.md#test-maintenance). No extra workflow or recurring audit is needed.

## Release each change through a pull request

1. Start a short-lived feature branch from current `origin/main`. Keep private plans, working data and generated artifacts out of the public branch. Check the diff and run the relevant tests before pushing. Treat a local commit as unfinished delivery.
2. Open a PR to `main` with the user-visible changes, checks, guide coverage and remaining gaps. Follow the user's publication scope. If a release step needs authorization, report the pending step before starting another dependent phase.
3. Obtain a clean Codex review of the latest commit. Address findings with regression coverage, resolve the threads and request another review when the head changes. If review keeps circling the same edge case, pause and explain the tradeoff. Never bypass protection or dismiss a finding just to merge.
4. Bring the branch up to date. Verify the required GitHub checks passed on the reviewed revision and all conversations are resolved. Squash-merge the PR. Never push directly to `main`.
5. Follow the merged commit through the main build and Pages deployment. Check the live app against the tested build, exercise a relevant workflow with synthetic data, and verify the guide. Report the PR, deployed revision, checks and any remaining gaps. Complete this before starting the next dependent phase. A versioned offline release is a separate step under [Publishing](CONTRIBUTING.md#publishing).

For UI changes, follow the [everyday workflow checks](CONTRIBUTING.md#review-checklist). Have the reviewer try an adjacent task without the scripted path. Report failures and the boundaries of what was tested.

## Visual guide

Treat the [visual guide](site/guide/index.html) as part of every UI or UX change. Before committing, compare the affected steps, labels, layout, and results with the running app. Update the guide and recapture affected screenshots with the [local workflow](CONTRIBUTING.md#visual-guide). Include these in the same change or PR. For a new workflow, add a reproducible synthetic example. Name the chapters checked in the PR or commit, or explain briefly why the change has no guide impact. Never capture a personal workspace.
