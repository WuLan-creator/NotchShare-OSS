// Shared by the standalone island renderer and the React settings preview.
// Both derive the current server from the wall clock. No SSH call is made by
// the carousel and opening Settings cannot restart or desynchronise it.
export const PERIOD = 3000;
export const THRESHOLD = 100;
const labels={
  'zh-CN':{ram:'内存',disk:'硬盘',missing:'暂无读数',none:'未连接 SSH 服务器'},
  'zh-TW':{ram:'記憶體',disk:'硬碟',missing:'尚無讀數',none:'未連接 SSH 伺服器'},
  'en-US':{ram:'RAM',disk:'Disk',missing:'No reading',none:'No SSH server connected'},
  'ja-JP':{ram:'メモリ',disk:'ディスク',missing:'データなし',none:'SSH サーバー未接続'}
};

export function model({delay,servers,locale},now=Date.now()){
  const l=labels[locale]??labels['zh-CN'];
  const count=Array.isArray(servers)?servers.length:0;
  const index=count?Math.floor(now/PERIOD)%count:0;
  const row=servers?.[index], current=row?.online===false||row?.stale?null:row;
  const name=typeof row?.name==='string'?row.name.replace(/[\p{Cc}\p{Cf}]/gu,'').trim().slice(0,80):'';
  const millis=Number.isFinite(delay)&&delay>=0?Math.round(delay):null;
  const readings=['cpu','ram','disk'].map((id,i)=>{
    const n=current?.[id],percent=Number.isFinite(n)&&n>=0&&n<=100?Math.round(n):null;
    const label=['CPU',l.ram,l.disk][i];
    return {id,label,percent,value:percent===null?'—':percent+'%'};
  });
  const tag=count?(name||'#'+(index+1)):'SSH';
  const summary=!count?l.none:tag+' · '+readings.map(r=>r.label+' '+(r.percent===null?l.missing:r.value)).join(' · ');
  return {
    name:tag,count,index,summary,readings,
    quality:millis===null?'unknown':millis<THRESHOLD?'good':'slow',
    latency:millis===null?l.missing:millis+' ms'
  };
}

export function subscribeRotation(listener){
  let timer;
  function schedule(){
    if(!document.hidden)timer=setTimeout(update,PERIOD-Date.now()%PERIOD);
  }
  function update(){
    clearTimeout(timer);
    if(document.hidden)return;
    listener();
    schedule();
  }
  document.addEventListener('visibilitychange',update);
  schedule();
  return ()=>{
    document.removeEventListener('visibilitychange',update);
    clearTimeout(timer);
  };
}

function element(parent,tag,cls){
  const el=document.createElement(tag);
  el.className=cls;
  parent.append(el);
  return el;
}
function circle(svg,cls){
  const el=document.createElementNS('http://www.w3.org/2000/svg','circle');
  for(const [name,v] of Object.entries({cx:30,cy:30,r:26,pathLength:100,class:cls}))el.setAttribute(name,String(v));
  svg.append(el);
  return el;
}

// Construct one set of rings. Subsequent updates change the text and arcs
// in place, so server names can never inject markup and DOM focus is stable.
export function mountCapsule(parent){
  const shell=element(parent,'span','ns-capsule');
  shell.setAttribute('aria-hidden','true');
  const title=element(shell,'span','ns-capsule-name');
  const rings=['cpu','ram','disk'].map(id=>{
    const slot=element(shell,'span','ns-ring ns-ring-'+id);
    const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
    svg.classList.add('no-filter');
    svg.setAttribute('viewBox','0 0 60 60');
    slot.append(svg);
    circle(svg,'ns-track');
    const arc=circle(svg,'ns-progress');
    const label=element(slot,'span','ns-ring-label');
    const number=element(slot,'span','ns-ring-value');
    return {arc,label,number};
  });
  const footer=element(shell,'span','ns-capsule-count');
  let previous;
  return {
    render(m){
      if(previous&&previous.summary===m.summary&&previous.count===m.count&&previous.index===m.index)return;
      previous=m;
      title.textContent=m.name;
      shell.title=m.summary;
      footer.textContent=m.count>1?(m.index+1)+' / '+m.count:'';
      m.readings.forEach(({label,value,percent},i)=>{
        const ring=rings[i];
        ring.label.textContent=label;
        ring.number.textContent=value;
        ring.arc.setAttribute('stroke-dasharray',(percent??0)+' 100');
        ring.arc.setAttribute('visibility',percent?'visible':'hidden');
      });
    },
    remove(){shell.remove();}
  };
}
