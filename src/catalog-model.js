import { numeric } from "./dashboard-sql.js";
import { quote } from "./transforms.js";

const tableName = /^(bronze|silver|gold)\.[a-z_][a-z0-9_]{0,62}$/;
const keyOf = t => t.layer + "." + t.name;

function fields(value, allowed, label) {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      Object.keys(value).some(k => !allowed.includes(k))) throw Error("Invalid " + label + " settings.");
}

function bound(value) {
  if (typeof value !== "string" || !/^-?\d{1,18}(?:\.\d{1,9})?$/.test(value))
    throw Error("Use decimal bounds with up to 18 whole and 9 fractional digits.");
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole + fraction.padEnd(9, "0"));
}

function readRule(rule, column) {
  fields(rule, rule?.type === "range" ? ["type","min","max"] : ["type"], "expectation");
  const {type, min, max} = rule;
  const supported = column === undefined ? ["nonempty"] : ["not_null","not_blank","unique","range"];
  if (!supported.includes(type)) throw Error("Choose an expectation for this table or column.");
  const result = {type};
  if (type === "range") {
    if (min === undefined && max === undefined) throw Error("Enter a minimum or maximum.");
    if (min !== undefined) { bound(min); result.min = min; }
    if (max !== undefined) { bound(max); result.max = max; }
    if (min !== undefined && max !== undefined && bound(min) > bound(max))
      throw Error("The minimum cannot exceed the maximum.");
  }
  return result;
}

// This is the common trust boundary for project downloads, browser edits,
// and CLI manifests. Results and user-supplied SQL never enter an annotation.
export function readAnnotations(raw = []) {
  if (!Array.isArray(raw) || raw.length > 1024) throw Error("Use up to 1,024 catalog annotations.");
  const targets = new Set(), annotations = [];
  let rules = 0;
  for (const entry of raw) {
    fields(entry, ["table","column","description","tags","expectations"], "catalog annotation");
    const {table,column,description = "",tags = [],expectations = []} = entry;
    if (typeof table !== "string" || !tableName.test(table)) throw Error("Use a qualified catalog table name.");
    if (column !== undefined && (typeof column !== "string" || !column || column.length > 16000 || column.includes("\0")))
      throw Error("Invalid column name in " + table + ".");
    const target = JSON.stringify([table,column]);
    if (targets.has(target)) throw Error("Duplicate catalog annotation in " + table + ".");
    targets.add(target);
    const item = {table};
    if (column !== undefined) item.column = column;
    if (typeof description !== "string" || description.length > 2000 || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(description))
      throw Error("Use up to 2,000 characters for the description.");
    if (description.trim()) item.description = description.trim();
    if (!Array.isArray(tags) || tags.length > 12 || tags.some(tag =>
        typeof tag !== "string" || !tag.trim() || tag.length > 60 || /[\x00-\x1f\x7f]/.test(tag)))
      throw Error("Use up to 12 tags of 1 to 60 characters each.");
    if (new Set(tags.map(tag => tag.trim().toLowerCase())).size !== tags.length)
      throw Error("Use each tag once per table or column.");
    if (tags.length) item.tags = tags.map(tag => tag.trim());
    if (!Array.isArray(expectations) || (rules += expectations.length) > 64)
      throw Error("Use up to 64 expectations per project.");
    if (expectations.length) {
      item.expectations = expectations.map(rule => readRule(rule, column));
      if (new Set(item.expectations.map(r => r.type)).size !== expectations.length)
        throw Error("Use each expectation once per table or column.");
    }
    if (item.description || item.tags || item.expectations) annotations.push(item);
  }
  return annotations;
}

export function validateAnnotations(raw, catalog) {
  const entries = readAnnotations(raw);
  const tables = new Map(catalog.map(t => [keyOf(t), t]));
  for (const {table,column,expectations} of entries) {
    const relation = tables.get(table);
    if (!relation) throw Error("Catalog settings need " + table + ". Remove its annotations before dropping the table.");
    if (column === undefined) continue;
    const field = relation.columns.find(([name]) => name === column);
    if (!field) throw Error("Catalog settings need “" + column + "” in " + table +
      ". Clear the column details and expectations before renaming or removing it.");
    if (expectations?.some(rule => rule.type === "range") && !numeric(field[1]))
      throw Error("The range on " + table + "." + column + " requires a numeric column.");
  }
  return entries;
}

// A fractional literal can promote a 38-digit value to an overflowing
// DECIMAL, and BIGNUM cannot compare to DECIMAL at all. Round the bound
// inward at the column's scale, never the data. All arithmetic stays exact.
function outside(column, type, value, lower) {
  const op = lower ? " < " : " > ";
  if (/^(FLOAT|DOUBLE|REAL)$/i.test(type)) return column + op + value;
  const decimal = /^DECIMAL\((\d+),\s*(\d+)\)$/i.exec(type);
  const scale = decimal ? Number(decimal[2]) : 0;
  const digits = Math.min(9, scale);
  const unit = 10n ** BigInt(9 - digits);
  const raw = bound(value);
  let limit = raw / unit;
  if (lower && raw % unit > 0n) limit++;
  if (!lower && raw % unit < 0n) limit--;
  const abs = limit < 0n ? -limit : limit;
  if (decimal && abs >= 10n ** BigInt(Number(decimal[1]) - scale + digits))
    return (limit > 0n) === lower ? "TRUE" : "FALSE";
  const s = abs.toString().padStart(digits + 1, "0");
  return column + op + (limit < 0n ? "-" : "") +
    (digits ? s.slice(0,-digits) + "." + s.slice(-digits) : s);
}

