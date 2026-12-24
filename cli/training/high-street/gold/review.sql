SELECT refund_id, receipt, reason
FROM silver.refund_decisions
WHERE reason IS NOT NULL
