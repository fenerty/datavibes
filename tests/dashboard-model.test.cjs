const test = require("node:test");
const assert = require("node:assert/strict");
const {readBoards, readExportSettings, validateBoards} = require("../src/dashboard-model.js");
const {dashboardTables,dashboardInputs} = require("../src/dashboard-data.js");
const {calculatedMeasures,readCalculations} = require("../src/dashboard-calculations.js");
const {readWorkspace} = require("../src/workspace.js");
const {recipe, parseRecipe} = require("../src/project.js");
const {sourceFor, readArchive} = require("../src/version-source.js");
const {gitFiles} = require("../src/git-files.js");

const source = "gold.sales";
const region = 'Sales "region"';
const catalog = [
  {layer:"bronze", name:"orders", columns:[["id","VARCHAR"],["amount","VARCHAR"],[region,"VARCHAR"]]},
  {layer:"gold", name:"sales", columns:[[region,"VARCHAR"],["amount","DECIMAL(24,6)"]]},
  {layer:"gold", name:"customers", columns:[["id","VARCHAR"]]}
];
const project = {
  name:"Reports", sources:[{name:"orders",format:"csv"}],
  views:[
    {layer:"gold", name:"sales", sql:'SELECT "Sales ""region""", amount::DECIMAL(24,6) AS amount FROM bronze.orders'},
    {layer:"gold", name:"customers", sql:"SELECT id FROM bronze.orders"}
  ]
};
const widget = {title:"By region", source, kind:"bar", measure:"amount", group:region,
  op:"sum", sort:"value", limit:10, width:"half", color:"teal"};
const board = {
  name:"Overview", source,
  widgets:[widget,
    {...widget, title:"Customers", source:"gold.customers", kind:"counter", op:"distinct", measure:"id",
      group:null, width:"third", color:"purple"},
    {...widget, title:"Details", kind:"table", op:"count", measure:null, group:null,
      sort:"label", limit:100, width:"full", color:"blue"}],
  filters:[{source,column:region},{source:"gold.customers",column:"id"}]
};
const boards = {active:1, items:[board,{name:"Empty",source,widgets:[],filters:[]}]};
const workspace = {drafts:[{title:"Query",sql:"",original:""}], active:0, panel:"dashboard", selected:source,
  pipeline:null, others:[], chart:null, status:null, boards};
const readProject = doc => parseRecipe(JSON.stringify(doc));

const band={source,name:"band",kind:"dimension",column:"amount",threshold:"10.50",below:"Low",otherwise:"High"};
const difference={source,name:"difference",kind:"measure",op:"difference",left:{column:"amount"},right:{column:"amount"}};

test("v33 preserves calculations from an inactive dashboard over private SQL and catalog sources",()=>{
  const edited=structuredClone(workspace);
  const first=edited.boards.items[0];
  const alias="dataset.totals";
  first.datasets=[{name:"totals",sql:"SELECT amount FROM gold.sales WHERE amount >= :minimum",depends:[source],
    columns:[["amount","DECIMAL(24,6)"]],parameters:[{name:"minimum",type:"number",initial:"1"}]}];
  first.calculations=[{...band},{...band,source:alias},{...difference,source:alias}];
  first.widgets[0]={...widget,source:alias,op:"calculated",measure:"difference",group:"band",
    fixedFilter:{column:"band",value:"Low"}};
  first.filters=[{source,column:"band",mappings:[{source:alias,column:"band"}]}];
  validateBoards(edited.boards,catalog);
  const items=dashboardTables(catalog,first);
  const privateTable=items.find(t=>t.layer==="dataset");
  const {caption}=require("../src/dashboard-presets.js");
  assert.equal(caption({kind:"counter",op:"calculated",measure:"___"}),"___");
  assert.deepEqual(calculatedMeasures(privateTable),[first.calculations[2]]);
  assert.deepEqual(privateTable.columns,[["amount","DECIMAL(24,6)"],["band","VARCHAR"]]);
  assert.equal(catalog[1].columns.length,2);
  const saved=recipe(project,catalog,edited);
  assert.equal(saved.version,33);
  assert.deepEqual(readProject(saved).workspace,edited);
  assert.throws(()=>readProject({...saved,version:32}),/calculations.*33/);
  const plain=recipe(project,catalog,workspace);
  assert.equal(plain.version,4);
  const missing=structuredClone(saved);
  missing.workspace.boards.items[0].widgets=[];
  delete missing.workspace.boards.items[0].calculations;
  assert.throws(()=>readProject(missing),/calculations.*33/);
  first.calculations[0].below="Changed";
  first.calculations[2].left.column="Changed";
  assert.doesNotMatch(JSON.stringify(saved),/Changed/);
  assert.doesNotMatch(JSON.stringify(recipe(project,catalog)),/calculations/);
});

