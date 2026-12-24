// These helpers only generate editable SQL. The worker checks the SQL and
// resolves the catalog again when the user runs it or saves a view.
const quote = name => '"' + name.replaceAll('"', '""') + '"';
const relation = table => quote(table.layer) + "." + quote(table.name);
const markers = ["dv_source", "dv_row", "dv_value", "dv_status"];
const reserved = new Set([...markers, "dv_key", "dv_record", "dv_variants", "dv_copy"]);

function schema(table) {
  if (!["bronze", "silver", "gold"].includes(table?.layer) ||
      typeof table.name !== "string" || !/^[a-z_][a-z0-9_]{0,62}$/.test(table.name) ||
      !Array.isArray(table.columns) || !table.columns.length)
    throw Error("Choose a table from the catalog.");
  const seen = new Set();
  for (const [name, type] of table.columns) {
    if (typeof name !== "string" || !name || name.includes("\0") || typeof type !== "string")
      throw Error("Check the column names and types.");
    if (seen.has(name.toLowerCase())) throw Error("Rename duplicate columns before combining tables.");
    seen.add(name.toLowerCase());
  }
  return new Map(table.columns);
}

// TRY_CAST alone rounds excess fractional digits. Refuse to quietly round a
// real value to zero. Allow trailing zeroes beyond the six decimal places.
function decimal(field, type) {
  const value = quote(field);
  if (type === "DECIMAL(24,6)") return value;
  return `CASE WHEN regexp_full_match(trim(${value}::VARCHAR), '[+-]?[0-9]*[.]?[0-9]{0,6}0*')
         THEN TRY_CAST(${value} AS DECIMAL(24,6)) END`;
}

/**
 * Keep every input field and every row. dv_source is the qualified alias.
 * dv_row is the one-based scan position in that input, not a file line number.
 * dv_value is a plain decimal measure (up to 18 whole and 6 fractional digits).
 * dv_status is missing_key, conflict, invalid_measure, repeat, or accepted,
 * in that priority order. Only identical copies can have a winner.
 */
export function silverSQL(tables, {key, measure}) {
  if (!Array.isArray(tables) || !tables.length) throw Error("Select at least one source table.");
  const columns = schema(tables[0]);
  if (!columns.has(key) || !columns.has(measure) || key === measure)
    throw Error("Choose different columns for the key and measure.");
  for (const field of columns.keys()) {
    if (reserved.has(field.toLowerCase()))
      throw Error("Rename " + field + " first. This check adds a column with that name.");
  }
  const seen = new Set();
  const combined = tables.map(table => {
    const current = schema(table);
    if (table.layer === "gold") throw Error("Choose Bronze or Silver inputs for this check.");
    const source = table.layer + "." + table.name;
    if (seen.has(source)) throw Error("Select each table only once.");
    seen.add(source);
    if (current.size !== columns.size || [...columns].some(([k, t]) => current.get(k) !== t))
      throw Error(source + " needs the same column names and types as the first table.");
    return `  SELECT *, '${source}' AS dv_source, row_number() OVER () AS dv_row
  FROM ${relation(table)}`;
  }).join("\n  UNION ALL BY NAME\n");

  return `WITH combined AS (
${combined}
), typed AS (
  SELECT *,
    NULLIF(trim(${quote(key)}::VARCHAR), '') AS dv_key,
    ${decimal(measure, columns.get(measure))} AS dv_value,
    -- Compare every original column, including nulls.
    ROW(*COLUMNS(* EXCLUDE (dv_source, dv_row))) AS dv_record
  FROM combined
), checked AS (
  SELECT *,
    count(DISTINCT dv_record) OVER (PARTITION BY dv_key) AS dv_variants,
    row_number() OVER (PARTITION BY dv_key ORDER BY dv_source, dv_row) AS dv_copy
  FROM typed
)
SELECT * EXCLUDE (dv_key, dv_record, dv_variants, dv_copy),
  CASE
    WHEN dv_key IS NULL OR regexp_full_match(dv_key, '[[:space:]]*') THEN 'missing_key'
    WHEN dv_variants > 1 THEN 'conflict'
    WHEN dv_value IS NULL THEN 'invalid_measure'
    WHEN dv_copy > 1 THEN 'repeat'
    ELSE 'accepted'
  END AS dv_status
FROM checked
ORDER BY dv_source, dv_row`;
}

/**
 * Count rows, sum, or average. If a measure is chosen, count valid and
 * invalid values among the rows in scope. A sum of no valid values is NULL.
 * Only the complete set of Silver markers activates the acceptance filter.
 */
export function goldSQL(table, {measure = "", group = "", operation}) {
  const columns = schema(table);
  if (!["sum", "avg", "count"].includes(operation)) throw Error("Choose sum, average, or count.");
  if ((operation !== "count" || measure !== "") && !columns.has(measure))
    throw Error("Choose a measure from the selected table.");
  if (group !== "" && !columns.has(group)) throw Error("Choose a group from the selected table.");
  const filter = table.layer === "silver" && markers.every(name => columns.has(name))
    ? "\n  WHERE dv_status = 'accepted'" : "";
  const grouped = group ? "\nGROUP BY 1\nORDER BY 1" : "";
  const groupLabel = ["total", "average", "row_count", "valid_count", "invalid_count"]
    .includes(group.toLowerCase()) ? "group_value" : group;

  if (!measure) {
    const key = group ? quote(group) + " AS " + quote(groupLabel) + ", " : "";
    return `SELECT ${key}count(*) AS row_count
FROM ${relation(table)}${filter}${grouped}`;
  }

  const result = {
    sum:"sum(dv_amount) AS total",
    avg:"avg(dv_amount) AS average",
    count:"count(*) AS row_count"
  }[operation];
  return `WITH measured AS (
  SELECT
    ${group ? quote(group) + " AS dv_group,\n    " : ""}${decimal(measure, columns.get(measure))} AS dv_amount
  FROM ${relation(table)}${filter}
)
SELECT
  ${group ? "dv_group AS " + quote(groupLabel) + ",\n  " : ""}${result},
  count(dv_amount) AS valid_count,
  count(*) FILTER (WHERE dv_amount IS NULL) AS invalid_count
FROM measured${grouped}`;
}
