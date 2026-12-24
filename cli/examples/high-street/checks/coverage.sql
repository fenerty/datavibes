SELECT (SELECT count(*) FROM bronze.sales) =
         (SELECT count(*) FROM gold.receipts) +
         (SELECT count(*) FROM gold.exceptions WHERE kind = 'sale')
   AND (SELECT count(*) FROM bronze.refunds) =
         (SELECT count(*) FROM silver.refunds WHERE status = 'accepted') +
         (SELECT count(*) FROM gold.exceptions WHERE kind = 'refund')
   AS all_rows_accounted_for
