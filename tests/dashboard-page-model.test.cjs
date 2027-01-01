const test = require("node:test");
const {openHome}=require("../scripts/capture-start.cjs");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const {readBoards, readExportSettings, validateBoards} = require("../src/dashboard-model.js");
const {projectDocument, parseRecipe} = require("../src/project.js");
const manifest = require("../cli/manifest.cjs");

const source="gold.sales";
const catalog=[
  {layer:"bronze",name:"orders",columns:[["id","VARCHAR"],["amount","VARCHAR"]]},
  {layer:"gold",name:"sales",columns:[["id","VARCHAR"],["amount","INTEGER"]]}
];
const project={name:"Sales",sources:[{name:"orders",format:"csv"}],
  views:[{layer:"gold",name:"sales",sql:"SELECT id, amount::INTEGER AS amount FROM bronze.orders"}]};
const chart={title:"Order amounts",source,kind:"bar",op:"sum",measure:"amount",group:"id",
  color:"blue",sort:"label",width:"half",limit:10};
const total={...chart,title:"Total",kind:"counter",group:null};
const board={name:"Sales",source,widgets:[chart,total,{...total,title:"Reference total"}],
  filters:[{source,column:"id"}]};
const settings={title:"Monthly report",widgets:[{index:0,title:"Amounts"},{index:1,title:"Total"}],
  filters:[{source,column:"id",value:"001"}],driver:0,groups:["001"]};
const paged={...board,pages:["Overview","Orders"],page:1,widgets:[{...chart,page:1},total,board.widgets[2]]};
const scoped={...board,filters:[{source,column:"id",targets:[1]}]};

const wrap=b=>({items:[b],active:0});
const workspace=b=>({drafts:[{title:"Query",sql:"",original:""}],active:0,panel:"dashboard",selected:source,
  pipeline:null,others:[],chart:null,boards:wrap(b)});
const read=doc=>parseRecipe(JSON.stringify(doc));

test("pages and scoped filters in the design or saved export require version 13 independently",()=>{
  const savedFilters={...settings,filters:[{source,column:"id",value:"001",targets:[1]}]};
  for (const design of [paged,scoped,{...board,exportSettings:savedFilters},
    {...board,exportSettings:{...settings,driverTargets:[1]}}]) {
    const w=workspace(design);
    w.boards.items.unshift({name:"Inactive",source,widgets:[],filters:[]});
    const {spec,json}=projectDocument(project,catalog,w);
    assert.equal(spec.version,13);
    assert.deepEqual(parseRecipe(json).workspace.boards,w.boards);
    for (const version of [4,5,12]) assert.throws(()=>read({...spec,version}),/version 13/);
  }
  for (const design of [board,{...board,exportSettings:settings}]) {
    const {spec}=projectDocument(project,catalog,workspace(design));
    assert.equal(spec.version,design.exportSettings?5:4);
    assert.throws(()=>read({...spec,version:13}),/version 13/);
  }
});

test("version 44 keeps a mapped page filter when the page is empty and the dashboard inactive",()=>{
  const mapped={source:"dataset.returns",column:"order_id"};
  const dataset={name:"returns",sql:"SELECT id AS order_id FROM gold.sales",columns:[["order_id","VARCHAR"]],depends:[source]};
  const filter={source,column:"id",page:0,mappings:[mapped],initial:"001"};
  const design={...paged,datasets:[dataset],widgets:[paged.widgets[0]],filters:[filter]};
  const w=workspace(design);
  w.boards.items.unshift({...board,name:"Active"});
  validateBoards(w.boards,catalog);
  const {spec,json}=projectDocument(project,catalog,w);
  assert.equal(spec.version,44);
  assert.deepEqual(parseRecipe(json).workspace.boards,w.boards);
  assert.throws(()=>read({...spec,version:43}),/version 44/);
  assert.throws(()=>read({...spec,workspace:workspace(paged)}),/version 44/);
  assert.throws(()=>read({...spec,workspace:undefined}),/version 44/);
  assert.equal(projectDocument(project,catalog).spec.version,1);
  assert.throws(()=>readBoards(wrap({...design,datasets:[]})),/dashboard/);
  assert.throws(()=>validateBoards(wrap({...design,filters:[{...filter,mappings:[{...mapped,column:"deleted"}]}]}),catalog),/deleted/);
  for(const duplicate of [{...mapped,page:1},{source,column:"id",page:1}])
    assert.throws(()=>readBoards(wrap({...design,filters:[filter,duplicate]})),/dashboard/);
});

