WITH ledger AS (
  SELECT sale_date AS posted_on, store, gross_usd, NULL::DECIMAL(18,2) AS refunded_usd
  FROM silver.sales
  UNION ALL
  SELECT refund_date, store, NULL::DECIMAL(18,2), refunded_usd
  FROM silver.accepted_refunds
  JOIN silver.sales USING (receipt)
), totals AS (
  SELECT
    date_trunc('month', posted_on)::DATE AS month_start,
    store,
    count(gross_usd) AS sale_count,
    count(refunded_usd) AS refund_count,
    coalesce(sum(gross_usd), 0)::DECIMAL(18,2) AS gross_usd,
    coalesce(sum(refunded_usd), 0)::DECIMAL(18,2) AS refunded_usd
  FROM ledger
  GROUP BY 1, 2
)
SELECT *, (gross_usd - refunded_usd)::DECIMAL(18,2) AS net_usd
FROM totals
