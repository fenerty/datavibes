const assert=require("node:assert/strict");
const {openExample}=require("./dashboard-example.cjs");
const query="SELECT borough, SUM(trips) AS rides\nFROM gold.trips\nWHERE fare >= :minimum_fare\nGROUP BY borough\nORDER BY borough";

async function captureThreshold({page,open,shot}){
  await page.setViewportSize({width:1360,height:960});
  await open("home");
  await openExample(page);
  const dialog=page.locator("#dialog"),panel=page.locator("#dashInspector"),board=page.locator("#dashboard");
  const ready=()=>page.locator("#dashboard:not([aria-busy]) #dashEdit").waitFor();
  const click=(root,name)=>root.getByRole("button",{name,exact:true}).click();
  const command=name=>click(dialog,name);
  const total=()=>board.locator(".dashNumber").getAttribute("title");
  const name="Value for minimum_fare";
  await click(board,"Edit");
  await click(board,"Data");
  await board.getByLabel("Dataset name").fill("busy_days");
  const sql=board.getByLabel("Dataset SQL");
  await sql.fill(query.replace(":minimum_fare",""));
  await sql.evaluate(editor=>{
    const position=editor.value.indexOf("\nGROUP BY");
    editor.setSelectionRange(position,position);
  });
  await click(board,"+ Parameter");
  await dialog.getByLabel("Name",{exact:true}).fill("minimum_fare");
  await dialog.getByRole("combobox",{name:"Type",exact:true}).selectOption("number");
  await command("Add parameter");
  assert.equal(await sql.inputValue(),query);
  await board.getByLabel(name).fill("many");
  await click(board,"Run preview");
  await board.getByText(/Enter a number/).waitFor();
  await board.getByLabel(name).fill("2000");
  await click(board,"Run preview");
  await board.locator(".dvResult table").waitFor();
  assert.deepEqual(await board.locator(".dvResult tr td:nth-child(2)").allTextContents(),["993","1741","289"]);
  await shot("dataset-default");
  await board.getByLabel(name).fill("2100");
  assert.ok(await board.getByRole("button",{name:"Create dataset"}).isDisabled());
  await board.getByLabel(name).fill("2000");
  await click(board,"Run preview");
  await click(board,"Create dataset");
  await ready();
  for(const [kind,title] of [["counter","Trips on qualifying days"],["bar","Trips by borough"]]){
    await click(board,"Add visualization");
    await dialog.getByLabel("Dataset").selectOption("dataset.busy_days");
    await dialog.getByLabel("Visualization").selectOption(kind);
    await command("Add visualization");
    await ready();
    for(const [key,value] of [["Calculation","sum"],["Field","rides"],...(kind==="bar"?[["Group by","borough"]]:[])]){
      await panel.getByRole("combobox",{name:key,exact:true}).selectOption(value);
      await ready();
    }
    await panel.getByLabel("Widget title").fill(title);
  }
  await click(board,"Done");
  await ready();
  assert.equal(await total(),"3023");
  await click(board,"Parameters for busy_days");
  await dialog.getByLabel(name).fill("3000");
  await shot("dataset-parameter");
  await command("Apply");
  await ready();
  assert.equal(await total(),"1142");
  assert.ok(await page.locator("#dashExport").isDisabled());
}
module.exports={captureThreshold};
