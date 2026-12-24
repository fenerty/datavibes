-- Reduce refunds to one row per receipt before joining back to sales.
WITH returns_by_receipt AS (
  SELECT receipt, sum(usd) AS refunded_usd
  FROM silver.accepted_refunds
  GROUP BY receipt
), combined AS (
  SELECT sale_date, store, s.receipt, gross_usd,
         coalesce(r.refunded_usd, 0)::DECIMAL(12,2) AS refunded_usd
  FROM silver.sales s
  LEFT JOIN returns_by_receipt r USING (receipt)
)
SELECT sale_date, store, receipt, gross_usd, refunded_usd,
       gross_usd - refunded_usd AS net_usd,
       strftime(sale_date, '%Y-%m') AS sale_month,
       CASE WHEN refunded_usd = 0 THEN 'No accepted refund'
            WHEN refunded_usd = gross_usd THEN 'Full'
            ELSE 'Partial' END AS refund_type
FROM combined
ORDER BY sale_date, receipt