// Keep the failed-row query and the count query on exactly the same predicate.
// All copies of a repeated non-null key are exceptions, including its first row.
export function qualitySQL({table,column}, rule, relation, exceptions = false) {
  const {type,min,max} = readRule(rule, column);
  const [target] = readAnnotations([{table,column,expectations:[rule]}]);
  const from = " FROM " + target.table.split(".").map(quote).join(".");
  if (type === "nonempty") {
    if (exceptions) throw Error("An empty table has no failed rows to inspect.");
    return "SELECT count(*) AS total, CASE WHEN count(*) = 0 THEN 1 ELSE 0 END AS failed" + from;
  }
  const c = quote(column);
  let predicate;
  if (type === "not_null") predicate = c + " IS NULL";
  if (type === "not_blank") predicate = c + " IS NULL OR regexp_full_match(" + c +
    "::VARCHAR, '[[:space:]\\p{Z}\\x{FEFF}]*')";
  if (type === "unique") predicate = c + " IS NOT NULL AND count(*) OVER (PARTITION BY " + c + ") > 1";
  if (type === "range") {
    const fieldType = relation.columns.find(([name]) => name === column)?.[1];
    if (!numeric(fieldType)) throw Error("Choose a numeric column for a range check.");
    const invalid = /^(FLOAT|DOUBLE|REAL)$/i.test(fieldType) ? ["NOT isfinite(" + c + ")"] : [];
    if (min !== undefined) invalid.push(outside(c, fieldType, min, true));
    if (max !== undefined) invalid.push(outside(c, fieldType, max, false));
    predicate = c + " IS NOT NULL AND (" + invalid.join(" OR ") + ")";
  }
  // A wide SELECT * would exceed the editor's preview limit. The checked
  // column can be anywhere in the schema, including beyond the first 150.
  const projection = relation.columns.length > 150 ? c : "*";
  const sql = exceptions ? "SELECT " + projection + from + (type === "unique" ? "\nQUALIFY " : "\nWHERE ") + predicate :
    "SELECT count(*) AS total, count(*) FILTER (WHERE bad) AS failed\nFROM (SELECT " +
    predicate + " AS bad" + from + ") AS checked";
  if (sql.length > 16000) throw Error("This column name is too long for a quality query.");
  return sql;
}

export async function runQuality(raw, catalog, request) {
  const results = [];
  for (const entry of validateAnnotations(raw, catalog)) {
    for (const rule of entry.expectations ?? []) {
      const sql = qualitySQL(entry, rule, catalog.find(t=>keyOf(t) === entry.table));
      const {rows} = await request({op:"run",sql});
      const [total,failed] = rows[0];
      if (![total,failed].every(n => Number.isSafeInteger(n) && n >= 0))
        throw Error("Quality counts exceed the supported range.");
      const result = {table:entry.table, ...rule, total, failed, passed:failed === 0};
      if (entry.column !== undefined) result.column = entry.column;
      results.push(result);
    }
  }
  return results;
}

// The worker supplies direct value inputs in output-column order. Use a
// qualified pair as the identity so dots and quoted identifiers stay intact.
export function lineageFor(catalog, table, column) {
  const key = (table, column) => table + "\0" + column;
  const tables = new Map(catalog.map(t => [keyOf(t), t]));
  if (!tables.get(table)?.columns.some(([c]) => c === column))
    throw Error("Select an existing catalog table and exact column name.");
  const reverse = new Map(), direct = new Map();
  const unknown = new Set(), related = new Set([table]);
  // Saved views are ordered by dependency. Unresolved expressions downstream
  // could conceal another use, even if the known reverse walk is empty.
  for (const t of catalog) {
    if (t.layer === "bronze") continue;
    const name = keyOf(t);
    if (t.depends.some(k => related.has(k))) related.add(name);
    for (const [i,[field]] of t.columns.entries()) {
      const link = t.lineage?.[i];
      if (!link?.complete) unknown.add(name);
      const inputs = link?.inputs ?? [];
      direct.set(key(name,field), link);
      for (const source of inputs) {
        const id = key(source.table,source.column);
        if (!reverse.has(id)) reverse.set(id, []);
        reverse.get(id).push({table:name, column:field});
      }
    }
  }
  let complete = ![...related].some(k => k !== table && unknown.has(k));
  function walk(up) {
    const seen = new Set([key(table,column)]);
    const queue = [{table,column,depth:0}];
    for (const current of queue) {
      const id = key(current.table,current.column);
      const link = direct.get(id);
      current.complete = !direct.has(id) || !!link?.complete;
      if (!current.complete) complete = false;
      for (const next of (up ? link?.inputs : reverse.get(id)) ?? []) {
        const target = key(next.table,next.column);
        if (seen.has(target)) continue;
        if (seen.size > 2048) { complete = false; break; }
        seen.add(target);
        queue.push({...next, depth:current.depth+1});
      }
    }
    return queue.slice(1);
  }
  const upstream = walk(true), downstream = walk(false);
  return {upstream,downstream,complete};
}
