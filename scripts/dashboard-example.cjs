// Standalone synthetic exercise. All figures are invented, with one missing
// ride day in Queens. No connection or downloaded source files required.
const trips=[],weather=[];
const districts=["Brooklyn","Manhattan","Queens"];
for(const [i,name] of districts.entries()) for(let day=1;day<=7;day++){
  const date="DATE '2026-03-0"+day+"'";
  const rides=[[128,154,181,172,190,240,210],[184,212,260,203,277,325,280],[88,104,0,115,139,150,125]][i][day-1];
  const rain=[0,4,12,3,0,0,2][day-1]+i;
  if(rides) trips.push("SELECT "+date+" AS pickup_date, '"+name+"' AS borough, "+rides+" AS trips, "+
    (rides*(12+i)+day*11)+".00 AS fare, "+(rides*(day%3+1)+i)+".00 AS tips");
  weather.push("SELECT "+date+" AS observed_on, '"+name+"' AS district, "+rain+" AS rain_mm");
}
const source="gold.trips";
const starter={
  version:4,sample:false,name:"Borough trips",inputs:[],
  views:[{layer:"gold",name:"trips",sql:trips.join("\nUNION ALL ")},
    {layer:"gold",name:"weather",sql:weather.join("\nUNION ALL ")}],
  workspace:{drafts:[{title:"Query",sql:"",original:""}],active:0,panel:"dashboard",selected:source,
    pipeline:null,others:[],chart:null,status:null,
    boards:{active:0,items:[{name:"Borough trips",source,widgets:[],filters:[]}]}}
};
const filename="borough-trips.datavibes.json";
const example=Buffer.from(JSON.stringify(starter,null,2));

async function openExample(page,buffer=example){
  const dialog=page.locator("#dialog");
  const click=name=>dialog.getByRole("button",{name,exact:true}).click();
  await page.click("#project");
  await click("Open project");
  await dialog.locator('input[type="file"]').setInputFiles({name:filename,mimeType:"application/json",buffer});
  await click("Review project");
  await click("Open and run");
  await dialog.waitFor({state:"hidden"});
  await page.locator("#dashboard:not([aria-busy]) #dashEdit").waitFor();
}
module.exports={starter,filename,example,openExample};
