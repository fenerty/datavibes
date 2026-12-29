const assert=require("node:assert/strict");
const {openCatalogRelation}=require("./capture-catalog.cjs");

// The first file contains three synthetic records before any deduplication.
async function captureDirect({page,open,shot}){
  await page.setViewportSize({width:1360,height:850});
  await open();
  const dialog=page.locator("#dialog"),board=page.locator("#dashboard:not([aria-busy])");
  const click=(root,name)=>root.getByRole("button",{name,exact:true}).click();
  await openCatalogRelation(page,"bronze.rides_a");
  await click(page.locator("#inspect"),"Create dashboard");
  assert.equal(await dialog.getByLabel("Table or view").inputValue(),"bronze.rides_a");
  assert.equal(await dialog.getByLabel("Group by").inputValue(),"");
  assert.equal(await dialog.getByLabel("Main metric").inputValue(),"");
  await dialog.getByLabel("Dashboard name").fill("File check");
  await shot("direct-create");
  await click(dialog,"Create dashboard");
  await board.locator(".dashNumber").waitFor();
  assert.deepEqual(await board.locator(".dashNumber").allTextContents(),["3"]);
  assert.equal(await board.locator(".dashCard").count(),1);
  await click(board,"Inspect data and SQL for Row count");
  assert.match(await dialog.locator(".dashDetails pre").textContent(),/FROM "bronze"\."rides_a"/);
  await shot("direct-count");
  await page.click("#close");
}

module.exports={captureDirect};