test("reject malformed, cyclic, cross-source and excessive calculations before workspace installation",()=>{
  const via=(name,measure)=>({...difference,name,left:{measure}});
  const tooLarge=Array.from({length:16},(_,i)=>i===0?{...difference,name:"m0"}:
    {...difference,name:"m"+i,left:{measure:"m"+(i-1)},right:{measure:"m"+(i-1)}});
  assert.throws(()=>readCalculations(tooLarge),/16,000/);
  assert.throws(()=>readCalculations([via("a","b"),via("b","a")]),/Circular/);
  for(const list of [null,[],Array.from({length:17},(_,i)=>({...band,name:"b"+i})),[band,band],
    [via("a","a")],[via("a","missing")],[via("a","band"),band],
    [via("a","difference"),{...difference,source:"gold.customers"}],
    ...[{name:"Order"},{name:"a".repeat(64)},{name:"☃"},{source:"private"},{column:""},{below:"High"},
      {below:" "},{otherwise:"x".repeat(121)},{threshold:"1e3"},{threshold:"1".repeat(39)},{threshold:1},
      {sql:"UNEXPECTED"}].map(change=>[{...band,...change}]),
    ...[{op:"divide"},{left:{column:"amount",measure:"x"}},{right:{}},{left:"amount"}]
      .map(change=>[{...difference,...change}])])
    assert.throws(()=>readCalculations(list));
});

test("unused definitions require real numeric inputs and respect the column and measure namespaces",()=>{
  const withItems=(calculations,changes={})=>({active:0,items:[{...board,calculations,...changes}]});
  const invalid=[{...band,column:region},{...band,column:"missing"},{...band,name:"amount"},
    {...band,source:"gold.absent"},{...band,source:"dataset.missing"},{...difference,left:{column:"removed"}}];
  for(const item of invalid) assert.throws(()=>validateBoards(withItems([item]),catalog));
  const conflict=[...catalog[1].columns,["BaNd","INTEGER"]];
  assert.throws(()=>validateBoards(withItems([band]),[catalog[0],{...catalog[1],columns:conflict},catalog[2]]),/conflict/);
  const calculated={...widget,measure:"difference",op:"calculated"};
  for(const change of [{group:"difference"},{op:"sum"},{measure:"band"},{kind:"table"},{secondMeasure:"amount"}])
    assert.throws(()=>validateBoards(withItems([difference,band],{widgets:[{...calculated,...change}]}),catalog));
  const unused={...band,source:"silver.absent"};
  assert.ok(dashboardInputs({...board,calculations:[unused]}).includes(unused.source));
});

