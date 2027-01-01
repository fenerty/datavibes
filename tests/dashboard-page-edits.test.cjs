const test=require("node:test");
const assert=require("node:assert/strict");
const {activeFilters,choiceScopes,clonePage,filterTargets,linkedTargets,onPage,remapControls,reorderPage}=require("../src/dashboard-layout.js");
const {remapExport}=require("../src/export-bindings.js");
const {readBoards}=require("../src/dashboard-model.js");
const {rideBoard}=require("../src/dashboard-presets.js");

function fixture(){
  const board=rideBoard({layer:"gold",name:"ride_log",columns:[["miles","INTEGER"]]});
  board.pages=["Overview","Details"];
  board.page=0;
  board.widgets[1].page=board.widgets[5].page=1;
  board.filters[1].targets=[0,1];
  const value={source:board.source,column:"distance_band",value:"Under 15 mi"};
  board.exportSettings={title:"Share",widgets:[0,1,4].map(index=>({index,title:board.widgets[index].title})),
    driver:4,driverTargets:[0,1],groups:["Under 15 mi"],filters:[{...value,targets:[0,1]}]};
  return {board,value};
}

test("a page clone joins the original controls without joining a saved export",()=>{
  const {board,value}=fixture();
  const pageFilter=board.filters[0];
  pageFilter.page=0;
  const before=structuredClone(board.exportSettings);
  clonePage(board);
  assert.deepEqual(board.pages,["Overview","Details","Overview copy"]);
  assert.deepEqual(onPage(board),[6,7,8,9]);
  board.widgets[6].title="New copy";
  assert.equal(board.widgets[0].title,"Total miles");
  assert.deepEqual(activeFilters(board,[value])[0].targets,[0,1,6]);
  assert.deepEqual(filterTargets(board,pageFilter),[0,2,3,4]);
  reorderPage(board,0);
  assert.equal(pageFilter.page,1);
  assert.equal(board.pages[pageFilter.page],"Overview");
  assert.deepEqual(filterTargets(board,pageFilter),[0,2,3,4]);
  assert.deepEqual(filterTargets(board,board.filters[1]),[0,1,6]);
  assert.deepEqual(board.exportSettings,before);
  readBoards({items:[board],active:0});
});

test("a page filter follows compatible widgets and keeps dormant mappings out of choices",()=>{
  const source="gold.orders",other="gold.returns";
  const mapping={source:other,column:"returned_on"};
  const picker={source,column:"sold_on",page:0,mappings:[mapping]};
  const region={source,column:"region",page:0};
  const board={pages:["Sales","Details"],page:1,filters:[picker,region],widgets:[
    {source,kind:"bar",group:"sold_on"},{source,kind:"line",group:"sold_on",page:1},
    {source:other,kind:"bar",group:"returned_on",page:1},{source,kind:"text"},{source:"gold.unrelated"}
  ]};
  const values=[{source,column:"sold_on",value:"2026-01-04"},{source,column:"region",value:"West"}];
  const active=()=>activeFilters(board,values);
  assert.deepEqual(active().map(f=>f.targets),[[0],[],[0]]);
  assert.deepEqual(choiceScopes(board,picker,picker,active()),[[active()[2]]]);
  assert.equal(choiceScopes(board,picker,mapping,active()),null);
  board.widgets[2].page=0;
  board.widgets.push({source,kind:"counter"});
  assert.deepEqual(active().map(f=>f.targets),[[0,5],[2],[0,5]]);
  assert.deepEqual(activeFilters(board,[{...mapping,value:values[0].value}]),active().slice(0,2));
  assert.deepEqual(choiceScopes(board,picker,mapping,active()),[]);
  assert.deepEqual(linkedTargets(board,0),[5]);
  assert.deepEqual(linkedTargets(board,1),[]);
  assert.deepEqual(linkedTargets(board,2),[]);
  assert.deepEqual(remapControls(board,[],values),values);
  board.widgets=[];
  assert.deepEqual(active().map(f=>f.targets),[[],[],[]]);
  assert.equal(choiceScopes(board,picker,picker,[]),null);
  board.widgets.push({source:other,kind:"counter"});
  assert.deepEqual(active().map(f=>f.targets),[[],[0],[]]);
});

test("reordering or deleting across pages never broadens scoped controls or saved restrictions",()=>{
  const {board,value}=fixture();
  let values=[value];
  function replace(positions) {
    const widgets=positions.map(i=>board.widgets[i]);
    values=remapControls(board,widgets,values);
    board.exportSettings=remapExport(board,widgets);
    board.widgets=widgets;
    readBoards({items:[board],active:0});
  }
  replace([4,2,3,0,1,5]);
  assert.deepEqual(activeFilters(board,values)[0].targets,[3,4]);
  assert.deepEqual(board.exportSettings.driverTargets,[3,4]);
  replace([0,1,2,4,5]);
  assert.deepEqual(activeFilters(board,values)[0].targets,[3]);
  assert.deepEqual(board.exportSettings.filters[0].targets,[3]);
  replace([0,1,2,4]);
  assert.deepEqual(values,[]);
  assert.equal(board.filters.length,1);
  assert.equal(board.exportSettings.driver,null);
  assert.deepEqual(board.exportSettings.filters,[]);
});
