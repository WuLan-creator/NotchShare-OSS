import {useLayoutEffect,useEffect,useRef,useState} from 'react';
import type {PointerEvent,KeyboardEvent} from 'react';
import {GRID,apps,widgets,initialGrid,firstFit,place,placement,cells,tile,type Item,type Shortcut} from '../../../../../app/island-studio/tool-model.mjs';
import {builtinMark,labels,badge,tileHTML} from '../../../../../app/island-studio/tool-view.mjs';
import {Icon,type Data} from './shared';
import '../../../../../app/island-studio/tool-grid.css';
import './tool-layout.css';

type Drag={
  id:string;pointer:number;ox:number;oy:number;dx:number;dy:number;active:boolean;source:HTMLElement;
};
type Target={id:string;area:'outside'|'map'|'remove';x:number;y:number;result?:ReturnType<typeof placement>};
const direction:Record<string,[number,number]>={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]};
const gridWidth=554,gridHeight=380;

// Keep the same pixels, proportions and ordering as the island, including at
// fractional desktop scale factors. Only the editor controls receive focus.
function ToolArt({id,data,now,icons,shortcuts,preview=false}:{id:string;data:Data;now:number;icons:Record<string,string>;shortcuts:Shortcut[];preview?:boolean}){
  const {pref,state}=data;
  // The layout editor and its drag ghost never receive inbox contents.
  const html=tileHTML(id,pref.language,{...pref.toolSources,...state.widgets,icons,shortcuts,mail:undefined},pref.searchEngine,now);
  return <div className="tg-art" data-draft="false" aria-hidden="true" inert dangerouslySetInnerHTML={{__html:preview?html.replaceAll("tg-providers","tg-preview-providers"):html}}/>;
}

