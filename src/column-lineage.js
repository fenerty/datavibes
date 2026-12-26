// Direct value dependencies from the validated DuckDB SELECT tree. Trace
// aliases and intermediate projections until the first saved relation. JOIN,
// WHERE and GROUP BY affect row membership, not the projected expressions.
const unresolved = {inputs:[], complete:false};
const fold = name => name?.replace(/[A-Z]/g, c => c.toLowerCase());
const renamed = (fields, names) => names ?
  fields.map((f,i) => ({name:names[i] ?? f.name, origin:f.origin})) : fields;
const expressions = new Set(["FUNCTION","WINDOW","CASE","CAST","OPERATOR","COMPARISON",
  "BETWEEN","CONJUNCTION","CONSTANT","TYPE","PARAMETER"]);

function byName(fields) {
  const names = new Map();
  for (const {name,origin} of fields) {
    const key = fold(name);
    if (key) names.set(key, names.has(key) ? unresolved : origin);
  }
  return names;
}

// Resolve predicate inputs separately from projected values. Limit the
// evidence kept for any one definition, including repeated references.
function evidence(){
  const fields=new Map();
  let partial=false,size=0;
  return {
    record(role,origin){
      if(!origin.complete) partial=true;
      for(const {table,column} of origin.inputs){
        const id=role+"\0"+table+"\0"+column;
        if(fields.has(id)) continue;
        if(fields.size>=256 || (size+=id.length)>16384){partial=true;break;}
        fields.set(id,{table,column,role});
      }
    },
    result(){return {fields:[...fields.values()],partial};}
  };
}

// A workspace impact request only parses checked SQL. Names and roles
// describe references, never proof that the document binds or has run.
export function sqlReferences(root,catalog) {
  const refs=evidence();
  try {
    for(const {origin} of trace(root,catalog,refs)) refs.record("Value",origin);
  } catch {
    refs.record("Value",unresolved);
  }
  return refs.result();
}

export function createColumnTracer(catalog) {
  // Bound both intermediate CTE expansion and retained catalog edges. A
  // lineage limit must never prevent a valid view from opening.
  let retained = 2_000_000, rowBudget = 500_000;
  return function resolve(root, columns, view) {
    try {
      const rows=view && evidence();
      const projection = trace(root, catalog, rows);
      if (projection.length === columns.length) {
        if(rows){
          const {fields,partial}=rows.result();
          for(const input of fields) rowBudget-=32+input.column.length+input.table.length;
          if(fields.length && rowBudget>=0) view.rowInputs=fields;
          if(partial || (fields.length && rowBudget<0)) view.partialRows=true;
        }
        return projection.map(({origin}) => {
          for (const input of origin.inputs) retained -= 32 + input.column.length + input.table.length;
          return retained < 0 ? unresolved : origin;
        });
      }
    } catch {
      // A predicate can exceed its budget or refer to a shape such as
      // a SEMI JOIN against a function without changing the projection.
      if(view){
        view.partialRows=true;
        return resolve(root,columns);
      }
    }
    return columns.map(() => unresolved);
  };
}

