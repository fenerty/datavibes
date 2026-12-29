const {schemaSQL}=require("../src/schemas.js");
const {quote}=require("../src/transforms.js");

// Intentionally small translation surface. Only a table factor introduced by
// FROM or JOIN is eligible. DuckDB still parses and validates every query.
function tokenize(sql) {
  const tokens = [];
  const pattern = /\s+|--[^\r\n]*|\/\*|[a-z_][a-z0-9_$]*|"(?:[^"]|"")*"|'(?:[^']|'')*'|./isy;
  for (let i=0; i<sql.length;) {
    const start = pattern.lastIndex = i;
    const [raw] = pattern.exec(sql);
    i += raw.length;
    if (/^\s|^--/.test(raw)) continue;
    if (raw === "/*") {
      let depth = 1;
      while (depth && i<sql.length) {
        const pair = sql.slice(i,i+2);
        if (pair === "/*") { depth++; i+=2; }
        else if (pair === "*/") { depth--; i+=2; }
        else i++;
      }
      if (depth) throw Error("Unterminated dbt SQL comment.");
      continue;
    }
    const token = {start, end:i};
    // Reject alternate quoting rather than treating its content as SQL.
    if (raw === "$" || raw === "'" || raw === '"' ||
        (raw[0] === "'" && tokens.at(-1)?.word === "e" && tokens.at(-1).end === start))
      throw Error("Unsupported dbt SQL quoting. Use standard SQL strings and quoted identifiers.");
    if (raw[0] === "'") token.literal = raw.slice(1,-1).replaceAll("''","'");
    else if (raw[0] === '"') token.identifier = raw.slice(1,-1).replaceAll('""','"');
    else if (/^[a-z_]/i.test(raw)) token.identifier = token.word = raw.toLowerCase();
    else token.word = raw;
    tokens.push(token);
  }
  return tokens;
}

function relation(tokens, index) {
  const parts = [];
  while (tokens[index]?.identifier) {
    parts.push(tokens[index++].identifier);
    if (tokens[index]?.word !== ".") break;
    index++;
  }
  if (parts.length < 2 || parts.length > 3 || tokens[index-1]?.word === ".") return null;
  return {key:JSON.stringify(parts.map(part=>part.toLowerCase())), name:parts.at(-1), index};
}

function relationKey(name) {
  if (typeof name === "string" && name.length <= 1024) {
    const tokens = tokenize(name);
    const id = relation(tokens,0);
    if (id && id.index === tokens.length) return id.key;
  }
  throw Error("Use a schema-qualified dbt relation name.");
}

function translate(input, relations, parquet, used) {
  const tokens = tokenize(input);
  const missing = new Set(relations.keys());
  const depends = new Set();
  let sql = "", offset = 0;
  for (let i=0; i<tokens.length; i++) {
    const {word} = tokens[i];
    if (word !== "join" && (word !== "from" || tokens[i-1]?.word === "distinct")) continue;
    const start = tokens[i+1];
    if (!start?.identifier) continue;
    let target, end, alias = "";
    if (start.identifier.toLowerCase() === "read_parquet" && tokens[i+2]?.word === "(") {
      const path = tokens[i+3]?.literal;
      if (!path || tokens[i+4]?.word !== ")" || !Object.hasOwn(parquet,path))
        throw Error("Map each literal read_parquet path to a declared file table in the parquet object.");
      target = parquet[path];
      used.add(path);
      end = i+4;
    } else {
      const id = relation(tokens,i+1);
      if (!id || !relations.has(id.key)) continue;
      target = relations.get(id.key);
      missing.delete(id.key);
      end = id.index-1;
      // Preserve column qualifiers such as orders.id if no explicit alias
      // follows a table whose local name differs from the dbt identifier.
      const next = tokens[id.index];
      if (target.split(".")[1] !== id.name.toLowerCase() && (!next?.identifier ||
          /^(?:join|inner|cross|full|left|right|outer|natural|anti|semi|on|using|where|group|having|qualify|window|order|limit|offset|union|except|intersect)$/i.test(next.word)))
        alias = ' AS "' + id.name.replaceAll('"','""') + '"';
    }
    // Preserve previously imported SQL byte for byte on a repeat import.
    // Custom schemas can be SQL keywords, so quote both identifiers.
    const [layer,name]=target.split(".");
    const schema=schemaSQL(layer);
    const table=schema===layer ? target : schema+"."+quote(name);
    sql += input.slice(offset,start.start) + table + alias;
    offset = tokens[end].end;
    depends.add(target);
    i = end;
  }
  if (missing.size) throw Error("A dbt dependency could not be matched. Use its qualified relation in FROM or JOIN.");
  return {sql:sql + input.slice(offset), dependsOn:[...depends]};
}

module.exports = {relationKey, translate};
