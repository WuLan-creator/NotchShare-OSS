import {reminders} from './reminder-data';
import {MailAlerts} from './MailAlerts';
import {openSiteSection} from '../focused/monitorNavigation';
import {lazy,Suspense,useEffect,useState} from 'react';
import ToolLayout from './ToolLayout';
import {labels as toolLabels} from '../../../../../app/island-studio/tool-view.mjs';
import {suites,timerText} from '../../../../../app/island-studio/tool-model.mjs';
import type {ToolboxSidebarKey} from '../states/maxExpand/components/toolbox/types';
import {RemotePanel,windowsRemoteTarget} from '@notchshare/remote-panel';
import {ServerStatus} from '@notchshare/server-status';
import {t} from './strings';
import {Button,Empty,Row,Section,Toggle,platform,tName,type Data} from './shared';
import '../focused/native-additions.css';
import '../focused/wisland.css';
import '../focused/verification.css';
import '../states/maxExpand/components/notchShare/notchShare.css';
const Todo=lazy(()=>import('../states/maxExpand/components/todo/components/TodoTab').then(m=>({default:m.TodoTab})));
const Picker=lazy(()=>import('../states/maxExpand/components/todo/components/TodoDeadlinePicker').then(m=>({default:m.TodoDeadlinePicker})));
const Sites=lazy(()=>import('../focused/WebsitePage'));
const Ssh=lazy(()=>import('../focused/SshStatusPage'));
const Assistant=lazy(()=>import('../focused/FocusedAssistant'));
const Calculator=lazy(()=>import('../states/maxExpand/components/calculator/components/CalculatorTab').then(m=>({default:m.CalculatorTab})));
const Clock=lazy(()=>import('../states/maxExpand/components/worldClock/components/WorldClockTab').then(m=>({default:m.WorldClockTab})));
const Toolbox=lazy(()=>import('../states/maxExpand/components/toolbox').then(m=>({default:m.ToolboxTab})));
const Favorites=lazy(()=>import('../states/maxExpand/components/urlFavorites').then(m=>({default:m.UrlFavoritesTab})));
export function Remote({data,settings=false}:{data:Data;settings?:boolean}){
  const {state,report,act}=data;
  const remote=state.remote,access=state.sharing?.permissions;
  const grants=data.pref.platform==='win32'&&Array.isArray(remote?.console_grants)?remote.console_grants:undefined;
  const windowsModes=(remote?.platform==='linux'||remote?.platform==='darwin')&&
    (remote.windows_modes==='desktop'||remote.windows_modes==='rdp');
  const showModes=windowsModes&&state.peers.some(windowsRemoteTarget);
  const needsAccess=data.pref.platform==='darwin'&&(!access?.screen||!access?.accessibility||!access?.input);
  const [busy,setBusy]=useState(false);
  async function change(enabled:boolean){
    setBusy(true);
    try{await act('remote_desktop_setup',{enabled});}finally{setBusy(false);}
  }
  async function grant(peer:string,enabled:boolean){
    setBusy(true);
    try{await act('remote_console_grant',{peer,enabled});}finally{setBusy(false);}
  }
  return <>
    {settings&&remote?.console_available&&<div className="box">
      <Row title={t(grants?'consoleHostControl':'consoleRequests')} detail={t(grants?'consoleHostDetail':needsAccess?'consoleNeedsSystem':'consoleWaiting')} icon="remote">
        <Toggle label={grants?'consoleHostControl':'consoleRequests'} on={!!remote.console_enabled}
          disabled={busy||remote.setting||(!remote.console_enabled&&needsAccess)} change={v=>void change(v)}/>
      </Row>
    </div>}
    {settings&&grants&&remote?.console_available&&<>
      <Section title="consoleAccess"/>
      {remote.console_grant_error&&<p role="alert" className="note warn">{t('consoleFailure')}</p>}
      <div className="box" role="group" aria-label={t('consoleAccess')} aria-busy={busy}>
        {!state.peers.length&&<Row title={t('consoleNoPeers')} icon="devices"/>}
        {state.peers.map(peer=>{
          const allowed=remote.console_enabled&&grants.includes(peer.id);
          const title=tName(peer.name,data.pref.showName);
          const suffix=peer.id.slice(-8).toUpperCase();
          const label=allowed?'consoleRevoke':'consoleGrant';
          return <Row key={peer.id} title={<bdi>{title}</bdi>} icon="devices"
            detail={<>{platform(peer.system?.platform)} · <bdi dir="ltr">…{suffix}</bdi></>}>
            <span className={allowed?'pill good':'pill'}>{t(allowed?'consoleApproved':remote.console_enabled?'consoleAsk':'consoleOff')}</span>
            <Button label={label} aria-label={t(label)+' · '+title+' · '+suffix}
              disabled={!remote.console_enabled||busy||remote.setting} onClick={()=>void grant(peer.id,!allowed)}/>
          </Row>;
        })}
      </div>
      <p className="note">{t('consoleAccessDetail')}<br/>{t('consoleTravel')}</p>
    </>}
    <div className="legacy notchshare-native">
    {!settings&&!(remote?.credential||remote?.controller&&remote.controller.state!=='ended')&&
      <p className="note">{t(showModes?'windowsModesHint':data.pref.platform==='darwin'?'macRemote':'manualRemote')}</p>}
    {settings&&!grants&&!windowsModes&&data.pref.platform!=='darwin'&&
      <p className="note">{t(data.pref.platform==='win32'?'consoleWindowsHint':'manualRemote')}</p>}
    {!settings&&!state.peers.length&&<Empty title="noPeers" icon="devices"/>}
    <RemotePanel state={state} report={report} scope={settings?'settings':'session'}
      windowsText={windowsModes?{rdp:t('windowsRdp'),desktop:t('windowsDesktop'),offline:t('windowsModeOffline'),
        rdpOffline:t('windowsRdpOffline'),desktopOffline:t('windowsDesktopOffline'),scope:t('consoleScope'),
        forget:t('windowsForget'),forgotten:t('windowsForgotten'),login:t('windowsLogin')}:undefined}
      consoleText={grants?{scope:t('consoleScope'),authorized:t('consoleRdpApproved'),revoke:t('consoleRdpRevoke')}:undefined}/>
    </div>
  </>;
}
function Widgets({data,tool}:{data:Data;tool:string}){
  const {state,act}=data;
  const current=state.widgets?.note??'';
  const [draft,setDraft]=useState<{text:string;original:string}|null>(null),[saved,setSaved]=useState(false);
  const note=draft?.text??current,changed=draft!==null&&current!==draft.original&&current!==note;
  useEffect(()=>{if(draft&&draft.text===current)setDraft(null);},[current,draft]);
  const [minutes,setMinutes]=useState(25),[now,setNow]=useState(Date.now);
  const timer=state.widgets?.timer;
  useEffect(()=>{if(!timer?.deadline||tool!=='timer')return;const task=setInterval(()=>setNow(Date.now()),1000);return()=>clearInterval(task);},[timer?.deadline,tool]);
  if(tool==='note')return <div className="box stack">
    <small>{t('notesHint')}</small><textarea data-draft={note!==state.widgets?.note?'true':'false'} rows={10} maxLength={4000} aria-label={t('note')} value={note} onChange={e=>{setDraft({text:e.target.value,original:draft?.original??current});setSaved(false);}}/>
    {changed&&<p role="alert">{toolLabels(data.pref.language).conflict}</p>}
    <Button kind="primary" disabled={changed||!!state.widgets?.error} label={saved?'saved':'save'} onClick={async()=>{
      if(await act('widgets_save',{note,previous:draft?.original??current})){setDraft(null);setSaved(true);}
    }}/></div>;
  const remain=Math.max(0,timer?.deadline?timer.deadline-now:timer?.remaining??0);
  const save=(deadline:number,remaining:number)=>act('widgets_save',{timer:{deadline,remaining,completed:false}});
  return <div className="box"><div className="clockFace">{timerText(timer,now)}</div>
    <Row title={t('minutes')}><input type="number" min={1} max={1440} aria-label={t('minutes')} value={minutes} onChange={e=>setMinutes(Math.min(1440,Math.max(1,Number(e.target.value))))}/>
      <Button label="resetTimer" onClick={()=>void save(0,Math.round(minutes*60000))}/>
      <Button kind="primary" label={timer?.deadline?'stopTimer':'setTimer'} onClick={()=>{setNow(Date.now());void (timer?.deadline?save(0,Math.max(0,timer.deadline-Date.now())):save(Date.now()+(remain||minutes*60000),0));}}/>
    </Row></div>;
}
function Tasks({data,alerts=false,navigate}:{data:Data;alerts?:boolean;navigate?:(key:string)=>void}){
  const {state:s,act}=data;
  const [reminder,setReminder]=useState<number|null>(null);
  const {due,sites,sensors,mail,total}=reminders(s,data.pref);
  return <div className="taskPane">
    {alerts&&!total&&<p className="note">{t('noReminders')}</p>}
    {alerts&&!!mail.length&&<MailAlerts items={mail} language={data.pref.language}/>}
    {alerts&&!!sites.length&&<div className="box"><Section title="siteNotices"/>
      {sites.map(site=><Row key={site.id} title={site.name} detail={site.message} icon="site">
        <Button label="viewSite" onClick={()=>{navigate?.('site');openSiteSection(site.id.includes('/task/')?'requests':'status');}}/></Row>)}</div>}
    {alerts&&!!sensors.length&&<div className="box">{sensors.map(({name,index,metric,value,ref})=>{
      const latency=metric==='latency';
      const unit=latency?' ms':'%';
      const target=latency?t('other')+' '+index:t('serverNumber').replace('%d',String(index));
      return <Row key={metric+(ref??index)} title={name&&data.pref.showName?target+' · '+name:target}
        detail={t(metric+'Notices')+' · '+value+unit} icon={latency?'devices':'ssh'}>
        {latency&&ref&&<>
          <Button label="latencyAck" kind="primary" title={t('latencyAckHint')}
            onClick={()=>void act('workspace_latency_notice',{operation:'ack',ref})}/>
          <Button label="latencyMute" title={t('latencyMuteHint')}
            onClick={()=>void act('workspace_latency_notice',{operation:'mute',ref})}/>
        </>}
        <Button label={latency?'devices':'ssh'} onClick={()=>navigate?.(latency?'devices':'ssh')}/>
      </Row>;
    })}</div>}
    {!!due.length&&<div className="box">
      <Section title="due"/>{due.map(item=><Row key={item.id} title={item.text}><Button label="later" onClick={()=>setReminder(item.id)}/>
        <Button label="complete" kind="primary" onClick={()=>void act('todo_update',{id:item.id,operation:'done',done:true})}/></Row>)}
    </div>}
    {reminder!==null&&due.some(item=>item.id===reminder)&&<Picker nextReminder cancel={()=>setReminder(null)} submissionError="" confirm={async nextPrompt=>{if(await act('todo_update',{id:reminder,operation:'later',nextPrompt}))setReminder(null);}}/>}
    {!alerts&&<Todo advanceReminders={s.desktop?.advanceReminders}/>}
  </div>;
}
export default function Applications({page,tool,choose,data,settings,navigate}:{navigate?:(key:string)=>void;page:string;tool:string;choose:(k:string)=>void;data:Data;settings:(key:string)=>void}){
  const {state:s}=data;
  if(page==='tools'&&!tool)return <ToolLayout data={data} open={choose}/>;
  if(page==='tools'&&['timer','note'].includes(tool))return <Widgets data={data} tool={tool}/>;
  return <div className={'legacy max-expand-content app-'+(tool||page)}><Suspense fallback={<small>{t('loading')}</small>}>
    {(page==='todo'||page==='alerts')&&<Tasks data={data} alerts={page==='alerts'} navigate={navigate}/>}
    {page==='ai'&&<Assistant workspace="chat" configure={()=>settings('models')}/>}
    {page==='models'&&<Assistant workspace="models"/>}
    {page==='site'&&<Sites workspace language={data.pref.language} configure={()=>settings('siteSettings')}/>}
    {page==='ssh'&&<>
      <Ssh mode="status"/>
      {s.modules?.views['server-ops']?.servers.some(server=>server.allowed&&!server.id.startsWith('feed-'))&&
        <section className="notchshare-native"><Section title="server"/><ServerStatus now={Date.now()} view={s.modules.views['server-ops']}/></section>}
    </>}
    {page==='tools'&&<>
      {tool==='calculator'&&<Calculator/>}{tool==='worldClock'&&<Clock/>}{tool==='toolbox'&&<Toolbox/>}
      {tool==='urlFavorites'&&<Favorites/>}{suites.includes(tool)&&<Toolbox initial={tool as ToolboxSidebarKey}/>}
    </>}
  </Suspense></div>;
}
