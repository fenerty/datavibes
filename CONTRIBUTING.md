# Working on datavibes

Start with [the brief](docs/PRODUCT.md), [architecture](docs/ARCHITECTURE.md), and [security boundaries](SECURITY.md). Explain the user problem before adding a feature. If the proposal changes data flow, execution privileges, persistence, or dependencies, record the decision and tradeoffs first.

Use a short-lived branch from main. Make focused commits. Open a pull request with the reason, user-visible behavior, checks run, and known gaps. Keep generated builds, source data, projects, profile traces, secrets, and private screenshots out of Git. Use deterministic fixtures or synthetic rows in tests. Record upstream terms before introducing third-party assets.

## Review checklist

- Compare the workflow with the portfolio on desktop and check narrow layouts, keyboard use, and both themes. Inspect error and empty states.
- Reconcile input, accepted, excluded, and exported counts. Preserve leading zeroes and exact decimals. Exercise duplicates, conflicting identifiers, missing values, cancellation, invalid SQL, and results longer than the preview.
- Test with network access disabled and inspect requests and storage separately. Confirm that resets clear session state, imports cannot execute code, and no rows appear in logs or URLs.
- Build from a clean checkout with locked dependencies. Review runtime versions and notices, and record what actually ran. Do not label a release verified when a required check is missing.

Keep the app small. Avoid speculative abstractions, unused controls, bundled personal datasets, and new dependencies for functions already provided by the browser. Update examples and user-facing limitations alongside behavior.
