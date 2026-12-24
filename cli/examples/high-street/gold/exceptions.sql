SELECT kind, source_row, event_id, receipt, amount, status AS reason
FROM silver.events
WHERE status <> 'eligible'
UNION ALL
SELECT 'refund', source_row, refund_id, receipt, amount, status
FROM silver.refunds
WHERE status <> 'accepted'
ORDER BY kind, source_row
