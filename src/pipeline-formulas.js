export const maxFormulas=8;
export const maxFormulaAlias=64;
export const maxFormulaNumber=40;
export const formulaOperators=Object.freeze({multiply:"*",add:"+",subtract:"-",divide:"/"});

function exact(value,keys){
  return value && typeof value==="object" && !Array.isArray(value) &&
    Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key));
}

function text(value,max){
  return typeof value==="string" && value.length<=max && !value.includes("\0");
}

export function formulaError(index,field,message){
  return Object.assign(Error(message),{formulaIndex:index,formulaField:field});
}

// A column choice, output name or number can be incomplete in a saved draft.
// Bind references against the source and validate the values on generation.
export function readFormulas(items){
  if(!Array.isArray(items) || !items.length || items.length>maxFormulas)
    throw Error("Use one to eight calculated columns.");
  return Array.from(items,(item,i)=>{
    if(!exact(item,["as","left","op","right"])) throw Error("Check calculated column "+(i+1)+".");
    const {as,left,op,right}=item;
    if(!text(as,maxFormulaAlias))
      throw formulaError(i,"as","Use up to 64 characters for a calculated column name.");
    if(!text(left,16000)) throw formulaError(i,"left","Choose the first column.");
    if(typeof op!=="string" || !Object.hasOwn(formulaOperators,op))
      throw Error("Choose an operation for calculated column "+(i+1)+".");
    if(exact(right,["number"])){
      if(!text(right.number,maxFormulaNumber))
        throw formulaError(i,"number","Use up to 40 characters for a number.");
      return {as,left,op,right:{number:right.number}};
    }
    if(!exact(right,["column"]) || !text(right.column,16000))
      throw formulaError(i,"right","Choose a second column or enter a number.");
    return {as,left,op,right:{column:right.column}};
  });
}
