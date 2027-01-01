import {hasLegacySchemas,schemaNames,schemaSQL,sourceKey,sourceLayer} from "./schemas.js";
import {checkFileCount,formatLabel,inputOptions} from "./input-options.js";
import {advancedBoard,dashboardInputs} from "./dashboard-data.js";
import {readJobs,extendedJobs} from "./job-model.js";
import {readRenames} from "./field-map.js";
import { silverSQL } from "./transforms.js";
import { enhanced, hasCellCharts, hasCellTitles, hasParameters, hasPython, projectName, readWorkspace } from "./workspace.js";
import { folderRowOptions, validatePattern } from "./folder-files.js";
import { readAnnotations, validateAnnotations, validateKeys } from "./catalog-model.js";

export const maxProjectBytes = 2_000_000;
export const maxProjectVersion = 48;
export const keyOf = t => t.layer + "." + t.name;
export const quoted = name => '"' + name.replaceAll('"', '""') + '"';
export const queryOf = t => "SELECT " + (t.columns.length > 150
  ? t.columns.slice(0, 10).map(([c]) => quoted(c)).join(",\n       ")
  : "*") + "\nFROM " + schemaSQL(t.layer) + "." + quoted(t.name) + ";";

const alias = /^[a-z_][a-z0-9_]{0,62}$/;
export function suggest(filename, used) {
  let base = filename.replace(/\.[^.]+$/, "").toLowerCase().replace(/[^a-z0-9_]+/g, "_").slice(0, 55);
  if (!base || /^\d/.test(base)) base = "data_" + base;
  let name = base;
  for (let i = 2; used.has(name); i++) name = base + "_" + i;
  used.add(name);
  return name;
}

export function validateName(name) {
  if (typeof name !== "string" || !alias.test(name))
    throw Error("Choose a name starting with a lowercase letter or underscore. Use up to 63 lowercase letters, numbers, and underscores.");
}

const scopedQueries=w=>w?.drafts.some(d=>d.querySchema!==undefined || d.originalQuerySchema!==undefined);
const flexiblePaths=w=>w?[w.pipeline,...w.others].filter(p=>p?.steps[0].layer!==undefined):[];
const needsVersion27=(schemas,w)=>(schemas!==undefined && !hasLegacySchemas(schemas)) || flexiblePaths(w).length>0;
const pageFilters=boards=>Array.isArray(boards?.items) && boards.items.some(b=>
  Array.isArray(b?.filters) && b.filters.some(f=>f?.page!==undefined));

function dashboardVersion(boards,views) {
  if (!boards) return 0;
  if (pageFilters(boards)) return 44;
  if (boards.items.some(b=>b.calculations?.length)) return 33;
  if (boards.items.some(b=>b.datasets?.some(d=>d.parameters))) return 32;
  if (boards.items.some(b=>b.widgets.some(w=>w.fixedFilter))) return 31;
  // A file table in gold is also new. Check the saved definitions rather
  // than inferring the source kind from its schema name.
  const legacy=new Set(views.filter(v=>v.layer==="gold").map(keyOf));
  if (boards.items.some(b=>dashboardInputs(b).some(key=>!legacy.has(key)))) return 26;
  if (boards.items.some(b=>b.applyMode==="manual")) return 20;
  if(boards.items.some(advancedBoard)) return 19;
  if (boards.items.some(b => b.pages || b.filters.some(f => f.targets) ||
      b.exportSettings?.driverTargets || b.exportSettings?.filters.some(f => f.targets))) return 13;
  return boards.items.some(board => board.exportSettings !== undefined) ? 5 : 4;
}

function catalogVersion(annotations) {
  if (annotations.some(a=>a.primaryKey || a.foreignKeys)) return 41;
  if (annotations.some(a=>a.expectations?.some(r=>r.blockRefresh))) return 36;
  if (annotations.some(a=>a.expectations?.some(r=>r.blockExport))) return 14;
  const added = ["accepted_values","relationship","balance","reconcile"];
  return annotations.some(a => a.expectations?.some(rule => added.includes(rule.type))) ? 7 : 6;
}