test("version 13 retains grouped joins and renamed fields without storing temporary choices",()=>{
  const input={...project,sources:[{...project.sources[0],renames:[["amount","sale_amount"]]}]};
  const w=workspace({...paged,filters:[{source,column:"id",targets:[1],value:"PRIVATE"}]});
  w.pipeline={index:0,expanded:false,steps:[{mode:"left",first:"bronze.orders",right:"bronze.orders",
    others:[],leftKey:"id",rightKey:"id",rightSum:"amount",customSql:null}]};
  const {spec,json}=projectDocument(input,catalog,w);
  assert.equal(spec.version,13);
  assert.deepEqual(parseRecipe(json).inputs[0].renames,input.sources[0].renames);
  assert.deepEqual(parseRecipe(json).workspace.pipeline,w.pipeline);
  assert.doesNotMatch(json,/PRIVATE/);
  const definitions=projectDocument(input,catalog);
  assert.equal(definitions.spec.version,12);
  assert.doesNotMatch(definitions.json,/targets|pages/);
  assert.throws(()=>read({...definitions.spec,version:13}));
  assert.equal(projectDocument(project,catalog,{...w,boards:wrap(board)}).spec.version,12);
});

test("page names, active page and widget positions are checked on every dashboard",()=>{
  const design={...paged,pages:[" Overview ","Orders"],page:undefined};
  const copy=readBoards(wrap(design)).items[0];
  assert.deepEqual(copy.pages,["Overview","Orders"]);
  assert.equal(copy.page,0);
  const eight=Array.from({length:8},(_,i)=>"Page "+i);
  assert.deepEqual(readBoards(wrap({...board,pages:eight,page:7})).items[0].pages,eight);
  for (const pages of [null,[],[null],[" "],["a\nb"],["x".repeat(61)],["a"," A "],["é","e\u0301"],[...eight,"9"]])
    assert.throws(()=>readBoards(wrap({...board,pages})),/dashboard/);
  for (const page of [null,-1,2,"1",1.5,true]) {
    assert.throws(()=>readBoards(wrap({...paged,page})),/dashboard/);
    assert.throws(()=>readBoards(wrap({...paged,widgets:[{...chart,page}]})),/dashboard/);
    assert.throws(()=>readBoards(wrap({...paged,filters:[{source,column:"id",page}]})),/dashboard/);
  }
  const first={source,column:"id",page:0};
  assert.throws(()=>readBoards(wrap({...board,filters:[first]})),/dashboard/);
  assert.throws(()=>readBoards(wrap({...paged,filters:[{...first,targets:[1]}]})),/dashboard/);
  assert.throws(()=>readBoards(wrap({...paged,filters:[first,{...first,page:1}]})),/dashboard/);
  assert.throws(()=>readExportSettings({...settings,filters:[{...first,value:"001"}]},paged.widgets),/dashboard/);
  assert.throws(()=>readBoards(wrap({...board,page:0})),/dashboard/);
  assert.throws(()=>readBoards(wrap({...board,widgets:[{...chart,page:0}]})),/dashboard/);
  const other={...paged,page:0,widgets:[{...chart,page:1,measure:"deleted"}]};
  assert.throws(()=>validateBoards(wrap(other),catalog),/deleted/);
});

test("scope cannot name missing widgets, mixed sources, omitted export widgets or its own driver",()=>{
  const widgets=[...board.widgets,{...total,source:"gold.returns"}];
  const filter={source,column:"id"};
  const readTargets=targets=>readBoards(wrap({...board,widgets,filters:[{...filter,targets}]}));
  const savedTargets=targets=>readExportSettings({...settings,filters:[{...filter,value:null,targets}]},widgets);
  const linked=driverTargets=>readExportSettings({...settings,driverTargets},widgets);
  for (const targets of [null,[],[1,1],[-1],[4],["1"],[null],[1,3],[0.5],1]) {
    for (const readScope of [readTargets,savedTargets,linked]) assert.throws(()=>readScope(targets),/dashboard/);
  }
  assert.throws(()=>readBoards(wrap({...board,filters:[filter,{...filter,targets:[1]}]})),/dashboard/);
  assert.throws(()=>savedTargets([2]),/dashboard/);
  assert.throws(()=>linked([2]),/dashboard/);
  assert.throws(()=>linked([0]),/dashboard/);
  assert.throws(()=>readExportSettings({...settings,driver:null,groups:[],driverTargets:[1]},widgets),/dashboard/);
  const indices=[1];
  const a=readTargets(indices), b=savedTargets(indices), c=linked(indices);
  indices.length=0;
  assert.deepEqual(a.items[0].filters[0].targets,[1]);
  assert.deepEqual(b.filters[0].targets,[1]);
  assert.deepEqual(c.driverTargets,[1]);
});

