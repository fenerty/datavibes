const assert=require("node:assert/strict");

const receipts="{\"receipt_id\":\"001\",\"total\":18.50,\"store\":{\"name\":\"Market\"}}\n{\"receipt_id\":\"002\",\"total\":7.25}\n{\"receipt_id\":\"003\",\"total\":-2.00,\"store\":{\"name\":\"Market\"}}\n";
const samples={"receipts-error.jsonl":receipts.trimEnd().slice(0,-1)+"\n","receipts.ndjson":receipts};
const file=name=>({name,mimeType:"application/x-ndjson",buffer:Buffer.from(samples[name])});

// A single missing brace on line 3 must never silently drop the return.
async function captureJsonl({page,open,shot}){
  await open("home");
  await page.click("#import");
  const dialog=page.locator("#dialog"),preview=dialog.locator(".import-preview");
  const button=name=>dialog.getByRole("button",{name,exact:true});
  const files=dialog.getByLabel("Choose files",{exact:true});
  await files.setInputFiles(file("receipts-error.jsonl"));
  const alias=dialog.getByLabel(/receipts-error\.jsonl →/);
  await alias.fill("receipts");
  await preview.locator(".warning").waitFor();
  assert.match(await preview.innerText(),/receipts-error\.jsonl.*line 3/i);
  assert.ok(await button("Import tables").isDisabled());
  assert.ok(await button("CSV options").isHidden());
  await shot("jsonl-repair");
  await dialog.getByLabel("Replace file").setInputFiles(file("receipts.ndjson"));
  const cells=preview.locator("tbody td");
  await cells.first().waitFor();
  assert.equal(await dialog.getByLabel(/receipts\.ndjson →/).inputValue(),"receipts");
  const expected=["001","18.50",'{"name":"Market"}',"002","7.25","NULL","003","-2.00",'{"name":"Market"}'];
  assert.deepEqual(await cells.allTextContents(),expected);
  await button("Schema").press("Enter");
  assert.deepEqual(await cells.allTextContents(),["receipt_id","VARCHAR","total","VARCHAR","store","VARCHAR"]);
  await button("Sample data").click();
  await shot("jsonl-preview");
  await button("Import tables").click();
  await dialog.waitFor({state:"hidden"});
  await page.locator("#next:enabled").waitFor();
  assert.deepEqual(await page.locator("#results tbody td").allTextContents(),expected);
}
module.exports={captureJsonl,samples};