const groupedJoin=w=>!!(w && [w.pipeline,...w.others].some(p=>p?.steps[0].rightSum));
const hasAggregates=p=>p?.steps?.[2]?.aggregates!==undefined;
const aggregateLists=w=>hasAggregates(w?.pipeline) || (Array.isArray(w?.others) && w.others.some(hasAggregates));
const hasFormulas=p=>p?.steps?.[1]?.formulas!==undefined;
const calculatedColumns=w=>hasFormulas(w?.pipeline) || (Array.isArray(w?.others) && w.others.some(hasFormulas));
const jsonLines=inputs=>inputs.some(input=>input?.format==="jsonl");
const hasTSV=inputs=>inputs.some(input=>input?.format==="tsv");
const appendsEvents=inputs=>inputs.some(input=>input.rowMode==="append");
const loggedStarts=run=>run.tasks.some(task=>task.startedAt!==undefined);
const hasTaskStarts=jobs=>!!jobs?.runs.some(loggedStarts);
const loggedAttempts=run=>run.tasks.some(task=>task.attemptLog);
const loggedBranches=run=>run.tasks.some(task=>task.kind==="condition" || task.branch);
const hasSelections=jobs=>!!jobs?.runs.some(run=>run.selected);
const hasBranches=jobs=>!!(jobs?.workflows?.some(job=>job.tasks.some(task=>task.kind==="condition")) ||
  jobs?.runs.some(loggedBranches));
const hasTaskBindings=jobs=>!!jobs?.workflows?.some(job=>job.tasks.some(task=>task.bindings));
const hasAttemptLogs=jobs=>!!jobs?.runs.some(loggedAttempts);
const hasDisabledTasks=jobs=>!!jobs?.workflows?.some(job=>job.tasks.some(task=>task.disabled));
const extendedConditions=jobs=>!!jobs?.workflows?.some(job=>
  job.tasks.some(task=>!["success","done","failed"].includes(task.condition)));

function pipelineOptions({inputs,views},workspace){
  return inputs.some(s=>s.csv || s.ignoredColumns) || views.some(v=>v.reuse) ||
    !!workspace && [workspace.pipeline,...workspace.others].some(p=>p &&
      (p.graph!==undefined || p.steps[0].leftKey2!==undefined || p.steps[1]?.filter2 || p.steps[2]?.group2));
}

export function recipe(project, catalog, workspace) {
  const saved=workspace?readWorkspace(workspace):null;
  const schemas=schemaNames(project);
  const annotations=validateAnnotations(project.annotations,catalog);
  const jobs=saved && (project.jobs || saved.panel==="jobs")?
    readJobs(project.jobs || {runs:[],checks:[]}):null;
  const boardVersion=dashboardVersion(saved?.boards,project.views);
  const qualified=project.sources.some(s=>s.fileCount) || hasTSV(project.sources) || hasTaskStarts(jobs) || hasSelections(jobs) || appendsEvents(project.sources) ||
    hasTaskBindings(jobs) || hasBranches(jobs) || hasDisabledTasks(jobs) ||
    hasAttemptLogs(jobs) || catalogVersion(annotations)>=36 ||
    jsonLines(project.sources) || calculatedColumns(saved) || !!saved?.snippets ||
    hasParameters(saved,"dateRange") || hasCellCharts(saved) || hasCellTitles(saved) ||
    needsVersion27(schemas,saved) || boardVersion>=26 || scopedQueries(saved) ||
    project.sources.some(s=>sourceLayer(s)!=="bronze");
  const tables=new Map(catalog.filter(t=>t.kind!=="view").map(t=>[keyOf(t),t]));
  const inputs = project.sources.map(s=>{
    const {name,format,pattern,recordKey,renames}=s;
    const table=tables.get(sourceKey(s));
    if (!table || !schemas.includes(sourceLayer(s))) throw Error("Missing input table "+sourceKey(s)+".");
    const {columns}=table;
    return {...(qualified?{layer:sourceLayer(s)}:{}),name,format,columns,...(pattern?{pattern,recordKey}:{}),...(renames?{renames}:{}),
      ...(s.fileCount!==undefined?{fileCount:checkFileCount(s.fileCount)}:{}),...folderRowOptions(s),...inputOptions({...s,columns})};
  });
  const base={sample:!!project.demo, inputs,
    views:project.views.map(({layer,name,sql,reuse})=>({layer,name,sql,...(reuse?{reuse:true}:{})}))};
  if (qualified || project.schemas!==undefined) base.schemas=[...schemas];
  if (annotations.length) base.annotations=annotations;
  if (jobs) base.jobs=jobs;
  const version=projectVersion(base,saved,boardVersion);
  return saved?{version,name:projectName(project.name || "Workspace"),...base,workspace:saved}:
    {version,...base};
}

