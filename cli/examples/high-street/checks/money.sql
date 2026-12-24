SELECT bool_and(net_usd >= 0 AND net_usd + refunded_usd = gross_usd)
   AND sum(refunded_usd) = (
     SELECT coalesce(sum(usd), 0) FROM silver.refunds WHERE status = 'accepted'
   ) AS balanced
FROM gold.receipts
