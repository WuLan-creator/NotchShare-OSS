/* NotchShare · GPL-3.0-or-later */
import {useEffect, useRef, useState, type ReactNode} from 'react';
import type {CandidateState} from '@notchshare/../sdk/candidate';
import {paths} from '../workspace/art';
import type {WebsiteCopy} from './websiteSetupStrings';
import './websiteSetup.css';

type HookView = CandidateState['webhook'];
type HookLink = NonNullable<HookView>['links'][number];
type Operation = 'connect'|'create'|'reset'|'remove';
type Choice = {id:string; operation:'reset'|'remove'};
type Receipt = {ok:boolean; id?:string; error?:string};
type Feedback = {message:keyof WebsiteCopy; failed?:boolean};
const done = {connect:'copied', create:'created', reset:'resetDone', remove:'removed'} as const;
function failure(error?:string):keyof WebsiteCopy {
  switch(error) {
    case 'storage': case 'limit': case 'invalid': case 'timeout': case 'rate_limited': case 'clipboard': return error;
    case 'offline': return 'disconnected';
    default: return 'unavailable';
  }
}

function Glyph({icon}:{icon:string}) {
  return <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><path d={paths[icon]}/></svg>;
}

function Heading({icon,title,detail}:{icon:string; title:string; detail:string}) {
  return <>
    <span className="web-symbol"><Glyph icon={icon}/></span>
    <span className="web-heading"><strong>{title}</strong><small>{detail}</small></span>
  </>;
}