test("save designs and the active dashboard without query results, filter values or choices", () => {
  const edited = structuredClone(workspace);
  const first = edited.boards.items[0];
  edited.boards.cache = ["EXCLUDED"];
  first.sql = "EXCLUDED";
  Object.assign(first.widgets[0], {sql:"EXCLUDED",rows:[["EXCLUDED"]],error:"EXCLUDED"});
  Object.assign(first.filters[0], {value:"EXCLUDED",options:["EXCLUDED"]});
  const doc = recipe(project, catalog, edited);
  assert.equal(doc.version, 4);
  assert.deepEqual(doc.workspace, workspace);
  assert.doesNotMatch(JSON.stringify(doc), /EXCLUDED/);
  first.widgets[0].color = "rose";
  first.filters[0].column = "amount";
  assert.deepEqual(doc.workspace.boards, boards);
  const external = structuredClone(doc);
  external.workspace.boards.items[0].filters[0].value = "EXCLUDED";
  external.workspace.boards.items[1].rows = [["EXCLUDED"]];
  assert.deepEqual(readProject(external), doc);
});

test("manual filtering on an inactive dashboard requires v20 and immediate filtering preserves legacy versions", () => {
  const edited = structuredClone(workspace);
  const first = edited.boards.items[0]; // The other dashboard is active.
  first.applyMode = "manual";
  for (const initial of [undefined, null, "", "NULL", "West"]) {
    if (initial !== undefined) first.filters[0].initial = initial;
    const doc = recipe(project, catalog, edited);
    assert.equal(doc.version, 20);
    assert.deepEqual(readProject(doc).workspace, edited);
    for (const version of [4, 19]) assert.throws(() => readProject({...doc,version}), /version 20/);
    delete first.applyMode;
    const immediate = recipe(project, catalog, edited);
    assert.equal(immediate.version, initial === undefined ? 4 : 19);
    assert.deepEqual(readProject(immediate).workspace, edited);
    assert.throws(() => readProject({...immediate,version:20}), /version 20/);
    first.applyMode = "manual";
  }
  const reused = structuredClone(project);
  reused.views[0].reuse = true;
  const doc = recipe(reused, catalog, edited);
  assert.equal(doc.version, 20);
  assert.deepEqual(readProject(doc), doc);
  assert.equal(recipe(reused, catalog).version, 18);
  for (const invalid of ["immediate", "", false, null, 1, ["manual"], {}]) {
    first.applyMode = invalid;
    assert.throws(() => recipe(project, catalog, edited), /applyMode/);
  }
});

test("projects, source versions and Git keep manual mode and exclude pending choices", () => {
  const edited = structuredClone(workspace);
  const first = edited.boards.items[0];
  first.applyMode = "manual";
  first.filters[0].initial = "East";
  first.widgets[0].fixedFilter = {column:region,value:[null,"West"]};
  const saved = structuredClone(first);
  first.pending = [{source,column:region,value:"EXCLUDED"}];
  first.filters[0].value = "EXCLUDED";
  const doc = recipe(project, catalog, edited);
  assert.deepEqual(doc.workspace.boards.items[0], saved);
  assert.deepEqual(sourceFor("Dashboard", first), saved);
  const id = "11111111-1234-1234-1234-123456789012";
  const item = {id,type:"Dashboard",folder:"",source:first};
  const archive = readArchive(JSON.stringify({format:"datavibes-source-v1",items:[item]}));
  assert.deepEqual(archive[0].source, saved);
  const text = gitFiles([item]).get("datavibes/dashboards/"+id+".json");
  assert.deepEqual(JSON.parse(text), {format:1,folder:"",...saved});
});

