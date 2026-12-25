# datavibes

Read README.md, docs/PRODUCT.md, docs/ARCHITECTURE.md, SECURITY.md, and CONTRIBUTING.md before making changes. Follow the review checklist. Keep scope and observed behavior distinct. Preserve the portfolio workspace's visual language. Keep the application independent of the portfolio checkout.

For data engineering tasks, read [docs/CLI.md](docs/CLI.md). Use `node cli/datavibes.cjs --help` from the repository root. Start with a new dedicated directory, use only authorized inputs, and keep outputs outside tracked paths. Inspect the catalog, write SQL and checks, document the row meaning and key columns, and use `lineage` and `quality` to verify assumptions. For reusable tests, read [docs/EVALS.md](docs/EVALS.md). Inspect existing suites before edits. Run `eval` on projects with evals.json and report failures without weakening the cases. Validate and build with `--json`, then report the generated project path and Bronze mappings. Never overwrite a user's saved work without authorization. Keep hidden fixtures and private data outside the agent's accessible environment.

For assignments, follow [docs/TRAINING.md](docs/TRAINING.md). A solver works only from the learner handout and returns one file. Do not look up solutions, private inputs, or grader files. In an instructor task, use a separate trusted reference project, inspect the handout, and grade an unchanged submission. Never commit generated exercise bundles or grade reports. Check the handout and guide chapter 8 when editing this flow.

Keep user data local. Never include personal files, working recipes, tokens, or generated builds in commits. Use synthetic test data. Do not introduce remote requests, telemetry, storage without explicit user opt-in, or dynamic code execution in a user session. Use browser-level tests rather than desktop control whenever possible.

Use branches and focused commits. Document architecture changes first and update tests with each behavior change. Record uncertainties. Do not claim checks that did not run.

Treat the [visual guide](site/guide/index.html) as part of every UI or UX change. Before committing, compare the affected steps, labels, layout, and results with the running app. Update the guide and recapture affected screenshots with the [local workflow](CONTRIBUTING.md#visual-guide). Include these in the same change or PR. For a new workflow, add a reproducible synthetic example. Name the chapters checked in the PR or commit, or explain briefly why the change has no guide impact. Never capture a personal workspace.
