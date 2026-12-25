import { button, field, node, select } from "./dom.js";
import { numeric } from "./dashboard-sql.js";
import { quote, relation, schema } from "./transforms.js";

const limit = 8;
function supported(type) {
  return numeric(type) || /^(VARCHAR|BOOLEAN|UUID|DATE|TIME(STAMP)?( WITH TIME ZONE|_NS|_S|_MS)?)$/.test(type);
}

// Group native values once for both the complete statistics and the small
// display. Cast after sorting to preserve decimal precision and text IDs.
export async function runProfile(table, column, request) {
  const type = schema(table).get(column);
  if (!supported(type)) throw Error("Choose a supported column from this table.");
  const sql = `WITH frequencies AS MATERIALIZED (
  SELECT src.${quote(column)} AS val, count(*) AS n
  FROM ${relation(table)} AS src
  GROUP BY 1
), profile_rows AS (
  SELECT coalesce(sum(n), 0) AS total,
         coalesce(sum(n) FILTER (WHERE val IS NULL), 0) AS missing,
         count(val) AS distinct_values, min(val) AS low, max(val) AS high,
         NULL AS val, NULL AS n
  FROM frequencies
  UNION ALL
  (SELECT NULL, NULL, NULL, NULL, NULL, val, n
   FROM frequencies WHERE val IS NOT NULL
   ORDER BY n DESC, val LIMIT ${limit})
)
SELECT total, missing, distinct_values, low::VARCHAR AS minimum,
       high::VARCHAR AS maximum, val::VARCHAR AS label, n
FROM profile_rows
ORDER BY total DESC NULLS LAST, n DESC, val`;
  const {rows} = await request({op:"run",sql});
  const [[total,missing,distinct,minimum,maximum],...groups] = rows;
  const values = groups.map(row=>({label:row[5],count:row[6]}));
  if (![total,missing,distinct,...values.map(v=>v.count)].every(n=>Number.isSafeInteger(n) && n>=0))
    throw Error("Too many rows to count exactly. Choose a smaller table.");
  return {total,missing,distinct,minimum,maximum,values};
}

function percent(count,total) {
  const n = 100*count/total;
  if (count && n<0.1) return "<0.1%";
  if (count<total && n>99.9) return ">99.9%";
  return Number(n.toFixed(1))+"%";
}

function display(value) {
  if (value===null) return "—";
  return value.trim()===value && value ? value : JSON.stringify(value);
}

function results(target,{total,missing,distinct,minimum,maximum,values}) {
  const stats = node("dl",null,"profileStats");
  function metric(name,value) {
    const group = node("div");
    group.append(node("dt",name),node("dd",value));
    stats.append(group);
  }
  metric("Rows",total.toLocaleString());
  metric("Nulls",missing.toLocaleString()+(total?" ("+percent(missing,total)+")":""));
  metric("Distinct",distinct.toLocaleString());
  metric("Minimum",display(minimum));
  metric("Maximum",display(maximum));
  target.append(stats);
  if (!values.length) {
    target.append(node("p",total?"All values are null.":"This table has no rows.","catalogHint"));
    return;
  }
  const summary = node("div",null,"catalogRow");
  summary.append(node("h3","Most frequent values"),
    node("p",values.length+" of "+distinct.toLocaleString()+" distinct · Share of all rows","catalogHint"));
  const list = node("div",null,"profileDistribution");
  for (const {label,count} of values) {
    const row = node("div");
    const bar = node("span");
    bar.setAttribute("aria-hidden","true");
    const fill = node("i");
    fill.style.width = 100*count/total+"%";
    bar.append(fill);
    row.append(node("code",display(label)),bar,node("span",count.toLocaleString()),node("span",percent(count,total)));
    list.append(row);
  }
  target.append(summary,list);
}

export function renderProfile({inspect,t,column,selectColumn,profile,stop,showPanel,addRule}) {
  const types = new Map(t.columns);
  const picker = select(t.columns.map(([name])=>[name,name]),types.has(column)?column:t.columns[0][0]);
  picker.id = "catalogProfile";
  const toolbar = node("div",null,"catalogRow profileToolbar");
  const controls = node("div",null,"catalogControls");
  const type = node("code");
  const run = button("Run profile",runSelected,"primary");
  run.setAttribute("aria-label","Run profile");
  run.id = "runCatalogProfile";
  const actions = node("div",null,"catalogControls");
  actions.append(button("Trace lineage",()=>showPanel("lineage",picker.value)),
    button("Add expectation",()=>addRule(picker.value)),run);
  controls.append(field("Column",picker),type);
  toolbar.append(controls,actions);
  const message = node("p",null,"catalogHint");
  message.setAttribute("role","status");
  const output = node("div");
  inspect.append(toolbar,message,output);

  function reset() {
    output.replaceChildren();
    type.textContent = types.get(picker.value);
    run.hidden = !supported(type.textContent);
    message.className = "catalogHint";
    message.textContent = run.hidden ?
      "Choose a text, numeric, boolean, UUID, date or time column to run a profile." :
      "Run a profile to measure nulls, distinct values and the range across all rows.";
  }
  picker.onchange = ()=>{
    selectColumn(picker.value);
    reset();
  };
  reset();

  async function runSelected() {
    selectColumn(picker.value);
    const halt = button("Stop",stop,"stop");
    halt.dataset.stop = "";
    message.className = "catalogHint";
    message.textContent = "Profiling all rows…";
    output.replaceChildren();
    picker.disabled = run.hidden = true;
    try {
      const pending = profile(picker.value);
      actions.append(halt);
      halt.focus();
      const data = await pending;
      if (!output.isConnected) return;
      results(output,data);
      message.textContent = "All rows · Distinct values and range exclude nulls."+
        (type.textContent==="VARCHAR"?" Text sorts lexically, so 10 comes before 2.":"");
    } catch (error) {
      message.className = "warning";
      message.textContent = error.message;
    } finally {
      const focused = document.activeElement===halt;
      halt.remove();
      picker.disabled = run.hidden = false;
      if (focused) run.focus();
    }
  }
}
