// Keep the interactive editor and the worker on the same lexical rules. The
// worker also checks marker locations against DuckDB's parsed SQL and validates
// the translated statement with its normal parsed-query policy.
const word = /[A-Za-z0-9_$\u0080-\uffff]/;
const identifier = /[a-z_][a-z_0-9]*/iy;
const dollarTag = /\$(?:[a-z_\u0080-\uffff][a-z_0-9\u0080-\uffff]*)?\$/iy;

export const parameterLabel=type=>type==="dateRange"?"Date range":type;

export function validName(name) {
  return typeof name === "string" && /^[a-z_][a-z_0-9]{0,62}$/i.test(name);
}

// UTF-16 half-open offsets, including the delimiters. Unfinished text is a
// normal editor state. Do not offer parameters or completions inside it.
export function sqlRanges(sql) {
  return [...scanSQLRanges(sql)];
}

// Source notebooks can be much longer than one SQL statement. Stream the
// spans to the importer and keep its quoting rules out of DuckDB queries.
export function* scanSQLRanges(sql, {databricks=false}={}) {
  for (let i = 0; i < sql.length;) {
    const start = i, c = sql[i++];
    if (c === "-" && sql[i] === "-") {
      while (i < sql.length && sql[i] !== "\n" && sql[i] !== "\r") i++;
      yield {start, end:i, kind:"comment", closed:i < sql.length};
    } else if (c === "/" && sql[i] === "*") {
      let depth = 1;
      i++;
      while (i < sql.length && depth) {
        if (sql.startsWith("/*", i)) { depth++; i += 2; }
        else if (sql.startsWith("*/", i)) { depth--; i += 2; }
        else i++;
      }
      yield {start, end:i, kind:"comment", closed:!depth};
    } else if (c === "'" || c === '"' || (databricks && c === "`")) {
      const escape = c === "'" && /[eE]/.test(sql[start-1] || "") && !word.test(sql[start-2] || "");
      const raw = databricks && /[rR]/.test(sql[start-1] || "") && !word.test(sql[start-2] || "");
      const backslash = escape || (databricks && !raw && c !== "`");
      let closed = false;
      while (i < sql.length) {
        const next = sql[i++];
        if (backslash && next === "\\" && i < sql.length) i++;
        else if (next === c) {
          if (sql[i] === c) i++;
          else { closed = true; break; }
        }
      }
      yield {start:escape ? start-1 : start, end:i, kind:c === "'" ? "string" : "identifier", closed};
    } else if (c === "$" && !word.test(sql[start-1] || "")) {
      dollarTag.lastIndex = start;
      const tag = dollarTag.exec(sql)?.[0];
      if (!tag) continue;
      const close = sql.indexOf(tag, start + tag.length);
      i = close < 0 ? sql.length : close + tag.length;
      yield {start, end:i, kind:"string", closed:close >= 0};
    }
  }
}

// Preserve existing DuckDB method calls such as :label.upper() and :n.max().
function callsMethod(sql, dot, ranges, k) {
  let at = dot + 1;
  function skipTrivia() {
    while (at < sql.length) {
      if (/\s/.test(sql[at])) at++;
      else if (ranges[k]?.start === at && ranges[k].kind === "comment") at = ranges[k++].end;
      else break;
    }
  }
  skipTrivia();
  if (ranges[k]?.start === at && ranges[k].kind === "identifier") at = ranges[k++].end;
  else {
    identifier.lastIndex = at;
    if (!identifier.test(sql)) return false;
    at = identifier.lastIndex;
  }
  skipTrivia();
  return sql[at] === "(";
}

