# Working with your own agent

**Design proposal.** The current app has no agent connection or AI service. The first experiment should let a person turn a question into an editable dashboard without uploading the project or any records. Keep the normal workspace usable without an agent.

## The experience to aim for

> Take the cycling exports I drop in a folder. Count each ride once, show miles and rides by month, and prepare a dashboard I can send to my riding group.

The person chooses a folder in datavibes and explains what counts as one ride. The agent proposes the work. Datavibes checks the proposal against the chosen data, calculates the results, and opens the familiar pipeline and dashboard for review. If IDs conflict, explain which decision is needed. Only the person can approve the change and take the HTML file out of the workspace.

The next month should need no agent at all. The saved project owns the working pipeline, dashboard, and export settings. Refresh, review any exceptions, then regenerate the report. Ask the agent again when the question or the source changes.

## Start with one Gold table

Build the smallest useful part first. Add **Design with my agent** beside **Create dashboard** for a saved Gold view.

1. **Describe the data.** Ask what one row represents. Suggest field roles from types and let the person pick fields, replace sensitive names with descriptions, confirm units, and enter a goal. Show the exact text before it leaves the tab. A field name or a goal can itself be private.
2. **Ask for a design.** Offer a copyable request and a small JSON file for an agent of the person's choice. Include the approved descriptions, broad types, row meaning, supported operations, limits, and a response example. Keep the real name mapping and source revision in this tab. Send nothing automatically.
3. **Preview a proposal.** Paste the response or choose its file. Check it as untrusted input. Resolve only the permitted fields. Compile to ordinary dashboard controls and read-only SQL. Show the real chart, totals, assumptions, and any checks that failed. Let the person edit the controls or open the SQL.
4. **Keep or discard.** Apply creates a new dashboard. Discard changes nothing. Use the existing project and HTML review flows to save and share. An agent proposal cannot replace an existing definition, grant access, or approve an export.

For example, one row of the cycling Gold view represents one accepted ride. A person might choose to describe two fields and withhold the ride ID. The following documents illustrate a proposed contract. They are not project files and cannot be imported today.

```json
{
  "version": 1,
  "request": "R1",
  "goal": "Show how far I rode and how many rides I took each day.",
  "source": "G1",
  "oneRow": "One accepted ride",
  "fields": [
    {"id": "F1", "description": "Day of week in riding order", "type": "category"},
    {"id": "F2", "description": "Ride distance", "type": "number", "unit": "mi"}
  ]
}
```

```json
{
  "version": 1,
  "request": "R1",
  "createDashboard": {
    "title": "My riding week",
    "source": "G1",
    "widgets": [
      {"kind": "counter", "op": "sum", "measure": "F2", "title": "Total miles"},
      {"kind": "counter", "op": "count", "title": "Rides"},
      {"kind": "bar", "op": "sum", "measure": "F2", "group": "F1", "title": "Miles by day"},
      {"kind": "bar", "op": "count", "group": "F1", "title": "Rides by day"}
    ]
  }
}
```

The agent can choose this layout without knowing a single distance. Datavibes should calculate **91 miles over five rides** on the built-in example. The two daily charts must reconcile to the counters. If the source instead has one row per month, counting rows counts months. Require the ride count field and sum it. Never average averages without the weights.

## What to build next

| Step | What the user can ask | What datavibes should do |
| --- | --- | --- |
| Gold dashboard proposal | “Show my energy use by month.” | Check dates, units, and grain. Sum usage, flag a cumulative meter reading that needs a different calculation. |
| Typed pipeline proposal | “Combine my monthly workout exports.” | Propose append, conversions, duplicate key, and Gold grouping. Use the pipeline builder and show excluded rows and conflicts before applying. |
| Quality checks | “Why did this month's totals change?” | Compare local refresh counts and totals on the same basis. Separate file changes from changed transformation rules. Report missing comparison data honestly. |
| Local agent tools | “Refresh my approved project and prepare my usual report.” | Return a local preview and a status. Pause for conflicts, removed groups, or renewed access. Leave publication to the person. |

### Implementation choices

- Use a small, versioned, strict schema distinct from `.datavibes.json`. Reject unknown operations, raw SQL, URLs, file paths, scripts, extra fields, unsupported versions, excessive nesting or size, and references outside the request. Bind each real request to a fresh session identifier and catalog revision. Expire it on refresh, close, reset, or apply. Reject stale proposals.
- Translate accepted proposals into the same structures used by the visual editor. Reuse `readBoards`, `validateBoards`, `dashboardSQL`, and the worker. Use a candidate session for pipeline changes. Apply only a fully checked proposal. Maintain one interpretation of a metric across the UI and any future tool.
- Prefer a local preview over returning query results to a model. By default the agent receives structural status such as `NEEDS_KEY` or `SCHEMA_CHANGED`. A separately approved aggregate excerpt may be helpful for follow-up questions. Preview the exact disclosure, including labels. Limit repeated overlapping queries that could reveal individual values.
- After proving the workflow, consider a separately installed adapter using [MCP standard input and output](https://modelcontextprotocol.io/specification/latest/basic/transports). A compatible agent could launch it locally without an HTTP listener. Give the adapter a scoped project session through a trusted local picker. Start with tools for describing approved fields, validating a proposal, and preparing a preview. No general shell, arbitrary SQL, or filesystem tool. The browser download stays self-contained.

## Trust and acceptance tests

Treat the connected agent as a separate recipient. A cloud model, chat history, or a file-sync provider may retain what the user gives it. A local adapter alone cannot promise that a model runs locally. Do not send the entire project by default. It can contain SQL literals, drafts, input rules, and private export filters. Broad filesystem access separately granted to an agent is outside the app's control.

Keep permissions for reading sources, disclosing information, changing a project, and publishing separate. A saved export setup grants none of these. Grant read access only to the inputs the person picked, for this task, with a visible stop control. Treat headers, values, filenames, and agent output as data. Never interpret their instructions as authorization. See the [MCP guidance on human control of tools](https://modelcontextprotocol.io/specification/latest/server/tools) and [OWASP guidance on indirect prompt injection](https://genai.owasp.org/llmrisk/llm01-prompt-injection/).

Before calling the experiment successful, test all of the following with synthetic data.

- A first-time user receives a useful, editable dashboard with no SQL entry. The cycling example distinguishes 104 miles with duplicates, 91 after matching ride IDs, and the incorrect 78 from adding distinct distances.
- A private marker in a row, draft, file path, hidden field, or saved linked group never enters the outgoing request, status, or logs. A malicious header cannot trigger a tool call.
- A forged field, stale proposal, mixed units, unsupported calculation, or conflicting key cannot change a working project. The person can fix the issue without starting over.
- Closing the agent and reopening the saved project still supports refresh and a reviewed HTML download. Re-running a proposal creates no duplicate work without explicit approval.
