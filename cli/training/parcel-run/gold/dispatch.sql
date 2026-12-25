WITH latest AS (
  SELECT *
  FROM silver.active_scans
  QUALIFY row_number() OVER (
    PARTITION BY shipment_id ORDER BY scanned_at DESC, scan_id DESC
  ) = 1
)
SELECT
  s.shipment_id,
  s.depot,
  s.promised_at::TIMESTAMP AS promised_at,
  l.scan_id AS last_scan_id,
  l.scanned_at AS last_scan_at,
  coalesce(l.status, 'unscanned') AS status,
  CASE
    WHEN l.status = 'delivered' AND l.scanned_at <= s.promised_at::TIMESTAMP THEN 'on_time'
    WHEN l.status = 'delivered' THEN 'late'
    WHEN s.promised_at::TIMESTAMP < cutoff_at::TIMESTAMP THEN 'overdue'
    ELSE 'pending'
  END AS outcome
FROM bronze.shipments s
CROSS JOIN bronze.shift
LEFT JOIN latest l ON l.shipment_id = s.shipment_id
