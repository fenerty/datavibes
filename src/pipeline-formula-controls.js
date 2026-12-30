import {button,field,node,select,textbox} from "./ui.js";
import {maxFormulas,maxFormulaAlias,maxFormulaNumber} from "./pipeline-formulas.js";

const operations=[["multiply","× Multiply"],["divide","÷ Divide"],["add","+ Add"],["subtract","− Subtract"]];

function suggested(step){
  const names=new Set([...step.columns,...(step.formulas || [])].map(c=>c.as.trim().toLowerCase()));
  let i=1;
  while(names.has("calculated_"+i)) i++;
  return {as:"calculated_"+i,left:"",op:"multiply",right:{column:""}};
}

// Select values always carry source names. Only the visible labels follow
// output edits, even when two aliases trade places.
export function formulaControls(box,step,change){
  const formulas=step.formulas || [];
  const refresh=[];
  function focus(i){
    change(true);
    const row=box.querySelectorAll(".formulaRow")[i];
    if(!row) return box.querySelector(".addFormula")?.focus();
    row.scrollIntoView({block:"nearest"});
    const alias=row.querySelector("input");
    alias.focus();
    alias.select();
  }
  for(const [i,f] of formulas.entries()){
    const row=node("fieldset",null,"formulaRow");
    const name=textbox(f.as);
    name.maxLength=maxFormulaAlias;
    name.dataset.operand="as";
    name.oninput=()=>{f.as=name.value;change();};
    const remove=button("Remove",()=>{
      formulas.splice(i,1);
      if(!formulas.length) delete step.formulas;
      focus(Math.min(i,formulas.length-1));
    },"removeFormula");
    remove.setAttribute("aria-label","Remove calculated column "+(i+1));
    row.append(node("legend","Calculated column "+(i+1)),remove,field("New column name",name));
    const summary=node("div",null,"formulaExpression");
    summary.setAttribute("aria-live","polite");
    const opts=[["","Select a column"],...step.columns.map(c=>[c.name,c.name])];
    const left=select(opts,f.left);
    left.dataset.operand="left";
    const op=select(operations,f.op);
    const literal=f.right.number!==undefined;
    const kind=select([["column","Column"],["number","Number"]],literal?"number":"column");
    const pair=node("div",null,"joinPair");
    pair.append(field("Operation",op),field("Right side",kind));
    const right=select(opts,f.right.column);
    right.dataset.operand="right";
    const number=textbox(f.right.number ?? "");
    number.inputMode="decimal";
    number.placeholder="For example, 1.25";
    number.maxLength=maxFormulaNumber;
    number.dataset.operand="number";
    const columnField=field("Second column",right),numberField=field("Number",number);
    row.append(field("First column",left),pair,columnField,numberField,summary);
    function describe(){
      const constant=kind.value==="number";
      columnField.hidden=constant;
      numberField.hidden=!constant;
      left.title=left.selectedOptions[0]?.text || "";
      right.title=right.selectedOptions[0]?.text || "";
      if(!left.value) summary.textContent="Choose the first column.";
      else if(constant && !number.value.trim()) summary.textContent="Enter a number.";
      else if(!constant && !right.value) summary.textContent="Choose a second column.";
      else summary.textContent=left.title+" "+op.selectedOptions[0].text.split(" ")[0]+" "+(constant?number.value:right.title);
    }
    function update(){
      f.left=left.value;
      f.op=op.value;
      f.right=kind.value==="number"?{number:number.value}:{column:right.value};
      describe();
      change();
    }
    left.onchange=right.onchange=op.onchange=kind.onchange=number.oninput=update;
    function labels(){
      for(const [j,c] of step.columns.entries()){
        const title=!c.keep?c.name+" (input only)":c.name===c.as || !c.as.trim()?c.name:c.as+" (from "+c.name+")";
        if(left.options[j+1].text!==title) left.options[j+1].text=right.options[j+1].text=title;
      }
      describe();
    }
    labels();
    refresh.push(labels);
    box.append(row);
  }
  if(formulas.length) box.append(node("p","Numeric text allows six decimal places. Missing, invalid or out-of-range results and division by zero give NULL.","explain"));
  if(formulas.length===maxFormulas) box.append(node("p","Limit of "+maxFormulas+" calculated columns.","explain"));
  else box.append(button("+ Add calculated column",()=>{
    formulas.push(suggested(step));
    step.formulas=formulas;
    focus(formulas.length-1);
  },"stepLink addFormula"));
  return ()=>refresh.forEach(fn=>fn());
}

export function formulaErrors(box,error){
  box.querySelectorAll(".formulaRow").forEach((row,i)=>{
    row.querySelector(".warning")?.remove();
    const prior=row.querySelector("[aria-invalid]");
    prior?.removeAttribute("aria-invalid");
    prior?.removeAttribute("aria-describedby");
    if(error?.formulaIndex!==i) return;
    const target=row.querySelector('[data-operand="'+error.formulaField+'"]') || row.querySelector("input");
    const message=node("div",error.message,"warning");
    message.id="formula-error-"+i;
    row.append(message);
    target.setAttribute("aria-invalid","true");
    target.setAttribute("aria-describedby",message.id);
  });
}
