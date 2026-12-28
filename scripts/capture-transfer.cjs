const assert=require("node:assert/strict");

// Start from the opening synthetic Cycling query.
async function captureTransfer({page,open,shot}){
  await page.setViewportSize({width:1360,height:850});
  await open();
  const dialog=page.locator("#dialog"),pane=page.locator("#results");
  const click=(root,name)=>root.getByRole("button",{name,exact:true}).click();
  await page.click("#saveQuery");
  await dialog.getByLabel("Name",{exact:true}).fill("Ride counting rules");
  await click(dialog,"Save");
  await page.click("#run");
  await page.locator("#run:not(.stop)").waitFor();
  await click(pane,"Bar");
  await click(pane,"Add to dashboard");
  await dialog.getByLabel("Dashboard name").fill("Weekly review");
  await dialog.getByLabel("Widget title").fill("Miles by counting rule");
  assert.equal(await dialog.getByLabel("Dataset name").inputValue(),"ride_counting_rules");
  await shot("chart-copy");
  await click(dialog,"Add to dashboard");
  const board=page.locator("#dashboard:not([aria-busy])");
  await board.locator(".plotPoint").first().waitFor();
  const labels=await board.locator(".plotPoint").evaluateAll(items=>items.map(n=>n.getAttribute("aria-label")));
  assert.deepEqual(labels.map(s=>s.split(".")[0]),["Each distance once · 78","Each ride ID once · 91","Every row · 104"]);
  assert.equal(await board.getByLabel("Widget title").inputValue(),"Miles by counting rule");
  await shot("chart-widget");
  await click(board,"Data");
  assert.equal(await board.getByLabel("Dataset name").inputValue(),"ride_counting_rules");
  assert.match(await board.getByLabel("Dataset SQL").inputValue(),/gold\.weekly_miles/i);
  await click(board,"Canvas");
  await click(board,"Done");
}

module.exports={captureTransfer};
