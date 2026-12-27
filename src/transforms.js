// These helpers only generate editable SQL. The worker checks the SQL and
// resolves the catalog again when the user runs it or saves a view.
export const quote = name => '"' + name.replaceAll('"', '""') + '"';
export const relation = table => quote(table.layer) + "." + quote(table.name);
export const markers = Object.freeze(["dv_source", "dv_row", "dv_value", "dv_status"]);
const reserved = new Set([...markers, "dv_key", "dv_record", "dv_variants", "dv_copy"]);

// Use the same whitespace definition as folder keys and Catalog's Not blank.
// The earlier expression is needed only to reopen saved generated pipelines.
export const blankPattern = legacy => legacy ? "[[:space:]]*" : "[[:space:]\\p{Z}\\x{FEFF}]*";

export function schema(table) {
  if (!["bronze", "silver", "gold"].includes(table?.layer) ||
      typeof table.name !== "string" || !/^[a-z_][a-z0-9_]{0,62}$/.test(table.name))
    throw Error("Choose a table from the catalog.");
  return columnMap(table.columns);
}

export function columnMap(columns) {
  if (!Array.isArray(columns) || !columns.length) throw Error("Choose a source with columns.");
  const seen = new Set();
  for (const pair of columns) {
    if (!Array.isArray(pair) || pair.length !== 2) throw Error("Check the column names and types.");
    const [name, type] = pair;
    if (typeof name !== "string" || !name || name.includes("\0") || typeof type !== "string" || !type)
      throw Error("Check the column names and types.");
    if (seen.has(name.toLowerCase())) throw Error("Rename duplicate columns before combining tables.");
    seen.add(name.toLowerCase());
  }
  return new Map(columns);
}

// TRY_CAST alone rounds excess fractional digits. Refuse to quietly round a
// real value to zero. Allow trailing zeroes beyond the six decimal places.
export function decimal(field, type) {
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
export function silverSQL(tables, options) {
  if (!Array.isArray(tables) || !tables.length) throw Error("Select at least one source table.");
  const columns = schema(tables[0]);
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
  return checkedSQL(combined, columns, options);
}

// Only an unedited generated append has a known provenance column. A user's
// own field named dv_input participates in comparisons like any other field.
export function checkedSQL(combined, columns, {key, measure}, {provenance = false, selection = "*", legacyBlank = false} = {}) {
  if (!columns.has(key) || !columns.has(measure) || key === measure ||
      (provenance && (key === "dv_input" || measure === "dv_input")))
    throw Error("Choose different original columns for the key and measure.");
  for (const field of columns.keys()) {
    if (reserved.has(field.toLowerCase()))
      throw Error("Rename " + field + " first. This check adds a column with that name.");
  }

  const output = selection === "*"
    ? "* EXCLUDE (dv_key, dv_record, dv_variants, dv_copy)"
    : selection + ",\n  dv_source, dv_row, dv_value";
  return `WITH combined AS (
${combined}
), typed AS (
  SELECT *,
    NULLIF(trim(${quote(key)}::VARCHAR), '') AS dv_key,
    ${decimal(measure, columns.get(measure))} AS dv_value,
    -- Compare every original column, including nulls.
    ROW(*COLUMNS(* EXCLUDE (dv_source, dv_row${provenance ? ", dv_input" : ""}))) AS dv_record
  FROM combined
), checked AS (
  SELECT *,
    count(DISTINCT dv_record) OVER (PARTITION BY dv_key) AS dv_variants,
    row_number() OVER (PARTITION BY dv_key ORDER BY dv_source, dv_row) AS dv_copy
  FROM typed
)
SELECT ${output},
  CASE
    WHEN dv_key IS NULL OR regexp_full_match(dv_key, '${blankPattern(legacyBlank)}') THEN 'missing_key'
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
 * Acceptance filtering requires an explicit rule and the complete Silver markers.
 */
export function goldSQL(table, {measure = "", group = "", group2 = "", operation, period = "none", checked = false} = {}) {
  const columns = schema(table);
  if (!["sum", "avg", "min", "max", "count"].includes(operation))
    throw Error("Choose sum, average, minimum, maximum, or count.");
  if ((operation !== "count" || measure !== "") && !columns.has(measure))
    throw Error("Choose a measure from the selected table.");
  if (group !== "" && !columns.has(group)) throw Error("Choose a group from the selected table.");
  if (group2 !== "" && (!group || group===group2 || !columns.has(group2)))
    throw Error("Choose a different column for the second group.");
  if (!["none", "day", "month", "year"].includes(period)) throw Error("Choose a valid time period.");
  if (period !== "none" && !group) throw Error("Choose a date column to group by time.");
  const groupExpr = period === "none" ? quote(group) :
    `date_trunc('${period}', TRY_CAST(${quote(group)} AS TIMESTAMP))::DATE`;
  if (checked && (table.layer !== "silver" || !markers.every(name => columns.has(name))))
    throw Error("Check repeats in Silver before selecting accepted rows.");
  const filter = checked ? "\n  WHERE dv_status = 'accepted'" : "";
  const positions=group2?"1, 2":"1";
  const grouped = group ? `\nGROUP BY ${positions}\nORDER BY ${positions}` : "";
  const reserved = new Set(["total", "average", "minimum", "maximum", "row_count", "valid_count", "invalid_count"]);
  const groups = group ? [{expr:groupExpr, name:group, alias:"dv_group"}] : [];
  if (group2) groups.push({expr:quote(group2), name:group2, alias:"dv_group_2"});
  // Preserve an actual "group_value" field in either position when the
  // other field collides with an aggregate alias such as "total".
  const taken=new Set(groups.map(g=>g.name.toLowerCase()));
  for (const g of groups) {
    let label=g.name;
    if (reserved.has(label.toLowerCase())) {
      label="group_value";
      for (let i=2;taken.has(label);i++) label="group_value_"+i;
    }
    taken.add(label.toLowerCase());
    g.label=quote(label);
  }

  if (!measure) {
    const key = groups.map(g=>g.expr+" AS "+g.label+", ").join("");
    return `SELECT ${key}count(*) AS row_count
FROM ${relation(table)}${filter}${grouped}`;
  }

  const result = {
    sum:"sum(dv_amount) AS total",
    avg:"avg(dv_amount) AS average",
    min:"min(dv_amount) AS minimum",
    max:"max(dv_amount) AS maximum",
    count:"count(*) AS row_count"
  }[operation];
  return `WITH measured AS (
  SELECT
    ${groups.map(g=>g.expr+" AS "+g.alias+",\n    ").join("")}${decimal(measure, columns.get(measure))} AS dv_amount
  FROM ${relation(table)}${filter}
)
SELECT
  ${groups.map(g=>g.alias+" AS "+g.label+",\n  ").join("")}${result},
  count(dv_amount) AS valid_count,
  count(*) FILTER (WHERE dv_amount IS NULL) AS invalid_count
FROM measured${grouped}`;
}
