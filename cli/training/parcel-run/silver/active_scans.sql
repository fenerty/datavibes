SELECT scan_id, shipment_id, scanned_at, status
FROM silver.scan_versions
CROSS JOIN bronze.shift
WHERE action = 'UPSERT'
  AND scanned_at <= cutoff_at::TIMESTAMP
