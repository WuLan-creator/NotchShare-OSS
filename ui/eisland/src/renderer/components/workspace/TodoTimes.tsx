import {useState} from 'react';
import {Button,IconButton,Row,Section,Toggle,type Preferences} from './shared';
import {t} from './strings';

const fixed=['none','min1','min10','tomorrow','custom'];
const label=(id:string)=>fixed.includes(id)?t('preset_'+id):t('afterMinutes').replace('%d',id.slice(3));

export function TodoTimes({pref,save}:{pref:Preferences;save:(p:Partial<Preferences>)=>Promise<void>}){
  const [minutes,setMinutes]=useState(''),[dragged,setDragged]=useState(''),[target,setTarget]=useState('');
  const options=pref.todoOptions??fixed.map(id=>({id,enabled:true}));
  const active=options.filter(v=>v.enabled);
  const id='min'+Number(minutes);
  const duplicate=options.some(v=>v.id===id);
  const canAdd=/^[1-9]\d{0,4}$/.test(minutes)&&Number(minutes)<=43200&&!duplicate&&options.length<12;
  const change=(todoOptions:Preferences['todoOptions'])=>void save({todoOptions});
  function move(from:number,to:number){
    if(from===to||from<0||to<0||from>=options.length||to>=options.length)return;
    const next=options.slice();
    next.splice(to,0,...next.splice(from,1));
    change(next);
  }
  const clear=()=>{setDragged('');setTarget('');};
  return <>
    <div className="box"><Row title={t('defaultTime')} detail={t('defaultTimeHint')}>
      <select data-todo-default aria-label={t('defaultTime')} value={pref.todoPreset}
        onChange={e=>void save({todoPreset:e.target.value})}>
        {active.map(v=><option key={v.id} value={v.id}>{label(v.id)}</option>)}
      </select>
    </Row></div>
    <Section title="quickTimes"/>
    <p className="note timesHelp">{t('quickTimesHint')}</p>
    <div className="box timeChoices">
      {options.map((item,i)=>{
        const only=item.enabled&&active.length===1;
        const name=label(item.id);
        return <div key={item.id} data-time-option={item.id} className={'timeChoice'+(target===item.id?' over':'')}
          draggable onDragStart={e=>{e.dataTransfer.setData('text/plain',item.id);e.dataTransfer.effectAllowed='move';setDragged(item.id);}}
          onDragEnd={clear} onDragOver={e=>{if(dragged){e.preventDefault();e.dataTransfer.dropEffect='move';setTarget(item.id);}}}
          onDrop={e=>{if(dragged){e.preventDefault();e.stopPropagation();move(options.findIndex(v=>v.id===dragged),i);clear();}}}>
          <Row title={<span className="timeName"><span aria-hidden="true" className="timeGrip">⠿</span>{name}</span>}>
            {!fixed.includes(item.id)&&<IconButton label="remove" icon="close" aria-label={t('remove')+' · '+name}
              disabled={only} onClick={()=>change(options.filter(v=>v.id!==item.id))}/>}
            <IconButton label="moveUp" icon="up" aria-label={t('moveUp')+' · '+name} disabled={i===0} onClick={()=>move(i,i-1)}/>
            <IconButton label="moveDown" icon="down" aria-label={t('moveDown')+' · '+name} disabled={i===options.length-1} onClick={()=>move(i,i+1)}/>
            <Toggle label={name} on={item.enabled} disabled={only}
              change={enabled=>change(options.map(v=>v.id===item.id?{...v,enabled}:v))}/>
          </Row>
        </div>;
      })}
      <form className="addTime" onSubmit={e=>{e.preventDefault();if(canAdd){change([...options,{id,enabled:true}]);setMinutes('');}}}>
        <label>{t('customMinutes')}<input type="number" min="1" max="43200" step="1" placeholder="15"
          value={minutes} onChange={e=>setMinutes(e.target.value)} aria-label={t('customMinutes')}/>{t('minutes')}</label>
        <Button type="submit" kind="primary" disabled={!canAdd}>＋ {t('addTime')}</Button>
      </form>
    </div>
    <p role="status" className="note below">{t(duplicate?'timeExists':'timeLimit')}</p>
  </>;
}

export function ChatKey({pref,save}:{pref:Preferences;save:(p:Partial<Preferences>)=>Promise<void>}){
  const key=pref.chatKey??'Space';
  return <div className="box"><Row title={t('chatKey')} detail={t(pref.chatShortcutReady===false&&key!=='off'?'chatKeyBusy':'chatKeyHint')}>
    <select data-chat-key aria-label={t('chatKey')} value={key} onChange={e=>void save({chatKey:e.target.value as Preferences['chatKey']})}>
      {(['Space','J','K','off'] as const).map(id=><option key={id} value={id}>{id==='off'?t('chatKeyOff'):
        (pref.platform==='darwin'?'⌥ + ⌘ + ':'Ctrl + Alt + ')+(id==='Space'?t('spaceKey'):id)}</option>)}
    </select>
  </Row></div>;
}
