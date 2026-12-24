SELECT count(*) > 0
   AND count(*) = count(DISTINCT s.receipt)
   AND count(*) = count(DISTINCT g.receipt)
   AND bool_and(s.gross_usd IS NOT DISTINCT FROM g.gross_usd) AS one_row_per_sale
FROM silver.sales s
FULL JOIN gold.receipts g USING (receipt)
