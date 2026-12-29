// The grid has six tracks. Ignore the card's starting column so a wider
// choice can flow to the next row, just like the inspector Width control.
const widths=["third","half","full"],names=["One third","Half","Full"];

export function resizeGrip(widget,canvas,resize) {
  const grip=document.createElement("span");
  grip.className="dashResize";
  grip.title="Drag to resize or choose Width in settings";
  grip.setAttribute("aria-hidden","true");
  grip.onclick=e=>e.stopPropagation();
  grip.onpointerdown=e=>{
    if(e.button!==0 || !e.isPrimary) return;
    e.preventDefault();
    const start=e.clientX,initial=widths.indexOf(widget.width);
    const stride=canvas.clientWidth+parseFloat(getComputedStyle(canvas).columnGap);
    const spans=[2,3,6];
    let next=initial;
    grip.setPointerCapture(e.pointerId);
    grip.onpointermove=move=>{
      if(move.pointerId!==e.pointerId) return;
      const size=spans[initial]+6*(move.clientX-start)/stride;
      next=size<2.5?0:size<4.5?1:2;
      grip.dataset.preview=names[next];
    };
    function cancel() {
      delete grip.dataset.preview;
      grip.onpointermove=grip.onpointerup=grip.onlostpointercapture=null;
      window.removeEventListener("keydown",escape);
    }
    function escape(key) {
      if(key.key==="Escape") cancel();
    }
    window.addEventListener("keydown",escape);
    grip.onlostpointercapture=cancel;
    grip.onpointerup=up=>{
      if(up.pointerId!==e.pointerId) return;
      cancel();
      if(next!==initial && grip.isConnected) resize(widths[next]);
    };
  };
  return grip;
}
