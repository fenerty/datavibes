const test = require("node:test");
const assert = require("node:assert/strict");
const {readBoards, validateBoards} = require("../src/dashboard-model.js");
const {readWorkspace} = require("../src/workspace.js");
const {recipe, parseRecipe} = require("../src/project.js");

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

test("validate positions, limits and allowlisted settings with empty or full boards", () => {
  const full = {active:11, items:Array(12).fill({...board, widgets:Array(16).fill(widget),
    filters:Array(4).fill(board.filters[0])})};
  assert.deepEqual(readBoards(full), full);
  for (const invalid of [null, {}, {active:0,items:[]}, {...boards,active:2}, {...boards,active:-1},
    {...boards,active:0.5}, {...boards,items:Array(13).fill(board)}])
    assert.throws(() => readBoards(invalid), /dashboard/);
  for (const change of [{name:" "},{name:"x".repeat(81)},{name:"a\nb"},{source:"silver.sales"},
    {widgets:null},{widgets:Array(17).fill(widget)},{filters:Array(5).fill(board.filters[0])},
    {filters:[{source,column:""}]},{filters:[{source:"bronze.orders",column:"id"}]}])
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

test("a dashboard project requires version 4, a workspace and every referenced Gold view", () => {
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
