import {isCatalogSource,isGoldView} from "./dashboard-source.js";
import {relation} from "./transforms.js";
// One worker owns one set of files and saved definitions. Never carry tables
// across workers, or replace the live catalog used by SQL, Jobs and trials.
const maxRows = 16384;
const maxBytes = 16 * 1024 * 1024;
const scalarType = /^(?:U?(?:TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)|BOOLEAN|FLOAT|DOUBLE|DECIMAL\(\d+,\s*\d+\)|DATE|TIME|TIMESTAMP(?:_[SMN]S?)?|TIMESTAMP WITH TIME ZONE|INTERVAL|UUID|VARCHAR)$/;

// The dashboard compiler emits FROM "<schema>"."<name>" AS g. Offsets in
// DuckDB's parse tree count UTF-8 bytes, even after a non-ASCII field name.
// Never search and replace SQL text in labels, comments or filter literals.
function sourceOf({sql, root, depends}, catalog) {
  const ref = root.from_table;
  if (root.type !== "SELECT_NODE" || ref?.type !== "BASE_TABLE" ||
      ref.catalog_name || ref.alias !== "g" || depends.length !== 1) return;
  const table = catalog.get(depends[0]);
  if (!isCatalogSource(table) || table.layer !== ref.schema_name || table.name !== ref.table_name) return;
  const source = relation(table);
  const offset = ref.query_location;
  if (!Number.isInteger(offset) || offset < 0) return;
  const bytes = new TextEncoder().encode(sql);
  const decoder = new TextDecoder();
  const tail = decoder.decode(bytes.subarray(offset));
  if (!tail.startsWith(source + " AS g")) return;
  return {table, source, before:decoder.decode(bytes.subarray(0, offset)), after:tail.slice(source.length)};
}

export function dashboardGold(catalog, query) {
  const skip = new Set(), tables = new Map();
  const deferred=new Map();
  let remaining = maxBytes;

  function register(key, sql, depends) {
    // Conservative even for literals and comments. Views bind in dependency order.
    if (depends.some(dep => skip.has(dep)) ||
        /\b(current_date|current_timestamp|current_time|localtime|localtimestamp|now|today|tomorrow|yesterday|sample|tablesample)\b/i.test(sql))
      skip.add(key);
  }

  function build(key, {table, source}) {
    const {columns} = table;
    if (deferred.get(key)>remaining || tables.size >= 4 || columns.length > 32 || columns.some(([,type]) => !scalarType.test(type))) return;
    // Individual releases leave holes. Never collide with a retained name.
    const used=new Set([...tables.values()].map(entry=>entry.name));
    let slot=0,name;
    do {name='temp.main."dv_gold_'+slot+++'"';} while(used.has(name));
    deferred.delete(key);
    let created = false;
    try {
      query("CREATE TEMP TABLE " + name + " AS SELECT * FROM " + source + " LIMIT " + (maxRows + 1));
      created = true;
      // Budget for fixed-width data and the UTF-8 payload of every string.
      // DuckDB's separate memory limit also applies during creation.
      const labels = columns.map((_, i) => "c" + i);
      const lengths = labels.filter((_, i) => columns[i][1] === "VARCHAR")
        .map(label => "coalesce(strlen(" + label + "), 0)");
      const bytes = lengths.length ? "coalesce(sum(" + lengths.join(" + ") + "), 0)" : "0";
      const stats = query("SELECT count(*), " + bytes + " FROM " + name + " AS data(" + labels.join(",") + ")");
      const rows = Number(stats.getChildAt(0).get(0));
      const size = rows * columns.length * 16 + Number(stats.getChildAt(1).get(0));
      if (rows <= maxRows && size <= remaining) {
        remaining -= size;
        tables.set(key, {name, rows, size});
      } else if (rows<=maxRows && size<=maxBytes) deferred.set(key,size);
    } catch {
      // A live count can succeed even if evaluating an unused cast failed.
    } finally {
      if (created && !tables.has(key)) query("DROP TABLE " + name);
      if (!tables.has(key) && !deferred.has(key)) skip.add(key);
    }
  }

  function resolve(key,target) {
    if (!target || skip.has(key)) return;
    const cached = tables.has(key);
    if (!cached) build(key, target);
    const entry = tables.get(key);
    if (!entry) return;
    return {sql:target.before + entry.name + target.after,
      materialization:{mode:cached ? "reused" : "built", rows:entry.rows}};
  }

  function prepare(parsed) {
    return resolve(parsed.depends[0],sourceOf(parsed,catalog));
  }
  function named(key){
    const table=catalog.get(key);
    if(!isGoldView(table)) return;
    // Use only the engine's catalog entry. No arbitrary SQL substitutions.
    return resolve(key,{table,source:relation(table),before:"SELECT * FROM ",after:""});
  }
  function clear(keep) {
    let released=false;
    for(const [key,{name,size}] of tables){
      if(keep?.has(key)) continue;
      query("DROP TABLE " + name);
      remaining+=size;
      tables.delete(key);
      released=true;
    }
    return released;
  }
  return {register, prepare, named, clear};
}
