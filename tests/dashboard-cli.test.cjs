const test=require("node:test");
const {openHome}=require("../scripts/capture-start.cjs");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {chromium}=require("playwright");
const {read,validate}=require("../cli/manifest.cjs");
const {run}=require("../cli/datavibes.cjs");
const {parseRecipe}=require("../src/project.js");

const filter={column:"borough",mode:"multi",initial:["Queens","Brooklyn"],
  mappings:[{source:"gold.totals",column:"district"}],targets:[0,1,2,3]};
const dates={column:"pickup_date",mode:"range",initial:{from:"2026-03-01",to:"2026-03-07"}};
const board={name:"Borough trips",source:"gold.trips",filters:[filter,dates],widgets:[
  {title:"Fares",kind:"line",op:"sum",group:"pickup_date",measure:"fare",secondMeasure:"tips",format:"usd"},
  {title:"By day",kind:"pivot",op:"sum",measure:"trips",group:"borough",split:"pickup_date"},
  {title:"All dates",kind:"counter",source:"gold.totals",op:"sum",measure:"trips"},
  {title:"Tips",kind:"scatter",group:"fare",measure:"tips",format:"usd",limit:20,color:"teal"},
  {title:"Week",kind:"text",text:"All dates includes trips after March 7."}
]};

test("manifest rejects undeclared or malformed datasets, unknown mapped fields and incompatible widget options",()=>{
  const parse=b=>read(".",JSON.stringify({version:1,name:"Demo",inputs:[],dashboards:[b]}),{allowEmpty:true});
  for(const fields of [{datasets:[]},{source:"dataset.trips"},
    {filters:[{...filter,mappings:[{...filter.mappings[0],sql:"SELECT 1"}]}]},
    {filters:[{...filter,targets:[0]}]},{filters:[{...filter,initial:[null,null]}]},
    {filters:[{...dates,initial:{...dates.initial,extra:1}}]},
    {filters:[{...filter,mappings:[{source:"gold.unknown",column:"name"}]}]}])
    assert.throws(()=>parse({...board,...fields}));
  // A real schema named dataset is allowed only when declared, just like any other.
  const scoped={...board,source:"dataset.trips"};
  const doc={version:1,name:"Demo",inputs:[],dashboards:[scoped]};
  assert.throws(()=>parse(scoped),/declared schema/);
  assert.throws(()=>parse({...board,widgets:[{...board.widgets[0],source:"other.trips"}],filters:[]}),/declared schema/);
  const schemas=["bronze","silver","gold","dataset"];
  const {boards}=read(".",JSON.stringify({...doc,schemas}),{allowEmpty:true});
  assert.equal(boards.items[0].source,"catalog:dataset.trips");
  assert.equal(boards.items[0].widgets[0].source,"catalog:dataset.trips");
  const [line,pivot,,scatter,text]=board.widgets;
  const parameter={name:"minimum",type:"number",initial:"35"};
  const dataset={name:"daily",sql:"SELECT * FROM gold.trips WHERE fare >= :minimum",parameters:[parameter]};
  const local={...board,datasets:[dataset],filters:[],widgets:[{...line,source:"dataset:daily"}]};
  assert.equal(parse(local).boards.items[0].widgets[0].source,"dataset.daily");
  for(const change of [{source:"dataset:daily"},{datasets:undefined},{datasets:[dataset,dataset]},
    {datasets:[{...dataset,name:"other"}]},{datasets:Array(9).fill(dataset)}])
    assert.throws(()=>parse({...local,...change}));
  for(const change of [{sql:" "},{sql:"x".repeat(12001)},{file:"dataset.sql"},{depends:["gold.trips"]},
    {columns:[["fare","INTEGER"]]},{rows:[]},{parameters:[{...parameter,value:"90"}]},
    {parameters:[{...parameter,initial:35}]},{parameters:[{...parameter,name:"other"}]}])
    assert.throws(()=>parse({...local,datasets:[{...dataset,...change}]}));
  for(const widget of [{...line,text:"hidden"},{...line,split:"borough"},{...pivot,split:undefined},
    {...scatter,op:"sum"},{...text,group:"borough"},{...text,source:"dataset.x"},
    {...text,fixedFilter:{column:"borough",value:"Queens"}},
    {...line,fixedFilter:{column:"borough",value:"Queens",sql:"SELECT 1"}},
    {...line,fixedFilter:{column:"pickup_date",value:{...dates.initial,extra:1}}}])
    assert.throws(()=>parse({...board,widgets:[widget],filters:[]}));
});

