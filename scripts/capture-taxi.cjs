// Synthetic trips only. Never contact the publisher from a test or capture.
const assert=require("node:assert/strict");
const zones="locationid,borough,zone\n501,Queens,North Park\n501,Queens,North Park\n502,Brooklyn,Elm Square\n";
const trips=`lpep_pickup_datetime,lpep_dropoff_datetime,pulocationid,dolocationid,trip_distance,total_amount,payment_type,cbd_congestion_fee
2025-01-01T05:59:00,2025-01-01T06:04:00,501,502,2,11,1,0
2025-01-01T06:00:00,2025-01-01T06:08:00,501,502,,12,2,0
2025-01-02T19:59:00,2025-01-02T20:05:00,502,501,1,13,1,0
2025-01-03T20:00:00,2025-01-03T20:10:00,502,501,4,14,2,0
2025-01-04T23:30:00,2025-01-04T23:40:00,599,501,0,15,1,0
`;

async function captureTaxi({page,open,shot}) {
  await open("home");
  await page.locator("#tryTaxi").press("Enter");
  const dialog=page.locator("#dialog");
  const link=dialog.getByRole("link");
  assert.equal(await link.getAttribute("href"),"https://datavibes.apf.fyi/guide/#nyc-taxi");
  assert.equal(await link.getAttribute("rel"),"noopener noreferrer");
  const connect=(table,csv)=>dialog.getByLabel("raw."+table+" ·").setInputFiles({
    name:table+".csv",mimeType:"text/csv",buffer:Buffer.from(csv)
  });
  const run=()=>dialog.getByRole("button",{name:"Open and run"}).click();
  await connect("trips",trips);
  await run();
  assert.match(await dialog.locator("#error").innerText(),/raw.zones/);
  await connect("zones",zones);
  assert.equal(page.workers().length,0);
  await page.setViewportSize({width:1360,height:1120});
  await dialog.evaluate(el=>el.scrollTop=0);
  await shot("taxi-files");
  await run();
  const board=page.locator("#dashboard"),values=board.locator(".dashNumber");
  await values.first().waitFor();
  assert.deepEqual((await values.allTextContents()).slice(0,2),["3","2"]);
  assert.equal(await board.locator(".dashScopeNote").count(),0);
  await shot("taxi-night");
  await board.getByRole("tab",{name:"Join audit"}).click();
  assert.deepEqual(await values.allTextContents(),["5","7","5","1","1","2"]);
  assert.ok(await board.locator(".dashScopeNote").isVisible());
  await shot("taxi-audit");
  await page.setViewportSize({width:375,height:820});
  await page.click("#notebook");
  assert.ok(await page.locator("#openTabs").evaluate(strip=>{
    const bounds=strip.getBoundingClientRect();
    const active=strip.querySelector('[aria-pressed=true]').getBoundingClientRect();
    return active.left>=bounds.left && active.right<=bounds.right;
  }));
  await page.setViewportSize({width:1360,height:850});
  await page.click("#runAll");
  const cells=page.locator('.nb-cell[data-type="sql"]');
  await cells.last().locator("tbody td").first().waitFor();
  assert.equal(await cells.locator('tbody').count(),5);
  assert.equal(await cells.first().locator("tbody td").first().innerText(),"7");
  assert.deepEqual((await cells.nth(3).locator("tbody td").allTextContents()).slice(0,4),["5","7","5","1"]);
  await cells.first().scrollIntoViewIfNeeded();
  await shot("taxi-notebook");
}
module.exports={captureTaxi};
