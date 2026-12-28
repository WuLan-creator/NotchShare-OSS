import {apps as toolApps} from '../../../../../app/island-studio/tool-model.mjs';
import {labels as toolLabels} from '../../../../../app/island-studio/tool-view.mjs';
import {reminders} from './reminder-data';
import {Component,lazy,Suspense,useCallback,useEffect,useLayoutEffect,useRef,useState,useSyncExternalStore,type ReactNode} from 'react';
import {createRoot} from 'react-dom/client';
import {errorText} from '@notchshare/candidate-text';
import {islandFileDrop as dropped} from '@notchshare/island-file-drop';
import {useNotchShare} from '../states/maxExpand/components/notchShare/useNotchShare';
import {PairCodeConfirmation} from '../focused/PairCodeConfirmation';
import {openSiteSection} from '../focused/monitorNavigation';
import '../../styles/index.css';
import '../../styles/settings/settings.css';
import '../../styles/settings/modules/settings-maxexpand-app-mode.css';
import {t} from './strings';
import i18n from '../../i18n';
import {useTranslation} from 'react-i18next';
import {ISLAND_BG_MEDIA_STORE_KEY,ISLAND_BG_IMAGE_STORE_KEY,LOCAL_ISLAND_BG_SYNC_EVENT,normalizeBgMediaConfig,resolveBgMediaPreviewUrl} from '../config/dynamicIslandConfig';
import {logo} from './art';
import {type Data,type State,type Preferences,Icon,IconButton,Button,Modal,selected} from './shared';
import {Devices,ClipboardPage,Transfers} from './Devices';
import Settings,{keywords,availableSections,navigation} from './Settings';
import './workspace.css';
const Pairing=lazy(()=>import('./Pairing'));
const Apps=lazy(()=>import('./Applications'));
const Remote=lazy(()=>import('./Applications').then(m=>({default:m.Remote})));
const sdk=window.notchCandidate;
const fixed=['devices','transfer','clip'];
const readyPages=new Set([...fixed,'todo','alerts','ai','site','ssh','tools']);
const routes:Record<string,string>={bell:'bell',todoSettings:'todoSettings',sharing:'sharing',updates:'updates',layout:'layout',pages:'layout',models:'models',site:'siteSettings',sites:'siteSettings',ssh:'sshSettings',help:'help',island:'island'};
const pageSettings:Record<string,[string,string]>={
  todo:['todoSettings','todoSettings'],alerts:['bell','alertSettings'],ssh:['sshSettings','monitorSettings'],
  site:['siteSettings','siteSettings'],ai:['models','models'],devices:['sharing','deviceSettings'],
  clip:['sharing','clipboardSettings'],transfer:['bell','transferSettings']
};
function Loading(){return <div className="wait" role="status">{t('loading')}</div>;}
class Boundary extends Component<{children:ReactNode},{error:boolean}>{
  state={error:false};
  static getDerivedStateFromError(){return {error:true};}
  render(){return this.state.error?<div role="alert" className="note">{t('failed')} <Button label="retry" onClick={()=>this.setState({error:false})}/></div>:this.props.children;}
}
function useAppearance(p?:Preferences){
  useEffect(()=>{
    if(!p)return;
    const root=document.documentElement,dark=matchMedia('(prefers-color-scheme:dark)');
    const refresh=()=>{
      const mode=p.theme==='system'?(dark.matches?'night':'light'):p.theme;
      Object.assign(root.dataset,{mode,theme:mode==='night'?'dark':'light',tone:p.tone,density:p.density,
        reduce:String(p.workload==='economy'||p.reduce),platform:p.platform});
    };
    dark.addEventListener('change',refresh);refresh();
    return()=>dark.removeEventListener('change',refresh);
  },[p?.theme,p?.tone,p?.density,p?.workload,p?.reduce,p?.platform]);
}
function RailImage({enabled}:{enabled:boolean}){
  const [src,setSrc]=useState(''),[video,setVideo]=useState(false);
  useEffect(()=>{
    if(!enabled){setSrc('');return;}
    let current=0;
    const update=async (event?:Event)=>{
      const generation=++current;
      try{
        const detail=(event as CustomEvent|undefined)?.detail;
        const config=detail?normalizeBgMediaConfig(detail.media):
          normalizeBgMediaConfig(await window.api.storeRead(ISLAND_BG_MEDIA_STORE_KEY))??
          normalizeBgMediaConfig(await window.api.storeRead(ISLAND_BG_IMAGE_STORE_KEY));
        const url=config?await resolveBgMediaPreviewUrl(config):'';
        if(generation!==current)return;
        setVideo(config?.type==='video');
        setSrc(url&&/^(data:(image|video)\/|file:|blob:|media:|https:|app:)/i.test(url)?url:'');
      }catch{if(generation===current)setSrc('');}
    };
    void update();
    window.addEventListener(LOCAL_ISLAND_BG_SYNC_EVENT,update);
    return()=>{current++;window.removeEventListener(LOCAL_ISLAND_BG_SYNC_EVENT,update);};
  },[enabled]);
  if(!src)return null;
  return video?<video className="railImage" aria-hidden="true" muted playsInline preload="metadata" src={src}/>:
    <img className="railImage" alt="" aria-hidden="true" draggable={false} referrerPolicy="no-referrer" src={src} onError={()=>setSrc('')}/>;
}
function Workspace(){
  const model=useNotchShare();
  const state=model.state as State|null;
  const [page,setPage]=useState('devices'),[section,setSection]=useState(''),[query,setQuery]=useState(''),[tool,setTool]=useState('');
  const [overlay,setOverlay]=useState(''),[files,setFiles]=useState('send');
  const [preview,setPreview]=useState(''),[recipient,setRecipient]=useState('');
  const [toast,setToast]=useState(''),[slow,setSlow]=useState(false);
  const drop=useSyncExternalStore(dropped.subscribe,dropped.getSnapshot);
  const preferences=state?.workspace;
  const peer=state?.peers?.find(p=>p.id===preview)??(state?.peers?(selected(state)??state.peers[0]):undefined);
  const area=useRef<HTMLDivElement>(null),lastScroll=useRef(0),ready=useRef(false),issued=useRef(false);
  const notices=useRef<ReturnType<typeof setTimeout>|null>(null);
  const changedInputs=useRef(new WeakSet<EventTarget>());
  const current=useRef({page,section,overlay,tool,recipient,state,files});
  current.current={page,section,overlay,tool,recipient,state,files};
  useAppearance(preferences);
  useTranslation();
  useLayoutEffect(()=>{
    const locale=preferences?.language;
    if(!locale)return;
    document.documentElement.lang=locale;
    if(i18n.language!==locale)void i18n.changeLanguage(locale);
  },[preferences?.language]);
  const say=useCallback((message:string)=>{if(notices.current)clearTimeout(notices.current);setToast(message);notices.current=setTimeout(()=>setToast(''),3600);},[]);
  const go=useCallback((next:string)=>{
    if(!readyPages.has(next))return;
    setSection('');setQuery('');setTool('');setPage(next);setOverlay('');
    void sdk.action('workspace_route',{page:next});
  },[]);
  const settings=useCallback((next:string)=>{
    if(!current.current.section)lastScroll.current=area.current?.scrollTop??0;
    const currentPages=current.current.state?.workspace?.pages;
    const target=currentPages&&!availableSections(currentPages).includes(next)?'layout':next;
    setOverlay('');setSection(target);setQuery('');
  },[]);
  const leave=useCallback(()=>{
    setSection('');setQuery('');
    requestAnimationFrame(()=>{if(area.current)area.current.scrollTop=lastScroll.current;});
  },[]);
  useEffect(()=>{
    if(!preferences)return;
    if(section&&!availableSections(preferences.pages).includes(section))setSection('layout');
    // A route opened explicitly by a file or task notification stays reachable.
    if(section==='layout'&&page!=='devices'&&!preferences.pages.includes(page==='transfer'?'files':page)){
      setTool('');setPage('devices');
    }
  },[preferences?.pages,section,page]);
  const save=async(patch:Partial<Preferences>,reset=false)=>{if(!await model.act(reset?'workspace_reset':'workspace_settings',patch))say(t('savingError'));};
  useEffect(()=>{
    const id=setTimeout(()=>setSlow(true),18000);
    return()=>{clearTimeout(id);if(notices.current)clearTimeout(notices.current);};
  },[]);
  useEffect(()=>{
    if(area.current){area.current.scrollTo(0,0);area.current.focus({preventScroll:true});}
  },[page,section,tool]);
  useEffect(()=>{
    const openFiles=()=>{go('transfer');setFiles('send');};
    const route=sdk.onNavigate?.(intent=>{
      if(intent.close){void sdk.action('workspace_hide');return;}
      if(intent.activate===false||intent.resume||intent.verification==='restore')return;
      const pg=String(intent.page||'');
      if(intent.view==='restore'&&readyPages.has(pg)){go(pg);return;}
      if(intent.selection){
        if(dropped.getSnapshot().busy){say(t('inProgress'));return;}
        openFiles();dropped.select(intent.selection);
        const peers=current.current.state?.peers??[];
        const target=peers.find(p=>p.id===current.current.recipient)??(peers.length===1?peers[0]:undefined);
        if(target?.online)void dropped.send(sdk,target.id);return;
      }
      if(intent.dropFailed){say(t('transferFail'));return;}
      if(pg==='settings'){settings(routes[String(intent.view)]||'general');return;}
      if(pg==='tools'){
        go('tools');
        if(toolApps.includes(String(intent.view)))setTool(String(intent.view));
        return;
      }
      if(pg==='files'){openFiles();if(intent.view==='incoming')setFiles('incoming');return;}
      if(pg==='server'){
        go('site');openSiteSection(intent.view==='sites'?'status':'requests',intent.siteIssue);return;
      }
      if(intent.view==='todo'){go('todo');return;}
      if(pg==='devices'){go('devices');setOverlay(intent.view==='remote'?'remote':'pairs');return;}
      if(readyPages.has(pg))go(pg);
    });
    const escape=(e:KeyboardEvent)=>{
      if(e.defaultPrevented||e.isComposing)return;
      const value=current.current;
      if((e.ctrlKey||e.metaKey)&&e.key===','&&!value.overlay&&!document.querySelector('dialog[open]')){
        e.preventDefault();settings('general');return;
      }
      if(e.key!=='Escape'||document.querySelector('dialog[open],[role=dialog]:not([hidden]),[data-deadline-picker]'))return;
      if((e.target as Element)?.matches?.('input,textarea,[contenteditable=true]')){(e.target as HTMLElement).blur();return;}
      if(value.overlay)setOverlay('');else if(value.section)leave();else if(value.tool)setTool('');else void sdk.action('workspace_hide');
    };
    const openSettings=(e:Event)=>{const k=(e as CustomEvent).detail;settings(k==='about-feedback'?'help':k==='ai'?'models':'general');};
    const offDrop=dropped.attach(window,sdk,openFiles,()=>{});
    window.addEventListener('keydown',escape);window.addEventListener('settings-open-tab-intent',openSettings);
    return()=>{route?.();offDrop();window.removeEventListener('keydown',escape);window.removeEventListener('settings-open-tab-intent',openSettings);};
  },[go,say,leave,settings]);
  useEffect(()=>{
    if(!preferences||ready.current)return;
    ready.current=true;void sdk.action('workspace_ready');
  },[!!preferences]);
  useEffect(()=>{
    const inspect=()=>{
      const dirty=Array.from(document.querySelectorAll<HTMLInputElement|HTMLTextAreaElement>('textarea:not([readonly]),input:not([readonly]):is([type=text],[type=password],[type=email],:not([type]))'))
        .some(el=>!!el.value.trim()&&el.type!=='search'&&!el.closest('[data-draft=false],#rail')&&
          (el.value!==el.defaultValue||changedInputs.current.has(el)||el.matches('input[type=password],.expand-todo-input,.max-expand-chat textarea')));
      // A completed pairing list is safe to discard. Pairing.tsx marks pending
      // consent, pasted codes and new invitations as drafts until resolved.
      const busy=!!(overlay==='remote'||drop.busy||drop.selection||drop.dragging||dirty||document.querySelector('dialog[open]:not([data-panel=pairs]),[data-draft=true],[data-deadline-picker],[aria-busy=true],[data-ssh-setup],[data-website-preview],.max-expand-chat-generating-dots,[role=dialog]:not([hidden])'));
      if(busy!==issued.current){issued.current=busy;void sdk.action('workspace_editing',{busy});}
    };
    const late=()=>queueMicrotask(inspect);
    const changed=(event:Event)=>{if(event.target)changedInputs.current.add(event.target);late();};
    inspect();document.addEventListener('input',changed);document.addEventListener('change',late);document.addEventListener('focusout',late);
    const observer=new MutationObserver(late);
    observer.observe(document.body,{attributes:true,attributeFilter:['aria-busy','open','data-draft'],subtree:true,childList:true});
    return()=>{observer.disconnect();document.removeEventListener('input',changed);document.removeEventListener('change',late);document.removeEventListener('focusout',late);};
  },[overlay,drop.busy,drop.selection,drop.dragging,section,page,tool]);
  if(!state?.peers||!preferences)return <main className="wait"><span dangerouslySetInnerHTML={{__html:logo}}/>{model.error||slow?t('processError'):t('loading')}{(model.error||slow)&&<Button label="retry" onClick={()=>location.reload()}/>}</main>;
  const data:Data={...model,state,pref:preferences};
  const mac=preferences.platform==='darwin';
  const primary=fixed.filter(key=>key==='devices'||key===page||preferences.pages.includes(key==='transfer'?'files':key));
  const pages=preferences.pages.filter(key=>!['files','clip'].includes(key));
  if(!pages.includes(page)&&!fixed.includes(page))pages.push(page);
  const requests=state.transfers.filter(v=>v.direction==='receive'&&v.state==='offered').length;
  const actions=!!state.pairs.length||!!state.pairCodeRequest;
  const remoteRequest=!!state.remote?.incoming.some(v=>v.state==='waiting')||!!state.remote?.host?.pending.length||!!state.remote?.credential;
  const alertCount=reminders(state,preferences).total;
  const jump=pageSettings[page];
  const needs=state.desktop?.todos.filter(v=>!v.done).length||0;
  const alerts=!!state.modules?.urgent||state.websiteManualTasks?.some(task=>task.attention);
  const nav=(key:string)=>{
    const chosen=section?section===key:page===key;
    const count=key==='transfer'?requests:key==='todo'?needs:key==='alerts'?alertCount:0;
    return <button type="button" data-nav={key} key={key} className={'nav'+(chosen?' chosen':'')} aria-current={chosen?'page':undefined}
      onClick={()=>{if(section||key==='settings'){settings(key==='settings'?'general':key);}else go(key);}}>
      <Icon id={navigation[key]||key}/><span>{t(key)}</span>
      {count>0?<span className="count">{count}</span>:(key==='devices'&&(actions||remoteRequest)||key==='site'&&alerts||key==='updates'&&state.updates?.state==='staged')?<i className="pip" aria-label={t('needsReview')}/>:null}
    </button>;
  };
  const filtered=availableSections(preferences.pages).filter(k=>(t(k)+' '+keywords[k]).toLowerCase().includes(query.trim().toLowerCase()));
  const target=state.peers.some(v=>v.id===recipient)?recipient:state.peers.length===1?state.peers[0].id:'';
  const title=section||tool||page;
  return <div id="window" data-app-window="" className={drop.dragging?'dragging':''}>
    <aside id="rail">
      <RailImage enabled={preferences.wallpaper}/>
      {!section?<><div className="brand"><span dangerouslySetInnerHTML={{__html:logo}}/>NotchShare</div>
        <nav aria-label={t('devices')}>{primary.map(nav)}</nav>
        {!!pages.length&&<><div className="group">{t('work')}</div><nav aria-label={t('work')}>{pages.map(nav)}</nav></>}
        <div className="railEnd">{nav('settings')}</div></>:
        <><div className="brand settingsBrand"><IconButton icon="prev" label="backToWork" onClick={leave}/>{t('settings')}</div>
          <div className="search"><input type="search" value={query} placeholder={t('filter')} aria-label={t('filter')} onChange={e=>setQuery(e.target.value)}/></div>
          <nav aria-label={t('settings')}>{filtered.map(nav)}</nav>{!filtered.length&&<p className="hit">{t('noMatch')}</p>}</>}
    </aside>
    <main id="main" data-page={title}>
      <header id="head">
        {tool&&!section&&<IconButton label="back" icon="prev" onClick={()=>setTool('')}/>}
        <h1>{!section&&tool?toolLabels(preferences.language)[tool]:t(title)}</h1><span className="spacer"/>
        {!section&&page==='devices'&&<>
          <Button kind={state.peers.length?'btn':'primary'} icon="devices" label={state.peers.length?'pairs':'firstPair'} onClick={()=>setOverlay('pairs')}/>
          {(state.peers.length>0||remoteRequest)&&<Button kind="primary" icon="remote" label="remote" onClick={()=>setOverlay('remote')}/>}
        </>}
        {!section&&jump&&<Button data-page-settings={jump[0]} icon="settings" label={jump[1]} onClick={()=>settings(jump[0])}/>}
        {!mac&&<><span className="line"/><div className="windowButtons">
          <IconButton label="minimize" icon="minus" onClick={()=>void sdk.action('workspace_minimize')}/>
          <IconButton label="zoom" icon="fold" onClick={()=>void sdk.action('workspace_zoom')}/>
          <IconButton label="hide" icon="close" onClick={()=>void sdk.action('workspace_hide')}/>
        </div></>}
      </header>
      <div id="page" tabIndex={-1} ref={area}>
        {(!state.persistent||state.error||preferences.error)&&<div className="banner" role="status">{state.error?errorText(state.error):!state.persistent?t('temp'):t(preferences.error==='storage_error'?'savingError':'fallback')}</div>}
        <div hidden={!!section} className="pageContents">
          <Boundary key={page+tool}><Suspense fallback={<Loading/>}>
            {page==='devices'&&<Devices data={data} peer={peer} choose={setPreview}/>}
            {page==='transfer'&&<Transfers data={data} tab={files} setTab={setFiles} target={target} choose={id=>{setRecipient(id);dropped.selectPeer(id);}}/>}
            {page==='clip'&&<ClipboardPage data={data}/>}
            {!fixed.includes(page)&&<Apps page={page} data={data} tool={tool} choose={setTool} settings={settings} navigate={go}/>}
          </Suspense></Boundary>
        </div>
        {section&&<Boundary key={section}><Settings data={data} section={section} save={save}/></Boundary>}
      </div>
    </main>
    {overlay&&<Modal title={overlay} close={()=>setOverlay('')} wide><Boundary><Suspense fallback={<Loading/>}>
      {overlay==='pairs'?<Pairing data={data}/>:<Remote data={data}/>}
    </Suspense></Boundary>{model.error&&<p role="alert">{model.error}</p>}</Modal>}
    <PairCodeConfirmation state={state}/>
    <div id="toast" role="status" aria-live="polite">{toast||(!overlay?model.error:'')}</div>
  </div>;
}
createRoot(document.getElementById('root')!).render(<Boundary><Workspace/></Boundary>);
