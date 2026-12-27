# Dashboard visualization design

An analyst should be able to compare two measures, spot a missing category or explain an assumption on the canvas without a separate charting service.

## Queries and limits

Use the existing read-only dashboard compiler and local worker. Resolve fields against the selected source. Filter before grouping. Keep the full query available for inspection and limit only the rendered result. The existing per-widget limit of 100 applies to groups, pairs or observations.

- **Bar and line** can aggregate a second numeric field with the same calculation and scale. Selecting a category applies to both series. A missing value breaks only its own line.
- **Pivot** groups by a row field and a different column field. The browser arranges the returned aggregate pairs in a matrix with up to 20 columns. A blank cell is an absent pair and a dash is a null aggregate. Show clipping visibly. Never compute totals from the displayed subset.
- **Scatter** displays one point per input row with two numeric coordinates. Exclude incomplete pairs in SQL and order by the axes for a stable bounded preview. Use original values for inspection. Overlapping observations can share a point.
- **Text** stores up to 2,000 plain characters in the project and never runs SQL. Render text as text. Treat pasted markup, links and templates as literal content.

Number formats affect display only. Currency uses a selected denomination without exchange-rate conversion. Percentage treats 1 as 100%. Preserve the worker's values for inspection. Persist only the design, including author-entered notes. Keep the new visualizations and series private. Explicitly review the existing supported aggregates before sharing. Add no chart library, network access, native privileges or background storage.
