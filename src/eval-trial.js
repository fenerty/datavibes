import {checkCase} from "./eval-spec.js";
import {quote, relation} from "./transforms.js";

// Subtract two fixed-point totals as text. Never send a 38-digit DECIMAL
// through a JS number or rely on DuckDB inferring a scale from the delta.
export function sumDifference(after, before, expected) {
  const scale = Math.max(...[after,before,expected].map(s => s.split(".")[1]?.length || 0));
  const integer = s => {
    const [whole, fraction = ""] = s.split(".");
    return BigInt(whole + fraction.padEnd(scale,"0"));
  };
  const delta = integer(after) - integer(before);
  const digits = (delta < 0n ? -delta : delta).toString().padStart(scale+1,"0");
  const actual = (delta < 0n ? "-" : "") + (scale ? digits.slice(0,-scale) + "." + digits.slice(-scale) : digits);
  return {actual, passed:delta === integer(expected)};
}

// Only diagnostics we construct from the specification may leave a trial.
// DuckDB can include cell contents and replacement values in its errors.
class TrialIssue extends Error {}

function target(catalog, name) {
  const t = catalog.get(name);
  if (!t) throw new TrialIssue("No such evaluation table: " + name);
  return t;
}

function field(t, column) {
  const pair = t.columns.find(([name]) => name === column);
  if (!pair) throw new TrialIssue("No such column on " + t.layer + "." + t.name + ": " + column);
  return pair[1];
}

