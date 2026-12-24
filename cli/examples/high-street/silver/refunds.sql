-- Check the combined refund against the original sale. Hold the whole
-- group when it exceeds the sale because file order cannot settle a dispute.
WITH linked AS (
  SELECT e.source_row, e.event_id AS refund_id, e.receipt, e.amount, e.usd,
         s.gross_usd, sum(e.usd) OVER (PARTITION BY e.receipt) AS requested_usd
  FROM silver.events e
  LEFT JOIN silver.sales s USING (receipt)
  WHERE e.kind = 'refund' AND e.status = 'eligible'
)
SELECT *,
       CASE WHEN gross_usd IS NULL THEN 'unmatched'
            WHEN requested_usd > gross_usd THEN 'over_refund'
            ELSE 'accepted' END AS status
FROM linked
