WITH requests AS (
  SELECT DISTINCT refund_id, receipt, refunded_on::DATE AS refund_date, amount
  FROM bronze.refunds
), typed AS (
  SELECT
    refund_id, receipt, refund_date,
    CASE WHEN regexp_full_match(amount, '[0-9]+([.][0-9]{1,2})?')
      THEN try_cast(amount AS DECIMAL(18,2))
    END AS refunded_usd
  FROM requests
), classified AS (
  SELECT
    r.*, s.gross_usd,
    CASE
      WHEN s.receipt IS NULL THEN 'missing_sale'
      WHEN r.refunded_usd IS NULL OR r.refunded_usd <= 0 THEN 'bad_amount'
      WHEN r.refund_date < s.sale_date THEN 'before_sale'
    END AS issue
  FROM typed r
  LEFT JOIN silver.sales s ON s.receipt = r.receipt
)
SELECT
  refund_id, receipt, refund_date, refunded_usd,
  CASE
    WHEN issue IS NOT NULL THEN issue
    WHEN sum(refunded_usd) FILTER (WHERE issue IS NULL)
      OVER (PARTITION BY receipt) > gross_usd THEN 'over_refund'
  END AS reason
FROM classified
