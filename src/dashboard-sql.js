import {isCatalogSource} from "./dashboard-source.js";
import { quote, relation, schema, columnMap } from "./transforms.js";
import {dateField,readChoice,valueMode} from "./dashboard-choices.js";
import {calculationSQL} from "./dashboard-calculations.js";

// Match scalar DuckDB catalog types. A column such as INTEGER[] is a list.
export function numeric(type) {
  return typeof type === "string" &&
    /^(U?(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)|BIGNUM|FLOAT|REAL|DOUBLE|DECIMAL(\(\d+(,\s*\d+)?\))?)$/i.test(type);
}

function dashboardSource(table) {
  const base=table?.baseColumns?{...table,columns:table.baseColumns}:table;
  const raw=base?.layer==="catalog:dataset"?{...base,layer:"dataset"}:base;
  const dataset=table?.layer==="dataset" && raw.kind===undefined && typeof raw.sql==="string";
  if (!dataset && !isCatalogSource(raw)) throw Error("Choose a project table or saved view.");
  const from=dataset?"(\n"+raw.sql+"\n)":relation(raw);
  const columns=dataset?columnMap(raw.columns):schema(raw);
  const {dimensions,measures}=table.calculations?calculationSQL(table,columns,numeric):{};
  if(dimensions) for(const name of dimensions.keys()) columns.set(name,"VARCHAR");
  function field(name) {
    if (!columns.has(name)) throw Error("Choose an existing column from the data source.");
    return dimensions?.get(name) ?? "g." + quote(name);
  }
  return {columns,from,field,dimensions,measures};
}

// DuckDB groups both signs of floating zero together but preserves the
// sign when casting to text. Use the same label for the group and its rows.
function asLabel(column, type) {
  const value = /^(FLOAT|REAL|DOUBLE)$/i.test(type)
    ? "(CASE WHEN " + column + " = 0 THEN 0 ELSE " + column + " END)" : column;
  return value + "::VARCHAR";
}

function predicate({columns,field}, filters, fixedFilter) {
  if (!Array.isArray(filters)) throw Error("Check the dashboard filters.");
  // A viewer selection can narrow a saved widget, never replace its scope.
  if (fixedFilter !== undefined) filters = [fixedFilter, ...filters];
  if (!filters.length) return "";
  const tests = filters.map(filter => {
    const column = field(filter?.column);
    const value = readChoice(filter.value);
    if(valueMode(value)==="range"){
      if(!dateField(columns.get(filter.column))) throw Error("Date ranges require a date or timestamp field.");
      return "CAST("+column+" AS DATE) BETWEEN DATE '"+value.from+"' AND DATE '"+value.to+"'";
    }
    if(Array.isArray(value)){
      const labels=value.filter(v=>v!==null).map(v=>"'"+v.replaceAll("'","''")+"'");
      const tests=labels.length?[asLabel(column,columns.get(filter.column))+" IN ("+labels.join(", ")+")"]:[];
      if(value.includes(null)) tests.push(column+" IS NULL");
      return "("+tests.join(" OR ")+")";
    }
    if (value === null) return column + " IS NULL";
    if (typeof value !== "string" || value.includes("\0")) throw Error("Choose a valid filter value.");
    return asLabel(column, columns.get(filter.column)) + " = '" + value.replaceAll("'", "''") + "'";
  });
  return tests.join("\n  AND ");
}

function checked(sql) {
  if (sql.length > 16000) throw Error("This dashboard query exceeds the 16,000 character SQL limit.");
  return sql;
}

// Compare and sort native values. Convert labels to text only for display
// and the exact-match filters, retaining a separate option for SQL NULL.
export function optionsSQL(table, column, includeMissingFirst=false, scopes=[]) {
  const input=dashboardSource(table);
  const {columns,from,field} = input;
  const group = field(column);
  const tests=scopes.map(scope=>predicate(input,scope));
  const filter=tests.length?"\nWHERE ("+tests.join(")\n  OR (")+")":"";
  return checked(`SELECT ${asLabel(group, columns.get(column))} AS label
FROM ${from} AS g${filter}
GROUP BY ${group}
ORDER BY ${group} ASC NULLS ${includeMissingFirst?"FIRST":"LAST"}`);
}

