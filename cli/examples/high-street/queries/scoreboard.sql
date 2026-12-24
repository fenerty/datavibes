SELECT store, sum(gross_usd) AS gross, sum(refunded_usd) AS refunds, sum(net_usd) AS net
FROM gold.receipts
GROUP BY store
ORDER BY net DESC
