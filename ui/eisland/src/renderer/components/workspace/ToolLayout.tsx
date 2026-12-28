import {useLayoutEffect,useEffect,useRef,useState} from 'react';
import type {DragEvent,KeyboardEvent} from 'react';
import {GRID,apps,widgets,initialGrid,firstFit,place,cells,tile,type Item} from '../../../../../app/island-studio/tool-model.mjs';
import {builtinMark,labels,badge,tileHTML} from '../../../../../app/island-studio/tool-view.mjs';
import {Icon,type Data} from './shared';
import '../../../../../app/island-studio/tool-grid.css';
import './tool-layout.css';

type Drag={id:string;dx:number;dy:number};
type Target={x:number;y:number;ok:boolean;spots:number[]};
const direction:Record<string,[number,number]>={ArrowUp:[0,-1],ArrowDown:[0,1],ArrowLeft:[-1,0],ArrowRight:[1,0]};
const tag='application/x-notchshare-tool';
const gridWidth=554,gridHeight=380;

// Keep the same pixels, proportions and ordering as the island, including at
// fractional desktop scale factors. Only the editor controls receive focus.
function ToolArt({id,data,now,icons}:{id:string;data:Data;now:number;icons:Record<string,string>}){
  const {pref,state}=data;
  const html=tileHTML(id,pref.language,{...pref.toolSources,...state.widgets,icons},pref.searchEngine,now);
  return <div className="tg-art" data-draft="false" aria-hidden="true" inert dangerouslySetInnerHTML={{__html:html}}/>;
}

export default function ToolLayout({data,open}:{data:Data;open:(key:string)=>void}){
  const {pref,act}=data;
  const t=labels(pref.language),items=pref.toolGrid??initialGrid();
  const placed=new Set(items.map(x=>x.id)),occupied=items.flatMap(cells);
  const frame=useRef<HTMLDivElement>(null),board=useRef<HTMLDivElement>(null);
  const drag=useRef<Drag|null>(null),writing=useRef(false);
  const [target,setTarget]=useState<Target|null>(null);
  const [previous,setPrevious]=useState<Item[]|null>(null);
  const [status,setStatus]=useState(''),[scale,setScale]=useState(1),[now,setNow]=useState(Date.now);
  const [icons,setIcons]=useState<Record<string,string>>({});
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
  const stop=()=>{drag.current=null;setTarget(null);};
  function start(event:DragEvent<HTMLElement>,id:string,placed=false){
    if(writing.current){event.preventDefault();return;}
    const dims=tile(id)!,rect=event.currentTarget.getBoundingClientRect();
    const grab=(p:number,d:number,n:number)=>placed?Math.min(n-1,Math.max(0,Math.floor(p*n/d))):0;
    drag.current={id,dx:grab(event.clientX-rect.left,rect.width,dims.w),dy:grab(event.clientY-rect.top,rect.height,dims.h)};
    event.dataTransfer.effectAllowed='move';
    event.dataTransfer.setData(tag,id);
  }
  function hit(event:DragEvent){
    if(!drag.current||!board.current)return;
    event.preventDefault();event.stopPropagation();
    const {id,dx,dy}=drag.current,rect=board.current.getBoundingClientRect(),{w,h}=tile(id)!;
    const pos=(delta:number,len:number,offset:number,span:number)=>Math.max(0,Math.min(GRID-span,Math.floor(GRID*delta/len)-offset));
    const x=pos(event.clientX-rect.left,rect.width,dx,w),y=pos(event.clientY-rect.top,rect.height,dy,h);
    const next=place(items,id,x,y);
    if(event.type==='drop'){
      stop();void save(next);return;
    }
    event.dataTransfer.dropEffect='move';
    if(target?.x!==x||target?.y!==y||target?.ok!==!!next){
      setTarget({x,y,ok:!!next,spots:cells({id,x,y})});
    }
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
      draggable onDragStart={e=>start(e,id)} onDragEnd={stop}>
      <button type="button" className="tg-launch" title={t.open+' · '+title} onClick={()=>open(app)}>
        <span dangerouslySetInnerHTML={{__html:badge(app)}}/>
        <span>{title}{w>1&&<small>{size}</small>}</span>
      </button>
      <button type="button" className="tg-plus" onClick={()=>void save(firstFit(items,id))}
        title={t.add+' · '+label} aria-label={t.add+' · '+label} data-add={id}>+</button>
    </div>;
  }
  return <div className="tg-editor">
    <section className="tg-map">
      <div className="tg-toolbar">
        <h2>{t.arrange}</h2><span>{occupied.length} / 16</span>
        <button type="button" disabled={!previous} data-undo onClick={()=>void save(previous,true)}>{t.undo}</button>
        <button type="button" data-reset-grid onClick={()=>void save(initialGrid())}>{t.restore}</button>
      </div>
      <p className="tg-help" role="status" data-warn={status===t.failure||status===t.full}>{status||t.hint}</p>
      <div className="tg-frame" ref={frame}>
        <div ref={board} className="tg-board" style={{width:gridWidth,height:gridHeight,transform:'scale('+scale+')'}}
          onDragOver={hit} onDrop={hit} onDragLeave={ev=>{if(!ev.currentTarget.contains(ev.relatedTarget as Node))setTarget(null);}}>
          {Array.from({length:16},(_,n)=><div key={n} className="tg-slot" aria-hidden="true" data-cell={n}
            data-hit={target?.spots.includes(n)?target.ok?'ok':'bad':undefined}
            style={{gridArea:(Math.floor(n/4)+1)+' / '+(n%4+1)}}>{!occupied.includes(n)&&'+'}</div>)}
          {items.map(item=>{
            const {id,x,y}=item,{app,w,h}=tile(id)!;
            const label=(id==='search4'?t.searchLinks:t[app])+(w>1?' '+w+' × '+h:'');
            return <div key={id} className={'tg-tile '+(w===1?'tg-app':'tg-widget')} data-item={id} data-app={app}
              style={{gridArea:(y+1)+' / '+(x+1)+' / span '+h+' / span '+w}}
              draggable onDragStart={e=>start(e,id,true)} onDragEnd={stop}>
              <ToolArt id={id} data={data} now={now} icons={icons}/>
              <button type="button" className="tg-grab" title={label+' · '+t.move} aria-label={t.open+' · '+label}
                onKeyDown={e=>key(e,item)} onClick={()=>open(app)}/>
              <button type="button" className="tg-minus" title={t.remove+' · '+label} aria-label={t.remove+' · '+label}
                data-remove={id} onClick={()=>remove(id)}><Icon id="minus"/></button>
            </div>;
          })}
        </div>
      </div>
    </section>
    <aside className="tg-library" onDragOver={e=>{
      if(drag.current&&placed.has(drag.current.id)){e.preventDefault();e.dataTransfer.dropEffect='move';}
    }} onDrop={e=>{
      if(!drag.current||!placed.has(drag.current.id))return;
      e.preventDefault();e.stopPropagation();remove(drag.current.id);stop();
    }}>
      <h2>{t.library}</h2>
      <div className="tg-apps">{apps.filter(id=>!placed.has(id)).map(entry)}</div>
      <h2>{t.widgets}</h2>
      <small>{t.previews}</small>
      <div className="tg-choices">{Object.keys(widgets).filter(id=>!placed.has(id)).map(entry)}</div>
    </aside>
  </div>;
}