function trace(root, catalog, rows) {
  let budget = 65536;
  function spend(n) {
    budget -= n;
    if (budget < 0) throw Error("Lineage expansion limit");
  }

  function combine(origins) {
    const inputs = new Map();
    let complete = true;
    for (const origin of origins) {
      complete &&= origin.complete;
      spend(1 + origin.inputs.length);
      for (const input of origin.inputs) {
        inputs.set(input.table + "\0" + input.column, input);
        if (inputs.size > 128) return unresolved;
      }
    }
    return {inputs:[...inputs.values()], complete};
  }

  function source(ref, ctes) {
    if (ref.type === "EMPTY") return {fields:[], tables:new Map()};
    if (ref.type === "JOIN") {
      const left = source(ref.left, ctes);
      const leftOnly=["ANTI","SEMI"].includes(ref.join_type);
      if (leftOnly && !rows) return left;
      const right = source(ref.right, ctes);
      if (ref.ref_type === "NATURAL" || ref.alias) throw Error("Unknown join projection");
      spend(left.fields.length + right.fields.length);
      const tables = new Map([...left.tables, ...right.tables]);
      for (const key of left.tables.keys()) if (right.tables.has(key)) tables.delete(key);
      const shared = new Set(ref.using_columns?.map(fold));
      if(rows){
        if(ref.condition){
          const scope=resolver({fields:left.fields.concat(right.fields),tables});
          rows.record("Join",scope.expression(ref.condition));
        }
        if(shared.size) for(const side of [left,right]){
          const keys=byName(side.fields);
          for(const key of shared) rows.record("Join",keys.get(key) ?? unresolved);
        }
      }
      if(leftOnly) return left;
      // USING hides the second key in SELECT *, but each original key
      // remains addressable by its qualified name.
      const other = byName(right.fields);
      const fields = left.fields.map(f => {
        const key = fold(f.name);
        if (!shared.has(key) || !["FULL","RIGHT"].includes(ref.join_type)) return f;
        const rhs = other.get(key) ?? unresolved;
        return {name:f.name, origin:ref.join_type === "RIGHT" ? rhs : combine([f.origin, rhs])};
      });
      fields.push(...right.fields.filter(f => !shared.has(fold(f.name))));
      return {fields, tables};
    }
    let fields, table;
    if (ref.type === "SUBQUERY") fields = query(ref.subquery.node, ctes);
    else if (ref.type === "BASE_TABLE") {
      if (!ref.schema_name) fields = ctes.get(fold(ref.table_name));
      else {
        table = fold(ref.schema_name + "." + ref.table_name);
        const relation = catalog.get(table);
        spend(relation.columns.length);
        fields = relation.columns.map(([column]) =>
          ({name:column, origin:{inputs:[{table,column}], complete:true}}));
      }
    }
    if (!fields) throw Error("Unknown source shape");
    spend(fields.length);
    fields = renamed(fields, ref.column_name_alias);
    // DuckDB can suffix duplicate names at a subquery or CTE boundary,
    // shifting even an existing "id_1" to another field. Avoid guessing.
    const known = fields.map(f => fold(f.name)).filter(Boolean);
    if (new Set(known).size !== known.length) throw Error("Ambiguous derived column names");
    const tables = new Map();
    if (table && !ref.alias) tables.set(table, fields);
    if (ref.alias || ref.table_name) tables.set(fold(ref.alias || ref.table_name), fields);
    return {fields, tables};
  }

  function resolver({fields,tables}) {
    const names = byName(fields), aliases = new Map();
    const qualified = new Map();
    function reference(path) {
      const name = fold(path.at(-1));
      if (path.length === 1) return names.get(name) ?? aliases.get(name) ?? unresolved;
      const key = fold(path.slice(0,-1).join("."));
      if (!tables.has(key)) return unresolved;
      if (!qualified.has(key)) qualified.set(key, byName(tables.get(key)));
      return qualified.get(key).get(name) ?? unresolved;
    }

    function star(node) {
      const list = node.relation_name ? tables.get(fold(node.relation_name)) : fields;
      if (!list || node.expr || node.qualified_exclude_list || node.rename_list?.some(r => r.key.table))
        throw Error("Unsupported star projection");
      spend(list.length);
      const excluded = new Set(node.exclude_list?.map(fold));
      const rename = new Map(node.rename_list?.map(r => [fold(r.key.column), r.value]));
      const replace = new Map(node.replace_list?.map(r => [fold(r.key), expression(r.value)]));
      return list.filter(f => !excluded.has(fold(f.name))).map(f => {
        const key = fold(f.name);
        return {name:rename.get(key) ?? f.name, origin:replace.get(key) ?? f.origin};
      });
    }

    function expression(expr) {
      // Descend inside aggregate filters, window partitions, CASE arms, etc.
      // Never borrow a column from the enclosing scope for a subquery.
      const origins = [];
      function visit(item) {
        if (!item || typeof item !== "object") return;
        spend(1);
        if (item.class === "COLUMN_REF") return origins.push(reference(item.column_names));
        if (item.type === "OPERATOR_UNPACK" && item.children?.[0]?.class === "STAR")
          return origins.push(...star(item.children[0]).map(f => f.origin));
        if (item.class && !expressions.has(item.class)) return origins.push(unresolved);
        for (const child of Object.values(item)) visit(child);
      }
      visit(expr);
      return combine(origins);
    }

    return {expression,star,aliases};
  }

  function project(node, ctes) {
    const {expression,star,aliases}=resolver(source(node.from_table, ctes));
    const result = [];
    for (const expr of node.select_list) {
      if (expr.class === "STAR") result.push(...star(expr));
      else {
        const name = expr.alias ?? expr.column_names?.at(-1);
        const origin = expression(expr);
        result.push({name,origin});
        if (expr.alias) aliases.set(fold(expr.alias), origin);
      }
    }
    if(rows){
      for(const clause of [node.where_clause,node.having,node.qualify])
        if(clause) rows.record("Filter",expression(clause));
      for(const group of node.group_expressions ?? []) rows.record("Group",expression(group));
      for(const modifier of node.modifiers ?? [])
        for(const order of modifier.orders ?? []) rows.record("Order",expression(order.expression));
    }
    return result;
  }

  function query(node, outer) {
    spend(1 + outer.size);
    const ctes = new Map(outer);
    for (const {key,value} of node.cte_map?.map ?? [])
      ctes.set(fold(key), renamed(query(value.query_node, ctes), value.aliases));
    if (node.type === "SELECT_NODE") return project(node, ctes);
    if (node.type !== "SET_OPERATION_NODE" || !["UNION","UNION_BY_NAME"].includes(node.setop_type))
      throw Error("Unsupported query");
    const branches = node.children.map(child => query(child, ctes));
    if (node.setop_type === "UNION")
      return branches[0].map(({name},i) => ({name, origin:combine(branches.map(branch => branch[i].origin))}));
    const groups = new Map();
    for (const fields of branches) {
      for (const {name,origin} of fields) {
        if (!name) throw Error("Unknown UNION label");
        const key = fold(name);
        if (!groups.has(key)) groups.set(key, {name, origins:[]});
        groups.get(key).origins.push(origin);
      }
    }
    return [...groups.values()].map(({name,origins}) => ({name,origin:combine(origins)}));
  }

  return query(root, new Map());
}
