const test=require("node:test");
const assert=require("node:assert/strict");
const {randomUUID}=require("node:crypto");
const {withSession}=require("../cli/runner.cjs");
const {workflowSources}=require("../src/workflow-model.js");
const {executeWorkflow}=require("../src/workflow-runner.js");

test("job statements evaluate the full result and keep rows inside the offline worker",{timeout:90000},async()=>{
  await withSession({sources:[],views:[]},async({request})=>{
    const amount="CAST(CASE WHEN i=:at_row THEN 'private_error' ELSE i::VARCHAR END AS INTEGER) AS amount";
    const late="SELECT "+amount+" FROM range(60000) t(i)";
    const wide="SELECT "+Array.from({length:150},(_,i)=>i+" AS c"+i).join(",")+","+amount+" FROM range(3) t(i)";
    const run=async(sql,at,notebook)=>{
      const parameters=[{name:"at_row",type:"number"}];
      const item={name:"Audit",id:randomUUID(),type:notebook?"Notebook":"Query",source:notebook?
        {cells:[{type:"text",source:"Test"},{type:"sql",source:sql}],parameters}:
        {original:"SELECT 1; "+sql,originalParameters:parameters,sql:"SELECT 1"}};
      const data={items:[item],project:{views:[],sources:[]},catalog:[]};
      const [{kind,target,revision}]=await workflowSources(data);
      const tasks=[{id:randomUUID(),name:"Inspect",kind,target,revision}];
      const reports=[];
      const result=await executeWorkflow({...data,workflow:{id:randomUUID(),name:"Test",tasks},
        parameters:[{...parameters[0],value:String(at)}],request,report:r=>reports.push(r)});
      assert.equal(reports.length,1);
      assert.doesNotMatch(JSON.stringify(reports),/private_error|at_row/);
      if(!result.ok) assert.match(reports[0].detail,notebook?/Cell 2 failed/:/Statement 2 failed/);
      return result.ok;
    };
    for(const notebook of [false,true]){
      assert.equal(await run(late,50000,notebook),false);
      assert.equal(await run(wide,1,notebook),false);
      assert.equal(await run(late+" LIMIT 10",50000,notebook),true);
      assert.equal(await run(wide,8,notebook),true);
    }
    const decide=(sql,comparisons=[{operator:">",value:0}])=>request({op:"run",workflow:true,sql,comparisons});
    assert.deepEqual(await decide("SELECT count(*) AS rejected FROM range(1)",
      [{operator:">",value:0},{operator:"==",value:0}]),{depends:[],decisions:[true,false]});
    await assert.rejects(decide(late.replace(":at_row","50000")));
    assert.deepEqual(await decide("SELECT true",[{operator:"!=",value:false}]),{depends:[],decisions:[true]});
    assert.deepEqual(await decide("SELECT false",[{operator:"==",value:false}]),{depends:[],decisions:[true]});
    for(const [query,problem] of [["1 WHERE false","shape"],["1, 2","shape"],["i FROM range(2) t(i)","shape"],
      ["NULL::INTEGER","null"],["'private'","type"],["0.1","type"],["9007199254740993::HUGEINT","range"]])
      assert.deepEqual(await decide("SELECT "+query),{depends:[],decisions:[problem]});
    // A full result here would exceed the editor's two-million-character guard.
    const sql="SELECT repeat('x', 12000) AS payload, i FROM range(25000) t(i)";
    assert.deepEqual(await request({op:"run",workflow:true,sql}),{depends:[]});
    const preview=await request({op:"run",interactive:true,sql:late,parameters:[{name:"at_row",type:"number",value:"50000"}]});
    assert.equal(preview.rows.length,200);
    assert.equal(preview.more,true);
  });
});