// Only the transaction's private copy is writable. The original reader is
// restored on rollback and is never the destination of an INSERT or UPDATE.
function vary({input,change,row,match,set}, catalog, connection) {
  if (change === "replay") return;
  const t = target(catalog,input);
  const source = relation(t);
  if (t.layer !== "bronze") throw new TrialIssue("Choose a Bronze input.");
  const edits = Object.entries(set ?? {});
  for (const [column] of edits) field(t,column);
  let id = "dv_position";
  while (t.columns.some(([c]) => c.toLowerCase() === id)) id += "_";
  const query = sql => connection.query(sql);
  query("CREATE TEMP TABLE dv_trial AS SELECT row_number() OVER () AS " + id + ", * FROM " + source);
  const count = Number(query("SELECT count(*) FROM dv_trial").getChildAt(0).get(0));
  if (change === "reverse" && count < 2) throw new TrialIssue("Reverse needs at least two input rows.");
  if (match) {
    const keys = Object.keys(match);
    for (const column of keys) field(t,column);
    const select = connection.prepare("SELECT " + id + " FROM dv_trial WHERE " +
      keys.map(key=>quote(key) + "::VARCHAR IS NOT DISTINCT FROM ?::VARCHAR").join(" AND ") + " LIMIT 2");
    try {
      const hits = select.query(...keys.map(key=>match[key]));
      if (hits.numRows !== 1) throw new TrialIssue(hits.numRows ?
        "More than one row matches on " + input + ". Add another key." :
        "No matching row on " + input + ". Check the key and value format.");
      row = Number(hits.getChildAt(0).get(0));
    } finally { select.close(); }
  }
  if (row > count) throw new TrialIssue("Row " + row + " does not exist on " + input + ".");
  if (change === "copy" || change === "duplicate")
    query("INSERT INTO dv_trial SELECT * REPLACE (" + (count+1) + " AS " + id + ") FROM dv_trial WHERE " + id + "=" + row);
  if (edits.length) {
    const index = change === "copy" ? count+1 : row;
    const where = " WHERE " + id + "=" + index;
    const fields = edits.map(([key])=>quote(key)).join(",");
    query("CREATE TEMP TABLE dv_old AS SELECT " + fields + " FROM dv_trial" + where);
    // Assign into existing typed fields, including on Parquet. Values are
    // bound parameters, independent of the column names and the SQL text.
    const statement = connection.prepare("UPDATE dv_trial SET " +
      edits.map(([key])=>quote(key)+"=?").join(",") + where);
    try { statement.query(...edits.map(([,value])=>value)); }
    catch { throw new TrialIssue("Could not assign the replacement values. Check the input types."); }
    finally { statement.close(); }
    // Typed Parquet columns can round a fraction on assignment. Require
    // an exact decimal representation for fixed-point and integer edits.
    for (const [key,value] of edits) {
      if (value === null || !/^(U?(TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)|BIGNUM|DECIMAL\()/.test(field(t,key))) continue;
      const actual = query("SELECT " + quote(key) + "::VARCHAR FROM dv_trial" + where).getChildAt(0).get(0);
      if (!/^-?\d+(\.\d+)?$/.test(value) || !sumDifference(actual,"0",value).passed)
        throw new TrialIssue("Use an exact decimal value that fits " + key + " without rounding.");
    }
    if (!query("SELECT " + fields + " FROM dv_trial" + where + " EXCEPT SELECT * FROM dv_old").numRows)
      throw new TrialIssue("No values changed. Adjust set or use duplicate for an identical copy.");
  }
  query("CREATE OR REPLACE VIEW " + source + " AS SELECT * EXCLUDE (" + id + ") FROM dv_trial ORDER BY " +
    id + (change === "reverse" ? " DESC" : ""));
}

function comparison(item, i, catalog, connection) {
  const query = sql => connection.query(sql);
  const scalar = sql => query(sql).getChildAt(0).get(0);
  const t = target(catalog,item.unchanged ?? item.table);
  const from = relation(t);
  if (item.unchanged) {
    const snapshot = "dv_before_" + i;
    query("CREATE TEMP TABLE " + snapshot + " AS SELECT * FROM " + from);
    return () => {
      // EXCEPT ALL keeps multiplicity, even for duplicate rows with nulls.
      const difference = (a,b) => Number(scalar("SELECT count(*) FROM (SELECT * FROM " + a +
        " EXCEPT ALL SELECT * FROM " + b + ")"));
      const removed = difference(snapshot,from), added = difference(from,snapshot);
      return {...item, removed, added, passed:!removed && !added};
    };
  }
  if (item.rowsDelta !== undefined) {
    const count = () => Number(scalar("SELECT count(*) FROM " + from));
    const before = count();
    return () => {
      const actual = count() - before;
      return {...item, actual, passed:actual === item.rowsDelta};
    };
  }
  const type = field(t,item.sum);
  if (!/^(U?(TINYINT|SMALLINT|INTEGER|BIGINT)|HUGEINT|DECIMAL\(\d+,\s*\d+\))$/.test(type))
    throw new TrialIssue("Use a signed integer, unsigned integer up to UBIGINT, or DECIMAL for a sum delta. Cast " + item.sum + " in a view.");
  const sum = () => scalar("SELECT sum(" + quote(item.sum) + ")::VARCHAR FROM " + from) ?? "0";
  const before = sum();
  return () => ({...item,...sumDifference(sum(),before,item.delta)});
}

function assertion(run, sql, file) {
  let reply;
  try { reply = run({sql}); }
  catch { throw new TrialIssue("Check " + file + " must run as one supported read-only query."); }
  const {fields, types, rows, more} = reply;
  if (fields.length !== 1 || rows.length !== 1 || more || types[0] !== "BOOLEAN")
    throw new TrialIssue("Each case SQL check must return one BOOLEAN.");
  return {file, passed:rows[0][0] === true};
}

// A trial is one bounded worker request. Only the generated setup below
// can modify temporary state. All project and check SQL uses normal policy.
export function runTrial({trial, assertions, quality}, {connection, catalog, run, scanViews}) {
  checkCase(trial);
  if (!Array.isArray(quality) || quality.length > 64) throw new TrialIssue("Invalid quality queries.");
  let started = false;
  try {
    // Capture the original result outside the trial transaction. Otherwise
    // transaction-stable SQL such as now() can mask a difference on replay.
    const checks = trial.expect.map((item,i) => item.file ?
      () => assertion(run, assertions[i], item.file) : comparison(item,i,catalog,connection));
    connection.query("BEGIN TRANSACTION");
    started = true;
    vary(trial, catalog, connection);
    try { scanViews(); }
    catch { throw new TrialIssue("A saved view failed on this variation. Check conversions and missing values."); }
    const results = checks.map(check=>check());
    const failures = [];
    for (const [i,sql] of quality.entries()) {
      const [total,failed] = run({sql}).rows[0];
      if (![total,failed].every(n=>Number.isSafeInteger(n) && n>=0)) throw new TrialIssue("Invalid quality counts.");
      if (failed) failures.push({i,failed,total});
    }
    return {results, failures};
  } catch (error) {
    if (error instanceof TrialIssue) throw error;
    throw Error("Could not evaluate this case. Check its SQL, input types, and available memory.");
  } finally {
    if (started) connection.query("ROLLBACK");
    trial.expect.forEach((item,i)=>{
      if (item.unchanged) connection.query("DROP TABLE IF EXISTS dv_before_" + i);
    });
  }
}
