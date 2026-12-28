const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {pathToFileURL}=require("node:url");
const {launch}=require("../cli/runner.cjs");
const {run}=require("../cli/datavibes.cjs");

// A line identifies a sale or return. A receipt can cover several lines.
// January keeps a,b,c,d once. Receipt 001 differs from 1 and d has no receipt.
const orders=`sales_month,line_id,receipt,amount,units
2026-01,a,001,20,1
2026-01,a,001,20,1
2026-01,b,001,10,bad
2026-01,c,1,-4,2
2026-01,d,,6,3
2026-01,e,2,,1
2026-01,f,3,bad,1
2026-02,g,003,13,4
`;
const calculations=[
  ["sum","dv_value","sales"],["count",null,"lines"],["values","receipt","known_receipts"],
  ["distinct","receipt","receipts"],["avg","dv_value","average_amount"],
  ["min","dv_value","minimum_amount"],["max","dv_value","maximum_amount"],["sum","units","unit_total"]
];

async function compareCLI(t,views,fields,rows){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),"dv-measures-"));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const write=(name,text)=>fs.writeFileSync(path.join(dir,name),text);
  write("orders.csv",orders);
  const manifest={version:1,name:"Monthly retail",inputs:[{name:"orders",file:"orders.csv"}],
    views:views.map(({layer,name,sql})=>{
      const file=name+".sql";
      write(file,sql);
      return {name:layer+"."+name,file};
    })};
  write("datavibes.json",JSON.stringify(manifest));
  const answer=await run(["query",dir,"--sql","SELECT * FROM gold.monthly ORDER BY sales_month","--json"]);
  assert.deepEqual(answer.fields,fields);
  assert.deepEqual(answer.rows.map(row=>row.map(String)),rows);
}

