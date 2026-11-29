// The sandbox reports geometry only; it has no token or control over the parent.
window.addEventListener("message",event=>{
  if(event.source!==parent || !Array.isArray(event.data?.targets))return;
  const points=[];
  for(const target of event.data.targets.slice(0,32)){
    if(!Array.isArray(target))continue;
    const [key,id]=target;
    if(typeof key!=="string" || typeof id!=="string")continue;
    const r=document.getElementById(id)?.getBoundingClientRect();
    points.push(r ? [key,r.left+Math.min(12,r.width/2),r.top+Math.min(12,r.height/2)] : [key,null,null]);
  }
  parent.postMessage({points},"*");
});
