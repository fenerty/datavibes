import { quote, relation, schema } from "./transforms.js";

// Match scalar DuckDB catalog types. A column such as INTEGER[] is a list.
export function numeric(type) {
  return typeof type === "string" &&
    /^(U?(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)|BIGNUM|FLOAT|REAL|DOUBLE|DECIMAL(\(\d+(,\s*\d+)?\))?)$/i.test(type);
}

function goldColumns(table) {
  if (table?.layer !== "gold") throw Error("Choose a saved Gold view.");
  return schema(table);
}

function field(columns, name) {
  if (!columns.has(name)) throw Error("Choose an existing column from the Gold view.");
  return "g." + quote(name);
}

// DuckDB groups both signs of floating zero together but preserves the
// sign when casting to text. Use the same label for the group and its rows.
function asLabel(column, type) {
  const value = /^(FLOAT|REAL|DOUBLE)$/i.test(type)
    ? "(CASE WHEN " + column + " = 0 THEN 0 ELSE " + column + " END)" : column;
  return value + "::VARCHAR";
}

function where(columns, filters) {
  if (!Array.isArray(filters)) throw Error("Check the dashboard filters.");
  if (!filters.length) return "";
  const tests = filters.map(filter => {
    const column = field(columns, filter?.column);
    const value = filter.value;
    if (value === null) return column + " IS NULL";
    if (typeof value !== "string" || value.includes("\0")) throw Error("Choose a valid filter value.");
    return asLabel(column, columns.get(filter.column)) + " = '" + value.replaceAll("'", "''") + "'";
  });
  return "\nWHERE " + tests.join("\n  AND ");
}

function checked(sql) {
  if (sql.length > 16000) throw Error("This dashboard query exceeds the 16,000 character SQL limit.");
  return sql;
}

// Compare and sort native values. Convert labels to text only for display
// and the exact-match filters, retaining a separate option for SQL NULL.
export function optionsSQL(table, column) {
  const columns = goldColumns(table);
  const group = field(columns, column);
  return checked(`SELECT ${asLabel(group, columns.get(column))} AS label
FROM ${relation(table)} AS g
GROUP BY ${group}
ORDER BY ${group} ASC NULLS LAST`);
}

// The worker bounds previews after sorting. Widget limits belong to the
// renderer so the editable query and Parquet export keep the full result.
export function dashboardSQL(table, widget, filters = []) {
  const columns = goldColumns(table);
  const {kind, op, group, measure, sort, limit} = widget || {};
  if (!["counter", "bar", "line", "table"].includes(kind)) throw Error("Choose a dashboard widget.");
  if (!["count", "distinct", "sum", "avg", "min", "max"].includes(op)) throw Error("Choose a calculation.");
  if (!["value", "label", "recent"].includes(sort)) throw Error("Choose a sort order.");
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw Error("Show between 1 and 100 items.");
  const dimension = group === null ? null : field(columns, group);
  const metric = measure === null ? null : field(columns, measure);
  const source = "\nFROM " + relation(table) + " AS g" + where(columns, filters);
  if (kind === "table") {
    const fields = columns.size <= 150 ? "*" :
      "\n  " + table.columns.slice(0, 150).map(([name]) => field(columns, name)).join(",\n  ");
    const order = dimension ? "\nORDER BY " + dimension + (sort === "label" ? " ASC" : " DESC") + " NULLS LAST" : "";
    return checked("SELECT " + fields + source + order);
  }

  let value = "count(*)";
  if (op === "distinct") {
    if (!metric) throw Error("Choose a column to count distinct values.");
    value = "count(DISTINCT " + metric + ")";
  } else if (op !== "count") {
    if (!numeric(columns.get(measure))) throw Error("Choose a numeric measure from the Gold view.");
    value = op + "(" + metric + ")";
  }
  if (kind === "counter") return checked("SELECT " + value + " AS value" + source);
  if (!dimension) throw Error("Choose a column to group the chart by.");

  const order = (sort === "value" ? "value DESC NULLS LAST, " : "") +
    dimension + (sort === "recent" ? " DESC" : " ASC") + " NULLS LAST";
  return checked(`SELECT
  ${asLabel(dimension, columns.get(group))} AS label,
  ${value} AS value${source}
GROUP BY ${dimension}
ORDER BY ${order}`);
}
