const fs = require("node:fs");
const path = require("node:path");
const {isDeepStrictEqual} = require("node:util");
const files = require("./files.cjs");
const manifest = require("./manifest.cjs");
const {artifacts} = require("./dbt-artifacts.cjs");
const {withSession,QueryError} = require("./runner.cjs");
const {keyOf,maxProjectBytes} = require("../src/project.js");
const {readAnnotations} = require("../src/catalog-model.js");
const {executeTasks} = require("../src/job-runner.js");

function metadata(project, entries) {
  const notes = [];
  for (const {node,output:table} of entries) {
    const note = ({description,tags},column) => {
      if (description || tags?.length) notes.push({table,description,tags,column});
    };
    note(node);
    for (const [column,data] of Object.entries(node.columns ?? {})) note(data,column);
  }
  const annotations = project.annotations.slice();
  for (const item of readAnnotations(notes)) {
    const old = annotations.find(a=>a.table === item.table && a.column === item.column);
    if (!old) annotations.push(item);
    else if (item.description && item.description !== old.description ||
        item.tags?.some(tag=>!old.tags?.includes(tag)))
      throw Error("Existing catalog notes differ for "+item.table+". Compare the import in a new directory.");
  }
  return annotations;
}

const conflict = "Existing dbt files or definitions differ. Import in a new directory and compare your edits.";
const prefix = "dbt-import/";
function plan(dir, original, project, {tasks,sources}) {
  const doc = JSON.parse(original);
  const written = new Map();
  const views = [], checks = [];
  function add(list, name, file, sql) {
    if (written.has(file)) throw Error("Duplicate dbt output. Choose distinct aliases and test names.");
    written.set(file,sql.length<16000 ? sql+"\n" : sql);
    list.push({name,file});
  }
  for (const {name,output,sql,kind} of tasks) {
    add(views,output,prefix+output+".sql",sql);
    if (kind === "test") add(checks,name,prefix+"check."+name+".sql",
      "SELECT NOT EXISTS (SELECT * FROM "+output+") AS ok");
  }
  const generated = items=>items.filter(item=>item.file.startsWith(prefix));
  const oldViews = generated(doc.views ?? []), oldChecks = generated(doc.checks ?? []);
  const repeat = oldViews.length > 0 || oldChecks.length > 0;
  if (repeat) {
    // Both sets have unique qualified names. Reordering a view is safe,
    // but moving its definition to another file is a local edit.
    const mappings = items=>new Map(items.map(({name,file})=>[name,file]));
    if (!isDeepStrictEqual(mappings(oldViews),mappings(views)) || !isDeepStrictEqual(oldChecks,checks) ||
        [...written].some(([file,sql])=>files.sql(dir,file)!==sql)) throw Error(conflict);
  } else {
    (doc.views ??= []).push(...views);
    (doc.checks ??= []).push(...checks);
  }
  doc.annotations = metadata(project,[...sources,...tasks]);
  const json = JSON.stringify(doc,null,2)+"\n";
  if (Buffer.byteLength(json)>maxProjectBytes) throw Error("Keep datavibes.json within 2 MB.");
  return {json, written, repeat};
}

async function validate(project, tasks, report, signal) {
  return withSession({...project,signal,checkViews:false,redactErrors:true}, async ({catalog,request,version})=>{
    const byOutput = new Map(tasks.map(t=>[t.output,t]));
    const tests = new Map(tasks.filter(t=>t.kind==="test").map(t=>[t.name,t]));
    for (const {output,dependsOn} of tasks) {
      const {depends} = catalog.find(t=>keyOf(t)===output);
      if (depends.length !== dependsOn.length || depends.some(key=>!dependsOn.includes(key)))
        throw Error("The bound SQL dependencies differ from the dbt mapping for "+output+".");
    }

    // An exceptions scan and its Boolean assertion represent a single
    // data test. Retain the first failure, including upstream skips.
    const scans = new Map();
    function record(item) {
      const node = byOutput.get(item.output);
      if (item.kind === "sql" && node) {
        if (node.kind === "test") scans.set(node.name,item);
        else report({...item,kind:"dbt"});
      } else if (item.kind === "check" && tests.has(item.name)) {
        const scan = scans.get(item.name);
        const outcome = scan.status === "succeeded" ? item : scan;
        report({...outcome,kind:"test",name:item.name,output:scan.output,dependsOn:scan.dependsOn,
          durationMs:scan.durationMs + item.durationMs});
      } else report(item);
    }
    await manifest.bindDashboards(project,request);
    const {ok,checks} = await executeTasks({project,catalog,request,report:record});
    if (!ok) {
      const failed = checks.filter(c=>tests.has(c.name) && !c.passed).map(c=>c.name);
      const reason = failed.length ? "Failed local dbt tests: "+failed.join(", ") : "Project validation failed";
      throw Error(reason+". Review the run before importing again.");
    }
    manifest.serialize(project,catalog);
    return {version,catalog};
  });
}

async function importDbt(opts, report=()=>{}, validated) {
  const {dir} = opts;
  const original = manifest.source(dir);
  const project = manifest.read(dir,original);
  const input = artifacts(opts,project,report);
  const {json,written,repeat} = plan(dir,original,project,input);
  const folder = path.join(dir,"dbt-import");
  const staged = [];
  if (!repeat) {
    if (fs.lstatSync(folder,{throwIfNoEntry:false})) throw Error(conflict);
    fs.mkdirSync(folder,{mode:0o700});
  }
  try {
    if (!repeat) {
      for (const [file,sql] of written) {
        const dest = path.join(dir,file);
        fs.writeFileSync(dest,sql,{flag:"wx",mode:0o600});
        staged.push(dest);
      }
    }
    const candidate = manifest.read(dir,json);
    const {version,catalog} = await validate(candidate,input.tasks,report,opts.signal);
    const dest = files.input(dir,"datavibes.json",maxProjectBytes);
    if (manifest.source(dir) !== original || [...written].some(([file,sql])=>files.sql(dir,file)!==sql))
      throw Error("Project changed during import. Review your edits before retrying.");
    if (json !== original) files.publish(dest,json,true);
    validated?.(candidate,catalog);
    const models = input.tasks.filter(t=>t.kind==="dbt").length;
    return {version,models,tests:input.tasks.length-models,matchedRun:input.verified,
      reused:repeat,outputs:input.tasks.map(t=>t.output)};
  } catch (error) {
    // Remove only the new, unchanged files owned by this attempt. In
    // particular, never roll back a previous import or another writer's work.
    for (const dest of staged) {
      try {
        const file = prefix+path.basename(dest);
        if (files.sql(dir,file)===written.get(file)) fs.unlinkSync(dest);
      } catch { /* retain changed or inaccessible files */ }
    }
    if (!repeat) try { fs.rmdirSync(folder); } catch { /* nonempty */ }
    if (error instanceof QueryError)
      throw Error("Could not bind the imported project. Check input formats and schemas, SQL functions and translated table names.");
    throw error;
  }
}

module.exports = {importDbt};