test("monthly line summaries keep distinct receipts, rejected rows and named measures across reopen",
  {timeout:120000},async t=>{
  const browser=await launch(),errors=[];
  t.after(async()=>{await browser.close();assert.deepEqual(errors,[]);});
  const page=await browser.newPage({offline:true,serviceWorkers:"block",viewport:{width:1360,height:900}});
  page.setDefaultTimeout(18000);
  page.on("request",r=>{if(/^https?:/.test(r.url())) errors.push("External request");});
  page.on("pageerror",e=>errors.push(e.message));
  const dialog=page.locator("#dialog"),settings=page.locator("#settings");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  const choose=(name,value)=>settings.getByRole("combobox",{name,exact:true}).selectOption(value);
  const records={name:"orders.csv",mimeType:"text/csv",buffer:Buffer.from(orders)};
  const ready=async()=>{
    await dialog.waitFor({state:"hidden"});
    await page.locator("#next:visible:enabled, #notice:visible").first().waitFor();
    assert.deepEqual(await page.locator("#notice:visible").allTextContents(),[]);
  };
  const preview=async()=>{await page.click("#run");await ready();};
  async function save(){
    await page.click("#saveProject");
    const [file]=await Promise.all([page.waitForEvent("download"),command("Download project")]);
    return fs.readFileSync(await file.path());
  }
  await page.goto(pathToFileURL(path.resolve(__dirname,"../dist/datavibes.html")).href);
  await page.locator("#lesson").waitFor();
  await page.click("#import");
  await dialog.locator("input[type=file]").setInputFiles(records);
  await command("Import to Bronze");
  await ready();
  await page.click("#next");
  await settings.getByLabel("Check repeats").waitFor();
  await ready();
  await page.getByLabel("Silver view name").fill("order_lines");
  await settings.getByLabel("Check repeats").check();
  await choose("Record key","line_id");
  await choose("Numeric measure","amount");
  await preview();
  assert.match(await page.innerText("#statuses"),/5 accepted/);
  await page.click("#next");
  await settings.getByLabel("Calculation").waitFor();
  await ready();
  await page.getByLabel("Gold view name").fill("monthly");
  await choose("Calculation","sum");
  await choose("Measure","dv_value");
  await choose("Group by","sales_month");
  const add=()=>settings.getByRole("button",{name:/Add aggregation/}).click();
  const groups=settings.locator(".aggregateRow");
  const alias=i=>groups.nth(i).getByLabel("Output name");
  await add();
  assert.equal(await groups.first().getByLabel("Column").inputValue(),"dv_value");
  const second=groups.nth(1).getByLabel("Function");
  await second.selectOption("sum");
  assert.equal(await alias(1).inputValue(),"total_2");
  await second.selectOption("avg");
  assert.equal(await alias(1).inputValue(),"average");
  await alias(0).fill("sales");
  await alias(1).fill("line\tamount");
  assert.equal(await alias(1).inputValue(),"line amount");
  await alias(1).fill("");
  assert.ok(await page.locator("#run").isDisabled());
  assert.equal(await alias(1).getAttribute("aria-invalid"),"true");
  await alias(1).fill("sales");
  for (const i of [0,1]) {
    assert.equal(await alias(i).getAttribute("aria-invalid"),"true");
    const id=await alias(i).getAttribute("aria-describedby");
    assert.match(await page.locator("#"+id).innerText(),/already used/);
  }
  assert.ok(await page.locator("#run").isDisabled());
  assert.ok(await page.locator("#next").isDisabled());
  await groups.nth(1).getByRole("button",{name:/Remove aggregation/}).click();
  assert.equal(await alias(0).getAttribute("aria-invalid"),null);
  for(const [i,[op,column,name]] of calculations.entries()){
    if(!i) continue;
    await add();
    const group=groups.nth(i);
    await group.getByLabel("Function").selectOption(op);
    if(column) await group.getByLabel("Column").selectOption(column);
    else assert.equal(await group.getByLabel("Column").count(),0);
    await alias(i).fill(name);
  }
  const fields=()=>page.locator("#results th").allTextContents();
  const rows=()=>page.locator("#results tbody tr").evaluateAll(rs=>rs.map(r=>Array.from(r.cells,c=>c.textContent)));
  async function check(sales){
    const names=calculations.map(([,,name],i)=>i?name:sales);
    const numeric=[0,4,5,6,7].map(i=>names[i]+"_invalid_count");
    assert.deepEqual(await fields(),["sales_month",...names,...numeric]);
    assert.deepEqual((await rows()).map(([month,...numbers])=>[month,...numbers.map(Number)]),[
      ["2026-01",32,4,3,2,8,-4,20,6,0,0,0,0,1],
      ["2026-02",13,1,1,1,13,13,13,4,0,0,0,0,0]
    ]);
  }
  await preview();
  await check("sales");
  await page.click("#next");
  await page.locator("#finish").waitFor();
  const saved=await save();
  assert.equal(JSON.parse(saved).version,21);
  await page.reload();
  await page.locator("#lesson").waitFor();
  await page.click("#project");
  await command("Open project");
  await dialog.locator("input[type=file]").setInputFiles({name:"retail.json",mimeType:"application/json",buffer:saved});
  await command("Review project");
  await dialog.getByLabel(/bronze\.orders/).setInputFiles(records);
  await command("Open and run");
  await ready();
  await check("sales");
  assert.equal(await groups.count(),8);
  await alias(0).fill("net_sales");
  await preview();
  await check("net_sales");
  const headings=await fields(),reference=await rows(),generated=await page.inputValue("#sql");
  await page.locator("#flowActions").getByRole("button",{name:"Update gold.monthly"}).click();
  await command("Update view");
  await ready();
  await page.locator("#finish").getByRole("button",{name:"Create dashboard"}).click();
  await dialog.getByLabel("Main metric").selectOption("net_sales");
  await dialog.getByLabel("Group by").selectOption("sales_month");
  await command("Create dashboard");
  const totals=page.locator("#dashboard:not([aria-busy]) .dashNumber");
  await totals.first().waitFor();
  assert.deepEqual(await totals.allTextContents(),["45","2","22.5"]);
  await page.locator("#dashFilters select").selectOption({label:"2026-01"});
  await totals.first().waitFor();
  assert.deepEqual(await totals.allTextContents(),["32","1","32"]);
  const {views}=JSON.parse(await save());
  assert.equal(views.find(v=>v.layer==="gold").sql,generated);
  await compareCLI(t,views,headings,reference);
});
