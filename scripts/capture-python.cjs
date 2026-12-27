// Explicit, local-only capture. Run only these synthetic cells in a
// disposable profile. Do not photograph the interpreter path or a project.
const assert=require("node:assert/strict");
const {openNotebook}=require("../cli/notebook-window.cjs");

async function capturePython({shot}){
  const python=process.env.DV_GUIDE_PYTHON;
  if(!python) throw Error("Choose a trusted absolute DV_GUIDE_PYTHON for the Python capture.");
  const {page,done}=await openNotebook({trust:true,python},{headless:true});
  const errors=[];
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(/^https?:/i.test(r.url())) errors.push("Unexpected network request");});
  page.setDefaultTimeout(13000);
  try{
    await page.setViewportSize({width:1420,height:1360});
    await page.emulateMedia({colorScheme:"light",reducedMotion:"reduce"});
    const cells=page.locator(".nb-cell");
    const cell=async(type,source)=>{
      if(await cells.last().locator("textarea").inputValue()) await page.click("#addSql");
      const current=cells.last();
      await current.getByLabel("Cell type").selectOption(type);
      await current.locator("textarea").fill(source);
    };
    const wait=async()=>{
      await page.locator(".nb-cell:last-child:is([data-state=failed],[data-state=done])").waitFor();
      assert.equal(await cells.last().getAttribute("data-state"),"done",await cells.last().innerText());
    };
    await page.fill("#notebookName","Cycling · Weekly distance");
    await page.press("#notebookName","Enter");
    await cell("sql","SELECT weekday, dv_value::INT AS miles\nFROM silver.rides WHERE dv_status = 'accepted' ORDER BY ride_id");
    await cells.last().getByLabel("Cell actions").click();
    await page.getByRole("button",{name:"Run for Python"}).click();
    await wait();
    await cell("python","total = sum(ride['miles'] for ride in sql_rows)\nprint(f'{len(sql_rows)} rides · {total} miles')");
    await cell("python","publish([{'rides': len(sql_rows), 'miles': total}])");
    await cells.nth(1).getByLabel("Cell actions").click();
    await page.getByRole("button",{name:"Run from here"}).click();
    await page.click("#confirmPython:enabled");
    await wait();
    assert.match(await cells.nth(1).innerText(),/5 rides · 91 miles/);
    await cell("sql","SELECT miles, miles / rides AS average_miles FROM python.result");
    await cells.last().getByLabel("Run cell").click();
    await wait();
    assert.deepEqual(await cells.last().locator("td").allTextContents(),["91","18.2"]);
    await page.locator("#nbBody").evaluate(body=>body.scrollTop=0);
    assert.deepEqual(errors,[]);
    await shot("notebook-python",page,page);
  }finally{await page.close().catch(()=>{});await done;}
}
module.exports={capturePython};
