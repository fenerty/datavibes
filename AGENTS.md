# datavibes

Read README.md, docs/PRODUCT.md, docs/ARCHITECTURE.md, SECURITY.md, and CONTRIBUTING.md before making changes. Follow the review checklist. Keep scope and observed behavior distinct. Preserve the portfolio workspace's visual language. Keep the application independent of the portfolio checkout.

Keep user data local. Never include personal files, working recipes, tokens, or generated builds in commits. Use synthetic test data. Do not introduce remote requests, telemetry, automatic storage, or dynamic code execution in a user session. Use browser-level tests rather than desktop control whenever possible.

Use branches and focused commits. Document architecture changes first and update tests with each behavior change. Record uncertainties. Do not claim checks that did not run.

Treat the [visual guide](site/guide/index.html) as part of every UI or UX change. Before committing, compare the affected steps, labels, layout, and results with the running app. Update the guide and recapture affected screenshots with the [local workflow](CONTRIBUTING.md#visual-guide). Include these in the same change or PR. For a new workflow, add a reproducible synthetic example. Name the chapters checked in the PR or commit, or explain briefly why the change has no guide impact. Never capture a personal workspace.
