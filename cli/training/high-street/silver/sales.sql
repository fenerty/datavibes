SELECT DISTINCT
  receipt,
  sold_on::DATE AS sale_date,
  store,
  amount::DECIMAL(18,2) AS gross_usd
FROM bronze.sales
