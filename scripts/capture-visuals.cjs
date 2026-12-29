const assert=require("node:assert/strict");
const {openExample}=require("./dashboard-example.cjs");

async function captureVisuals({page,open,shot}) {
  await page.setViewportSize({width:1360,height:960});
  await open("home");
  await openExample(page);
  const board=page.locator("#dashboard"),dialog=page.locator("#dialog"),panel=page.locator("#dashInspector");
  const ready=()=>page.locator("#dashboard:not([aria-busy]) .dashCard").first().waitFor();
  const add=async(kind,title,settings={})=>{
    await board.getByRole("button",{name:/Add visualization$/}).click();
    assert.equal(await dialog.getByLabel("Dataset").inputValue(),"gold.trips");
    await dialog.getByLabel("Visualization").selectOption(kind);
    await dialog.getByRole("button",{name:"Add visualization",exact:true}).click();
    await ready();
    for(const [name,value] of Object.entries(settings)){
      await panel.getByRole("combobox",{name,exact:true}).selectOption(value);
      await ready();
    }
    await panel.getByLabel("Widget title").fill(title);
  };
  await page.click("#dashEdit");
  await add("text","March 1–7");
  await panel.locator("textarea").fill("Friday was busiest with 715 trips. Queens has no entry for March 3, so that day’s total is incomplete.");
  await add("line","Daily fares and tips",{
    Calculation:"sum",Field:"fare","Second measure":"tips","Group by":"pickup_date","Number format":"usd"
  });
  await add("scatter","Do larger fares bring larger tips?",{
    "X axis":"fare","Y axis":"tips","Y format":"usd",Color:"teal"
  });
  await add("pivot","Trips by borough",{
    Rows:"borough",Columns:"pickup_date",Calculation:"sum",Field:"trips"
  });
  await page.click("#dashEdit");
  await ready();
  await board.locator(".plotLegend").waitFor();
  await board.locator(".dashScatter circle").first().waitFor();
  assert.equal(await board.locator(".dashScatter circle").count(),20);
  assert.equal(await board.locator(".dashMatrix td:empty").count(),1);
  const dates=await board.locator(".dashMatrix thead th").allTextContents();
  assert.deepEqual(dates.slice(1),Array.from({length:7},(_,i)=>"2026-03-0"+(i+1)));
  await shot("report-visuals");
}
module.exports={captureVisuals};
