import {node} from "./dom.js";
import {plotArea, category, displayValue} from "./dashboard-chart.js";
import {dashboardSQL, optionsSQL} from "./dashboard-sql.js";
import {describeMetric} from "./dashboard-presets.js";
import {groups,valueTable,exact} from "./share-display.js";

// Preview only the queries the normal dashboard would run. Check even the
// filter menus before offering to add the board. Nothing runs on paste.
export async function previewResults(board,source,queryBatch) {
  const widgets=board.widgets.map(w=>dashboardSQL(source,w));
  const filters=board.filters.map(f=>optionsSQL(source,f.column));
  const queries=[...widgets,...filters];
  const results=await queryBatch(queries);
  for (const [i,sql] of queries.entries()) {
    const result=results.get(sql);
    if (!Array.isArray(result?.rows) || result.error) {
      const label=i<widgets.length?"Widget "+(i+1):"Filter "+(i-widgets.length+1);
      throw Error(label+" couldn’t run locally. Check the fields or revise the design.");
    }
  }
  return widgets.map(sql=>({rows:results.get(sql).rows,more:results.get(sql).more,sql}));
}

function previewCard(widget,result,plots) {
  const rows=result.rows.slice(0,widget.limit);
  const clipped=result.more || result.rows.length>rows.length;
  if (widget.sort==="recent") rows.reverse();
  const card=node("article",null,"dashCard span-"+widget.width+" tone-"+widget.color);
  const head=node("div",null,"dashHeading");
  head.append(node("h3",widget.title));
  card.append(head);
  const details=node("details",null,"agentSQL");
  details.append(node("summary","Data and SQL"),node("pre",result.sql,"readout"));
  details.ontoggle=()=>{
    if (details.open) details.scrollIntoView({block:"nearest"});
  };
  const foot=node("small",describeMetric(widget),"dashFoot");
  if (widget.kind==="counter") {
    const value=rows[0]?.[0]??null;
    const number=node("strong",displayValue(value),"dashNumber");
    number.title=exact(value);
    card.append(number);
    details.append(node("p",exact(value)));
  } else {
    const metric=describeMetric(widget)+" by "+widget.group+" · "+groups({rows,clipped,order:widget.sort});
    foot.textContent=metric;
    foot.setAttribute("aria-live","polite");
    if (rows.length) {
      const plot={...widget,selected:-1,pointAction:()=>"Pin value"};
      const box=plots.chart(plot,rows,(label,index)=>{
        plot.selected=plot.selected===index?-1:index;
        box.querySelectorAll(".plotPoint").forEach((el,i)=>el.setAttribute("aria-pressed",String(i===plot.selected)));
        foot.textContent=plot.selected===-1?metric:category(label)+" · "+exact(rows[index][1]);
      });
      card.append(box);
      details.append(valueTable({title:widget.title,rows}));
    } else card.append(node("p","No matching rows","dashMessage"));
  }
  card.append(foot,details);
  return card;
}

export function previewGrid(board,results,signal) {
  const plots=plotArea();
  signal.addEventListener("abort",()=>plots.clear(),{once:true});
  const grid=node("div",null,"agentGrid");
  board.widgets.forEach((w,i)=>grid.append(previewCard(w,results[i],plots)));
  return grid;
}
