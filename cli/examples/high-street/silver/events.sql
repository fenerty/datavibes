-- One row per input row. IDs are text. A receipt may have many refund IDs.
WITH events AS (
  SELECT 'sale' AS kind, row_number() OVER () AS source_row,
         receipt AS event_id, receipt, sold_on, store, amount
  FROM bronze.sales
  UNION ALL
  SELECT 'refund', row_number() OVER (), refund_id, receipt, NULL, NULL, amount
  FROM bronze.refunds
), typed AS (
  SELECT *,
         try_cast(sold_on AS DATE) AS sale_date,
         CASE WHEN regexp_full_match(amount, '[0-9]+([.][0-9]{1,2})?')
              THEN try_cast(amount AS DECIMAL(12,2)) END AS usd,
         count(DISTINCT row(receipt, sold_on, store, amount))
           OVER (PARTITION BY kind, event_id) AS versions,
         row_number() OVER (PARTITION BY kind, event_id ORDER BY source_row) AS copy_no
  FROM events
)
SELECT * EXCLUDE (versions, copy_no),
       CASE
         WHEN nullif(trim(event_id), '') IS NULL THEN 'missing_id'
         WHEN versions > 1 THEN 'conflict'
         WHEN nullif(trim(receipt), '') IS NULL THEN 'missing_receipt'
         WHEN usd IS NULL OR usd <= 0 THEN 'invalid_amount'
         WHEN kind = 'sale' AND sale_date IS NULL THEN 'invalid_date'
         WHEN kind = 'sale' AND nullif(trim(store), '') IS NULL THEN 'missing_store'
         WHEN copy_no > 1 THEN 'repeat'
         ELSE 'eligible'
       END AS status
FROM typed
