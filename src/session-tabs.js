// These ordinals refer only to the project saved in the same local checkpoint.
// The active notebook comes first, followed by the organizer's inactive books.
const types=["Query","Notebook","Dashboard"];
const directions=["forward","backward","none"];
const maxScroll=1000000;
const bounded=(n,max)=>Number.isInteger(n) && n>=0 && n<=max;
const clamp=(n,max)=>Number.isFinite(n)?Math.min(max,Math.max(0,Math.round(n))):0;
const tuple=(value,size)=>Array.isArray(value) && value.length===size;
const list=(value,max)=>Array.isArray(value) && value.length<=max;

function capturePositions(items,positions,field) {
  const saved=[];
  items.forEach((item,i)=>{
    const position=positions.get(item);
    if (!position) return;
    const [start,end,direction]=position.selection;
    const last=clamp(end,item[field].length);
    saved.push([i,clamp(start,last),last,directions.includes(direction)?direction:"none",
      clamp(position.left,maxScroll),clamp(position.top,maxScroll)]);
  });
  return saved;
}

export function captureSession(documents,opened,positions,{offsets,selections}) {
  const tabs=[], notebooks=[];
  for (const {type,item} of opened) {
    if (!types.includes(type)) continue;
    const index=documents[type].indexOf(item);
    if (index>=0) tabs.push([type,index]);
  }
  documents.Notebook.forEach((book,i)=>{
    const cells=capturePositions(book.cells,selections,"source");
    if (cells.length || offsets.has(book)) notebooks.push([i,clamp(offsets.get(book),maxScroll),cells]);
  });
  return {tabs,queries:capturePositions(documents.Query,positions,"sql"),notebooks};
}

function readPositions(saved,items,field) {
  if (!list(saved,items.length)) return null;
  const positions=[], seen=new Set();
  for (const entry of saved) {
    if (!tuple(entry,6)) return null;
    const [i,start,end,direction,left,top]=entry;
    if (!bounded(i,items.length-1) || seen.has(i) ||
        !bounded(end,items[i][field].length) || !bounded(start,end) || !directions.includes(direction) ||
        !bounded(left,maxScroll) || !bounded(top,maxScroll)) return null;
    seen.add(i);
    positions.push({item:items[i],position:{selection:[start,end,direction],left,top}});
  }
  return positions;
}

// The document lists have already passed the project's size limits. Check all
// references and ranges before changing any tabs or live editor positions.
export function readSession(saved,documents) {
  if (!list(saved?.tabs,types.reduce((n,type)=>n+documents[type].length,0)) ||
      !list(saved.notebooks,documents.Notebook.length)) return null;
  const queries=readPositions(saved.queries,documents.Query,"sql");
  if (!queries) return null;
  const opened=[], notebooks=[], seen=new Set(), books=new Set();
  for (const tab of saved.tabs) {
    if (!tuple(tab,2)) return null;
    const [type,i]=tab;
    if (!types.includes(type) || !bounded(i,documents[type].length-1)) return null;
    const item=documents[type][i];
    if (seen.has(item)) return null;
    seen.add(item);
    opened.push({type,item});
  }
  for (const entry of saved.notebooks) {
    if (!tuple(entry,3)) return null;
    const [i,top,positions]=entry;
    if (!bounded(i,documents.Notebook.length-1) || books.has(i) || !bounded(top,maxScroll)) return null;
    books.add(i);
    const book=documents.Notebook[i], cells=readPositions(positions,book.cells,"source");
    if (!cells) return null;
    notebooks.push({book,top,cells});
  }
  return {opened,queries,notebooks};
}

export function applyPosition(input,{selection,left,top}) {
  input.setSelectionRange(...selection);
  input.scrollLeft=left;
  input.scrollTop=top;
  input.onscroll?.();
}
