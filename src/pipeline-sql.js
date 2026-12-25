// Pure SQL generators. The local worker validates the complete statement,
// including any manually edited source query, before it can run or be saved.
import { blankPattern, checkedSQL, columnMap, decimal, goldSQL, markers, quote, relation, schema } from "./transforms.js";

function literal(value) {
  if (typeof value !== "string" || value.includes("\0")) throw Error("Enter a filter value.");
  return "'" + value.replaceAll("'", "''") + "'";
}

function append(tables, schemas) {
  const first = schemas[0];
  if ([...first.keys()].some(name => name.toLowerCase() === "dv_input"))
    throw Error("Rename dv_input before appending. This step adds the source name in that column.");
  const seen = new Set();
  return tables.map((table, i) => {
    const source = table.layer + "." + table.name;
    if (seen.has(source)) throw Error("Choose each input only once.");
    seen.add(source);
    const cols = schemas[i];
    if (cols.size !== first.size || [...first].some(([name, type]) => cols.get(name) !== type))
      throw Error(source + " needs the same column names and types as the first table.");
    return `SELECT *, ${literal(source)} AS dv_input
FROM ${relation(table)}`;
  }).join("\nUNION ALL BY NAME\n");
}

// Use identical comparison expressions in the editable join and its counts.
export function joinKeys(left, right, leftKey, rightKey) {
  if (!left.has(leftKey) || !right.has(rightKey)) throw Error("Choose a matching column in each table.");
  // Avoid an implicit numeric cast that would equate a text code 001 with 1.
  const cast = left.get(leftKey) === right.get(rightKey) ? "" : "::VARCHAR";
  return [`l.${quote(leftKey)}${cast}`, `r.${quote(rightKey)}${cast}`];
}

function join(tables, [left, right], mode, leftKey, rightKey, rightSum) {
  const [lhs, rhs] = joinKeys(left, right, leftKey, rightKey);
  if (rightSum) {
    if (!right.has(rightSum) || rightSum===rightKey) throw Error("Choose a measure from the right table.");
    const names=new Set([...left.keys()].map(k=>k.toLowerCase()));
    function alias(base) {
      let name=base;
      for (let i=2;names.has(name.toLowerCase());i++) name=base+"_"+i;
      names.add(name.toLowerCase());
      return quote(name);
    }
    // Group on the actual comparison expression, including any text cast.
    // An incomplete sum must never masquerade as a complete refund total.
    return `SELECT l.*,
  g.total AS ${alias(rightSum+"_total")},
  coalesce(g.matches, 0) AS ${alias("right_matches")},
  coalesce(g.invalid, 0) AS ${alias("invalid_amounts")}
FROM ${relation(tables[0])} AS l
${mode.toUpperCase()} JOIN (
  SELECT match_key, count(*) AS matches, count(*) - count(amount) AS invalid,
    CASE WHEN count(*) = count(amount) THEN sum(amount) END AS total
  FROM (
    SELECT ${rhs} AS match_key,
      ${decimal(rightSum,right.get(rightSum))} AS amount
    FROM ${relation(tables[1])} AS r
  ) AS amounts
  GROUP BY match_key
) AS g ON ${lhs} = g.match_key`;
  }
  // Reserve both sides before naming conflicts, including existing right_* names.
  const taken = new Set([...left.keys(), ...right.keys()].map(name => name.toLowerCase()));
  const leftNames = new Set([...left.keys()].map(name => name.toLowerCase()));
  const renames = [];
  for (const name of right.keys()) {
    if (!leftNames.has(name.toLowerCase())) continue;
    const base = "right_" + name;
    let alias = base;
    for (let i = 2; taken.has(alias.toLowerCase()); i++) alias = base + "_" + i;
    taken.add(alias.toLowerCase());
    renames.push(quote(name) + " AS " + quote(alias));
  }
  const rename = renames.length ? " RENAME (" + renames.join(", ") + ")" : "";
  return `SELECT l.*, r.*${rename}
FROM ${relation(tables[0])} AS l
${mode.toUpperCase()} JOIN ${relation(tables[1])} AS r
  ON ${lhs} = ${rhs}`;
}

/** Append preserves every row. A join preserves every matching pair. */
export function sourceSQL(tables, {mode, leftKey, rightKey, rightSum} = {}) {
  if (!Array.isArray(tables) || !tables.length) throw Error("Choose a source table.");
  const schemas = tables.map(schema);
  switch (mode) {
    case "single":
      if (tables.length !== 1) throw Error("Choose one table.");
      return "SELECT *\nFROM " + relation(tables[0]);
    case "append":
      if (tables.length < 2) throw Error("Choose at least two tables to append.");
      return append(tables, schemas);
    case "left":
    case "inner":
      if (tables.length !== 2) throw Error("Choose two tables to join.");
      return join(tables, schemas, mode, leftKey, rightKey, rightSum);
    default:
      throw Error("Choose how to combine the input tables.");
  }
}

