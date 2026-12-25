const {randomInt} = require("node:crypto");
const {writeExercise} = require("./write.cjs");

const manifest = "shipment_id,depot,promised_at";
const messages = "scan_id,revision,received_at,action,shipment_id,scanned_at,status";
const sample = {
  "data/shift.csv": "cutoff_at\n2026-06-10 18:00:00\n",
  "data/shipments.csv": `${manifest}
0042,Oak,2026-06-10 16:00:00
42,Oak,2026-06-10 17:00:00
0043,Oak,2026-06-10 18:00:00
0044,Pier,2026-06-10 17:00:00
0045,Pier,2026-06-10 20:00:00
0046,Pier,2026-06-10 15:00:00
0047,Hill,2026-06-10 14:00:00
`,
  "data/scans.csv": `${messages}
A01,1,2026-06-10 10:01:00,UPSERT,0042,2026-06-10 10:00:00,loaded
A02,2,2026-06-10 17:05:00,UPSERT,0042,2026-06-10 16:00:00,delivered
A02,1,2026-06-10 16:14:00,UPSERT,0042,2026-06-10 16:08:00,delivered
B01,1,2026-06-10 11:12:00,UPSERT,42,2026-06-10 11:00:00,loaded
D02,1,2026-06-10 18:00:00,UPSERT,0044,2026-06-10 17:01:00,delivered
B02,1,2026-06-10 17:04:00,UPSERT,42,2026-06-10 17:00:00,delivered
A02,3,2026-06-10 18:01:00,UPSERT,0042,2026-06-10 16:03:00,delivered
B02,2,2026-06-10 17:30:00,DELETE,,,
D01,1,2026-06-10 13:01:00,UPSERT,0044,2026-06-10 13:00:00,out_for_delivery
E01,1,2026-06-10 16:00:00,UPSERT,0045,2026-06-10 16:00:00,loaded
E01,2,2026-06-10 17:50:00,UPSERT,0045,2026-06-10 18:05:00,loaded
F02,1,2026-06-10 14:00:00,UPSERT,0046,2026-06-10 14:00:00,out_for_delivery
F01,1,2026-06-10 17:40:00,UPSERT,0046,2026-06-10 13:00:00,loaded
F03,1,2026-06-10 18:01:00,UPSERT,0046,2026-06-10 14:15:00,delivered
G01,1,2026-06-10 14:02:00,UPSERT,0047,2026-06-10 14:00:00,delivered
G00,1,2026-06-10 14:03:00,UPSERT,0047,2026-06-10 14:00:00,out_for_delivery
A02,2,2026-06-10 17:05:00,UPSERT,0042,2026-06-10 16:00:00,delivered
`
};

function privateShift(name, peak) {
  const base = randomInt(100000,900000);
  const prefix = "S" + randomInt(100000,900000) + "-";
  const cutoff = Date.parse(peak ? "2027-12-31T23:55Z" : "2028-03-01T00:05Z");
  const time = seconds => new Date(cutoff + seconds * 1000).toISOString().slice(0,19).replace("T"," ");
  const shipments = [manifest];
  const scans = [messages];
  function promise(id, depot, deadline) {
    shipments.push([id,depot,time(deadline)].join(","));
  }
  function scan(id, revision, received, shipment, at, status) {
    scans.push([prefix+id,revision,time(received),"UPSERT",shipment,time(at),status].join(","));
  }
  function withdraw(id, revision, received) {
    scans.push([prefix+id,revision,time(received),"DELETE","","",""].join(","));
  }

  // A scan was assigned to the wrong shipment. The old revision reached
  // dispatch after the correction, while a withdrawal missed the cutoff.
  promise("0"+base,"Quay",-600);
  promise(base,"Quay",0);
  scan("A",10,-90,"0"+base,-601,"delivered");
  scan("A",9,-30,base,-610,"delivered");
  withdraw("A",11,1);

  // Restore a withdrawn scan at the exact cutoff. Tied times on the next
  // shipment use text order, so scan 9 outranks scan 10.
  promise(base+1,"Quay",-1);
  withdraw("B",2,-45);
  scan("B",1,-50,base+1,-120,"loaded");
  scan("B",3,0,base+1,0,"delivered");
  promise(base+2,"Grove",-120);
  scan("9",1,-1,base+2,-60,"out_for_delivery");
  scan("10",1,0,base+2,-60,"delivered");

  // This depot has promises but no effective scans.
  promise(base+3,"Park",-300);
  promise(base+4,"Park",60);
  scan("C",1,-2,base+3,-500,"delivered");
  withdraw("C",2,-1);
  scan("D",1,-10,base+4,1,"loaded");
  scan("E",1,1,base+3,-420,"delivered");
  scans.push(scans[1]);

  if (peak) {
    for (let i=0; i<216; i++) {
      const id = "P" + (base+i);
      const deadline = -randomInt(900,18000);
      promise(id,"Central",i%4===0 ? 3600 : deadline);
      scan("P"+i,1,-300,id,deadline + i%4 - 1,
        i%4===1 || i%4===2 ? "delivered" : "loaded");
    }
  }
  const path = "private/" + name + "-";
  return {
    [path+"shipments.csv"]: shipments.join("\n")+"\n",
    [path+"scans.csv"]: scans.join("\n")+"\n",
    [path+"shift.csv"]: "cutoff_at\n"+time(0)+"\n"
  };
}

function parcelRun(dir) {
  writeExercise(dir,"parcel-run",{...sample,...privateShift("overnight",false),...privateShift("peak",true)});
}

module.exports = {parcelRun};
