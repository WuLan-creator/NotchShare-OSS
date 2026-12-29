/* eIsland · GPL-3.0-or-later. */
/** Saved SSH hosts and their live, read-only Linux measurements. */
import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {samplerFor,STALE_MS,type Reading,type SshApi,type SshSample} from './sshSampling';
import {SshSetup} from './SshSetup';
import {sshSessionFor,useSshSession} from './sshSetupSession';
import './sshStatus.css';
import {ServerDashboard} from './ServerDashboard';
import './serverDashboard.css';

function formatBytes(n:number,numbers:Intl.NumberFormat){
  const units=['B','KiB','MiB','GiB','TiB','PiB'];let i=0;
  while(n>=1024&&i<units.length-1){n/=1024;i++;}
  return numbers.format(n)+' '+units[i];
}
export function SshMeasurements({sample:s}:{sample:SshSample}){
  const {t,i18n}=useTranslation();
  const number=new Intl.NumberFormat(i18n.language,{maximumFractionDigits:2});
  const bytes=(n:number)=>formatBytes(n,number),pct=(v:number)=>number.format(v)+'%';
  const span=(r:{used:number;total:number})=>t('sshStatus.usage',{used:bytes(r.used),total:bytes(r.total)});
  const uptime=t('sshStatus.duration',{days:Math.floor(s.uptime/86400),hours:Math.floor(s.uptime/3600)%24,minutes:Math.floor(s.uptime/60)%60});
  return <div data-ssh-sample className="ssh-results">
    <dl className="ssh-metrics">{[
      ['cpu',pct(s.cpu)],['memory',span(s.memory)],['swap',s.swap.total?span(s.swap):t('sshStatus.noSwap')],
      ['load',s.load.map(x=>number.format(x)).join(' / ')],['uptime',uptime]
    ].map(([key,value])=><div key={key}><dt>{t('sshStatus.'+key)}</dt><dd data-ssh-metric={key}>{value}</dd></div>)}</dl>
    <h3>{t('sshStatus.disks')}</h3>
    {s.disks.length?<table data-ssh-disks><caption className="ssh-sr">{t('sshStatus.disks')}</caption><thead><tr>
      {['mount','used','total'].map(k=><th key={k} scope="col">{t('sshStatus.'+k)}</th>)}</tr></thead>
      <tbody>{s.disks.map((d,i)=><tr key={i}><th scope="row">{d.mount}</th><td>{bytes(d.used)}</td><td>{bytes(d.total)}</td></tr>)}</tbody></table>
      :<p>{t('sshStatus.noDisks')}</p>}
    <h3>{t('sshStatus.processes')}</h3>
    {s.processes.length?<table data-ssh-processes><caption className="ssh-sr">{t('sshStatus.processes')}</caption><thead><tr>
      {['pid','process','lifetimeCpu','rss'].map(k=><th key={k} scope="col">{t('sshStatus.'+k)}</th>)}</tr></thead>
      <tbody>{s.processes.map(p=><tr key={p.pid}><td>{p.pid}</td><th scope="row">{p.name}</th><td>{pct(p.cpu)}</td><td>{bytes(p.memory)}</td></tr>)}</tbody></table>
      :<p>{t('sshStatus.noProcesses')}</p>}
  </div>;
}
export function SshReading({api,id,seed}:{api:SshApi;id:string;seed:SshSample|null}){
  const {t}=useTranslation();
  const [state,setState]=useState<Reading>({sample:seed,checking:!seed,error:''});
  const [now,setNow]=useState(Date.now);
  useEffect(()=>samplerFor(api).watch(id,seed&&Date.now()-seed.at<STALE_MS?seed:null,setState),[api,id,seed]);
  const at=state.sample?.at;
  useEffect(()=>{
    if(at===undefined)return;
    setNow(Date.now());const timer=setTimeout(()=>setNow(Date.now()),Math.max(0,Math.min(STALE_MS,at+STALE_MS-Date.now())));
    return()=>clearTimeout(timer);
  },[at]);
  const old=!!state.sample&&Math.max(now,Date.now())-state.sample.at>=STALE_MS;
  return <section className="settings-card" data-ssh-reading={id}>
    <div className="ssh-actions"><button type="button" data-ssh-refresh disabled={state.checking}
      onClick={()=>samplerFor(api).refresh()}>{t('sshStatus.refresh')}</button>
      {(state.checking||!state.error)&&<span>{t(state.checking?'sshStatus.reading':'sshStatus.pollHint')}</span>}</div>
    {state.error&&<p role="alert" data-ssh-error={state.error}>{t('sshStatus.errors.'+state.error)}</p>}
    {state.sample&&<><p>{t('sshStatus.observed')} · <time data-ssh-at dateTime={new Date(state.sample.at).toISOString()}>{new Date(state.sample.at).toLocaleString()}</time></p>
      {old?<p role="status" data-ssh-stale>{t('sshStatus.stale')}</p>:<SshMeasurements sample={state.sample}/>}</>}
  </section>;
}
export default function SshStatusPage({mode}:{mode?:'status'|'settings'}={}){
  const {t}=useTranslation();
  const api=window.notchCandidate?.sshStatus;
  if(api&&mode)return <ServerDashboard api={api} details={sample=><SshMeasurements sample={sample}/>}/>;
  if(api)return <SshHostsPage api={api} mode={mode}/>;
  return <div className="max-expand-settings-panel ssh-page" data-ssh-page>
    <header className="ssh-heading"><h2>{t('maxExpand.nav.serverStatus')}</h2></header>
    <p role="alert" data-ssh-error="ssh_unavailable">{t('sshStatus.errors.ssh_unavailable')}</p>
  </div>;
}
export function SshHostsPage({api,mode}:{api:SshApi;mode?:'status'|'settings'}){
  const {t}=useTranslation();
  const session=sshSessionFor(api);
  const {draft,hosts,selected:id,seed,adding,removing,removeError:error,loaded,loadError}=useSshSession(session);
  const [confirm,setConfirm]=useState<string|null>(null);
  useEffect(()=>{void session.load();},[session]);
  const selected=hosts.find(h=>h.id===id);
  const opener=useRef<HTMLButtonElement>(null),wasOpen=useRef(false);
  useLayoutEffect(()=>{
    if(wasOpen.current&&!adding)opener.current?.focus({preventScroll:true});
    wasOpen.current=adding;
  },[adding]);
  const open=()=>{setConfirm(null);session.add();};
  const setupButton=<button type="button" ref={opener} data-ssh-open-setup
        data-ssh-add={selected?'':undefined} aria-haspopup="dialog" disabled={removing} onClick={open}>
        {t(selected?'sshStatus.addServer':'sshStatus.serverSettings')}</button>;
  return <div className="max-expand-settings-panel ssh-page" data-ssh-page>
    {!mode&&selected&&<header className="ssh-heading"><h2>{t('maxExpand.nav.serverStatus')}</h2></header>}
    {loadError&&<div>
      <p role="alert" data-ssh-error={loadError}>{t('sshStatus.errors.'+loadError)}</p>
      <button type="button" data-ssh-retry onClick={()=>void session.load()}>{t('sshStatus.retry')}</button>
    </div>}
    {!loaded&&!loadError&&!adding&&<p role="status">{t('sshStatus.loading')}</p>}
    {loaded&&<>
      {!!hosts.length&&<div className="ssh-actions"><label>{t('sshStatus.savedHosts')}
        <select data-ssh-host-select value={id} disabled={removing||adding} onChange={e=>{setConfirm(null);session.select(e.target.value);}}>
          {hosts.map(h=><option key={h.id} value={h.id}>{h.user}@{h.host} · {h.port}</option>)}
        </select></label>
      </div>}
      {selected?<>
        {mode!=='settings'&&confirm!==id&&<SshReading key={id} api={api} id={id} seed={seed}/>}
        {mode!=='status'&&<div className="ssh-actions">{confirm===id?<><p>{t('sshStatus.removeHint',{user:selected.user,host:selected.host,port:selected.port})}</p>
          <button type="button" data-ssh-confirm-remove disabled={removing} onClick={async()=>{await session.remove(id);setConfirm(null);}}>{t('sshStatus.confirmRemove')}</button>
          <button type="button" disabled={removing} onClick={()=>setConfirm(null)}>{t('sshStatus.cancel')}</button>
        </>:<button type="button" data-ssh-remove disabled={removing||draft.pending==='connect'} onClick={()=>setConfirm(id)}>{t('sshStatus.remove')}</button>}</div>}
      </>:<div className="ssh-empty-state"><p data-ssh-empty>{t('sshStatus.empty')}</p>{mode!=='status'&&setupButton}</div>}
      {error&&<p role="alert" data-ssh-error={error}>{t('sshStatus.errors.'+error)}</p>}
      {mode!=='status'&&selected&&<div className="ssh-actions">{setupButton}</div>}
    </>}
    {mode!=='status'&&adding&&<SshSetup session={session}/>}
  </div>;
}
