// One worker owns one set of files and saved definitions. Never carry tables
// across workers, or replace the live catalog used by SQL, Jobs and trials.
const maxRows = 16384;
const maxBytes = 16 * 1024 * 1024;
const scalarType = /^(?:U?(?:TINYINT|SMALLINT|INTEGER|BIGINT|HUGEINT)|BOOLEAN|FLOAT|DOUBLE|DECIMAL\(\d+,\s*\d+\)|DATE|TIME|TIMESTAMP(?:_[SMN]S?)?|TIMESTAMP WITH TIME ZONE|INTERVAL|UUID|VARCHAR)$/;

// The dashboard compiler always emits FROM "gold"."<name>" AS g. Offsets in
// DuckDB's parse tree count UTF-8 bytes, even after a non-ASCII field name.
// Never search and replace SQL text in labels, comments or filter literals.
function sourceOf({sql, root, depends}, catalog) {
  const ref = root.from_table;
  if (root.type !== "SELECT_NODE" || ref?.type !== "BASE_TABLE" ||
      ref.schema_name !== "gold" || ref.alias !== "g" || depends.length !== 1) return;
  const table = catalog.get(depends[0]);
  if (table?.layer !== "gold" || table.name !== ref.table_name) return;
  const source = '"gold"."' + table.name + '"';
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
  let remaining = maxBytes;

  function register(key, sql, depends) {
    // Conservative even for literals and comments. Views bind in dependency order.
    if (depends.some(dep => skip.has(dep)) ||
        /\b(current_date|current_timestamp|current_time|localtime|localtimestamp|now|today|tomorrow|yesterday|sample|tablesample)\b/i.test(sql))
      skip.add(key);
  }

  function build(key, {table, source}) {
    const {columns} = table;
    if (tables.size >= 4 || columns.length > 32 || columns.some(([,type]) => !scalarType.test(type))) return;
    const name = 'temp.main."dv_gold_' + tables.size + '"';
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
        tables.set(key, {name, rows});
      }
    } catch {
      // A live count can succeed even if evaluating an unused cast failed.
    } finally {
      if (created && !tables.has(key)) query("DROP TABLE " + name);
      if (!tables.has(key)) skip.add(key);
    }
  }

  function prepare(parsed) {
    const target = sourceOf(parsed, catalog);
    const key = parsed.depends[0];
    if (!target || skip.has(key)) return;
    const cached = tables.has(key);
    if (!cached) build(key, target);
    const entry = tables.get(key);
    if (!entry) return;
    return {sql:target.before + entry.name + target.after,
      materialization:{mode:cached ? "reused" : "built", rows:entry.rows}};
  }

  function clear() {
    if (!tables.size) return false;
    for (const {name} of tables.values()) query("DROP TABLE " + name);
    tables.clear();
    remaining = maxBytes;
    return true;
  }
  return {register, prepare, clear};
}
