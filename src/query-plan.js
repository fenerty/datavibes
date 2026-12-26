/* A measured DuckDB plan belongs to one explicit rerun. Read only the
   physical operators returned by the worker. Even an expression or alias
   that resembles HTML must be shown as text, just like the result grid. */
export function createQueryPlan() {
  "use strict";
  const $ = id => document.getElementById(id);
  const guide = $("planGuide"), body = $("planBody"), status = $("planStatus");
  const tree = $("planTree"), detail = $("planDetail"), summary = $("planSummary");
  const make = (tag, text, cls) => {
    const el = document.createElement(tag);
    if (text!=null) el.textContent = text;
    if (cls) el.className = cls;
    return el;
  };
  const rows = n => Number.isFinite(n) ? n.toLocaleString("en-US")+(n===1 ? " row" : " rows") : "Unreported";
  const time = ms => !Number.isFinite(ms) ? "Unreported" : ms>0 && ms<0.01 ? "<0.01 ms" :
    ms.toLocaleString("en-US",{maximumFractionDigits:2})+" ms";

  // DuckDB's physical names vary by strategy. A short explanation helps
  // readers compare operators while the detail pane retains the exact name.
  function describe(name, type) {
    if (name==="CTE") return ["project","Save a named result","DuckDB keeps the result of a common table expression (CTE) so other steps can reuse it. Look for its name below."];
    if (name==="CTE_SCAN") return ["scan","Reuse a named result","Read rows saved by a common table expression (CTE). The table index links this step to the saved result."];
    if (name==="READ_PARQUET") return ["scan","Read Parquet","Read the columns DuckDB needs from the selected Parquet files."];
    if (name==="DUMMY_SCAN") return ["scan","Create one row","Supply a starting row for expressions that need no table."];
    if (type==="TABLE_SCAN" || name.includes("SCAN")) return ["scan","Scan rows","Read rows from a table, function, or intermediate result."];
    if (name.includes("JOIN")) return ["join","Join rows","Match rows from the branches below using the join type and conditions."];
    if (name==="CROSS_PRODUCT") return ["join","Pair rows","Combine each row on one side with every row on the other."];
    if (name.includes("GROUP_BY")) return ["aggregate","Group rows","Collect matching keys into groups and compute any aggregates for each group."];
    if (name.includes("AGGREGATE")) return ["aggregate","Aggregate rows","Calculate a summary across the input rows."];
    if (name==="FILTER") return ["filter","Filter rows","Keep rows that meet the condition."];
    if (name==="PROJECTION") return ["project","Select columns","Choose columns or calculate expressions for each row."];
    if (name==="ORDER_BY") return ["sort","Sort rows","Put rows in the requested order."];
    if (name==="TOP_N") return ["sort","Keep top rows","Find the first rows in the requested order."];
    if (name.includes("LIMIT")) return ["filter","Limit rows","Cap the number of rows passed to the next step."];
    if (name==="WINDOW") return ["aggregate","Window calculation","Compute a value across related rows while retaining individual records."];
    if (name==="UNION") return ["join","Combine rows","Append the rows from both branches."];
    const title = name.toLowerCase().replaceAll("_"," ");
    return ["project",title[0].toUpperCase()+title.slice(1),"DuckDB reports this physical step for the selected query."];
  }

  function clear() {
    tree.replaceChildren();
    detail.replaceChildren();
    summary.replaceChildren();
    body.hidden = true;
    status.hidden = false;
    status.className = "";
    status.textContent = "";
  }
  function progress(text) {
    status.textContent = text+" Close to stop this rerun.";
  }
  function error(text) {
    clear();
    status.className = "warning";
    status.textContent = "Couldn’t measure this plan. "+text;
  }
  function open() {
    clear();
    progress("Rerunning this statement with a 201-row output limit…");
    guide.showModal();
    guide.scrollTop = 0;
  }

  function render(receipt) {
    clear();
    const root = receipt.plan;
    if (!root?.name) return error("DuckDB returned no steps.");
    const steps = [];
    let selected, longest, levels = 1;

    function select(step) {
      selected?.button.setAttribute("aria-pressed","false");
      selected = step;
      const {button,node,title,explanation,name} = step;
      button.setAttribute("aria-pressed","true");
      detail.replaceChildren(make("h3",title),make("code",name),make("p",explanation));
      const info = make("dl");
      function pair(label, value) {
        info.append(make("dt",label),make("dd",value));
      }
      pair("Rows out",rows(node.intermediate_rows));
      pair("Operator time",time(node.timing*1000));
      if (node.rows_scanned>0) pair("Rows scanned",rows(node.rows_scanned));
      // DuckDB reports columns, expressions, filter conditions, and file
      // counts only on relevant operators. Keep estimates separate from
      // actual output and avoid inferring a table name from scan order.
      for (const [key,value] of Object.entries(node.extra_info || {})) {
        const text = Array.isArray(value) ? value.join("\n") :
          typeof value==="object" ? JSON.stringify(value) : String(value);
        if (text && text.trim()) pair(key,text);
      }
      detail.append(info);
      detail.scrollTop = 0;
    }

    // Nest inputs under their consumer. The tree preserves both sides of
    // joins and keeps repeated scans distinct, even with identical names.
    function branch(node, parent, depth) {
      levels = Math.max(levels, depth);
      const name = node.name.trim();
      const [kind,title,explanation] = describe(name,node.type);
      const item = make("li"), button = make("button",null,"planNode");
      const step = {button,node,title,name,explanation};
      steps.push(step);
      if (node.timing>(longest?.node.timing || 0)) longest = step;
      button.type = "button";
      button.dataset.operator = name;
      button.dataset.kind = kind;
      button.setAttribute("aria-controls","planDetail");
      button.setAttribute("aria-pressed","false");
      button.append(make("strong",title),make("span",rows(node.intermediate_rows)),
        make("span",time(node.timing*1000),"planTime"));
      button.onclick = ()=>select(step);
      item.append(button);
      parent.append(item);
      if (node.children?.length) {
        const inputs = make("ol");
        item.append(inputs);
        for (const child of node.children) branch(child,inputs,depth+1);
      }
    }
    branch(root,tree,0);
    tree.style.setProperty("--levels",levels);
    // Compare individual operator time with the largest measurement.
    // Adding times to infer elapsed duration would omit profiling overhead.
    if (longest) {
      for (const {button,node} of steps) {
        const ratio = node.timing / longest.node.timing;
        if (ratio>0) button.style.setProperty("--duration",(ratio*100)+"%");
      }
    }
    summary.append(make("strong","Measured rerun · Output limited to 201 rows")," · "+time(receipt.ms)+" elapsed · "+
      steps.length+(steps.length===1 ? " step" : " steps"));
    if (longest) {
      const jump = make("button","Longest step ↓");
      jump.type = "button";
      jump.title = "Select the operator with the largest measured time";
      jump.onclick = ()=>{
        select(longest);
        longest.button.focus({preventScroll:true});
        longest.button.scrollIntoView({block:"nearest"});
      };
      summary.append(jump);
    }
    status.hidden = true;
    body.hidden = false;
    // Skip the editor's outer limit for the initial explanation while
    // leaving it selectable at the top of the tree.
    select(steps.find(step=>!step.name.includes("LIMIT") && step.name!=="CTE") || steps[0]);
    tree.scrollTop = 0;
  }
  return {open,clear,progress,error,render};
}
