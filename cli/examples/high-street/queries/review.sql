SELECT kind, reason, count(*) AS rows_to_review
FROM gold.exceptions
GROUP BY kind, reason
ORDER BY kind, reason