test("manual filtering accepts exact single defaults and rejects runtime choices",async ()=>{
  const widget={kind:"counter",title:"Trips",op:"count"};
  const parse=fields=>read(".",JSON.stringify({version:1,name:"Demo",inputs:[],dashboards:[
    {name:"Trips",source:"gold.trips",widgets:[widget],applyMode:"manual",...fields}
  ]}),{allowEmpty:true});
  for (const applyMode of [null,false,"immediate","Manual",["manual"]])
    assert.throws(()=>parse({applyMode}),/applyMode/);
  assert.throws(()=>parse({pending:[]}),/Unknown dashboard field/);
  assert.throws(()=>parse({filters:[{column:"borough",value:"Queens"}]}),/Unknown filter field/);
  const catalog=[{layer:"gold",name:"trips",columns:[["borough","VARCHAR"]]}];
  for (const initial of [null,"NULL","","O'Brien"]) {
    const project=parse({filters:[{column:"borough",initial}]});
    assert.equal(project.boards.items[0].filters[0].initial,initial);
    const statements=[];
    await validate(project,{catalog,request:async ({sql})=>statements.push(sql)});
    const expected=initial===null?"IS NULL":"= '"+initial.replaceAll("'","''")+"'";
    assert.ok(statements.at(-1).includes(expected),statements.at(-1));
  }
  const fixedFilter={column:"borough",value:[null,"Queens"]};
  const fixed=parse({widgets:[{...widget,fixedFilter}],filters:[{column:"borough",initial:"Queens"}]});
  assert.deepEqual(fixed.boards.items[0].widgets[0].fixedFilter,fixedFilter);
  const sql=[];
  await validate(fixed,{catalog,request:async message=>sql.push(message.sql)});
  assert.match(sql.at(-1),/IN \('Queens'\) OR .* IS NULL\)\s+AND .* = 'Queens'/);
});

test("CLI builds an editable v20 workspace with a manual dashboard and scoped default",{timeout:90000},async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),"dv-manual-"));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const dir=path.join(root,"rides"),file=path.join(dir,"datavibes.json");
  await run(["init",dir,"--example","rides"]);
  const manifest=JSON.parse(fs.readFileSync(file,"utf8"));
  const layout=manifest.dashboards[0];
  layout.applyMode="manual";
  layout.filters=[{column:"distance_band",targets:[0],initial:"Under 15 mi"}];
  fs.writeFileSync(file,JSON.stringify(manifest));
  const {output}=await run(["build",dir,"--json"]);
  const doc=parseRecipe(fs.readFileSync(output,"utf8"));
  assert.equal(doc.version,20);
  assert.equal(doc.workspace.boards.items[0].applyMode,"manual");
  assert.deepEqual(doc.workspace.boards.items[0].filters,[{source:layout.source,...layout.filters[0]}]);
});

