SELECT refund_id, receipt, refund_date, refunded_usd
FROM silver.refund_decisions
WHERE reason IS NULL