test("fixed filters on inactive widgets require v31 and bind to the widget's own field",()=>{
  const edited=structuredClone(workspace);
  const [bar,count,table]=edited.boards.items[0].widgets;
  bar.fixedFilter={column:region,value:null};
  count.fixedFilter={column:"since",value:{from:"2024-02-29",to:"2024-03-01"}};
  table.fixedFilter={column:region,value:[null,"","NULL","O'Brien"]};
  const doc=recipe(project,catalog,edited);
  assert.equal(doc.version,31);
  assert.deepEqual(readProject(doc).workspace,edited);
  assert.throws(()=>readProject({...doc,version:26}),/version 31/);
  assert.throws(()=>readProject({...doc,workspace}),/version 31/);
  assert.throws(()=>readProject({...doc,workspace:undefined}),/Version 31/);
  const changed=structuredClone(catalog);
  changed[1].columns.push(["since","DATE"]);
  assert.throws(()=>validateBoards(edited.boards,changed),/since.*gold.customers/);
  changed[2].columns.push(["since","VARCHAR"]);
  assert.throws(()=>validateBoards(edited.boards,changed),/date or timestamp/);
  changed[2].columns.at(-1)[1]="TIMESTAMP";
  validateBoards(edited.boards,changed);
  table.fixedFilter.value.pop();
  assert.deepEqual(doc.workspace.boards.items[0].widgets[2].fixedFilter.value,[null,"","NULL","O'Brien"]);
  for(const fixedFilter of [null,{}, {column:"",value:""}, {column:region},
    {column:region,value:[]}, {column:region,value:[null,null]}, {column:region,value:"x".repeat(4097)},
    {column:region,value:{from:"2024-03-01",to:"2024-02-29"}}, {column:region,value:null,source}]){
    bar.fixedFilter=fixedFilter;
    assert.throws(()=>readBoards(edited.boards));
  }
  Object.assign(bar,{kind:"text",text:"Note",op:"count",group:null,measure:null,fixedFilter:table.fixedFilter});
  assert.throws(()=>readBoards(edited.boards),/dashboard/);
});

test("validate positions, limits and allowlisted settings with empty or full boards", () => {
  const full = {active:11, items:Array(12).fill({...board, widgets:Array(16).fill(widget),
    filters:Array(4).fill(board.filters[0])})};
  assert.deepEqual(readBoards(full), full);
  for (const invalid of [null, {}, {active:0,items:[]}, {...boards,active:2}, {...boards,active:-1},
    {...boards,active:0.5}, {...boards,items:Array(13).fill(board)}])
    assert.throws(() => readBoards(invalid), /dashboard/);
  for (const change of [{name:" "},{name:"x".repeat(81)},{name:"a\nb"},{source:"session.sales"},
    {source:"catalog:sales.orders"},{source:"catalog:dataset.INVALID"},{source:"dataset.missing"},
    {widgets:null},{widgets:Array(17).fill(widget)},{filters:Array(5).fill(board.filters[0])},
    {filters:[{source,column:""}]},{filters:[{source:"python.orders",column:"id"}]}])
    assert.throws(() => readBoards({active:0,items:[{...board,...change}]}), /dashboard/);
  for (const change of [{title:""},{title:"x".repeat(121)},{kind:"html"},{measure:"\0"},{measure:null},
    {group:null},{source:"gold.sales.extra"},{source:"gold.INVALID"},{op:"median"},{sort:"random"},
    {width:"fit"},{color:"#abc"},{limit:0},{limit:101},{limit:1.5},{limit:"5"}])
    assert.throws(() => readBoards({active:0,items:[{...board,widgets:[{...widget,...change}]}]}), /dashboard/);
});

test("validate inactive boards, required fields and numeric types against the candidate catalog", () => {
  assert.doesNotThrow(() => validateBoards(undefined, catalog));
  assert.doesNotThrow(() => validateBoards(boards, catalog));
  for (const op of ["sum","avg","min","max"]) {
    const line = {...widget, kind:"line", sort:"recent", op, color:"orange", limit:1};
    const design = {active:0,items:[{...board,widgets:[line]}]};
    validateBoards(design, catalog);
    line.measure = region;
    assert.throws(() => validateBoards(design, catalog), /numeric/);
  }
  const drift = structuredClone(catalog);
  drift[1].columns[1][1] = "VARCHAR";
  assert.throws(() => validateBoards(boards, drift), /numeric.*amount/);
  for (const change of [b => b.source="gold.missing", b => b.widgets[2].source="gold.missing",
    b => b.widgets[0].group="missing", b => b.widgets[1].measure="amount", b => b.filters[1].column="amount"]) {
    const copy = structuredClone(boards);
    change(copy.items[0]);
    assert.throws(() => validateBoards(copy, catalog), /Dashboard.*Overview/);
  }
});