export function markers(sql) {
  const result = [];
  const ranges = sqlRanges(sql);
  let k = 0;
  for (let i = 0; i < sql.length;) {
    if (ranges[k]?.start <= i) {
      i = ranges[k++].end;
      continue;
    }
    const start = i++;
    if (sql[start] !== ":") continue;
    // Keep casts, struct fields and slices such as {'total':amount} and
    // rides[:last] intact. A parameter starts a new scalar expression.
    const before = sql[start-1] || "";
    if (word.test(before) || /[:'")\]]/.test(before)) continue;
    if (before === "[" && (word.test(sql[start-2] || "") || /['")\]]/.test(sql[start-2] || ""))) continue;
    identifier.lastIndex = i;
    const name = identifier.exec(sql)?.[0];
    if (name && !word.test(sql[i + name.length] || "")) {
      i += name.length;
      const marker = {start, end:i, name};
      if (sql[i] === "." && !callsMethod(sql,i,ranges,k)) {
        if ((sql.startsWith(".min",i) || sql.startsWith(".max",i)) && !word.test(sql[i+4] || "")) {
          marker.endpoint = sql.slice(i+1,i+4);
          i += 4;
          marker.end = i;
        }
        if (sql[i] === "." && (!marker.endpoint || !callsMethod(sql,i,ranges,k)))
          marker.invalidSuffix = true;
      }
      result.push(marker);
    }
  }
  return result;
}

export function markerNames(sql) {
  return [...new Set(markers(sql).map(m => m.name))];
}

function rangeHint(name) {
  return Error("Use :" + name + ".min or :" + name + ".max for a Date range.");
}

// Check each statement before execution, without requesting or retaining values.
// A batch may use different endpoints, but must agree on the parameter kind.
export function parameterKinds(sql, types = new Map()) {
  const names = new Set();
  for (const {name,endpoint,invalidSuffix} of markers(sql)) {
    if (invalidSuffix) throw rangeHint(name);
    const type = endpoint ? "dateRange" : "text";
    if (types.has(name) && types.get(name) !== type) throw rangeHint(name);
    types.set(name,type);
    names.add(name);
  }
  return [...names].map(name=>({name,type:types.get(name)}));
}

// The worker can validate the shape of each statement before a batch runs.
export function parameterPlaceholders(sql, types) {
  return parameterKinds(sql,types).map(({name,type})=>({name,type,
    value:type==="dateRange" ? {min:"2000-01-01",max:"2000-01-01"} : "x"}));
}

export function validateValue(type, value) {
  if (type === "dateRange") {
    if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 2 ||
        !Object.hasOwn(value,"min") || !Object.hasOwn(value,"max") || !value.min || !value.max)
      throw Error("Enter both a start date and an end date.");
    validateValue("date",value.min);
    validateValue("date",value.max);
    if (value.min > value.max) throw Error("The start date cannot be after the end date.");
    return "DATE";
  }
  if (typeof value !== "string" || !value.length) throw Error("Enter a value.");
  if (value.length > 16000 || value.includes("\0")) throw Error("Use up to 16,000 characters without null bytes.");
  if (type === "text") return "VARCHAR";
  if (type === "date") {
    if (!/^\d{4}-\d\d-\d\d$/.test(value) || value.startsWith("0000") ||
        !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 10) !== value)
      throw Error("Enter a valid date in YYYY-MM-DD format.");
    return "DATE";
  }
  if (type !== "number") throw Error("Choose Text, Number, Date or Date range.");
  const number = value.trim();
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(number)) throw Error("Enter a number.");
  if (/[eE]/.test(number)) {
    if (!Number.isFinite(Number(number)) || (Number(number) === 0 && /[1-9]/.test(number.split(/[eE]/)[0])))
      throw Error("Enter a number in range.");
    return "DOUBLE";
  }
  // Send the original string to DuckDB. Never round cents or long identifiers
  // through a JS number. Type widths come only from bounded digit counts.
  const [whole, fraction = ""] = number.replace(/^[+-]?0*/, "").split(".");
  const width = whole.length + fraction.length;
  if (width > 38) throw Error("Use at most 38 digits for an exact number.");
  if (!fraction.length && width <= 18) return "BIGINT";
  return "DECIMAL(" + Math.max(18, width) + "," + fraction.length + ")";
}

// Generate numbered placeholders in first-use order. Only the validated cast
// type and position enter SQL. Prepared statements receive strings separately.
// Keep UTF-8 offsets so the worker can verify that each slot is a parameter
// expression in the parsed statement, and no other placeholders are present.
export function prepareParameters(input, parameters = []) {
  if (!Array.isArray(parameters) || parameters.length > 32) throw Error("Use up to 32 named parameters.");
  const slots = new Map(), values = [], ranges = [];
  if (!parameters.length) return {sql:input, slots, values, ranges};
  const definitions = new Map();
  for (const item of parameters) {
    if (!validName(item?.name) || definitions.has(item.name)) throw Error("Use distinct, valid parameter names.");
    const {name, type, value} = item;
    let cast;
    try { cast = validateValue(type, value); }
    catch (error) { throw Error(":" + name + " · " + error.message); }
    definitions.set(name, {type, value, cast, positions:new Map()});
  }
  const encoder = new TextEncoder();
  let sql = "", offset = 0, previous = 0;
  for (const {start, end, name, endpoint, invalidSuffix} of markers(input)) {
    const binding = definitions.get(name);
    if (!binding) throw Error("Enter a value for :" + name + ".");
    if (invalidSuffix || (binding.type === "dateRange" && !endpoint))
      throw rangeHint(name);
    if (endpoint && binding.type !== "dateRange") throw Error("Choose Date range for :" + name + ".");
    const {positions,value} = binding;
    if (!positions.has(endpoint)) positions.set(endpoint,values.push(endpoint ? value[endpoint] : value));
    const position = positions.get(endpoint);
    const prefix = input.slice(previous, start) + "(";
    const expr = "$" + position + "::" + binding.cast + ")";
    sql += prefix + expr;
    // Map diagnostics in the generated casts back to the exact editor marker.
    ranges.push({start,end,from:sql.length-expr.length-1,to:sql.length});
    offset += encoder.encode(prefix).length;
    slots.set(offset, String(position));
    offset += expr.length;
    previous = end;
  }
  if ([...definitions.values()].some(binding => !binding.positions.size))
    throw Error("Supply values only for named parameters in this statement.");
  return {sql:sql + input.slice(previous), slots, values, ranges};
}