test("CLI dashboards open offline and rebuild with linked defaults, private SQL and editable richer charts",{timeout:90000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"dv-charts-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const write=(name,text)=>fs.writeFileSync(path.join(dir,name),text);
  write("rides.csv","borough,day,trips,fare,tips\nQueens,2026-03-01,5,50,10\nBrooklyn,2026-03-07,7,90,12\n"+
    "Brooklyn,2026-03-08,3,30,4\nManhattan,2026-03-04,100,500,25\n");
  write("trips.sql","SELECT borough, day::DATE pickup_date, trips::INTEGER trips, fare::INTEGER fare, tips::INTEGER tips FROM bronze.rides");
  write("totals.sql","SELECT borough AS district, sum(trips) AS trips FROM gold.trips GROUP BY borough");
  const manifest={version:1,name:"Trips",inputs:[{name:"rides",file:"rides.csv"}],
    views:[{name:"gold.trips",file:"trips.sql"},{name:"gold.totals",file:"totals.sql"}],dashboards:[board]};
  write("datavibes.json",JSON.stringify(manifest));
  const {output}=await run(["build",dir]);
  const doc=parseRecipe(fs.readFileSync(output,"utf8"));
  assert.equal(doc.version,19);
  const result=doc.workspace.boards.items[0];
  assert.deepEqual(result.filters,board.filters.map(f=>({source:board.source,...f})));
  assert.equal(result.widgets[1].limit,100);
  assert.equal(result.widgets[3].limit,20);
  const source="dataset:daily";
  const daily={name:"daily",sql:"SELECT borough AS district, pickup_date, trips, fare, tips FROM gold.trips "+
    "WHERE fare >= :minimum AND pickup_date BETWEEN :period.min AND :period.max",
    parameters:[{name:"minimum",type:"number",initial:"40"},
      {name:"period",type:"dateRange",initial:{min:"2026-03-01",max:"2026-03-31"}}]};
  const other={name:"Fare screen",source:board.source,datasets:[daily],
    calculations:[
      {source,kind:"measure",name:"rate",op:"ratio",left:{column:"tips"},right:{column:"fare"}},
      {source,kind:"dimension",name:"tier",column:"trips",threshold:"7",below:"Short",otherwise:"Long"}
    ],
    filters:[{...filter,mappings:[{source,column:"district"}],targets:[0,1,2,3]}],
    widgets:[{...board.widgets[0],source},{...board.widgets[2],source,title:"Eligible"},
      {...board.widgets[2],source:board.source,title:"All trips"},
      {title:"Tip rate",source,kind:"counter",op:"calculated",measure:"rate",format:"percent"}]};
  manifest.dashboards.push(other);
  const rebuild=async()=>{
    write("datavibes.json",JSON.stringify(manifest));
    await run(["build",dir,"--replace","--json"]);
    return fs.readFileSync(output,"utf8");
  };
  const saved=await rebuild();
  assert.doesNotMatch(saved,/rides\.csv|trips\.sql|Manhattan|dv-charts-|dataset:daily/);
  const bound=parseRecipe(saved);
  assert.equal(bound.version,33);
  const layout=bound.workspace.boards.items[1];
  assert.deepEqual(layout.datasets[0].depends,["gold.trips"]);
  assert.deepEqual(layout.datasets[0].columns[1],["pickup_date","DATE"]);
  assert.deepEqual(layout.calculations.map(c=>c.source),["dataset.daily","dataset.daily"]);
  assert.equal(layout.widgets[0].secondMeasure,"tips");
  assert.equal(layout.filters[0].mappings[0].source,"dataset.daily");
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,serviceWorkers:"block"});
  page.setDefaultTimeout(12000);
  await openHome(page);
  const dialog=page.locator("#dialog");
  const click=name=>dialog.getByRole("button",{name,exact:true}).click();
  await page.click("#project");
  await click("Open project");
  await dialog.locator("input").setInputFiles(output);
  await click("Review project");
  await dialog.locator('input[accept=".csv"]').setInputFiles(path.join(dir,"rides.csv"));
  await click("Open and run");
  await dialog.waitFor({state:"hidden"});
  await page.locator("#dashboard:not([aria-busy]) .plotLegend").waitFor();
  await page.locator(".dashScatter circle").first().waitFor();
  assert.equal(await page.locator(".dashScatter circle").count(),2);
  assert.equal(await page.locator(".dashNumber").innerText(),"15");
  assert.equal(await page.locator(".dashMatrix td:empty").count(),2);
  assert.equal(await page.locator(".dashNarrative").textContent(),board.widgets[4].text);
  await page.click("#dashEdit");
  await page.locator(".dashCard:has(.plotLegend) .tileEdit").click();
  assert.equal(await page.locator("#dashInspector").getByLabel("Second measure").inputValue(),"tips");
  const dashboard=page.locator("#dashboard");
  const totals=async()=>{
    await page.locator("#dashboard:not([aria-busy]) .plotLegend").waitFor();
    return dashboard.locator(".dashNumber").allTextContents();
  };
  await page.locator("#dashHead select").selectOption({label:other.name});
  assert.deepEqual(await totals(),["12","15","15.71%"]);
  await page.click("#dashEdit");
  const command=name=>dashboard.getByRole("button",{name,exact:true}).click();
  await command("Data");
  await page.setViewportSize({width:320,height:720});
  const nav=dashboard.getByRole("navigation",{name:"Dashboard datasets"});
  assert.equal(await nav.evaluate(el=>getComputedStyle(el).overflowX),"auto");
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  await command("Calculations");
  await click("Add calculation");
  assert.equal(await dialog.getByLabel("Data source").inputValue(),"dataset.daily");
  await click("Cancel");
  await page.keyboard.press("Escape");
  await dialog.waitFor({state:"hidden"});
  await page.setViewportSize({width:1280,height:720});
  await dashboard.getByLabel("Value for minimum").fill("75");
  await command("Run preview");
  await command("Apply changes");
  assert.deepEqual(await totals(),["7","15","13.33%"]);
  await page.keyboard.press("Control+s");
  const [download]=await Promise.all([page.waitForEvent("download"),click("Download project")]);
  const edited=parseRecipe(fs.readFileSync(await download.path(),"utf8")).workspace.boards.items[1];
  assert.equal(edited.datasets[0].parameters[0].initial,"75");
  assert.equal(fs.readFileSync(output,"utf8"),saved);
  // Carry the reviewed source edit back by hand. Binding metadata is derived anew.
  daily.parameters=edited.datasets[0].parameters;
  const rebuilt=await rebuild();
  assert.deepEqual(parseRecipe(rebuilt).workspace.boards.items[1],edited);

  // An unused dataset with a bad cast beyond the preview cannot replace the good build.
  other.datasets.push({name:"broken",sql:"SELECT CASE WHEN i > 200 THEN 'bad' ELSE '1' END::INT AS value "+
    "FROM gold.trips CROSS JOIN range(250) r(i)"});
  await assert.rejects(rebuild(),/broken.*validate all dataset rows/);
  assert.equal(fs.readFileSync(output,"utf8"),rebuilt);
});
