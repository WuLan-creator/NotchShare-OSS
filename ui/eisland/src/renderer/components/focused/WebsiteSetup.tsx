/* NotchShare · GPL-3.0-or-later */
import {useRef, useState, type ReactNode} from 'react';
import type {CandidateState} from '@notchshare/../sdk/candidate';
import {paths} from '../workspace/art';
import type {WebsiteCopy} from './websiteSetupStrings';
import './websiteSetup.css';

type HookView = CandidateState['webhook'];
type Operation = 'create'|'copy'|'guide'|'test'|'reset'|'remove';
type Choice = {id:string; operation:'reset'|'remove'};
type Receipt = {ok:boolean; id?:string; error?:string};
type Feedback = {id?:string; message:keyof WebsiteCopy; failed?:boolean};
const done = {create:'created', copy:'copied', guide:'guideCopied', test:'sent', reset:'resetDone', remove:'removed'} as const;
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
  return value.replace(/\b(?:https?:\/\/)?hook\.[a-z0-9.-]+(?::\d+)?\/[^\s<>"]+/gi,'••••');
}

export function WebsiteEmpty({copy,configure}:{copy:WebsiteCopy;configure?:()=>void}) {
  return <div className="web-empty" data-empty-sites>
    <Glyph icon="site"/>
    <strong>{copy.empty}</strong>
    <p>{copy.emptyHint}</p>
    {configure&&<button className="settings-button" type="button" onClick={configure}>{copy.setup}</button>}
  </div>;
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
  return <section className="web-overview" aria-label={copy.links}>
    <h3>{copy.links}</h3>
    {links.map(link=>{
      const alert=latest.get(link.id),online=view.online&&link.online;
      const date=alert && new Date(alert.at);
      return <article className="web-source" key={link.id}>
        <div className="web-line">
          <Glyph icon="link"/>
          <strong className="web-name" dir="auto">{displayText(link.name)}</strong>
          <span className="web-pill" data-online={online}>{online?copy.online:copy.offline}</span>
        </div>
        {alert&&<div className="web-message" data-hook-message={alert.kind}>
          <div className="web-caption">
            <strong>{copy[alert.kind]}</strong>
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

/** Only names, link IDs and receipts cross this boundary. The main process owns the actual URL. */
export function HookLinks({view,copy,muted}:{view?:HookView; copy:WebsiteCopy; muted?:boolean}) {
  const [name,setName] = useState('');
  const [editing,setEditing] = useState(false);
  const [busy,setBusy] = useState(false);
  const [more,setMore] = useState('');
  const [confirm,setConfirm] = useState<Choice>();
  const [feedback,setFeedback] = useState<Feedback>();
  const running = useRef(false);
  const action = typeof window==='undefined' ? undefined : window.notchCandidate?.action;
  const links = view?.links ?? [];
  const createForm = !links.length || editing;

  async function invoke(op:Operation, id?:string) {
    if (!view?.secure || !action || running.current) return;
    if (op==='create' && (!name.trim() || links.length>=8)) return;
    if (op!=='create' && !links.some(link=>link.id===id)) return;
    if ((op==='reset'||op==='remove') && (confirm?.id!==id || confirm?.operation!==op)) return;
    running.current=true;
    setBusy(true);setMore('');setConfirm(undefined);
    setFeedback({id,message:op==='test'?'testing':'working'});
    try {
      const response=await action<Receipt>('site_v2_hook_'+op, op==='create'?{name:name.trim()}:{id});
      if (!response.ok || response.result?.ok!==true) {
        setFeedback({id,message:failure(response.ok?response.result?.error:response.error),failed:true});
        return;
      }
      if (op==='create') {setName('');setEditing(false);}
      setFeedback({id:op==='remove'?undefined:id??response.result.id, message:done[op]});
    } catch {
      setFeedback({id,message:'unavailable',failed:true});
    } finally {
      running.current=false;
      setBusy(false);
    }
  }

  if (!view || !action) return <p className="web-note" role="status">{copy.unavailable}</p>;
  if (!view.secure) return <p className="web-note" role="status">{copy.storage}</p>;
  const notice=feedback && <p role={feedback.failed?'alert':'status'} className="web-feedback">{copy[feedback.message]}</p>;
  return <>
    {links.map(link=>{
      const online=link.online && view.online;
      const ask=confirm?.id===link.id && confirm;
      return <article key={link.id} className="web-entry" aria-label={displayText(link.name)} data-hook-link>
        <div className="web-line">
          <strong className="web-name" dir="auto">{displayText(link.name)}</strong>
          <span className="web-pill" data-online={online}>{online?copy.online:copy.offline}</span>
        </div>
        <div className="web-actions">
          <button type="button" className="btn" data-hook="copy" disabled={busy} onClick={()=>void invoke('copy',link.id)}><Glyph icon="link"/>{copy.copy}</button>
          <button type="button" className="btn" data-hook="test" disabled={busy} onClick={()=>void invoke('test',link.id)}>{copy.test}</button>
          <button type="button" className="btn" data-hook="guide" disabled={busy} onClick={()=>void invoke('guide',link.id)}>{copy.guide}</button>
          <button type="button" className="link" disabled={busy} aria-expanded={more===link.id} data-hook="more" onClick={()=>{
            setMore(more===link.id?'':link.id);setConfirm(undefined);
          }}>{copy.more}<Glyph icon={more===link.id?'up':'down'}/></button>
        </div>
        {more===link.id && (ask
          ? <div className="web-confirm" role="group" aria-label={copy[ask.operation]}>
            <p>{copy[ask.operation==='reset'?'askReset':'askRemove']}</p>
            <div className="web-actions">
              <button className="btn" type="button" onClick={()=>setConfirm(undefined)}>{copy.cancel}</button>
              <button className="btn web-danger" type="button" data-hook="confirm"
                onClick={()=>void invoke(ask.operation,link.id)}>{copy[ask.operation]}</button>
            </div>
          </div>
          : <div className="web-actions">
            <button type="button" className="btn" data-hook="reset" onClick={()=>setConfirm({id:link.id,operation:'reset'})}>{copy.reset}</button>
            <button type="button" className="btn web-danger" data-hook="remove" onClick={()=>setConfirm({id:link.id,operation:'remove'})}>{copy.remove}</button>
          </div>)}
        {feedback?.id===link.id && notice}
      </article>;
    })}
    {links.length>=8
      ? <small>{copy.limit}</small>
      : createForm
        ? <form className="web-form" onSubmit={event=>{event.preventDefault();void invoke('create');}}>
          <input type="text" autoComplete="off" disabled={busy} aria-label={copy.name} required maxLength={40}
            value={name} onChange={e=>setName(e.target.value)} placeholder={copy.name+' · '+copy.nameHint}/>
          <button className="btn" type="submit" data-hook="create" disabled={busy||!name.trim()}><Glyph icon="plus"/>{copy.create}</button>
          {!!links.length && <button type="button" className="link" disabled={busy}
            onClick={()=>{setEditing(false);setName('');}}>{copy.cancel}</button>}
        </form>
        : <button type="button" className="link web-add" disabled={busy} onClick={()=>{setEditing(true);setMore('');setConfirm(undefined);setFeedback(undefined);}}>
          <Glyph icon="plus"/>{copy.add}
        </button>}
    {!links.some(link=>link.id===feedback?.id) && notice}
    {!!links.length && <small>{copy.secretHint}{muted && ' '+copy.muted}</small>}
  </>;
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
      {locked?<p role="status" className="web-note">{locked}</p>:<HookLinks view={webhook} copy={copy} muted={muted}/>}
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