function projectVersion(base,saved,boardVersion=dashboardVersion(saved?.boards,base.views)) {
  const {inputs,jobs,annotations=[]}=base;
  return Math.max(
    hasCellTitles(saved)?48:0,
    inputs.some(s=>s.fileCount)?47:0,hasTSV(inputs)?46:0,
    hasTaskStarts(jobs)?45:0,
    hasSelections(jobs)?43:0,
    appendsEvents(inputs)?42:0,
    hasTaskBindings(jobs)?40:0,
    hasBranches(jobs)?39:0,
    hasDisabledTasks(jobs)?38:0,
    hasAttemptLogs(jobs)?37:0,
    jsonLines(inputs)?35:0,
    calculatedColumns(saved)?34:0,
    hasParameters(saved,"dateRange")?30:0,
    saved?.snippets?29:0,
    hasCellCharts(saved)?28:0,
    needsVersion27(base.schemas,saved)?27:0,
    scopedQueries(saved)?25:0,
    inputs.some(s=>sourceLayer(s)!=="bronze")?24:base.schemas?23:0, extendedConditions(jobs)?22:0,
    aggregateLists(saved)?21:0,
    pipelineOptions(base,saved)?18:0,
    extendedJobs(jobs)?17:hasPython(saved)?16:enhanced(saved)?15:0,
    boardVersion,
    inputs.some(t=>t.renames) || groupedJoin(saved)?12:0,
    hasParameters(saved)?11:0, saved?.organizer?10:0, saved?.notebook?9:0, jobs?8:0,
    annotations.length || saved?.panel==="quality"?catalogVersion(annotations):0,
    inputs.some(t=>t.pattern)?3:saved?2:1
  );
}

// All three destinations use the same reviewed, bounded project format.
export function projectDocument(project,catalog,workspace) {
  let spec=recipe(project,catalog,workspace);
  let json=JSON.stringify(spec,null,2);
  let bytes=new Blob([json]).size;
  const runs=spec.jobs?.runs;
  if (bytes>maxProjectBytes && runs?.length) {
    // Keep the longest prefix of the newest-first log that fits alongside
    // all editable work. Mutate only the validated copy, never live history
    // or repair evidence. Removing the final extended run can lower the version.
    const full=spec,firstLog=runs.findIndex(run=>run.selected || loggedStarts(run) || loggedAttempts(run) || loggedBranches(run));
    let withoutLogs;
    function keep(count) {
      // The last extended run may be the only reason to include a schema
      // registry and qualified inputs. Account for both layouts when sizing.
      if(firstLog>=0 && count<=firstLog){
        withoutLogs??=recipe({...project,jobs:{...project.jobs,runs:[]}},catalog,workspace);
        spec=withoutLogs;
      }else spec=full;
      spec.jobs.runs=runs.slice(0,count);
      spec.version=projectVersion(spec,spec.workspace);
      json=JSON.stringify(spec,null,2);
      bytes=new Blob([json]).size;
    }
    let low=0,high=runs.length;
    while (high-low>1) {
      const mid=Math.floor((high+low)/2);
      keep(mid);
      if (bytes>maxProjectBytes) high=mid;
      else low=mid;
    }
    keep(low);
  }
  if (bytes>maxProjectBytes) {
    if (spec.workspace?.organizer)
      throw Error("Project exceeds 2 MB. Shorten drafts or notebooks. Saving only definitions omits workspace folders, queries and notebooks.");
    if (spec.workspace?.notebook)
      throw Error("Project exceeds 2 MB. Shorten the notebook or other drafts. Saving only definitions omits all notebook cells.");
    throw Error(workspace ?
      "Project exceeds 2 MB. Try saving without the workspace." :
      "Project exceeds 2 MB. Shorten catalog descriptions or reduce the number of views.");
  }
  parseRecipe(json);
  return {spec,json,omittedRuns:runs?runs.length-spec.jobs.runs.length:0};
}