// The worker bounds previews after sorting. Widget limits belong to the
// renderer so the editable query and Parquet export keep the full result.
export function dashboardSQL(table, widget, filters = [], dateLevel) {
  const input=dashboardSource(table);
  const {columns,from,field,dimensions,measures} = input;
  const {kind, op, group, measure, sort, limit} = widget || {};
  if (!["counter", "bar", "line", "table", "pivot", "scatter"].includes(kind)) throw Error("Choose a dashboard widget.");
  if (!["count", "distinct", "sum", "avg", "min", "max", "calculated"].includes(op)) throw Error("Choose a calculation.");
  if (op==="calculated" && (!["counter","bar","line","pivot"].includes(kind) || !measures?.has(measure)
      || widget.secondMeasure!==undefined)) throw Error("Choose a calculated measure for this chart.");
  if (!["value", "label", "recent"].includes(sort)) throw Error("Choose a sort order.");
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw Error("Show between 1 and 100 items.");
  let dimension = group === null ? null : field(group);
  if (dateLevel) {
    if (!["bar","line"].includes(kind) || !dateField(columns.get(group)) || !["year","month","day"].includes(dateLevel))
      throw Error("Choose a calendar level on a date chart.");
    dimension = "CAST(date_trunc('" + dateLevel + "', " + dimension + ") AS DATE)";
  }
  const metric = measure === null || op==="calculated" ? null : field(measure);
  const condition = predicate(input, filters, widget.fixedFilter);
  const filtered = condition ? "\nWHERE " + condition : "";
  const source = "\nFROM " + from + " AS g" + filtered;
  if (kind === "scatter") {
    if (group === measure || !numeric(columns.get(group)) || !numeric(columns.get(measure)))
      throw Error("Choose two different numeric fields for the scatter plot.");
    const complete = (filtered ? "\n  AND " : "\nWHERE ") + dimension + " IS NOT NULL AND " + metric + " IS NOT NULL";
    return checked("SELECT " + dimension + " AS x, " + metric + " AS y" + source + complete +
      "\nORDER BY " + dimension + (sort === "recent" ? " DESC" : " ASC") + ", " + metric);
  }
  if (kind === "table") {
    const computed=Array.from(dimensions || [],([name,sql])=>sql+" AS "+quote(name));
    const fields=columns.size<=150?["*",...computed].join(",\n  "):
      "\n  "+[...(table.baseColumns || table.columns).slice(0,150-computed.length).map(([name])=>field(name)),
        ...computed].join(",\n  ");
    const order = dimension ? "\nORDER BY " + dimension + (sort === "label" ? " ASC" : " DESC") + " NULLS LAST" : "";
    return checked("SELECT " + fields + source + order);
  }

  let value = "count(*)";
  if (op==="calculated") {
    value=measures.get(measure);
  } else if (op === "distinct") {
    if (!metric) throw Error("Choose a column to count distinct values.");
    value = "count(DISTINCT " + metric + ")";
  } else if (op !== "count") {
    if (!numeric(columns.get(measure))) throw Error("Choose a numeric measure from the data source.");
    value = op + "(" + metric + ")";
  }
  if (kind === "counter") return checked("SELECT " + value + " AS value" + source);
  if (!dimension) throw Error("Choose a column to group the chart by.");
  const label = dateLevel && dateLevel!=="day" ?
    "strftime(" + dimension + ", '" + (dateLevel==="year"?"%Y":"%Y-%m") + "')" :
    asLabel(dimension, columns.get(group));
  if (kind === "pivot") {
    const other = field(widget.split);
    if (widget.split === group) throw Error("Choose different row and column fields.");
    return checked(`SELECT
  ${label} AS label,
  ${asLabel(other, columns.get(widget.split))} AS category,
  ${value} AS value${source}
GROUP BY ${dimension}, ${other}
ORDER BY ${dimension} ${sort === "recent" ? "DESC" : "ASC"} NULLS LAST, ${other} ASC NULLS LAST`);
  }
  let second = "";
  if (widget.secondMeasure !== undefined) {
    if (!["sum", "avg", "min", "max"].includes(op) || widget.secondMeasure === measure ||
        !numeric(columns.get(widget.secondMeasure))) throw Error("Choose another numeric measure.");
    second = ",\n  " + op + "(" + field(widget.secondMeasure) + ") AS second_value";
  }

  const order = (sort === "value" ? "value DESC NULLS LAST, " : "") +
    dimension + (sort === "recent" ? " DESC" : " ASC") + " NULLS LAST";
  return checked(`SELECT
  ${label} AS label,
  ${value} AS value${second}${source}
GROUP BY ${dimension}
ORDER BY ${order}`);
}