test("a dashboard without saved exports requires version 4, a workspace and every referenced Gold view", () => {
  for (const change of [d => d.version=1, d => d.version=2, d => d.version=3, d => delete d.workspace,
    d => delete d.workspace.boards, d => d.workspace.boards.items[1].source="gold.missing",
    d => d.workspace.boards.items[0].widgets[2].source="gold.missing",
    d => d.workspace.boards.items[0].filters[1].source="gold.missing",
    d => d.views[1].layer="silver"]) {
    const doc = recipe(project, catalog, workspace);
    change(doc);
    assert.throws(() => readProject(doc));
  }
  assert.throws(() => readWorkspace({...workspace, boards:undefined}), /workspace/);
});

test("only dashboard bindings outside saved Gold views require the wider source contract", () => {
  const input="bronze.orders";
  const doc=recipe(project,catalog,workspace);
  for(const change of [
    b=>b.source=input,
    b=>b.widgets[2].source=input,
    b=>b.filters[0].source=input,
    b=>b.filters[1].mappings=[{source:input,column:"id"}],
    b=>b.datasets=[{name:"ids",sql:"SELECT id FROM bronze.orders",columns:[["id","VARCHAR"]],depends:[input]}]
  ]) {
    const edited=structuredClone(workspace);
    const first=edited.boards.items[0];
    change(first);
    const saved=recipe(project,catalog,edited);
    assert.equal(saved.version,26);
    assert.deepEqual(readProject(saved),saved);
    assert.deepEqual(saved.workspace,edited);
    validateBoards(saved.workspace.boards,catalog);
    assert.throws(()=>readProject({...doc,workspace:edited}));
    assert.throws(()=>readProject({...saved,inputs:[]}),/bronze\.orders/);
    assert.throws(()=>validateBoards(edited.boards,catalog.slice(1)),/bronze\.orders/);
  }
});

test("preserve folder rules and the legacy formats when omitting dashboard settings", () => {
  const folder = {...project, sources:[{...project.sources[0],pattern:"orders-*.csv",recordKey:"id"}]};
  const legacy = {...workspace, panel:"editor"};
  delete legacy.boards;
  assert.deepEqual(readWorkspace({...legacy, boards:undefined}), legacy);
  for (const [input, settings, version] of [
    [project, null, 1], [project, legacy, 2], [folder, null, 3], [folder, legacy, 3],
    [folder, workspace, 4], [project, {...workspace,panel:"editor"}, 4]
  ]) {
    const doc = recipe(input, catalog, settings);
    assert.equal(doc.version, version);
    assert.deepEqual(readProject(doc), doc);
    if (input === folder) assert.equal(doc.inputs[0].recordKey, "id");
    if (version < 4) assert.equal(doc.workspace?.boards, undefined);
  }
  const tooMany = recipe(folder, catalog, workspace);
  tooMany.inputs = Array.from({length:33}, (_, i) => ({...tooMany.inputs[0],name:"orders_"+i}));
  assert.throws(() => readProject(tooMany), /32 folder tables/);
});

const widgets = [...board.widgets,{...widget,kind:"counter",group:null,title:"Revenue"}];
const settings = {
  title:"Monthly report", widgets:[{index:3,title:"Total"},{index:0,title:"Sales by area"}],
  driver:0, groups:[null,"","(Missing)"," 001 ","001","1"],
  filters:[{source,column:"amount",value:"0.00"}]
};

