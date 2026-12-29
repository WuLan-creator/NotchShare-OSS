/* eIsland - https://github.com/JNTMTMTM/eIsland
 * Copyright (C) 2026 JNTMTMTM and pyisland.com. GPL-3.0-or-later.
 */
/** @file WebsiteStatus.tsx @description Authenticated website health in the original settings layout. @author Codex */
import { WebsiteImport,WebsiteFeedManagement } from './WebsiteImport';
import WebsiteConnections from './WebsiteConnections';
import { canRequestSiteRepair,websiteIssues, type DetailField,type SiteIssue } from './websiteIssues';
import './websiteStatus.css';
import { MonitorPanel } from './MonitorPanel';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { HookStatus,WebsiteEmpty,WebsiteSetup } from './WebsiteSetup';
import { websiteCopy } from './websiteSetupStrings';
import { useNotchShare } from '../states/maxExpand/components/notchShare/useNotchShare';
import type { PublicSiteMode, PublicSitesView, Response, SiteIssueTarget } from '@notchshare/../sdk/candidate';

/** Local public endpoints have their own fixed capabilities and observation timestamps. */
export function PublicSiteList({ view, readOnly=false, variant='all', language='en-US' }: {
  view?: PublicSitesView; readOnly?:boolean; variant?:'all'|'url'|'json'; language?:string;
}) {
  const { t } = useTranslation();
  const quick=variant==='url', copy=websiteCopy(language);
  const [url, setUrl] = useState('');
  const [mode, setMode] = useState<PublicSiteMode>(variant==='json'?'json':'http');
  const [error, setError] = useState('');
  const [adding, setAdding] = useState(false);
  const api = typeof window==='undefined'?undefined:window.notchCandidate?.publicSites;
  const time = (ms: number) => new Date(ms).toLocaleString();
  async function perform(call: () => Promise<Response<boolean>>) {
    setError('');
    try {
      const reply = await call();
      if (reply.ok) return true;
      const known = ['url', 'duplicate', 'limit', 'storage', 'missing'];
      const reason = reply.error?.replace(/^public_sites_/, '') || '';
      setError(known.includes(reason) ? reason : 'operation');
    } catch { setError('operation'); }
    return false;
  }
  return <section aria-label={t('publicSites.title')}>
    {variant==='all'&&<h3 className="settings-card-title">{t('publicSites.title')}</h3>}
    {!readOnly&&<>
    {api ? <form className={quick?'web-form':undefined} onSubmit={async event => {
      event.preventDefault();
      if (adding||!url.trim()) return;
      setAdding(true);
      const value=url.trim();
      const address=quick&&!value.includes('://')?'https://'+value:value;
      if (await perform(() => api.add(address, mode))) setUrl('');
      setAdding(false);
    }}>
      {quick?<input type="text" autoComplete="off" spellCheck={false} required maxLength={1024} dir="ltr"
        disabled={adding} aria-label={copy.address} placeholder="https://example.com" inputMode="url"
        value={url} onChange={event=>setUrl(event.target.value)}/>:<label className="settings-field"><span>{t('publicSites.url')}</span>
        <input className="settings-field-input" type="url" autoComplete="off" spellCheck={false} required maxLength={1024}
          value={url} onChange={event => setUrl(event.target.value)} /></label>}
      {variant==='all'&&<label className="settings-field"><span>{t('publicSites.source')}</span>
        <select value={mode} onChange={event => setMode(event.target.value === 'json' ? 'json' : 'http')}>
          <option value="http">{t('publicSites.http')}</option><option value="json">{t('publicSites.json')}</option>
        </select></label>}
      <button className={quick?'primary':'settings-button'} disabled={!url.trim() || adding}>
        {quick?(adding?copy.checking:copy.start):t('publicSites.add')}</button>
    </form> : <p role="status">{t('publicSites.error.operation')}</p>}
    {!quick&&<details><summary>{t('publicSites.protocol')}</summary>
      <p className="max-expand-settings-desc">{t('publicSites.instructions')}</p>
      <p className="max-expand-settings-desc">{t('publicSites.scope')}</p>
      <code>{'{"version":1,"status":"ok","observed_at":"2026-01-01T00:00:00Z","ttl_seconds":300}'}</code>
      <p>{t('publicSites.contract')}</p></details>}
    </>}
    {error && <p role="alert">{t('publicSites.error.' + error)}</p>}
    {view?.storageError && <p role="alert">{t('publicSites.error.storage')}</p>}
    <div className={quick?'web-list':'settings-cards'}>{view?.sites.map(site => {
      if(variant!=='all'&&site.mode!==mode)return null;
      const online=site.mode==='http'&&site.status==='healthy';
      const restricted=site.mode==='http'&&site.status==='auth'&&[401,403,407].includes(site.code??0);
      const current=site.checking?t('publicSites.checking'):online?t('publicSites.online'):
        restricted?t('publicSites.restricted'):t('publicSites.status.'+site.status);
      const evidence=<>
      <p>{t('publicSites.' + site.mode)} · {t('publicSites.current', {status:current})}</p>
      {!site.checking && site.status !== 'local_offline' && site.status !== 'interrupted' && site.responseMs != null &&
        <p>{t('publicSites.latency', {ms:site.responseMs})}{site.code !== null && ' · HTTP ' + site.code}</p>}
      {!site.checking && online && site.loginRedirect && <p>{t('publicSites.loginRedirect')}</p>}
      {!site.checking && restricted && <p>{t('publicSites.restrictionNote')}</p>}
      {site.checked !== null && site.responseMs === null && <p>{t('publicSites.noLatency')}</p>}
      {site.checked !== null && <p>{t('publicSites.checked', {time:time(site.checked), count:site.failures})}</p>}
      {site.status === 'stale' && site.observed !== null && site.expires !== null &&
        <p>{t('publicSites.sample', {at:time(site.observed), until:time(site.expires)})}</p>}
      {site.lastValid ? <div>
        <p>{t('publicSites.previous', {at:time(site.lastValid.checked), status:t('publicSites.status.' + site.lastValid.status),
          code:site.lastValid.code, ms:site.lastValid.responseMs})}</p>
        {site.lastValid.expires !== null && site.lastValid.observed !== null &&
          <p>{t('publicSites.sample', {at:time(site.lastValid.observed), until:time(site.lastValid.expires)})}
            {Date.now() >= site.lastValid.expires && ' · ' + t('publicSites.status.stale')}</p>}
      </div> : <p>{t('publicSites.noSample')}</p>}
      {!restricted && site.event && <p role="status">{site.event.kind === 'recovered' && site.event.openedAt !== null
        ? t('publicSites.recoverySpan', {from:time(site.event.openedAt), time:time(site.event.at)})
        : t('publicSites.' + site.event.kind, {time:time(site.event.at)})}</p>}
      {api && <>
        <button type="button" className="settings-button" disabled={site.checking} onClick={() => void perform(() => api.check(site.id))}>
          {t(site.checking ? 'publicSites.checking' : 'publicSites.check')}</button>
        {!readOnly&&<button type="button" className="settings-button" onClick={() => void perform(() => api.remove(site.id))}>{t('publicSites.remove')}</button>}
      </>}
      </>;
      return <article key={site.id} className={quick?'web-entry':'settings-card'} data-public-site-state={site.status}>
        {quick?<details>
          <summary className="web-line">
            <span className="web-name" dir="ltr" title={site.url}>{site.url}</span>
            <span className="web-pill" data-online={!site.checking&&online} data-alert={!restricted&&site.alerted}>
              {current}
              {!site.checking&&(online||restricted)&&site.responseMs!=null&&' · '+site.responseMs+' ms'}
            </span>
            <span className="web-details">{copy.details}</span>
          </summary>
          <div className="web-evidence"><p className="web-address" dir="ltr">{site.url}</p>{evidence}</div>
        </details>:<>
          <div className="settings-card-title" style={{overflowWrap:'anywhere'}}>{site.url}</div>
          {evidence}
        </>}
      </article>;
    })}</div>
  </section>;
}

