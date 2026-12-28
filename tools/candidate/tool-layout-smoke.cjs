'use strict';
// Screen coordinates are measured in the scaled, real desktop renderer.
// Pointer input stays in the hidden test window. Never move the system cursor.
function dragDriver({main,evaluate,check,delay,until,capture}){
  const pos=async (from,n,last=n)=>{
    const read=(selector,n,last)=>{
      const a=document.querySelector(selector);
      const cell=n=>document.querySelector('[data-cell="'+n+'"]').getBoundingClientRect();
      const b=cell(n),e=cell(last);
      a.scrollIntoView({block:'nearest'});
      const center=r=>({x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)});
      const source=center(a.getBoundingClientRect());
      const end={x:Math.round((b.left+e.right)/2),y:Math.round((b.top+e.bottom)/2)};
      const drawer=center(document.querySelector('.tg-library').getBoundingClientRect());
      return {source,end,drawer,w:e.right-b.left,h:e.bottom-b.top};
    };
    return evaluate('('+read.toString()+')('+JSON.stringify(from)+','+n+','+last+')');
  };
  async function input(type,point){
    const api=main.webContents.debugger;
    if(!api.isAttached())api.attach('1.3');
    await api.sendCommand('Input.dispatchMouseEvent',{
      type:({mouseUp:'mouseReleased',mouseDown:'mousePressed',mouseMove:'mouseMoved'})[type],
      ...point,button:'left',buttons:type==='mouseUp'?0:1,clickCount:type==='mouseMove'?0:1
    });
    await delay(85);
  }
  async function begin(from,n,last){
    const p=await pos(from,n,last);
    await delay(90);
    await input('mouseDown',p.source);
    await input('mouseMove',{x:p.source.x-12,y:p.source.y-4});
    await input('mouseMove',{x:p.source.x-30,y:p.source.y-6});
    return p;
  }
  async function size(selector){
    return evaluate('('+function(sel){
      const el=document.querySelector(sel),r=el?.getBoundingClientRect();
      return el&&{w:r.width,h:r.height,left:r.left,top:r.top,opacity:getComputedStyle(el).opacity,
        state:el.dataset.drop,hit:[...document.querySelectorAll('[data-hit=bad]')].map(n=>+n.dataset.cell)};
    }.toString()+')('+JSON.stringify(selector)+')');
  }
  const same=(a,b)=>a&&b&&Math.abs(a.w-b.w)<1&&Math.abs(a.h-b.h)<1;
  async function move(from,n,last){
    const p=await begin(from,n,last);
    await input('mouseMove',p.end);
    const ghost=await size('.tg-ghost');
    try {check(same(ghost,p)&&ghost.state==='valid','move_drag_size');}
    finally{await input('mouseUp',p.end);}
  }
  async function inspect(){
    const selector=id=>'[data-available='+id+'] .tg-launch';
    main.webContents.setBackgroundThrottling(false);
    const p=await begin(selector('noteWide'),8,15);
    const lifted=await size('.tg-ghost');
    await capture('tool-lifted');
    check(same(p,lifted)&&lifted.opacity<1&&lifted.opacity>.4,'lift_note');
    await input('mouseMove',p.end);
    const bad=await size('[data-preview=noteWide]');
    check(bad?.state==='blocked'&&String(bad.hit)==='8,9,12,13','only_blocked_cells');
    check(await evaluate("!!document.querySelector('.tg-ghost .tg-sheet') && document.querySelector('.tg-help').innerText.includes('计算器')"),'outline_conflicts');
    await capture('tool-blocked');
    await input('mouseUp',p.end);
    check(!await size('.tg-ghost,[data-item=noteWide]'),'no_invalid_drop');
    for(const [name,last] of [['noteTall',14],['calculator2',15],['clock2',15],['software2',15],['software4',7]]){
      if(name==='software4'){
        await evaluate("document.querySelector('[data-remove=search4]').click();true");
        await until(()=>size(selector('search4')),'clear_top',2400);
      }
      const n=name==='noteTall'?1:name==='software4'?0:10;
      const t=await begin(selector(name),n,last);
      await input('mouseMove',t.end);
      const ghost=await size('[data-preview='+name+']');
      check(same(ghost,t),'true_size_'+name);
      if(name==='noteTall'){
        await input('mouseUp',{x:1,y:1});
        check(!await size('.tg-ghost'),'drag_cancel');
        continue;
      }
      check(ghost.state==='valid'&&!ghost.hit.length,'valid_preview_'+name);
      await capture('tool-valid-'+name);
      await input('mouseUp',t.end);
      const placed='[data-item='+name+']';
      await until(()=>size(placed),'place_'+name,2400);
      const r=await size(placed);
      check(same(ghost,r)&&Math.abs(r.left-ghost.left)<1&&Math.abs(r.top-ghost.top)<1,'committed_geometry_'+name);
      if(name.startsWith('software')){
        const count=await evaluate('document.querySelectorAll("'+placed+' .tg-shortcuts .tg-book").length');
        check(count===(name==='software4'?8:4),'shortcut_slots_'+name);
      }
      const back=await begin(placed+' .tg-grab',n,last);
      await input('mouseMove',back.drawer);
      check((await size('.tg-ghost'))?.state==='remove','move_back');
      await input('mouseUp',back.drawer);
      await until(()=>size(selector(name)),'remove_'+name,2600);
    }
  }
  return {move,inspect};
}
module.exports={dragDriver};
