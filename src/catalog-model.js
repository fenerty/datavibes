import {isRelationName,relationKind} from "./schemas.js";
import { numeric } from "./dashboard-sql.js";
import { quote } from "./transforms.js";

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

const columnRules = {
  not_null:[], not_blank:[], unique:[], range:["min","max"],
  accepted_values:["values"],
  relationship:["source","sourceColumn"],
  balance:["totalColumn","subtract"],
  reconcile:["key","source","sourceKey","measure"]
};

const validColumn = name => typeof name === "string" && name.length > 0 && name.length <= 16000 && !name.includes("\0");
const validTable = isRelationName;

function readRule(rule, column) {
  const type = rule?.type;
  if (typeof type !== "string" || !(column === undefined ? type === "nonempty" : Object.hasOwn(columnRules,type)))
    throw Error("Choose an expectation for this table or column.");
  const parameters = columnRules[type] ?? [];
  fields(rule, ["type", "blockExport", "blockRefresh", ...parameters], "expectation");
  const result = {type};
  if (Object.hasOwn(rule,"blockExport")) {
    if (typeof rule.blockExport !== "boolean") throw Error("Invalid dashboard export requirement.");
    if (rule.blockExport) result.blockExport = true;
  }
  if (Object.hasOwn(rule,"blockRefresh")) {
    if (typeof rule.blockRefresh !== "boolean") throw Error("Invalid refresh requirement.");
    if (rule.blockRefresh) result.blockRefresh = true;
  }
  if (type === "range") {
    const {min,max} = rule;
    if (min === undefined && max === undefined) throw Error("Enter a minimum or maximum.");
    if (min !== undefined) { bound(min); result.min = min; }
    if (max !== undefined) { bound(max); result.max = max; }
    if (min !== undefined && max !== undefined && bound(min) > bound(max))
      throw Error("The minimum cannot exceed the maximum.");
  } else if (type === "accepted_values") {
    const {values} = rule;
    if (!Array.isArray(values) || !values.length || values.length > 100 ||
        values.some(v => typeof v !== "string" || !v.trim() || v.length > 100 || /[\x00-\x1f\x7f]/.test(v)))
      throw Error("Use 1 to 100 nonblank text values of up to 100 characters each.");
    if (new Set(values).size !== values.length) throw Error("List each accepted value only once.");
    result.values = [...values];
  } else for (const name of parameters) {
    if (name === "source" ? !validTable(rule[name]) : !validColumn(rule[name]))
      throw Error("Choose a valid " + name + " for " + type + ".");
    result[name] = rule[name];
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
    if (!validTable(table)) throw Error("Use a qualified catalog table name.");
    if (column !== undefined && !validColumn(column))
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

const floating = type => /^(FLOAT|REAL|DOUBLE)$/i.test(type);
const wideInteger = type => /^(U?HUGEINT|BIGNUM)$/i.test(type);

// Avoid silently promoting a fixed-point or large-integer check to DOUBLE.
// SUM over an ordinary integer produces HUGEINT, so keep this combination.
export function compatibleAmount(target, operand) {
  if (!numeric(target) || !numeric(operand)) return false;
  if (floating(target) || floating(operand)) return floating(target) && floating(operand);
  if (wideInteger(target)) return !/^DECIMAL/i.test(operand);
  return !/^(UHUGEINT|BIGNUM)$/i.test(operand);
}

export function validateAnnotations(raw, catalog) {
  const entries = readAnnotations(raw);
  const tables = new Map(catalog.map(t => [keyOf(t), t]));
  function lookup(table) {
    const relation = tables.get(table);
    if (!relation) throw Error("Catalog settings need " + table +
      ". Remove its annotations and references before dropping the table.");
    return relation;
  }
  function fieldType(table, column) {
    const field = lookup(table).columns.find(([name]) => name === column);
    if (!field) throw Error("Catalog settings need “" + column + "” in " + table +
      ". Clear the column details and expectations before renaming or removing it.");
    return field[1];
  }
  for (const {table,column,expectations} of entries) {
    const relation = lookup(table);
    if (column === undefined) continue;
    const target = fieldType(table,column);
    for (const rule of expectations ?? []) {
      const {type,source} = rule;
      if (type === "range" && !numeric(target))
        throw Error("The range on " + table + "." + column + " requires a numeric column.");
      if (type === "relationship" || type === "reconcile") {
        const local = rule.key ?? column, foreign = rule.sourceKey ?? rule.sourceColumn;
        if (fieldType(table,local) !== fieldType(source,foreign))
          throw Error("Match " + table + "." + local + " and " + source + "." + foreign + " using the same key type.");
      }
      if (type === "balance" || type === "reconcile") {
        const amounts = type === "balance" ? [fieldType(table,rule.totalColumn),fieldType(table,rule.subtract)] :
          [fieldType(source,rule.measure)];
        if (amounts.some(amount => !compatibleAmount(target,amount)))
          throw Error("Choose compatible numeric columns for " + table + "." + column + ". Use DECIMAL for currency.");
      }
      // A saved rule should never become impossible to run because quoted
      // identifiers or string literals exceed the worker's statement limit.
      qualityQueries({table,column},rule,relation);
    }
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

const sqlTable = name => name.split(".").map(quote).join(".");

// Keep the failed-row query and the count query on exactly the same predicate.
// All copies of a repeated non-null key are exceptions, including its first row.
export function qualitySQL({table,column}, input, relation, exceptions = false) {
  const [target] = readAnnotations([{table,column,expectations:[input]}]);
  const queries = qualityQueries(target, target.expectations[0], relation);
  if (exceptions && !queries.failedRows) throw Error("An empty table has no failed rows to inspect.");
  return exceptions ? queries.failedRows : queries.counts;
}

function qualityQueries({table,column}, rule, relation) {
  const {type,min,max} = rule;
  let from = " FROM " + sqlTable(table);
  if (type === "nonempty")
    return {counts:"SELECT count(*) AS total, CASE WHEN count(*) = 0 THEN 1 ELSE 0 END AS failed" + from};
  const fieldType = relation.columns.find(([name]) => name === column)?.[1];
  const joined = type === "reconcile" || type === "relationship";
  if (joined) from += " AS dv_target";
  const c = (joined ? "dv_target." : "") + quote(column);
  let predicate;
  if (type === "not_null") predicate = c + " IS NULL";
  if (type === "not_blank") predicate = c + " IS NULL OR regexp_full_match(" + c +
    "::VARCHAR, '[[:space:]\\p{Z}\\x{FEFF}]*')";
  if (type === "unique") predicate = c + " IS NOT NULL AND count(*) OVER (PARTITION BY " + c + ") > 1";
  if (type === "accepted_values") {
    const list = rule.values.map(v => "'" + v.replaceAll("'", "''") + "'").join(", ");
    predicate = c + " IS NOT NULL AND " + c + "::VARCHAR NOT IN (" + list + ")";
  }
  if (type === "relationship") {
    predicate = c + " IS NOT NULL AND NOT EXISTS (\n  SELECT 1 FROM " + sqlTable(rule.source) +
      " AS dv_source\n  WHERE dv_source." + quote(rule.sourceColumn) + " = " + c + "\n)";
  }
  if (type === "balance" || type === "reconcile") {
    // DuckDB sums UHUGEINT as DOUBLE. Widen integer arithmetic on these
    // targets to BIGNUM so differences of even one unit remain visible.
    const cast = wideInteger(fieldType) ? "::BIGNUM" : "";
    predicate = c + " IS NULL OR NOT isfinite(" + c + ")";
    if (type === "balance") {
      // Widen integer subtraction before checking a negative balance. Two
      // unsigned input amounts can have a perfectly valid signed difference.
      const operands = [rule.totalColumn,rule.subtract];
      const types = operands.map(name => relation.columns.find(([field]) => name === field)?.[1]);
      const integer = types.every(type => /INT(EGER)?$|^BIGNUM$/.test(type));
      const widen = cast || (integer ? "::HUGEINT" : "");
      const difference = operands.map(name => quote(name) + widen).join(" - ");
      predicate += "\n  OR " + c + " IS DISTINCT FROM TRY(" + difference + ")";
    } else {
      const key = "dv_target." + quote(rule.key);
      const sourceKey = quote(rule.sourceKey);
      // Aggregate first. Repeated details must never multiply target rows.
      // A missing group contributes zero. A null measure is incomplete.
      from += "\nLEFT JOIN (\n  SELECT " + sourceKey + " AS group_key, sum(" + quote(rule.measure) + cast +
        ") AS expected, count(*) <> count(" + quote(rule.measure) + ") AS incomplete" +
        "\n  FROM " + sqlTable(rule.source) + "\n  GROUP BY " + sourceKey +
        "\n) AS dv_details ON dv_details.group_key = " + key;
      predicate += " OR " + key + " IS NULL\n  OR CASE WHEN dv_details.group_key IS NULL THEN " + c +
        " <> 0\n          ELSE dv_details.incomplete OR " + c + " <> dv_details.expected END";
    }
  }
  if (type === "range") {
    if (!numeric(fieldType)) throw Error("Choose a numeric column for a range check.");
    const invalid = /^(FLOAT|DOUBLE|REAL)$/i.test(fieldType) ? ["NOT isfinite(" + c + ")"] : [];
    if (min !== undefined) invalid.push(outside(c, fieldType, min, true));
    if (max !== undefined) invalid.push(outside(c, fieldType, max, false));
    predicate = c + " IS NOT NULL AND (" + invalid.join(" OR ") + ")";
  }
  // A wide SELECT * would exceed the editor's preview limit. The checked
  // column can be anywhere in the schema, including beyond the first 150.
  const projection = relation.columns.length > 150 ? c : joined ? "dv_target.*" : "*";
  const failedRows = "SELECT " + projection + from + (type === "unique" ? "\nQUALIFY " : "\nWHERE ") + predicate;
  const counts = "SELECT count(*) AS total, count(*) FILTER (WHERE bad) AS failed\nFROM (SELECT " +
    predicate + " AS bad" + from + ") AS checked";
  if (counts.length > 16000 || failedRows.length > 16000)
    throw Error("Use shorter column names or fewer accepted values in this quality query.");
  return {counts,failedRows};
}

export async function runQuality(raw, catalog, request) {
  const results = [];
  for (const entry of validateAnnotations(raw, catalog)) {
    for (const rule of entry.expectations ?? []) {
      const sql = qualityQueries(entry, rule, catalog.find(t=>keyOf(t) === entry.table)).counts;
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
    if (relationKind(t) === "table") continue;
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
