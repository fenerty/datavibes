const assert=require("node:assert/strict");

async function capturePipeline({page,shot,open}) {
  const dialog=page.locator("#dialog");
  const command=name=>dialog.getByRole("button",{name,exact:true}).click();
  await open();
  await page.click("#pipeline");
  await page.locator("#next:enabled").waitFor();
  assert.equal(await page.locator("#results tbody tr").count(),6);
  await shot("pipeline-source");
  await page.click("#designPipeline");
  await command("Use cycling example");
  await shot("pipeline-fields",dialog);
  await command("Review request");
  const packet=await page.inputValue("#agentRequest");
  assert.doesNotMatch(packet,/ride_id|rides_[ab]|dv_input|Thu|bronze\.|SELECT |91 miles/);
  await shot("pipeline-request",dialog);
  await command("Use sample reply");
  await command("Preview pipeline");
  await dialog.locator(".agentGrid .plotPoint").first().waitFor();
  assert.match(await dialog.innerText(),/6 rows.*5 accepted.*1 repeat/s);
  assert.deepEqual(await dialog.locator(".dashNumber").allTextContents(),["91","5"]);
  // Include the complete chart and both actions in the review capture.
  await page.setViewportSize({width:1360,height:1120});
  await shot("pipeline-preview",dialog);
  await command("Add pipeline and dashboard");
  await page.setViewportSize({width:1360,height:850});
  await page.locator("#dashGrid .plotPoint").first().waitFor();
  await page.locator("#dashFilters select").selectOption({label:"Thu"});
  await page.locator("#dashboard:not([aria-busy]) .dashNumber").filter({hasText:/^13$/}).waitFor();
  assert.deepEqual(await page.locator("#dashGrid .dashNumber").allTextContents(),["13","1"]);
  await shot("pipeline-board");
  await page.getByRole("button",{name:"Reset filters",exact:true}).click();
  await page.locator("#dashboard:not([aria-busy]) .dashNumber").filter({hasText:/^91$/}).waitFor();
  await page.click("#pipeline");
  await page.locator("#next:enabled").waitFor();
  assert.equal(await page.locator("#results tbody tr").count(),5);
  assert.match(await page.inputValue("#sql"),/dv_status = 'accepted'/);
  await shot("pipeline-gold");
}

module.exports={capturePipeline};
