const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),path=require("node:path"),os=require("node:os");
const {pathToFileURL}=require("node:url");
const {chromium}=require("playwright");
const {read}=require("../cli/manifest.cjs");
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

test("manifest rejects dataset SQL, unknown mapped fields and incompatible widget options",()=>{
  const parse=b=>read(".",JSON.stringify({version:1,name:"Demo",inputs:[],dashboards:[b]}),{allowEmpty:true});
  for(const fields of [{datasets:[]},{source:"dataset.trips"},
    {filters:[{...filter,mappings:[{...filter.mappings[0],sql:"SELECT 1"}]}]},
    {filters:[{...filter,targets:[0]}]},{filters:[{...filter,initial:[null,null]}]},
    {filters:[{...dates,initial:{...dates.initial,extra:1}}]},
    {filters:[{...filter,mappings:[{source:"gold.unknown",column:"name"}]}]}])
    assert.throws(()=>parse({...board,...fields}));
  const [line,pivot,,scatter,text]=board.widgets;
  for(const widget of [{...line,text:"hidden"},{...line,split:"borough"},{...pivot,split:undefined},
    {...scatter,op:"sum"},{...text,group:"borough"},{...text,source:"dataset.x"}])
    assert.throws(()=>parse({...board,widgets:[widget],filters:[]}));
});

test("CLI Gold dashboard opens offline with linked defaults and editable richer charts",{timeout:90000},async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"dv-charts-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const write=(name,text)=>fs.writeFileSync(path.join(dir,name),text);
  write("rides.csv","borough,day,trips,fare,tips\nQueens,2026-03-01,5,50,10\nBrooklyn,2026-03-07,7,90,12\n"+
    "Brooklyn,2026-03-08,3,30,4\nManhattan,2026-03-04,100,500,25\n");
  write("trips.sql","SELECT borough, day::DATE pickup_date, trips::INTEGER trips, fare::INTEGER fare, tips::INTEGER tips FROM bronze.rides");
  write("totals.sql","SELECT borough AS district, sum(trips) AS trips FROM gold.trips GROUP BY borough");
  write("datavibes.json",JSON.stringify({version:1,name:"Trips",inputs:[{name:"rides",file:"rides.csv"}],
    views:[{name:"gold.trips",file:"trips.sql"},{name:"gold.totals",file:"totals.sql"}],dashboards:[board]}));
  const {output}=await run(["build",dir]);
  const doc=parseRecipe(fs.readFileSync(output,"utf8"));
  assert.equal(doc.version,19);
  const result=doc.workspace.boards.items[0];
  assert.deepEqual(result.filters,board.filters.map(f=>({source:board.source,...f})));
  assert.equal(result.widgets[1].limit,100);
  assert.equal(result.widgets[3].limit,20);
  const browser=await chromium.launch({headless:true,chromiumSandbox:true,executablePath:process.env.DV_BROWSER||undefined});
  t.after(()=>browser.close());
  const page=await browser.newPage({offline:true,serviceWorkers:"block"});
  page.setDefaultTimeout(12000);
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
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
});
