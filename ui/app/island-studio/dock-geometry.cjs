'use strict';

const {validPlace}=require('../island-geometry.cjs');
const clamp=(n,max)=>Math.max(0,Math.min(max,n));
const side=dock=>dock==='left'||dock==='right';
const pill=size=>size?.width===266&&size.height===38;
const compact=size=>pill(size)||(size?.width===132&&size.height===12);

function preferences(value={}) {
  const {dock,placement,monitor,hover,autoHide,reduce,workload}=value;
  return {
    dock:['top','left','right','floating','off'].includes(dock)?dock:'top',
    placement:validPlace(placement)?placement:null,
    monitor:monitor==='current'?'current':'primary',
    hover:hover!==false,autoHide:autoHide!==false,reduce:!!reduce,economy:workload==='economy'
  };
}

// Stored coordinates describe the horizontal centre and top of the island,
// normalised to the display's work area. They don't depend on the tab count.
// Both large and small frames stay inside the same display when possible.
function frame(area,prefs,requested){
  const {dock,placement:p}=prefs;
  const collapsed=compact(requested);
  const vertical=collapsed&&side(dock);
  const width=Math.min(area.width,vertical?76:requested.width);
  const stripHeight=dock==='top'&&prefs.autoHide?6:12;
  const height=Math.min(area.height,vertical?270:collapsed&&!pill(requested)?stripHeight:requested.height);
  const dx=area.width-width,dy=area.height-height;
  let x=dx/2,y=0;
  if(side(dock)){
    x=dock==='left'?0:dx;
    y=dy/2;
  }else if(dock==='floating'){
    x=(p?.x??0.5)*area.width-width/2;
    y=p?p.y*area.height:Math.min(44,Math.max(12,area.height*0.055));
  }
  return {x:area.x+clamp(Math.round(x),dx),y:area.y+clamp(Math.round(y),dy),width,height};
}

function dragging(cursor,offset,display){
  const a=display.workArea;
  const width=Math.min(a.width,offset.width),height=Math.min(a.height,offset.height);
  const left=clamp(cursor.x-offset.x-a.x,a.width-width);
  const top=clamp(cursor.y-offset.y-a.y,a.height-height);
  return {x:a.x+left,y:a.y+top,width,height};
}

function dropped(rect,display,fromCapsule=false){
  const a=display.workArea,displayId=display.id;
  const left=rect.x-a.x,top=rect.y-a.y,cx=left+rect.width/2,cy=top+rect.height/2;
  const pin=dock=>({dock,placement:{display:displayId,x:0.5,y:0}});
  // Only the centres are magnets. A custom top-left position must not
  // unexpectedly jump to the middle of the screen on the next repaint.
  if(top<=8&&Math.abs(cx-a.width/2)<=12)return pin('top');
  if(Math.abs(cy-a.height/2)<=12&&rect.width<a.width){
    if(left<=8)return pin('left');
    if(a.width-left-rect.width<=8)return pin('right');
  }
  // When the capsule becomes a thin bar, keep the same centre instead of
  // making it jump upwards by half the height of the capsule.
  const y=fromCapsule?Math.max(0,cy-6):top;
  return {dock:'floating',placement:{display:displayId,x:cx/a.width,y:y/a.height}};
}

// Clip the native input region to the painted outline. A visual transparent
// corner alone would still steal clicks in the application underneath.
function shape({width,height},isCapsule=false){
  const r=Math.min(isCapsule?38:32,Math.floor(height/2),Math.floor(width/2));
  const strips=[];
  if(height>2*r)strips.push({x:0,y:r,width,height:height-2*r});
  for(let row=0;row<r;row++){
    const x=Math.floor(r-Math.sqrt(r**2-(r-row-1)**2));
    for(const y of [row,height-row-1])strips.push({x,y,width:width-x*2,height:1});
  }
  return strips;
}

// The island never needs SSH credentials, command output, addresses or IDs.
// A missing or stale reading must not become a reassuring-looking 0%.
function telemetry({delay,servers,locale}={}){
  const percent=value=>Number.isFinite(value)&&value>=0&&value<=100?Math.round(value):null;
  return {
    delay:Number.isFinite(delay)&&delay>=0?Math.round(delay):null,
    locale:['zh-CN','zh-TW','en-US','ja-JP'].includes(locale)?locale:'zh-CN',
    servers:(Array.isArray(servers)?servers:[]).map(server=>{
      const name=typeof server?.name==='string'?server.name.replace(/[\p{Cc}\p{Cf}]/gu,'').trim().slice(0,80):'';
      const failed=server?.failed===true;
      const current=failed||server?.online===false||server?.stale?null:server;
      return {name,...(failed&&{failed:true}),cpu:percent(current?.cpu),ram:percent(current?.ram),disk:percent(current?.disk)};
    })
  };
}

module.exports={compact,side,preferences,frame,dragging,dropped,shape,telemetry};
