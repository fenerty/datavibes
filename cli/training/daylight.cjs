const {randomInt} = require("node:crypto");
const {writeExercise} = require("./write.cjs");

const schedule = "meter_id,usage_day,step_minutes\n";
const readings = "meter_id,read_at,total_wh\n";

const sampleSchedule = schedule + `001,2026-06-30,60
1,2026-06-30,30
002,2026-06-30,60
`;

const sampleReadings = readings + `001,2026-06-30 00:00:00,12000
001,2026-06-30 01:00:00,12250
1,2026-07-01 00:00:00,8800
001,2026-06-30 01:40:00,12300
001,2026-06-30 04:00:00,0
001,2026-06-30 03:00:00,12600
001,2026-06-30 05:00:00,100
001,2026-06-30 06:00:00,100
001,2026-06-30 07:00:00,450
1,2026-06-30 22:30:00,8800
1,2026-06-30 23:00:00,8800
1,2026-06-30 23:30:00,8800
001,2026-06-30 23:00:00,4700
001,2026-07-01 00:00:00,5000
001,2026-06-30 04:00:00,0
1,2026-06-30 23:00:00,8800
`;

// A missing midnight snapshot straddles a change in cadence. The second
// meter has two requested days separated by a day outside the schedule.
function midnight() {
  const id = randomInt(10000, 99999);
  const initial = randomInt(3000000000, 4000000000);
  const rise = randomInt(100, 500);
  return {
    "private/midnight-schedule.csv": schedule + `0${id},2028-03-01,30
${id},2028-02-28,60
${id},2028-03-01,60
0${id},2028-02-29,60
`,
    "private/midnight-readings.csv": readings + `0${id},2028-03-01 00:30:00,10
0${id},2028-02-29 23:00:00,${initial+rise}
0${id},2028-02-29 22:00:00,${initial}
0${id},2028-03-01 01:00:00,5
0${id},2028-03-01 01:30:00,5
0${id},2028-03-01 02:00:00,${5+rise}
0${id},2028-03-01 01:30:00,5
${id},2028-02-29 11:00:00,450
`
  };
}

function longRun() {
  const id = "M" + randomInt(10000, 99999);
  const requested = [], snapshots = [];
  let total = randomInt(5000, 50000);
  // Four complete days followed by a missing observation and a reset
  // beyond the 200-row preview. Finish with a duplicate closing reading.
  for (let i = 0; i <= 240; i++) {
    const time = new Date(Date.UTC(2027,11,29,0,i*30)).toISOString().slice(0,19).replace("T"," ");
    if (i < 240 && i % 48 === 0) requested.push([id,time.slice(0,10),30].join(","));
    total = i === 218 ? 0 : total + randomInt(1, 500);
    if (i !== 204) snapshots.push([id,time,total].join(","));
  }
  snapshots.push(snapshots.at(-1));
  return {
    "private/long-schedule.csv": schedule + requested.join("\n") + "\n",
    "private/long-readings.csv": readings + snapshots.join("\n") + "\n"
  };
}

function daylight(dir) {
  writeExercise(dir,"daylight",{
    "data/schedule.csv":sampleSchedule,
    "data/readings.csv":sampleReadings,
    ...midnight(),
    ...longRun()
  });
}

module.exports = {daylight};