function filterSQL(filter, source, legacyBlank) {
  if (filter === null) return "";
  const {name, op, value} = filter;
  if (!source.has(name)) throw Error("Choose a source column to filter.");
  const text = quote(name) + "::VARCHAR";
  if (op === "blank" || op === "present") {
    const blank = `coalesce(regexp_full_match(${text}, '${blankPattern(legacyBlank)}'), true)`;
    return "WHERE " + (op === "present" ? "NOT " : "") + blank;
  }
  const raw = typeof value === "number" && Number.isFinite(value) ? String(value) : value;
  const target = literal(raw);
  if (op === "eq" || op === "neq") return `WHERE ${text} ${op === "eq" ? "=" : "<>"} ${target}`;
  if (op === "contains") return `WHERE contains(${text}, ${target})`;
  if (!["gt", "gte", "lt", "lte"].includes(op)) throw Error("Choose a filter comparison.");
  if (!/^[+-]?(?:0*[0-9]{1,18}(?:\.[0-9]{0,6}0*)?|\.[0-9]{1,6}0*)$/.test(raw.trim()))
    throw Error("Filter by a plain decimal with up to 18 whole and six fractional digits.");
  const operator = {gt:">", gte:">=", lt:"<", lte:"<="}[op];
  return `WHERE ${decimal(name, source.get(name))} ${operator} CAST(${target} AS DECIMAL(24,6))`;
}

function convert(name, type, originalType) {
  const field = quote(name);
  switch (type) {
    case "keep": return field;
    case "text": return field + "::VARCHAR";
    case "trim": return `trim(${field}::VARCHAR)`;
    case "number": return decimal(name, originalType);
    case "integer":
      return `CASE WHEN regexp_full_match(trim(${field}::VARCHAR), '[+-]?[0-9]+([.]0+)?')
         THEN TRY_CAST(${field} AS BIGINT) END`;
    case "date": return `TRY_CAST(${field} AS DATE)`;
    case "timestamp": return `TRY_CAST(${field} AS TIMESTAMP)`;
    default: throw Error("Choose a valid conversion for " + name + ".");
  }
}

function projection(columns, source, checked) {
  if (columns === undefined) return "*";
  if (!Array.isArray(columns)) throw Error("Choose columns to keep.");
  const selected = [], seen = new Set(), names = new Set(checked ? markers : []);
  for (const column of columns) {
    if (!source.has(column?.name)) throw Error("Choose a column from the source.");
    const {name, as = name, type = "keep", keep = true} = column;
    if (seen.has(name)) throw Error("Choose each source column only once.");
    seen.add(name);
    if (typeof keep !== "boolean") throw Error("Choose whether to keep " + name + ".");
    if (!keep) continue;
    if (typeof as !== "string" || !as.trim() || as.includes("\0")) throw Error("Enter an output column name.");
    if (names.has(as.toLowerCase())) throw Error("Choose a different output name for " + as + ".");
    names.add(as.toLowerCase());
    const expr = convert(name, type, source.get(name));
    selected.push(type === "keep" && name === as ? expr : expr + " AS " + quote(as));
  }
  if (!selected.length) throw Error("Keep at least one source column.");
  if (selected.length === source.size && [...source.keys()].every((name, i) => selected[i] === quote(name)))
    return "*";
  return selected.join(",\n  ");
}

/**
 * Filters use the original values. Check every original field in surviving
 * rows before projecting, renaming, or changing types. Set provenance only
 * when the caller still has the unchanged result of the generated append.
 */
export function prepareSQL(sourceSql, sourceColumns, {columns, filter = null, dedup = null, provenance = false,
  legacyBlank = false} = {}) {
  const source = columnMap(sourceColumns);
  if (typeof sourceSql !== "string" || !sourceSql.trim() || sourceSql.includes("\0"))
    throw Error("Run the source query before preparing its columns.");
  if (typeof provenance !== "boolean" || (provenance && source.get("dv_input") !== "VARCHAR"))
    throw Error("Use the original append query to keep source names.");
  const sql = sourceSql.trim().replace(/;$/, "");
  const where = filterSQL(filter, source, legacyBlank);
  // A generated append only contains validated table aliases. Leave custom
  // SQL untouched because leading spaces may belong to a multiline literal.
  const pad = dedup ? "  " : "";
  const nested = provenance ? sql.split("\n").map(line=>pad+"  "+line).join("\n") : sql;
  const from = `FROM (
${nested}
${pad}) AS source_rows${where ? "\n" + pad + where : ""}`;
  const select = projection(columns, source, dedup !== null);
  if (dedup === null) return `SELECT
  ${select}
${from}`;

  const label = provenance ? "dv_input" : "'source'";
  const partition = provenance ? "PARTITION BY dv_input" : "";
  const combined = `  SELECT *, ${label} AS dv_source, row_number() OVER (${partition}) AS dv_row
  ${from}`;
  return checkedSQL(combined, source, dedup, {provenance, selection:select, legacyBlank});
}

export { goldSQL as summarySQL };