test("CLI reads scoped widgets and emits an editable paged workspace with the same bindings",async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"dv-pages-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  fs.writeFileSync(path.join(dir,"orders.csv"),"id,amount\n001,25\n");
  fs.writeFileSync(path.join(dir,"sales.sql"),project.views[0].sql);
  const readManifest=dashboard=>manifest.read(dir,JSON.stringify({
    version:1,name:"Sales",inputs:[{name:"orders",file:"orders.csv"}],
    views:[{name:source,file:"sales.sql"}],dashboards:[dashboard]
  }));
  const design={...paged,filters:scoped.filters};
  const generated=readManifest(design);
  const saved=parseRecipe(manifest.serialize(generated,catalog));
  assert.equal(saved.version,13);
  assert.deepEqual(saved.workspace.boards,wrap(design));
  const filters=[{source,column:"id",page:0,initial:"001"}];
  const dynamic=readManifest({...design,filters});
  const pageScoped=parseRecipe(manifest.serialize(dynamic,catalog));
  assert.equal(pageScoped.version,44);
  assert.deepEqual(pageScoped.workspace.boards.items[0].filters,filters);
  const queries=[];
  await manifest.validate(dynamic,{catalog,request:async ({sql})=>queries.push(sql)});
  assert.deepEqual(queries.slice(-3).map(sql=>sql.includes("'001'")),[false,true,true]);
  assert.throws(()=>readManifest({...design,filters:[{column:"id",page:1,targets:[0]}]}),/dashboard/);
  assert.throws(()=>readManifest({...design,filters:[{column:"id",targets:[9]}]}),/dashboard/);
  assert.throws(()=>readManifest({...design,filters:[{column:"id",target:[1]}]}),/Unknown/);
  assert.throws(()=>readManifest({...design,exportSettings:settings}),/Unknown/);
});

test("CLI build opens the selected page offline and keeps widget identity across scoped filters and lineage",
  {timeout:120000},async t=>{
    const {run}=require("../cli/datavibes.cjs");
    const {chromium}=require("playwright");
    const root=fs.mkdtempSync(path.join(os.tmpdir(),"dv-cli-pages-"));
    t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
    const dir=path.join(root,"cycle");
    await run(["init",dir,"--example","rides"]);
    const file=path.join(dir,"datavibes.json");
    const doc=JSON.parse(fs.readFileSync(file,"utf8"));
    const design=doc.dashboards[0];
    design.pages=["Overview","Daily"];
    design.page=1;
    design.filters=[{column:"distance_band",targets:[0,1,2,5]}];
    for (const i of [2,3,5]) design.widgets[i].page=1;
    design.widgets.push({...design.widgets[0],title:"All miles",page:1});
    fs.writeFileSync(file,JSON.stringify(doc));
    const built=await run(["build",dir,"--json"]);
    const result=parseRecipe(fs.readFileSync(built.output,"utf8"));
    assert.equal(result.version,13);
    assert.equal(result.workspace.boards.items[0].page,1);
    assert.deepEqual(result.workspace.boards.items[0].filters[0].targets,[0,1,2,5]);
    const {lineage}=await run(["lineage",dir,"--table","gold.ride_log","--column","miles","--json"]);
    const sums=lineage.charts.filter(w=>w.title==="Total miles" || w.title==="All miles");
    assert.deepEqual(sums.map(w=>[w.index,w.page]),[[0,"Overview"],[6,"Daily"]]);

    const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER || undefined});
    t.after(()=>browser.close());
    const page=await browser.newPage({offline:true,serviceWorkers:"block"});
    page.setDefaultTimeout(18000);
    const errors=[];
    page.on("pageerror",e=>errors.push(e.message));
    page.on("request",r=>{if (/^https?:/.test(r.url())) errors.push(r.url());});
    const dialog=page.locator("#dialog");
    const command=name=>dialog.getByRole("button",{name,exact:true}).click();
    const board=page.locator("#dashboard:not([aria-busy])");
    const tab=name=>board.getByRole("tab",{name,exact:true});
    async function checkPage(name,numbers) {
      await board.locator(".dashNumber").first().waitFor();
      assert.equal(await tab(name).getAttribute("aria-selected"),"true");
      assert.deepEqual((await board.locator(".dashNumber").allTextContents()).map(Number),numbers);
    }
    await openHome(page);
    await page.click("#project");
    await command("Open project");
    await dialog.locator('input[type="file"]').setInputFiles(built.output);
    await command("Review project");
    await dialog.locator('input[accept=".csv"]').setInputFiles(path.join(dir,"data/rides.csv"));
    await command("Open and run");
    await dialog.waitFor({state:"hidden"});
    await checkPage("Daily",[18.2,91]);
    await tab("Overview").click();
    await checkPage("Overview",[91,5]);
    await board.locator("#dashFilters select").selectOption({label:"Under 15 mi"});
    await checkPage("Overview",[36,3]);
    await tab("Daily").click();
    await checkPage("Daily",[12,91]);

    // From Daily, the catalog should open the actual Overview counter.
    await page.keyboard.press("Control+k");
    await dialog.getByRole("searchbox").fill("gold.ride_log.miles");
    await dialog.locator("#matches button",{hasText:"gold.ride_log"}).click();
    await page.locator(".catalogSelected .catalogField",{hasText:"miles"}).click();
    await page.locator(".catalogImpact .impactLink",{hasText:"Total miles"}).click();
    const focus=board.locator("#dashGrid article:focus");
    await focus.waitFor();
    assert.equal(await tab("Overview").getAttribute("aria-selected"),"true");
    assert.equal(await focus.locator("h3").textContent(),"Total miles");
    assert.deepEqual(errors,[]);
  });