test("only a full workspace with a saved export uses version 5, including inactive dashboards", () => {
  const folder = {...project, sources:[{...project.sources[0],pattern:"orders-*.csv",recordKey:"id"}]};
  const saved = structuredClone(workspace);
  const first = saved.boards.items[0];
  first.widgets = structuredClone(widgets);
  first.exportSettings = structuredClone(settings);
  first.filters[0].value = "EXCLUDED";
  Object.assign(first.exportSettings, {sql:"EXCLUDED",views:["EXCLUDED"],html:"EXCLUDED"});
  first.exportSettings.widgets[0].rows = [["EXCLUDED"]];
  first.exportSettings.filters[0].options = ["EXCLUDED"];
  for (const input of [project, folder]) {
    const doc = recipe(input,catalog,saved);
    assert.equal(doc.version,5);
    assert.equal(doc.workspace.boards.active,1);
    assert.deepEqual(doc.workspace.boards.items[0].exportSettings,settings);
    assert.doesNotMatch(JSON.stringify(doc),/EXCLUDED/);
    assert.deepEqual(readProject(doc),doc);
    assert.throws(() => readProject({...doc,version:4}),/version 5/i);
    const definitions = recipe(input,catalog);
    assert.equal(definitions.version,input===folder?3:1);
    assert.doesNotMatch(JSON.stringify(definitions),/Monthly report|exportSettings/);
    assert.throws(() => readProject({...definitions,version:5}));
  }
  const doc = recipe(project,catalog,saved);
  first.exportSettings.groups.reverse();
  first.exportSettings.filters[0].value = "edited";
  first.exportSettings.widgets[0].title = "edited";
  assert.deepEqual(doc.workspace.boards.items[0].exportSettings,settings);
  delete first.exportSettings;
  const legacy = recipe(project,catalog,saved);
  assert.equal(legacy.version,4);
  assert.throws(() => readProject({...legacy,version:5}),/version 5/i);
});

test("export validation checks selected sources, group identities, driver, and board positions", () => {
  const single = {...settings,driver:null,groups:[],widgets:[settings.widgets[0]]};
  for (const value of [null,"","(Missing)","  ","O'Reilly","a".repeat(4096)]) {
    const plain = {...single,filters:[{source,column:region,value}]};
    assert.deepEqual(readExportSettings(plain,widgets),plain);
  }
  for (const change of [
    {title:""},{title:"t".repeat(121)},{widgets:[]},{widgets:[{index:0,title:"  "}]},
    {widgets:[...settings.widgets,settings.widgets[0]]},{widgets:[...settings.widgets,{index:2,title:"Detail"}]},
    {widgets:[settings.widgets[1]]},{widgets:[settings.widgets[1],{index:1,title:"Other table"}]},
    ...[-1,0.5,"0",4].map(index => ({widgets:[...settings.widgets,{index,title:"Missing"}]})),
    {driver:null},{driver:1},{driver:3},{driver:undefined},{driver:"0"},
    {groups:[]},{groups:["A","A"]},{groups:[null,null]},{groups:[...settings.groups,"7"]},
    {filters:null},{filters:[{source:"gold.customers",column:"id",value:"Other"}]},
    {filters:[...settings.filters,{source,column:"amount",value:"Other"}]},
    {filters:Array.from({length:65},(_,i)=>({source,column:"c"+i,value:"X"}))}
  ]) assert.throws(() => readExportSettings({...settings,...change},widgets),/dashboard/);
  for (const value of [undefined,123,true,{},[], "a".repeat(4097),"A\0B"]) {
    assert.throws(() => readExportSettings({...settings,groups:[value]},widgets),/dashboard/);
    const filters = [{source,column:region,value}];
    assert.throws(() => readExportSettings({...settings,filters},widgets),/dashboard/);
  }
});

test("saved chart-click restrictions must bind even without a visible filter on an inactive board", () => {
  const design = structuredClone(boards);
  design.items[0] = {...board,widgets,filters:[],exportSettings:structuredClone(settings)};
  validateBoards(design,catalog);
  design.items[0].exportSettings.filters[0].column = "removed";
  assert.throws(() => validateBoards(design,catalog),/Overview.*removed/);
});
