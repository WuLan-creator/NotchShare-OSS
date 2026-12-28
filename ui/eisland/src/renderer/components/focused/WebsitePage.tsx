/* eIsland · GPL-3.0-or-later. */
import {lazy,Suspense,useEffect,useState} from 'react';
import {useTranslation} from 'react-i18next';
import {useNotchShare} from '../states/maxExpand/components/notchShare/useNotchShare';
import {Expanded as Requests} from '@notchshare/../../modules/server-ops/ui/Expanded';
import {SECTION_ROUTE,takeSiteIssue,takeSiteSection,type SiteSection} from './monitorNavigation';
import type {SiteIssueTarget,WebsiteManualTask} from '@notchshare/../sdk/candidate';
const Status=lazy(()=>import('./WebsiteStatus'));
const History=lazy(()=>import('./VerificationChat'));
const labels={status:'wiSite.runtime',requests:'wiSite.verify'};
let lastManual:SiteSection='status';

function ManualWebsiteTask({task}: {task:WebsiteManualTask}) {
  const {t}=useTranslation();
  const [busy,setBusy]=useState<'open'|'mute'|null>(null),[error,setError]=useState('');
  const open=window.notchCandidate?.websiteManualVerification;
  const mute=window.notchCandidate?.websiteMuteVerification;
  async function run(action:'open'|'mute'){
    const request=action==='open'?open:mute;
    if(!request||busy)return;
    const failure=action==='open'?'wiSite.manualFailure':'wiSite.manualMuteFailure';
    setBusy(action);setError('');
    try{
      const response=await request(task.source,task.site);
      if(!response.ok)setError(failure);
    }catch{setError(failure);}
    finally{setBusy(null);}
  }
  return <article className="incoming module-request" data-website-manual-task={task.kind} data-website-manual-site={task.site}>
    <div className="heading"><strong>{task.name}</strong>
      <span role="status">{t(task.kind==='login'?'wiSite.manualLogin':'wiSite.manualVerify')}</span></div>
    <p>{t(task.attention ? (task.kind==='login'?'wiSite.manualLoginPrompt':'wiSite.manualVerifyPrompt') : 'wiSite.manualOpened')}</p>
    {(!task.canOpen||!open)&&<p role="status">{t('wiSite.manualUnconfigured')}</p>}
    <div className="wi-manual-actions">
      {task.canOpen&&open&&<button className="settings-button" type="button" disabled={!!busy} onClick={()=>void run('open')}>{t(busy==='open'?'wiSite.manualOpening':'wiSite.manualOpen')}</button>}
      {mute&&<button className="settings-button" type="button" data-website-mute disabled={!!busy} onClick={()=>void run('mute')}>{t('wiSite.manualMute')}</button>}
    </div>
    {error&&<p role="alert">{t(error)}</p>}
  </article>;
}

export default function WebsitePage({workspace=false,language,configure}:{workspace?:boolean;language?:string;configure?:()=>void}={}){
  const {t}=useTranslation(),{state,report,error}=useNotchShare();
  const [tab,setTab]=useState<SiteSection>(lastManual);
  const [issue,setIssue]=useState<SiteIssueTarget>();
  function select(s:SiteSection,target?:SiteIssueTarget){setTab(s);setIssue(target)}
  useEffect(()=>{const consume=()=>{const s=takeSiteSection();if(s)select(s,takeSiteIssue())};consume();window.addEventListener(SECTION_ROUTE,consume);return()=>window.removeEventListener(SECTION_ROUTE,consume)},[]);
  const summary=state?.modules?.items.find(m=>m.id==='server-ops'),view=state?.modules?.views['server-ops'];
  const manualView=view?.servers.some(s=>s.id.startsWith('feed-'))?{...view,
    servers:view.servers.map(s=>s.id.startsWith('feed-')?{...s,online:s.online&&s.manualOnline===true}:s),
    requests:view.requests.filter(r=>!r.server.startsWith('feed-')||state?.websiteFeeds?.some(f=>f.id===r.server&&f.manual))
  }:view;
  const tasks=state?.websiteManualTasks??[];
  const props=summary?{summary,view:manualView,sdk:window.notchCandidate,focusRequest:state?.modules?.focusRequest||0,standalone:true,report:(s:string)=>report({ok:!s,result:true,error:s})}:null;
  return <div className="wi-site-page notchshare-native">
    <nav aria-label={t('notchSites.title')} className="wi-site-sections">
      {(['status','requests'] as const).map(key=><button key={key} type="button" data-site-tab={key}
        aria-current={tab===key?'page':undefined}
        onClick={()=>{lastManual=key;select(key)}}>{t(labels[key])}</button>)}
    </nav>
    <div key={tab} className="max-expand-settings-panel wi-site-content" data-site-section={tab}>
      {error&&<p role="alert">{error}</p>}
      {tab==='status'&&<Suspense fallback={<p>{t('notchShare.starting')}</p>}>
        <Status issue={issue} mode={workspace?'status':undefined} language={language} configure={configure}/>
      </Suspense>}
      {tab==='requests'&&<div className="wi-verification-grid">
        <section className="wi-verification-group" aria-labelledby="wi-verification-pending" data-verification-pending>
          <h3 id="wi-verification-pending">{t('wiSite.pendingGroup')}</h3>
          {props?.summary.enabled&&(!tasks.length||!!manualView?.requests.length||!!manualView?.jobs?.length) && <Requests {...props} hasWebsiteTasks={tasks.length>0}/>}
          {!props?.summary.enabled&&!tasks.length&&<p>{t('wi.disabled')}</p>}
          {tasks.map(task=><ManualWebsiteTask key={task.source+'/'+task.site} task={task}/>)}
        </section>
        <section className="wi-verification-group" aria-labelledby="wi-verification-records" data-verification-history>
          <h3 id="wi-verification-records">{t('notchVerification.records')}</h3>
          <Suspense fallback={<p>{t('notchVerification.loading')}</p>}><History/></Suspense>
        </section>
      </div>}
    </div>
  </div>;
}
