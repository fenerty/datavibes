// Small invented totals per timestamp, with two readings on leap day.
const {starter}=require("./dashboard-example.cjs");
const project=structuredClone(starter);
const source="gold.trips";
project.name="Calendar trips";
project.views=[{layer:"gold",name:"trips",sql:[
  "SELECT CAST(stamp AS TIMESTAMP) AS pickup, borough, trips FROM (VALUES",
  "('2023-12-30 12:00:00','Brooklyn',35),",
  "('2023-12-31 23:59:59','Brooklyn',45),",
  "('2024-01-01 00:00:00','Brooklyn',60),",
  "('2024-02-01 08:00:00','Brooklyn',18),",
  "('2024-02-10 18:00:00','Brooklyn',32),",
  "('2024-02-19 09:00:00','Brooklyn',27),",
  "('2024-02-29 00:00:00','Brooklyn',11),",
  "('2024-02-29 23:59:59.999999','Brooklyn',12),",
  "('2024-03-01 00:00:00','Brooklyn',40),",
  "('2024-03-01 09:00:00','Queens',77),",
  "(NULL,'Queens',3)) AS t(stamp,borough,trips)"
].join("\n")}];
const metric={source,measure:"trips",op:"sum",sort:"label",limit:100,width:"half",color:"blue"};
project.workspace.boards.items=[{name:"Calendar trips",source,filters:[{source,column:"borough"}],widgets:[
  {...metric,kind:"counter",title:"Selected trips",group:null,width:"third"},
  {...metric,kind:"bar",title:"Trips by pickup",group:"pickup",width:"full"}
]}];
const calendar=Buffer.from(JSON.stringify(project,null,2));
module.exports={calendar};