export function parseRecipe(text) {
  if (new Blob([text]).size>maxProjectBytes) throw Error("Choose a project up to 2 MB.");
  let data;
  try { data = JSON.parse(text); } catch { throw Error("Choose a datavibes project JSON file."); }
  if (!Number.isInteger(data?.version) || data.version<1 || data.version>maxProjectVersion ||
      !Array.isArray(data.inputs) || !Array.isArray(data.views))
    throw Error("Choose a version 1 through "+maxProjectVersion+" datavibes project.");
  const registered=data.version>=23, qualified=data.version>=24;
  if (registered!==("schemas" in data))
    throw Error("A schema registry is required for version 23 and later projects only.");
  if (data.version===25 && !data.workspace)
    throw Error("Version 25 requires a workspace with a query schema.");
  if (data.version===26 && !data.workspace?.boards)
    throw Error("Version 26 requires a workspace with a dashboard.");
  if (data.version===28 && !data.workspace?.notebook)
    throw Error("Version 28 requires a notebook with named charts.");
  if (data.version<30 && (data.version===29)!==(data.workspace?.snippets!==undefined))
    throw Error("SQL snippets require a version 29 workspace. Earlier versions cannot include them.");
  if (data.version===30 && !data.workspace)
    throw Error("Version 30 requires a workspace with a Date range parameter.");
  if (data.version===31 && !data.workspace?.boards)
    throw Error("Version 31 requires a dashboard with a fixed widget filter.");
  if (data.version===32 && !data.workspace?.boards)
    throw Error("Version 32 requires a dashboard with dataset parameters.");
  if (data.version===33 && !data.workspace?.boards)
    throw Error("Version 33 requires a dashboard with calculations.");
  if (data.version===48 && !data.workspace?.notebook)
    throw Error("Version 48 requires a notebook with cell titles.");
  const targets=registered?schemaNames(data):["silver","gold"];
  const w=data.workspace;
  if (data.version<36 && (data.version===35)!==jsonLines(data.inputs))
    throw Error("JSON Lines inputs require version 35. Earlier versions cannot include them.");
  if (data.version<35 && (data.version===34)!==calculatedColumns(w))
    throw Error("Pipeline formulas require version 34. Earlier versions cannot include them.");
  if (data.version<22 && (data.version===21)!==aggregateLists(w))
    throw Error("Project version 21 requires a list of summary calculations. Earlier versions cannot include one.");
  const placed=items=>Array.isArray(items) && items.some(item=>item?.folder!==undefined);
  if (data.version<10 && (w?.organizer!==undefined || w?.panel==="workspace" ||
      w?.notebook?.folder!==undefined || placed(w?.boards?.items) || placed(w?.drafts)))
    throw Error("Workspace folders and saved queries require a version 10 project.");
  if ((data.version===9 && w?.notebook===undefined) ||
      (data.version<9 && (w?.notebook!==undefined || w?.panel==="notebook")))
    throw Error("Version 9 requires a notebook. Earlier versions cannot include one.");
  const hasJobs="jobs" in data || data.workspace?.panel==="jobs";
  if (data.version<8 && hasJobs)
    throw Error("Job settings require a version 8 or later workspace.");
  if (data.version<6 && (data.version>=4)!==(data.workspace?.boards!==undefined))
    throw Error("Dashboard settings require a version 4 or later workspace.");
  if (data.version<6 && ("annotations" in data || data.workspace?.panel==="quality"))
    throw Error("Catalog settings require a version 6 or later project.");
  if (data.inputs.length>1024 || data.views.length>1024 || typeof data.sample!=="boolean")
    throw Error("Invalid project catalog or too many tables.");
  const seen = new Set();
  function unique(layer,name) {
    validateName(name);
    const key = layer + "." + name;
    if (seen.has(key)) throw Error("Duplicate table in project.");
    seen.add(key);
  }
  const inputs = data.inputs.map(input => {
    const {name,format,columns}=input || {};
    if (!input || typeof input!=="object" || "schema" in input || "kind" in input ||
        (qualified ? !targets.includes(input.layer) : "layer" in input))
      throw Error("Invalid input specification.");
    unique(sourceLayer(input),name);
    if (data.sample && (sourceLayer(input)!=="bronze" || !["rides_a","rides_b"].includes(name) || format!=="csv"))
      throw Error("Unknown cycling example input.");
    if (!formatLabel(format) || !Array.isArray(columns) || !columns.length ||
        columns.length > 1024 || columns.some(c => !Array.isArray(c) || c.length !== 2 || c.some(s => typeof s !== "string")))
      throw Error("Invalid input specification.");
    const options=inputOptions(input);
    const spec={...(qualified?{layer:input.layer}:{}),name,format,columns,...folderRowOptions(input),...options};
    if ((data.sample || data.version<18) && (options.csv || options.ignoredColumns))
      throw Error("Reader settings require a version 18 project with local files.");
    if ("fileCount" in input) {
      if (data.sample || "pattern" in input || "recordKey" in input || "renames" in input)
        throw Error("Combined tables require local files with shared column names.");
      return {...spec,fileCount:checkFileCount(input.fileCount)};
    }
    if ("renames" in input) {
      if (data.version<12 || data.sample || "pattern" in input || "recordKey" in input)
        throw Error("Renamed fields require standalone inputs in a version 12 or later project.");
      return {...spec,renames:readRenames(input.renames,columns)};
    }
    if ("pattern" in input || "recordKey" in input) {
      const {pattern,recordKey}=input;
      if (data.version<3 || data.sample) throw Error("Unexpected folder rule.");
      validatePattern(pattern,format);
      if (recordKey!==null && (typeof recordKey!=="string" || !recordKey.trim() || recordKey.includes("\0") ||
          !columns.some(([key])=>key===recordKey))) throw Error("Invalid record ID for "+sourceKey(input)+".");
      return {...spec,pattern,recordKey};
    }
    return spec;
  });
  if (data.version===24 && (data.sample || !inputs.some(s=>s.layer!=="bronze")))
    throw Error("Version 24 requires a local input outside bronze.");
  const rules=inputs.filter(t=>t.pattern);
  if ((data.version===3 && !rules.length) || rules.length>32) throw Error("Expected 1 to 32 folder tables.");
  const views = data.views.map(view => {
    const {layer,name,sql}=view || {};
    if (!targets.includes(layer) || "kind" in view || "schema" in view || typeof sql !== "string" || !sql.trim() || sql.length > 16000)
      throw Error("Invalid view specification.");
    unique(layer,name);
    if ("reuse" in view && (data.version<18 || layer!=="gold" || view.reuse!==true))
      throw Error("Choose a saved Gold view for local reuse in a version 18 project.");
    return {layer,name,sql,...(view.reuse?{reuse:true}:{})};
  });
  const base = {version:data.version,sample:data.sample,inputs,views};
  if (registered) base.schemas=targets;
  if (data.version===8 || hasJobs) base.jobs=readJobs(data.jobs);
  if (data.version<48 && (data.version===47)!==inputs.some(s=>s.fileCount))
    throw Error("Combined tables require version 47. Earlier versions cannot include them.");
  if (data.version<47 && (data.version===46)!==hasTSV(inputs))
    throw Error("TSV inputs require version 46. Earlier versions cannot include them.");
  if (data.version<46 && (data.version===45)!==hasTaskStarts(base.jobs))
    throw Error("Recorded task start times require version 45. Earlier versions cannot include them.");
  if (data.version<45 && (data.version===44)!==pageFilters(data.workspace?.boards))
    throw Error("Page filters require version 44. Earlier versions cannot include them.");
  if (data.version<44 && (data.version===43)!==hasSelections(base.jobs))
    throw Error("Selected task history requires version 43. Earlier versions cannot include it.");
  if (data.version<43 && (data.version===42)!==appendsEvents(inputs))
    throw Error("Appending folder events requires version 42. Earlier versions cannot include this rule.");
  if (data.version<41 && (data.version===40)!==hasTaskBindings(base.jobs))
    throw Error("Task parameter bindings require version 40. Earlier versions cannot include them.");
  if (data.version<40 && (data.version===39)!==hasBranches(base.jobs))
    throw Error("If/else conditions and their history require version 39. Earlier versions cannot include them.");
  if (data.version<39 && (data.version===38)!==hasDisabledTasks(base.jobs))
    throw Error("Disabled tasks require version 38. Earlier versions cannot include them.");
  if (data.version<38 && (data.version===37)!==hasAttemptLogs(base.jobs))
    throw Error("Task attempt logs require version 37. Earlier versions cannot include them.");
  if (!registered && (data.version===22)!==extendedConditions(base.jobs))
    throw Error("Project version 22 requires an extended Run if condition. Earlier versions cannot include one.");
  if (data.version>=6) {
    const annotations=readAnnotations(data.annotations);
    const required=catalogVersion(annotations);
    if (data.version<42 && (data.version===41)!==(required===41))
      throw Error("Declared keys require version 41. Earlier versions cannot include them.");
    validateKeys(annotations);
    if (data.version<37 && (data.version===36)!==(required===36))
      throw Error("Required refresh checks need version 36. Earlier versions cannot include them.");
    if (data.version<15 && (data.version===14)!==(required===14))
      throw Error("Required dashboard export checks need version 14.");
    if (data.version<8 && !annotations.length && data.workspace?.panel!=="quality")
      throw Error("Expected catalog settings.");
    if (data.version<8 && data.version !== required)
      throw Error("These catalog settings require project version " + required + ".");
    if (annotations.some(a=>!seen.has(a.table) || a.expectations?.some(r=>r.source && !seen.has(r.source))))
      throw Error("A table referenced by the catalog is missing from this project.");
    if (annotations.length) base.annotations=annotations;
    if (data.version<8 && !("workspace" in data)) return base;
  }
  if (registered && !("workspace" in data) && !hasJobs) {
    if (data.version===27 && hasLegacySchemas(targets))
      throw Error("Version 27 requires an independent schema list or a flexible pipeline.");
    return base;
  }
  if(data.version===18 && !("workspace" in data) && !hasJobs && pipelineOptions(base)) return base;
  if (data.version===12 && !("workspace" in data)) {
    if (hasJobs || !inputs.some(t=>t.renames)) throw Error("Version 12 definitions require renamed fields and no jobs.");
    return base;
  }
  if (data.version===14 && !("workspace" in data) && !hasJobs) return base;
  if (data.version===1 || (data.version===3 && !("workspace" in data))) return base;
  const workspace=readWorkspace(data.workspace);
  if ((data.version===48)!==hasCellTitles(workspace))
    throw Error("Notebook cell titles require version 48. Earlier versions cannot include them.");
  if (data.version<31 && (data.version===30)!==hasParameters(workspace,"dateRange"))
    throw Error("Date range parameters require version 30. Earlier versions cannot include them.");
  if (data.version<29 && (data.version===28)!==hasCellCharts(workspace))
    throw Error("Named notebook charts require version 28. Earlier versions cannot include them.");
  if (data.version<28 && (data.version===27)!==needsVersion27(base.schemas,workspace))
    throw Error("Independent schemas and flexible pipelines require version 27.");
  const savedViews=new Set(views.map(keyOf));
  for (const {steps} of flexiblePaths(workspace)) {
    const {first,right,others,mode}=steps[0];
    if (!seen.has(first) || others.some(k=>!seen.has(k)) || right===first ||
        (right===null?["left","inner"].includes(mode):!seen.has(right)))
      throw Error("A pipeline refers to a missing or invalid source.");
    if (steps.some(s=>!targets.includes(s.layer) || s.saved!==null && !savedViews.has(s.saved)))
      throw Error("A pipeline refers to an unknown schema or saved view.");
    if (steps[2] && steps[1].saved!==keyOf(steps[1]))
      throw Error("A summary must use its saved prepared view.");
  }
  if (data.version<26 && (data.version===25)!==scopedQueries(workspace))
    throw Error("Query schemas require a version 25 or later workspace.");
  if (workspace.drafts.some(d=>[d.querySchema,d.originalQuerySchema].some(s=>s!==undefined && !targets.includes(s))))
    throw Error("A query refers to an unknown query schema.");
  if (workspace.drafts.some(d=>d.layer!==undefined && !targets.includes(d.layer)))
    throw Error("A query refers to an unknown destination schema.");
  if (data.version<19 && (data.version===18)!==pipelineOptions(base,workspace)) throw Error("Advanced reader and pipeline settings require project version 18.");
  if (data.version<18 && (data.version===17)!==extendedJobs(base.jobs)) throw Error("Saved jobs and extended run records require project version 17.");
  if (data.version<17 && (data.version===16)!==hasPython(workspace)) throw Error("Python cells require project version 16.");
  if (data.version<16 && (data.version===15)!==enhanced(workspace)) throw Error("Chart views and object IDs require version 15.");
  const dashboardFormat=dashboardVersion(workspace.boards,views);
  if (data.version<34 && (data.version===33)!==(dashboardFormat===33))
    throw Error("Dashboard calculations require version 33. Earlier versions cannot include them.");
  if (data.version<34 && (data.version===32)!==(dashboardFormat===32))
    throw Error("Dashboard dataset parameters require version 32. Earlier versions cannot include them.");
  if (data.version<34 && (data.version===31)!==(dashboardFormat===31))
    throw Error("Fixed widget filters require version 31. Earlier versions cannot include them.");
  if (data.version===26 && dashboardFormat!==26)
    throw Error("Version 26 requires a dashboard using a file table or a view outside gold.");
  if (data.version<21 && (data.version===20)!==(dashboardFormat===20)) throw Error("Project version 20 requires a dashboard with manual filtering. Earlier versions cannot include one.");
  if (data.version<21 && (data.version===19)!==(dashboardFormat===19)) throw Error("Advanced dashboards require project version 19.");
  if (data.version<14 && (data.version===13)!==(dashboardFormat===13))
    throw Error("Dashboard pages and scoped filters require version 13. Older designs use an earlier version.");
  if (data.version<13 && (data.version===12)!==(inputs.some(t=>t.renames) || groupedJoin(workspace)))
    throw Error("Version 12 requires renamed fields or grouped joins.");
  if (data.version<12 && hasParameters(workspace)!==(data.version===11))
    throw Error("Query and notebook parameter settings require project version 11 or later.");
  if (data.version===10 && !workspace.organizer) throw Error("Version 10 requires workspace settings.");
  if (data.version<6 && workspace.boards && dashboardFormat!==data.version)
    throw Error("Version 5 requires a saved dashboard export. Older versions cannot include one.");
  if (workspace.selected ? !seen.has(workspace.selected) : seen.size>0 || !["editor","jobs","notebook","workspace"].includes(workspace.panel))
    throw Error("The selected table is missing from this project.");
  const allowed=data.version>=26?seen:new Set(views.filter(v=>v.layer==="gold").map(keyOf));
  for (const board of workspace.boards?.items || []) {
    for (const source of dashboardInputs(board))
      if (!allowed.has(source)) throw Error("Dashboard “"+board.name+"” needs the "+
        (data.version>=26?"table or view ":"saved view ")+source+".");
  }
  return {...base,name:projectName(data.name),workspace};
}