/** A server may echo its forwarding URL in a diagnostic. Never render that path. */
function displayText(value:string) {
  return value.replace(/\b(?:https?:\/\/)?hook\.[a-z0-9.-]+(?::\d+)?\/[^\s<>"]+/gi,'••••')
    .replace(/\/v1\/push\/[^\s<>"]+|\b[a-f\d]{64}\b/gi,'••••');
}

export function WebsiteEmpty({copy,configure}:{copy:WebsiteCopy;configure?:()=>void}) {
  return <div className="web-empty" data-empty-sites>
    <Glyph icon="site"/>
    <strong>{copy.empty}</strong>
    <p>{copy.emptyHint}</p>
    {configure&&<button className="settings-button" type="button" onClick={configure}>{copy.setup}</button>}
  </div>;
}

// A listener and an AI verification are both distinct from a real delivery.
function channelState(link:HookLink, serviceOnline:boolean, copy:WebsiteCopy) {
  const state=!(serviceOnline&&link.online)?'offline':link.receivedAt?'delivered':'waiting';
  return <span className="web-pill" data-hook-state={state} data-online={state==='delivered'}>{copy[state]}</span>;
}

/** An alert belongs to a local link, even when the sender supplies its own source name. */
export function HookStatus({view,copy,language}:{view:NonNullable<HookView>;copy:WebsiteCopy;language:string}) {
  const latest=new Map<string,NonNullable<typeof view.alerts>[number]>();
  for(const alert of view.alerts??[]){
    const id=alert.id.replace(/-(?:info|test)$/,'');
    const previous=latest.get(id);
    // A connectivity test must never hide an active incident.
    if(!previous||(previous.kind!=='issue'&&alert.kind==='issue')||
       ((previous.kind==='issue')===(alert.kind==='issue')&&alert.at>previous.at))latest.set(id,alert);
  }
  const links=[...view.links].sort((a,b)=>(latest.get(b.id)?.at??0)-(latest.get(a.id)?.at??0));
  return <section className="web-overview" aria-label={copy.overview}>
    <h3>{copy.overview}</h3>
    {links.map(link=>{
      const alert=latest.get(link.id);
      const date=alert && new Date(alert.at);
      return <article className="web-source" key={link.id}>
        <div className="web-line">
          <Glyph icon="link"/>
          <strong className="web-name" dir="auto">{displayText(link.name)}</strong>
          {channelState(link,view.online,copy)}
        </div>
        {!!link.verifiedAt&&<small className="web-verified">{copy.verified}</small>}
        {alert&&<div className="web-message" data-hook-message={alert.kind}>
          <div className="web-caption">
            <strong>{alert.id.endsWith('-test')?copy.testMessage:copy[alert.kind]}</strong>
            {alert.count>1&&<span>{copy.merged.replace('{n}',String(alert.count))}</span>}
            {date&&Number.isFinite(date.getTime())&&<time dateTime={date.toISOString()}>{copy.received} · {date.toLocaleString(language)}</time>}
          </div>
          <strong dir="auto">{displayText(alert.title)}</strong>
          {!!alert.detail&&<p dir="auto">{displayText(alert.detail)}</p>}
        </div>}
      </article>;
    })}
  </section>;
}

/** Only names, link IDs and receipts cross this boundary. The main process owns the URL and clipboard. */
export function HookLinks({view,copy,muted}:{view?:HookView; copy:WebsiteCopy; muted?:boolean}) {
  const [selection,setSelection] = useState('');
  const [managing,setManaging] = useState(false);
  const [name,setName] = useState('');
  const [editing,setEditing] = useState(false);
  const [confirm,setConfirm] = useState<Choice>();
  const [feedback,setFeedback] = useState<Feedback>();
  const [busy,setBusy] = useState(false);
  const running = useRef(false);
  const action = typeof window==='undefined' ? undefined : window.notchCandidate?.action;
  const links = view?.links ?? [];
  const current = links.find(link=>link.id===selection) ?? links[0];
  const ask = confirm&&confirm.id===current?.id ? confirm : undefined;
  // A successful create can reach us just before the state update adds the new row.
  const pending = busy || (feedback?.message==='created'&&current?.id!==selection);

  useEffect(()=>{
    if (!feedback || feedback.failed || busy) return;
    const timer=setTimeout(()=>setFeedback(undefined),7500);
    return ()=>clearTimeout(timer);
  },[feedback,busy]);

  function closeManagement() {
    setEditing(false);setName('');setConfirm(undefined);setManaging(false);
  }

  async function invoke(op:Operation) {
    if (!view?.secure || !action || running.current || pending) return;
    if (op==='create' && (!editing || !name.trim() || links.length>=8)) return;
    if ((op==='reset'||op==='remove') && ask?.operation!==op) return;
    const id=current?.id;
    running.current=true;
    setBusy(true);setConfirm(undefined);
    setFeedback({message:op==='connect'?'connecting':'working'});
    try {
      const response=await action<Receipt>('site_v2_hook_'+op,op==='create'?{name:name.trim()}:id?{id}:{});
      if (!response.ok || response.result?.ok!==true) {
        setFeedback({message:failure(response.ok?response.result?.error:response.error),failed:true});
        return;
      }
      if (op==='remove') setSelection('');
      else if (response.result.id) setSelection(response.result.id);
      closeManagement();
      setFeedback({message:done[op]});
    } catch {
      setFeedback({message:'unavailable',failed:true});
    } finally {
      running.current=false;
      setBusy(false);
    }
  }

  if (!view || !action) return <p className="web-note" role="status">{copy.unavailable}</p>;
  if (!view.secure) return <p className="web-note" role="status">{copy.storage}</p>;
  return <div className="web-interactions">
    <div className="web-connect">
      <button type="button" className="primary" data-hook="connect" disabled={pending||!!ask||editing}
        onClick={()=>void invoke('connect')}><Glyph icon="ai"/>{copy.connect}</button>
      <small className="web-note">{copy.scope}</small>
    </div>
    {feedback&&<p role={feedback.failed?'alert':'status'} className="web-feedback" data-hook-feedback={feedback.message}>
      <Glyph icon={feedback.failed?'info':busy?'clock':'ok'}/>{copy[feedback.message]}
    </p>}
    {current&&<div data-hook-link className="web-channel">
      <div className="web-line">
        <strong className="web-name" dir="auto">{displayText(current.name)}</strong>
        {channelState(current,view.online,copy)}
        <button className="link" type="button" disabled={pending} data-hook="more" aria-expanded={managing}
          onClick={()=>managing?closeManagement():setManaging(true)}>
          {copy.manage}<Glyph icon={managing?'up':'down'}/>
        </button>
      </div>
      {!!current.verifiedAt&&<div className="web-verified">
        <strong>{copy.verified}</strong> {copy.approvalHint}
      </div>}
      {muted&&<small>{copy.muted}</small>}
      {managing&&<div className="web-manage" role="group" aria-label={copy.manage}>
        {links.length>1&&<label>{copy.choose}
          <select value={current.id} disabled={pending||editing} data-hook="select"
            onChange={event=>{setSelection(event.target.value);setConfirm(undefined);setFeedback(undefined);}}>
            {links.map((link,index)=><option key={link.id} value={link.id}>{index+1} · {displayText(link.name)}</option>)}
          </select>
        </label>}
        {ask?<div className="web-confirm" role="group" aria-label={copy[ask.operation]}>
          <p>{copy[ask.operation==='reset'?'askReset':'askRemove']}</p>
          <div className="web-actions">
            <button className="btn" type="button" onClick={()=>setConfirm(undefined)}>{copy.cancel}</button>
            <button className="btn web-danger" type="button" data-hook="confirm"
              onClick={()=>void invoke(ask.operation)}>{copy[ask.operation]}</button>
          </div>
        </div>:editing?<form className="web-form" onSubmit={event=>{event.preventDefault();void invoke('create');}}>
          <input type="text" autoComplete="off" disabled={pending} aria-label={copy.name} required maxLength={40}
            value={name} onChange={e=>setName(e.target.value)} placeholder={copy.name+' · '+copy.nameHint}/>
          <button className="btn" type="submit" data-hook="create" disabled={pending||!name.trim()}>{copy.create}</button>
          <button type="button" className="link" disabled={pending} onClick={()=>{setEditing(false);setName('');}}>{copy.cancel}</button>
        </form>:<div className="web-actions">
          {links.length>=8?<small>{copy.limit}</small>:
            <button type="button" className="link web-add" data-hook="add" disabled={pending}
              onClick={()=>{setEditing(true);setFeedback(undefined);}}><Glyph icon="plus"/>{copy.add}</button>}
          <button type="button" className="btn" data-hook="reset" disabled={pending}
            onClick={()=>{setConfirm({id:current.id,operation:'reset'});setFeedback(undefined);}}>{copy.reset}</button>
          <button type="button" className="btn web-danger" data-hook="remove" disabled={pending}
            onClick={()=>{setConfirm({id:current.id,operation:'remove'});setFeedback(undefined);}}>{copy.remove}</button>
        </div>}
      </div>}
    </div>}
  </div>;
}

/** A local-only preview. It has neither a website target nor an IPC callback. */
export function WebsiteApprovalDemo({copy}:{copy:WebsiteCopy}) {
  const [round,setRound]=useState(0);
  const [result,setResult]=useState<'approved'|'declined'>();
  const replay=useRef<HTMLButtonElement>(null);
  function answer(value:'approved'|'declined') {
    setResult(value);
    replay.current?.focus({preventScroll:true});
  }
  return <div className="web-demo" data-web-demo role="group" aria-label={copy.demo}>
    <div className="web-demo-caption">
      <span>{copy.demo}</span>
      <button type="button" className="link" data-demo="replay" ref={replay}
        onClick={()=>{setResult(undefined);setRound(n=>n+1);}}><Glyph icon="reset"/>{copy.replay}</button>
    </div>
    <div key={round} className="web-island" data-demo-state={result??'request'}>
      <div className="web-inbox"><Glyph icon="bell"/>{copy.inbox}<small>{copy.now}</small></div>
      <div className="web-request">
        <div className="web-person">
          <span className="web-avatar" aria-hidden="true">{copy.initial}</span>
          <span><strong>{copy.person}</strong><span>{copy.request}</span></span>
        </div>
        <div className="web-decisions">
          {result?<strong role="status"><Glyph icon={result==='approved'?'ok':'close'}/>{copy[result]}</strong>:<>
            <button type="button" data-demo="approve" onClick={()=>answer('approved')}>{copy.approve}</button>
            <button type="button" data-demo="decline" onClick={()=>answer('declined')}>{copy.decline}</button>
          </>}
        </div>
      </div>
    </div>
  </div>;
}

export function WebsiteSetup({copy,webhook,locked,muted,addresses,children}:{
  copy:WebsiteCopy; webhook?:HookView; locked?:string; muted?:boolean; addresses:ReactNode; children:ReactNode;
}) {
  const [expanded,setExpanded]=useState(false);
  return <div className="web-setup" data-website-status data-site-management>
    <section className="web-card" aria-label={copy.monitor} data-web-choice="url">
      <div className="web-line"><Heading icon="site" title={copy.monitor} detail={copy.monitorHint}/></div>
      {addresses}
    </section>
    <section className="web-card" aria-label={copy.links} data-web-choice="webhook">
      <div className="web-line"><Heading icon="link" title={copy.links} detail={copy.linksHint}/></div>
      {locked?<p role="status" className="web-note">{locked}</p>:<>
        <HookLinks view={webhook} copy={copy} muted={muted}/>
        <WebsiteApprovalDemo copy={copy}/>
      </>}
    </section>
    <details className="web-card" data-web-choice="advanced" onToggle={e=>setExpanded(e.currentTarget.open)}>
      <summary className="web-line">
        <Heading icon="code" title={copy.advanced} detail={copy.advancedHint}/>
        <Glyph icon="right"/>
      </summary>
      {expanded&&<div className="legacy notchshare-native wi-site-status web-advanced">{children}</div>}
    </details>
  </div>;
}
