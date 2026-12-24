# High Street · Who leads after refunds?

Three fictional stores sold $1,480 in March and April. Quarry led on gross sales. After refunds, Market kept $490, Quarry $444.51, and Station $370.75. Can you trust those numbers after the next export?

## Run the exercise

From a built datavibes checkout, replace `.work/high-street` with the directory containing this README if needed. Choose a fresh output filename on each build.

```sh
node cli/datavibes.cjs eval .work/high-street
node cli/datavibes.cjs query .work/high-street --file queries/scoreboard.sql
node cli/datavibes.cjs query .work/high-street --file queries/review.sql
node cli/datavibes.cjs build .work/high-street --out High-Street.datavibes.json --json
```

Open `dist/datavibes.html`. Choose **Project → Open project**, select `High-Street.datavibes.json`, then **Review project**. Connect `bronze.sales` to `data/sales.csv` and `bronze.refunds` to `data/refunds.csv`. Choose **Open and run**.

- Select Market in **Net by store** to see its receipts. Reset filters, then switch to **High Street · Review queue**. The 35 input records include 18 accepted sales, seven accepted refunds, and ten exclusions.
- In **Catalog → Gold → receipts → Quality**, inspect the check on `refunded_usd`. Receipt `0001` has two accepted refunds of $29.95 and $20.05. Its remaining balance is $69.95. The extra copy of refund `R02` belongs in the review queue.

The browser reads the CSVs again on open. A browser save creates a separate snapshot. Make changes to the CLI project files here to rerun the exercise.

## Catch a mistake

In `gold/store_totals.sql`, change `sum(net_usd)` to `sum(DISTINCT net_usd)`. The current store totals still look right. Run this case.

```sh
node cli/datavibes.cjs eval .work/high-street --case "New receipt at the same price"
```

Market should gain $89.99. The incorrect query counts two different receipts with the same price only once. Restore `sum(net_usd)` and run all six cases again.

## Write a case

Open `evals.json`. Each case starts with the original files. Use `match` to find one record by its ID, even after a file reorder. For a fixed file, `row` counts from 1 after the header. A replay checks the same data, a duplicate repeats an existing record, and a copy changes selected fields on a new record. An update changes an existing row. Reversing the sales rows changes the file positions recorded on exclusions, so that case only compares the receipts and store totals.

Try copying **Another partial refund**. Give it a new name and refund ID, change the amount to `"1.25"`, and expect refunded dollars to increase by `"1.25"` and net sales to change by `"-1.25"`. Use **New receipt at the same price** as a model for a case with a custom SQL assertion. Its `checks/market.sql` belongs only to that case.

The 28 catalog rules live in `datavibes.json` alongside three baseline SQL checks, the view list, and both dashboards. The CLI runs the variations separately. These editable cases are for practice. Keep independent grading data outside the learner's workspace.