export function examples() {
  function file(name, records) {
    const file = new File(["ride_id,weekday,miles\n"+records],name+".csv",{type:"text/csv"});
    return {name,file,format:"csv"};
  }
  const sources = [
    file("rides_a","001,Mon,30\n002,Tue,25\n003,Thu,13\n"),
    file("rides_b","003,Thu,13\n004,Sat,10\n005,Sun,13\n")
  ];
  const tables = sources.map(({name}) => ({layer:"bronze",name,
    columns:["ride_id","weekday","miles"].map(col=>[col,"VARCHAR"])}));
  const views = [
    {layer:"silver", name:"rides", sql:silverSQL(tables,{key:"ride_id",measure:"miles"})},
    {layer:"gold", name:"weekly_miles", sql:`SELECT sum(dv_value)::INTEGER AS all_rows,
       sum(dv_value) FILTER (WHERE dv_status = 'accepted')::INTEGER AS by_ride_id,
       sum(DISTINCT dv_value)::INTEGER AS by_distance
FROM silver.rides`}
  ];
  return {sources,views,demo:true};
}

export const demoQueries = [
  {title:"Did I ride 100 miles?", target:"gold.weekly_miles",layer:"gold",
   note:"Two exports overlap. Compare the rules, then inspect the repeated ride in the next query.",
   sql:`SELECT 'Every row' AS counting_rule, all_rows AS miles
FROM gold.weekly_miles
UNION ALL
SELECT 'Each ride ID once', by_ride_id FROM gold.weekly_miles
UNION ALL
SELECT 'Each distance once', by_distance FROM gold.weekly_miles
ORDER BY miles DESC;`},
  {title:"Which ride appeared twice?", target:"silver.rides",
   note:"Thursday’s ride appears in both files. Sunday’s ride has the same distance but a different ID.",
   sql:`SELECT ride_id, weekday, miles, dv_source, dv_status
FROM silver.rides
WHERE dv_value = 13
ORDER BY ride_id, dv_source;`},
  {title:"How far did I ride each day?",target:"silver.rides",
   note:"One record per ride. Choose Chart to compare the five days.",
   sql:`SELECT weekday, sum(dv_value)::INTEGER AS miles
FROM silver.rides
WHERE dv_status = 'accepted'
GROUP BY weekday
ORDER BY miles DESC;`}
];
