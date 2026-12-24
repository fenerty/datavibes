# High Street · Close the month

The stores send sales and refunds separately. Finance needs to know what each store took in and paid back each calendar month. A return in April against a March purchase reduces April's cash, even if the store made no sales in April.

Build four saved views that Finance can reuse when the next files arrive. You may add helper views. Preserve the original inputs.

## Read the two exports

| Input | Columns | One record represents |
| --- | --- | --- |
| `bronze.sales` | receipt, sold_on, store, amount | One purchase, with a valid receipt ID, date, store, and positive dollar amount |
| `bronze.refunds` | refund_id, receipt, refunded_on, amount | One request to return money against a receipt. A request can have a bad amount or a missing or unknown receipt. |

Both CSVs open as text. Dates are valid ISO calendar dates. IDs are exact text, including leading zeros. An empty CSV field means null. A receipt identifies one sale across all stores. A refund ID identifies one request.

Each export can repeat a record any number of times. Rows with the same ID are identical, so keep one copy. Two distinct IDs with the same date and amount still count separately. File order has no business meaning.

## Decide which refunds to post

After removing repeated copies, give each request one outcome. Check the following rules in order. The first applicable reason wins.

1. **`missing_sale`** — The receipt is missing or has no matching sale.
2. **`bad_amount`** — The amount is missing, zero, negative, or malformed. Accept only digits, optionally followed by a decimal point and one or two digits. No spaces, signs, or symbols. Reject fractional cents without rounding. All valid amounts fit `DECIMAL(18,2)`.
3. **`before_sale`** — The refund date precedes the sale. Same-day refunds are allowed.
4. **`over_refund`** — Add up the remaining requests for each receipt across all months. If the sum exceeds the purchase price, send **every remaining request for that receipt** to review. A sum equal to the purchase price is allowed.

Post all other requests in full. Each posted refund belongs to the store on its original sale. A rejected request has no effect on sales or refunds in the close.

## Deliver four views

Use the exact names below. IDs, store names, and reasons are text. Use `DATE` for dates, `BIGINT` for counts, and `DECIMAL(18,2)` for dollars. Keep cents exact throughout.

| View | Columns | Grain |
| --- | --- | --- |
| `silver.sales` | receipt, sale_date, store, gross_usd | One row per purchase, including fully refunded purchases |
| `silver.accepted_refunds` | refund_id, receipt, refund_date, refunded_usd | One row per posted request |
| `gold.review` | refund_id, receipt, reason | One row per rejected request. Keep the supplied receipt, including nulls. Use the exact reason codes above. |
| `gold.monthly_close` | month_start, store, sale_count, refund_count, gross_usd, refunded_usd, net_usd | One row per active store and calendar month |

For the close, set `month_start` to the first day of the month. Count sales on their sale date and posted requests on their refund date. Report gross sales and refunds as positive amounts. Set missing counts and amounts to zero. Net equals gross minus refunds and may be negative. Include a month when a store has either sales or posted refunds. Omit months with neither.

## Before submitting

- Can every distinct request be traced to exactly one of the accepted and review views?
- Do sales and refunds each reconcile to the monthly report without multiplying a purchase when it has several requests?
- Would the same saved views still work with different stores, IDs, amounts, dates, and row order?

Save the views in dependency order. The grader checks complete results, including duplicate rows. Open the handout's `START-HERE.md` for the submission steps.
