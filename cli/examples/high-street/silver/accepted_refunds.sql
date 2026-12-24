SELECT refund_id, receipt, usd
FROM silver.refunds
WHERE status = 'accepted'