export default function ToolLayout({data,open}:{data:Data;open:(key:string)=>void}){
  const {pref,act}=data;
  const t=labels(pref.language),items=pref.toolGrid??initialGrid();
  const placed=new Set(items.map(x=>x.id)),occupied=items.flatMap(cells);
  const frame=useRef<HTMLDivElement>(null),board=useRef<HTMLDivElement>(null);
  const drag=useRef<Drag|null>(null),writing=useRef(false),moved=useRef(false);
  const library=useRef<HTMLElement>(null);
  const [target,setTarget]=useState<Target|null>(null);
  const [previous,setPrevious]=useState<Item[]|null>(null);
  const [status,setStatus]=useState(''),[scale,setScale]=useState(1),[now,setNow]=useState(Date.now);
  const [icons,setIcons]=useState<Record<string,string>>({});
  const [shortcuts,setShortcuts]=useState<Shortcut[]>([]);
  const locked=data.state.siteV2?.locked===true;
  useEffect(()=>{
    if(locked){setShortcuts([]);return;}
    let version=0;
    const reload=()=>{
      const request=++version;
      void window.api?.toolApps?.('list').then(result=>{
        if(request===version)setShortcuts(result?.items?.slice(0,8)??[]);
      }).catch(()=>{if(request===version)setShortcuts([]);});
    };
    reload();
    const off=window.api?.onToolAppsChanged?.(reload);
    document.addEventListener('visibilitychange',reload);
    return ()=>{version++;off?.();document.removeEventListener('visibilitychange',reload);};
  },[locked]);
  const iconKey=(placed.has('search4')||placed.has('favorites2'))&&
    pref.toolSources?.links?.filter(l=>!builtinMark(l.host)).map(l=>l.key).join(',');
  useEffect(()=>{
    if(!iconKey)return;
    let stale=false;
    void window.notchCandidate.action('workspace_tool_icons',{}).then(r=>{
      if(!stale&&r?.ok&&r.result)setIcons(r.result as Record<string,string>);
    }).catch(()=>{});
    return ()=>{stale=true;};
  },[iconKey]);
  const timerOn=placed.has('timer2')&&!!data.state.widgets?.timer?.deadline;
  const clockOn=placed.has('clock2');
  useLayoutEffect(()=>{
    const wrap=frame.current!;
    const observer=new ResizeObserver(([entry])=>setScale(entry.contentRect.width/gridWidth));
    observer.observe(wrap);
    return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    if(!timerOn&&!clockOn)return;
    let timer:ReturnType<typeof setTimeout>;
    const tick=()=>{
      clearTimeout(timer);
      if(document.hidden)return;
      setNow(Date.now());
      const period=timerOn?1000:60000;
      timer=setTimeout(tick,period-Date.now()%period+20);
    };
    tick();document.addEventListener('visibilitychange',tick);
    return ()=>{clearTimeout(timer);document.removeEventListener('visibilitychange',tick);};
  },[timerOn,clockOn]);
  useEffect(()=>{
    if(!status)return;
    const id=setTimeout(()=>setStatus(''),3500);
    return ()=>clearTimeout(id);
  },[status]);
  async function save(next:Item[]|null,undo=false){
    if(!next){setStatus(t.full);return;}
    if(writing.current||JSON.stringify(next)===JSON.stringify(items))return;
    writing.current=true;
    try{
      if(await act('workspace_settings',{toolGrid:next})){
        setPrevious(undo?null:items);
        setStatus(t.ready);
      }else setStatus(t.failure);
    }catch{setStatus(t.failure);}
    finally{writing.current=false;}
  }
  const remove=(id:string)=>void save(items.filter(item=>item.id!==id));
  async function launch(app:string){
    if(app!=='mail'){open(app);return;}
    try{
      const reply=await window.notchCandidate.action('mail_launch',{});
      if(!reply?.ok||!reply.result)setStatus(t.failure);
    }catch{setStatus(t.failure);}
  }
  // Pointer capture keeps the actual widget under the pointer. The browser's
  // native drag image is a snapshot of the small launcher, at the wrong size.
  function stop(){
    const d=drag.current;
    drag.current=null;
    if(d?.source.hasPointerCapture(d.pointer))d.source.releasePointerCapture(d.pointer);
    setTarget(null);
  }
  useEffect(()=>{
    const cancel=()=>{if(drag.current)stop();};
    const escape=(event:globalThis.KeyboardEvent)=>{
      if(event.key==='Escape'&&drag.current){
        event.preventDefault();event.stopPropagation();cancel();
      }
    };
    window.addEventListener('blur',cancel);
    window.addEventListener('keydown',escape,true);
    return ()=>{window.removeEventListener('blur',cancel);window.removeEventListener('keydown',escape,true);};
  },[]);
  function start(event:PointerEvent<HTMLElement>,id:string,placed=false){
    if(writing.current||event.button!==0||!event.isPrimary||drag.current)return;
    const node=event.target as Element;
    if(node.closest('.tg-minus,.tg-plus'))return;
    const source=node.closest('button')??event.currentTarget;
    const box=event.currentTarget.getBoundingClientRect();
    const clamp=(n:number)=>Math.min(1,Math.max(0,n));
    const ox=event.clientX,oy=event.clientY;
    moved.current=false;
    drag.current={id,pointer:event.pointerId,source,active:false,ox,oy,
      dx:placed?clamp((ox-box.left)/box.width):.5,dy:placed?clamp((oy-box.top)/box.height):.5};
    if(event.isTrusted)source.setPointerCapture(event.pointerId);
  }
  function hit(event:PointerEvent<HTMLDivElement>){
    const d=drag.current,el=board.current;
    if(!d||!el||d.pointer!==event.pointerId)return;
    const px=event.clientX,py=event.clientY;
    if(!d.active&&Math.hypot(px-d.ox,py-d.oy)<5)return;
    event.preventDefault();
    d.active=moved.current=true;
    const {id,dx,dy}=d,{w,h}=tile(id)!;
    const rect=el.getBoundingClientRect(),drawer=library.current?.getBoundingClientRect();
    // Track in logical board pixels even with CSS zoom or Windows display scaling.
    const sx=rect.width/gridWidth,sy=rect.height/gridHeight;
    if(!sx||!sy)return;
    const gap=parseFloat(getComputedStyle(el).columnGap);
    const stepX=(gridWidth+gap)/GRID,stepY=(gridHeight+gap)/GRID;
    const width=stepX*w-gap,height=stepY*h-gap;
    const contains=(r:DOMRect)=>px>=r.left&&px<=r.right&&py>=r.top&&py<=r.bottom;
    const area=contains(rect)?'map':drawer&&placed.has(id)&&contains(drawer)?'remove':'outside';
    const left=(px-rect.left)/sx-width*dx,top=(py-rect.top)/sy-height*dy;
    const x=Math.min(GRID-w,Math.max(0,Math.round(left/stepX)));
    const y=Math.min(GRID-h,Math.max(0,Math.round(top/stepY)));
    const region=event.currentTarget.getBoundingClientRect();
    const tx=area==='map'?x*stepX:Math.max((region.left-rect.left)/sx,Math.min(left,(region.right-rect.left)/sx-width));
    const ty=area==='map'?y*stepY:Math.max((region.top-rect.top)/sy,Math.min(top,(region.bottom-rect.top)/sy-height));
    el.style.setProperty('--drag-x',tx+'px');
    el.style.setProperty('--drag-y',ty+'px');
    if(event.type==='pointermove'&&target?.area===area&&target.id===id&&
      (area!=='map'||(target.x===x&&target.y===y)))return;
    const result=area==='map'?placement(items,id,x,y):undefined;
    if(event.type==='pointerup'){
      stop();
      if(area==='remove')remove(id);
      if(result?.next)void save(result.next);
      else if(result)setStatus(conflict(result.collisions));
      return;
    }
    setTarget({id,area,x,y,result});
  }
  const ghost=target&&tile(target.id);
  const hitInfo=target?.result;
  const titleFor=(id:string)=>id==='search4'?t.searchLinks:t[tile(id)!.app];
  const conflict=(items:Item[])=>t.blockedBy+' · '+items.map(item=>titleFor(item.id)).join(' · ');
  function hint(){
    if(!target||!ghost)return status||t.hint;
    const names=hitInfo?.collisions.map(item=>titleFor(item.id)).join(' · ');
    const label=titleFor(target.id)+' '+ghost.w+' × '+ghost.h;
    if(target.area==='remove')return t.dragRemove;
    if(!hitInfo)return label;
    if(names)return hitInfo.next?t.swapWith+' · '+names:conflict(hitInfo.collisions);
    return label+' · '+t.dropHere;
  }
  function key(event:KeyboardEvent,item:Item){
    const step=direction[event.key];
    if(step){
      event.preventDefault();
      void save(place(items,item.id,item.x+step[0],item.y+step[1]));
    }else if(event.key==='Delete'){event.preventDefault();remove(item.id);}
  }
  function entry(id:string){
    const {app,w,h}=tile(id)!,title=id==='search4'?t.searchLinks:t[app],size=w+' × '+h;
    const label=title+(w>1?' '+size:'');
    return <div key={id} data-available={id} className={'tg-entry '+(w>1?'tg-offer':'')}
      data-lifted={target?.id===id} onPointerDown={e=>start(e,id)}>
      <button type="button" className="tg-launch" title={t.open+' · '+title} onClick={()=>void launch(app)}>
        <span dangerouslySetInnerHTML={{__html:badge(app)}}/>
        <span>{title}{w>1&&<small>{size}</small>}</span>
      </button>
      <button type="button" className="tg-plus" onClick={()=>void save(firstFit(items,id))}
        title={t.add+' · '+label} aria-label={t.add+' · '+label} data-add={id}>+</button>
    </div>;
  }
  return <div className="tg-editor" data-dragging={!!target}
    onPointerDownCapture={()=>{if(!drag.current)moved.current=false;}}
    onPointerMove={hit} onPointerUp={e=>{if(drag.current?.pointer!==e.pointerId)return;hit(e);if(drag.current)stop();}}
    onPointerCancel={stop} onLostPointerCapture={e=>{if(drag.current?.pointer===e.pointerId)stop();}}
    onDragStart={e=>e.preventDefault()}
    onClickCapture={e=>{if(moved.current&&e.detail){e.preventDefault();e.stopPropagation();moved.current=false;}}}>
    <section className="tg-map">
      <div className="tg-toolbar">
        <h2>{t.arrange}</h2><span>{occupied.length} / 16</span>
        <button type="button" disabled={!previous} data-undo onClick={()=>void save(previous,true)}>{t.undo}</button>
        <button type="button" data-reset-grid onClick={()=>void save(initialGrid())}>{t.restore}</button>
      </div>
      <p className="tg-help" role="status" data-warn={target?!!hitInfo&&!hitInfo.next:status===t.failure||status===t.full||status.startsWith(t.blockedBy)} title={hint()}>{hint()}</p>
      <div className="tg-frame" ref={frame}>
        <div ref={board} className="tg-board" style={{width:gridWidth,height:gridHeight,transform:'scale('+scale+')'}}>
          {Array.from({length:16},(_,n)=><div key={n} className="tg-slot" aria-hidden="true" data-cell={n}
            data-hit={hitInfo?.blocked.includes(n)?'bad':hitInfo?.spots.includes(n)?'ok':undefined}
            style={{gridArea:(Math.floor(n/4)+1)+' / '+(n%4+1)}}>{!occupied.includes(n)&&!hitInfo?.spots.includes(n)&&'+'}</div>)}
          {items.map(item=>{
            const {id,x,y}=item,{app,w,h}=tile(id)!;
            const label=(id==='search4'?t.searchLinks:t[app])+(w>1?' '+w+' × '+h:'');
            return <div key={id} className={'tg-tile '+(w===1?'tg-app':'tg-widget')} data-item={id} data-app={app}
              style={{gridArea:(y+1)+' / '+(x+1)+' / span '+h+' / span '+w}}
              data-collision={!!hitInfo&&!hitInfo.next&&hitInfo.collisions.some(row=>row.id===id)}
              data-lifted={target?.id===id} onPointerDown={e=>start(e,id,true)}>
              <ToolArt id={id} data={data} now={now} icons={icons} shortcuts={shortcuts}/>
              <button type="button" className="tg-grab" title={label+' · '+t.move} aria-label={t.open+' · '+label}
                onKeyDown={e=>key(e,item)} onClick={()=>void launch(app)}/>
              <button type="button" className="tg-minus" title={t.remove+' · '+label} aria-label={t.remove+' · '+label}
                data-remove={id} onClick={()=>remove(id)}><Icon id="minus"/></button>
            </div>;
          })}
          {target&&ghost&&<div className={'tg-tile tg-ghost '+(ghost.w===1?'tg-app':'tg-widget')}
            inert aria-hidden="true" data-preview={target.id} data-app={ghost.app}
            data-drop={!hitInfo?target.area:hitInfo.next?'valid':'blocked'}
            style={{gridArea:'1 / 1 / span '+ghost.h+' / span '+ghost.w}}>
            <ToolArt id={target.id} data={data} now={now} icons={icons} shortcuts={shortcuts} preview/>
          </div>}
        </div>
      </div>
    </section>
    <aside className="tg-library" ref={library} data-return={target?.area==='remove'}>
      <h2>{t.library}</h2>
      <div className="tg-apps">{apps.filter(id=>!placed.has(id)).map(entry)}</div>
      <h2>{t.widgets}</h2>
      <small>{t.previews}</small>
      <div className="tg-choices">{Object.keys(widgets).filter(id=>!placed.has(id)).map(entry)}</div>
    </aside>
  </div>;
}