export default function WebsiteStatus({issue,mode,language='en-US',noticesMuted,children,configure}: {
  issue?:SiteIssueTarget;mode?:'status'|'settings';language?:string;noticesMuted?:boolean;children?:ReactNode;configure?:()=>void;
} = {}) {
  const {t}=useTranslation();
  const {state,act,error}=useNotchShare();
  const [repairFailed,setRepairFailed]=useState(false),[busy,setBusy]=useState(''),[requested,setRequested]=useState(''),[query,setQuery]=useState('');
  const [manageMounted,setManageMounted]=useState(false),[,refreshTime]=useState(0);
  const [manual,setManual]=useState<{key:string;message:string}|null>(null);
  const [opening,setOpening]=useState(false),openingRef=useRef(false);
  const target=useRef<HTMLElement>(null),located=useRef<SiteIssueTarget>(undefined);
  const {issues,gaps,nextExpiry}=websiteIssues(state?.modules?.views['server-ops']?.servers||[]);
  const portals=state?.websiteVerification;
  const now=Date.now();
  const expiry=Math.min(nextExpiry,...Object.values(portals??{}).map(p=>p.imageExpires*1000).filter(at=>at>now));
  useEffect(()=>{
    if(!Number.isFinite(expiry))return;
    const timer=setTimeout(()=>refreshTime(n=>n+1),Math.max(0,expiry-Date.now()));
    return ()=>clearTimeout(timer);
  },[expiry]);
  useEffect(()=>{
    if(!issue||!state||located.current===issue)return;
    if(query){setQuery('');return;}
    if(!target.current)return;
    located.current=issue;
    target.current.focus();
  },[issue,query,state]);
  const openManual=typeof window==='undefined'?undefined:window.notchCandidate?.websiteManualVerification;
  async function verify(row:SiteIssue){
    if(!openManual||openingRef.current)return;
    const key=row.sourceId+'/'+row.site.site_id;
    openingRef.current=true;setOpening(true);setManual(null);
    try{
      const result=await openManual(row.sourceId,row.site.site_id);
      if(result.ok){
        if(result.result==='opened')setManual({key,message:'opened'});
      }else{
        const known=['invalid_target','unauthorized','offline','unavailable','unconfigured','browser_failed'];
        const reason=result.error||'';
        setManual({key,message:known.includes(reason)?reason:'browser_failed'});
      }
    }catch{setManual({key,message:'browser_failed'});}
    finally{openingRef.current=false;setOpening(false);}
  }
  const term=query.trim().toLocaleLowerCase();
  const matches=issues.filter(i=>!term||[i.site.name,i.reason,i.label,i.source].some(v=>v.toLocaleLowerCase().includes(term)));
  const time=(v:string|null)=>v?new Date(v).toLocaleString():t('notchSites.noEvidence');
  const feeds=state?.websiteFeeds??[];
  function detail(row:SiteIssue,k:DetailField){
    const site=row.site,value=site[k];
    if(k==='component')return site.component?(['access','fetch','parse','ingest','attachment','scheduler','platform'].includes(site.component)?t('notchSites.components.'+site.component):site.component):t('notchSites.noEvidence');
    if(k==='last_success_at'||k==='next_expected_at')return time(site[k]);
    if(typeof value!=='number'||!Number.isFinite(value))return t('notchSites.noEvidence');
    return k==='latency_ms'?value+' ms':String(value);
  }
  const detailLabels={component:'notchSites.component',last_success_at:'notchSites.lastSuccess',next_expected_at:'notchSites.next',
    http_status:'wiImport.httpStatus',latency_ms:'wiImport.latency',consecutive_failures:'wiImport.failures'};
  async function request(row:SiteIssue){
    if(!canRequestSiteRepair(row)||!row.incident||busy)return;
    const id=row.incident.incident_id,key=row.sourceId+'/'+id;
    setBusy(key);setRequested('');setRepairFailed(false);
    try{if(await act('module_action',{module:'server-ops',name:'repair_request',data:{server:row.sourceId,incident_id:id,request_id:crypto.randomUUID()}}))setRequested(key);else setRepairFailed(true);}
    finally{setBusy('');}
  }
  const copy=websiteCopy(language);
  const locked=state?.siteV2?.locked||state?.clipboard?.locked;
  if(mode==='settings'){
    return <WebsiteSetup copy={copy} webhook={state?.webhook} muted={noticesMuted}
      locked={locked?t('siteV2.locked'):undefined}
      addresses={<PublicSiteList view={state?.publicSites} variant="url" language={language}/>}>
      {state?.siteV2&&<WebsiteConnections view={state.siteV2} settings/>}
      <WebsiteImport/>
      <WebsiteFeedManagement feeds={feeds}/>
      {state?.monitorSourcesError&&<p role="alert">{t('monitor.error.storage')}</p>}
      <MonitorPanel sources={state?.monitorSources?.sources||[]}/>
      <details><summary>{copy.healthJson}</summary><PublicSiteList view={state?.publicSites} variant="json"/></details>
      {children}
    </WebsiteSetup>;
  }
  const legacy=mode!=='status'||!!state?.modules?.views['server-ops']?.servers.length||!!feeds.length;
  const v2=state?.siteV2;
  const connected=!!(v2?.sources.length||v2?.readOnly?.total||v2?.error);
  const hooked=!!state?.webhook?.links.length;
  const empty=!legacy&&!connected&&!hooked&&!state?.monitorSources?.sources.length&&!state?.publicSites?.sites.length;
  if(mode==='status'&&locked)return <p role="status">{t('siteV2.locked')}</p>;
  return <section className="max-expand-settings-section notchshare-native wi-site-status" data-website-status>
    {mode==='status'&&state&&!error&&empty&&<WebsiteEmpty copy={copy} configure={configure}/>}
    {mode==='status'&&v2&&connected&&<WebsiteConnections view={v2} settings={false}/>}
    {mode==='status'&&hooked&&state?.webhook&&<HookStatus view={state.webhook} copy={copy} language={language}/>}
    {mode!=='status'&&<WebsiteImport/>}
    {!state&&!error&&<p role="status">{t('notchShare.starting')}</p>}
    {!state&&error&&<p role="alert" data-site-gap="missing">{t('wiSite.readFailure')}</p>}
    {legacy&&<>
    <section data-site-incidents aria-labelledby="wi-site-incidents-title">
      <h3 className="settings-card-title" id="wi-site-incidents-title">{t('wiSite.issues')}{issues.length>0&&<span className="wi-site-count">{issues.length}</span>}</h3>
      {state&&!issues.length&&!gaps.length&&<p data-site-no-issues>{t('wiSite.noIssues')}</p>}
      {!!issues.length&&(issues.length>5||query)&&<label className="settings-field">
        <span className="settings-field-label">{t('notchSites.search')}</span>
        <input data-site-search className="settings-field-input" value={query} onChange={e=>setQuery(e.target.value)}/></label>}
      {!!issues.length&&!matches.length&&<p>{t('wiSite.noMatches')}</p>}
      <div className="settings-cards">{matches.map(row=>{
        const {sourceId,source,site,incident,attempt}=row,key=sourceId+'/'+site.site_id,action=sourceId+'/'+incident?.incident_id;
        const selected=issue?.server===sourceId&&issue.site===site.site_id;
        const waiting=site.status==='waiting_verification'&&site.display_status==='waiting_verification'&&site.reason_code!=='queue_deferred';
        const safe=site.site_id.length>0&&site.site_id.length<=96&&!/[^a-z0-9_]/.test(site.site_id);
        const portal=portals?.[sourceId];
        const image=site.site_id==='b2b_center'&&!!portal&&portal.imageExpires*1000>now;
        return <article className="settings-card wi-site-issue" key={key} ref={selected?target:undefined} tabIndex={selected?-1:undefined}
          aria-label={site.name} data-site-id={site.site_id} data-site-source={sourceId} data-site-state={site.display_status} data-site-kind={row.kind} data-site-reason-code={site.reason_code}>
          <div className="wi-site-issue-title"><strong>{site.name}</strong><span>{t(row.kind==='degraded'||row.kind==='failed'?'notchSites.status.'+row.kind:'wiSite.'+row.kind)}</span></div>
          <p data-site-reason>{row.label?<><span data-site-reason-label>{row.label}</span>{row.reason!==row.label&&' '+row.reason}</>:row.reason||t('wiSite.reasonMissing')}</p>
          {row.kind==='login'&&<p className="wi-site-login" data-site-login-hint>{t('wiSite.loginHint')}</p>}
          {waiting&&portal?.online&&(safe&&openManual&&(image||portal.portal)
            ? <button type="button" className="settings-button wi-site-manual" disabled={opening} data-site-manual={image?'desktop':'web'}
                onClick={()=>void verify(row)}>{t(image?'wiSite.manual.desktop':'wiSite.manual.open')}</button>
            : <p className="wi-site-login" data-site-manual-unavailable>{t(safe?'wiSite.manual.unconfigured':'wiSite.manual.invalid_target')}</p>)}
          {manual?.key===key&&waiting&&<p role={manual.message==='opened'?'status':'alert'} data-site-manual-result={manual.message}>{t('wiSite.manual.'+manual.message)}</p>}
          <details><summary>{t(incident&&!sourceId.startsWith('feed-')?'notchSites.details':'wiSite.observation')}{attempt&&' · '+t('notchSites.repair.'+attempt.state)}</summary>
            <p>{source} · {t('notchSites.observed')} · {time(site.observed_at)}</p>
            {row.detailFields.map(k=><p key={k} data-site-detail-field={k}>{t(detailLabels[k])} · {detail(row,k)}</p>)}
            {incident?.reason_text&&incident.reason_text!==row.reason&&<p>{t('notchSites.incident')} · {incident.reason_text}</p>}
            {attempt&&<p role="status">{t('notchSites.repairLabel')} · {t('notchSites.repair.'+attempt.state)}<br/>{attempt.summary}<br/>{t('notchSites.mailLabel')} · {t('notchSites.mail.'+attempt.mail_status)}</p>}
            {canRequestSiteRepair(row)&&<button data-site-repair className="settings-button" disabled={!!busy||requested===action} onClick={()=>void request(row)}>{t(busy===action?'notchSites.requesting':requested===action?'notchSites.requested':'notchSites.request')}</button>}
          </details>
        </article>;
      })}</div>
    </section>
    {!!gaps.length&&state&&<section className="wi-site-evidence" data-site-evidence aria-labelledby="wi-site-evidence-title">
      <h3 className="settings-card-title" id="wi-site-evidence-title">{t('wiSite.evidence')}</h3>
      <ul>{gaps.map(g=><li key={g.sourceId+'/'+g.kind} data-site-gap={g.kind} data-site-source={g.sourceId}>
        {g.sites?.length?<details><summary>{g.source} · {t('wiSite.gap.'+g.kind,{n:g.count})}</summary>
          <ul>{g.sites.map(s=><li key={s.site_id} data-site-gap-id={s.site_id}>{s.name}</li>)}</ul></details>:
          <>{g.source&&<strong>{g.source} · </strong>}{t('wiSite.gap.'+g.kind,{n:g.count})}</>}</li>)}</ul>
    </section>}
    {state?.modules?.siteError&&state.modules.views['server-ops']?.servers.some(s=>s.allowed)&&<p role="alert">{t('notchSites.bridgeError')}</p>}
    {error&&repairFailed&&<p role="alert">{error}</p>}
    </>}
    {mode==='status'&&<>
      {!!state?.monitorSources?.sources.length&&<MonitorPanel sources={state.monitorSources.sources} readOnly/>}
      {!!state?.publicSites?.sites.length&&<PublicSiteList view={state.publicSites} readOnly/>}
      {state?.monitorSourcesError&&<p role="alert">{t('monitor.error.storage')}</p>}
      {state?.publicSites?.storageError&&!state.publicSites.sites.length&&<p role="alert">{t('publicSites.error.storage')}</p>}
    </>}
    {mode!=='status'&&<details className="wi-site-management" data-site-management onToggle={e=>{if(e.currentTarget.open)setManageMounted(true);}}>
      <summary>{t('wiImport.management')}</summary>
      {manageMounted&&<>
        <WebsiteFeedManagement feeds={feeds}/>
        {state?.monitorSourcesError&&<p role="alert">{t('monitor.error.storage')}</p>}
        <MonitorPanel sources={state?.monitorSources?.sources||[]}/>
        <details><summary>{t('publicSites.title')}</summary><PublicSiteList view={state?.publicSites}/></details>
        {state?.publicSites?.storageError&&<p role="alert">{t('publicSites.error.storage')}</p>}
      </>}
    </details>}
  </section>;
}
