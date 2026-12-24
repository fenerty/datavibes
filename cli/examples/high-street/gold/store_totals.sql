SELECT store, sum(net_usd) AS net_usd
FROM gold.receipts
GROUP BY store
ORDER BY net_usd DESC, store
