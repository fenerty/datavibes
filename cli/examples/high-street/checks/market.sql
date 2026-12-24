-- Only for the case that adds a second $89.99 purchase at Market.
SELECT (SELECT count(*) FROM gold.receipts
        WHERE receipt = '0021' AND store = 'Market' AND net_usd = 89.99) = 1
   AND (SELECT count(*) FROM gold.store_totals
        WHERE store = 'Market' AND net_usd = 579.99) = 1 AS new_sale_counted
