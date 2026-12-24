# Product brief

**Can I turn my own exports into an answer I trust, then rerun the work next month?**

Build for someone who already keeps a spreadsheet and someone learning data engineering. Either should be able to finish a real task in one sitting. An engineer should be able to check the SQL, reproduce the result, and explain the decision that changed it.

## The first workflow

1. Start with a working example or choose local files. No account or tutorial gate. Show a readable table name before importing each file.
2. Expose the original records in Bronze. Preserve text identifiers, make file boundaries visible, and never modify the source. A view of a mutable file is only as reproducible as the copy the user keeps.
3. Turn a question about duplicates or types into a Silver view. Make the rule visible and editable as SQL. Distinguish missing keys and conflicting records from identical repeats. Leave ambiguous choices to the user.
4. Summarize validated records in Gold. Show totals, groups, and assumptions. A chart must disclose when it shows preview rows. A download must use the full query.
5. Save results to a new Parquet file. Let people take the logic with them and reconnect it to files they choose. Never persist their work by surprise.

The reference case has six rows across two files. The sum is 104 miles. Counting the repeated Thursday ride once gives 91. Counting each distance once gives 78 because two different rides cover 13 miles. Use those three answers to test changes to the workflow.

## Pipeline builder

A first-time visitor should be able to reproduce 91 from the original exports without typing SQL or naming any views. Keep the generated SQL in the normal editor throughout. On a fresh import, start with one file. Let the user stack matching exports or join two tables explicitly, select and convert fields, filter records, check repeats, and summarize by a category or calendar period. Show which records contribute to an answer and offer a way to inspect exceptions beyond the first page. Never guess that two personal exports should be combined or that a field is a unique key.

## Next month

Save from any step, even halfway through writing a query. In a fresh tab, open the downloaded project, choose the new files by their roles, and return to the same step or editor draft. Changing a filename should require no edits to the workflow. Keep unfinished changes distinct from saved views. A file mismatch should identify the affected input, let the user retry, and leave the existing workspace intact.

## Refresh a folder

Let a person drop monthly exports into one folder and update all related tables together. Show which files are in scope, how repeats are handled, and how the new totals compare. Refreshing the same files twice should leave the answer unchanged. A renamed copy, overlapping records, and a changed record with the same ID are different cases. Preserve the last working project until the person accepts a successful refresh. On reopen, request the folder once for all its tables.

## Dashboards

After saving Gold, let a person pick a table and start with a dashboard they can use immediately. Support more than one named dashboard. In Edit, provide field and calculation choices, counters, comparisons, trends, and detail tables. Keep the layout and source of each visualization visible. Allow inspection of the generated query and a path into the SQL editor. Make filters work across visualizations using the same table. Show scope, missing values, and display limits clearly.

Refresh the visible dashboard with the rest of the lakehouse. Reopening a project should restore the dashboard designs and active selection without storing chart data. A failed refresh, cancelled change, or incompatible view replacement must leave the last working dashboard available.

## Design a dashboard with an agent

Let someone ask their own agent for an editable dashboard without giving it the project, column names, or raw data. Start from one Gold view. The person writes a goal, what one row means, and descriptions for selected fields. Show the complete outgoing request for review. Accept only a bounded design in return. Run the calculations locally and show real values, assumptions, and generated SQL before adding a new dashboard. Keep the existing dashboard intact on failure or cancellation.

Publish a separate visual guide using real browser captures of the synthetic example. Keep it usable on a narrow screen and keep guide assets out of the workspace download. Maintain the guide as part of each visible change.

## Design a pipeline with an agent

Start with a question and the Bronze inputs chosen in Source. Let people describe the combined rows once, whether they are using a file, a folder table, matching exports, or an explicit join. Give the agent only a reviewed description and temporary field IDs. A single reply should build an editable Silver preparation, a Gold summary, and an attached dashboard without writing SQL or exposing records.

Show the actual calculations, counts, exceptions, and charts locally before accepting the whole design. Make it easy to spot a mistaken repeat key, invalid amounts, or a count of groups mistaken for records. A failed or cancelled design must leave the workspace intact. Keep the regular controls, SQL editor, project save, and refresh workflow after acceptance.

## Share a dashboard

Let the author review and download one dashboard as an interactive, self-contained HTML snapshot. Let the recipient inspect and compare published chart values and switch between explicitly approved filtered views offline. Make the date and fixed scope clear. Keep detail rows and the underlying lakehouse out of the file. Allow the author to omit widgets and rename titles for sharing. Show every value being shared, including optional views. Exporting never sends a file or grants access to the live project.

Keep one optional export setup per dashboard in the full project. The author should be able to reopen the project, refresh, and review a new copy with the same public titles, selected charts, filters, and linked groups. Adding a widget or reordering groups must never include it in a saved export by accident. Keep one-time exports available. Every download requires a fresh review.

## Design direction

Keep the compact SQL workspace from the portfolio. Use the original mark, typography, catalog tree, stage colors, editor gutter, query actions, and results grid. Put common tasks where the user needs them. Let a control generate ordinary SQL, then let the user inspect and change it. Keep feedback close to the action. Explain failures in terms of what users can do next.

Retain drafts when inspecting a table. Make keyboard navigation, visible focus, dark mode, narrow screens, long names, and useful empty states part of each feature. Prefer a small working tool to a disabled control for a future idea. Keep promotional and social links out of private sessions.

## Boundaries

Start with one browser tab, one person, and local files. Keep the source, SQL, and results under the user's control. No jobs, clusters, account system, shared catalog, remote query endpoint, AI service, or compatibility claims about Spark or Delta Lake. The three layers describe the work on the data. This is a single-device analytical workspace.

## What would make this worth keeping?

Observe people trying it with public or synthetic data. Can they explain why a total changed within a minute, create a view without help, and rerun an analysis without recreating the steps? Fix friction in those tasks before adding a connector. Measure through voluntary feedback and reproducible tests. Do not instrument private work.
