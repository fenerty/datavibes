SELECT receipt, sale_date, store, usd AS gross_usd
FROM silver.events
WHERE kind = 'sale' AND status = 'eligible'
