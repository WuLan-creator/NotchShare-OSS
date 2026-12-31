'use strict';
const path=require('node:path'),fs=require('node:fs');
const {initialGrid,validGrid,engines}=require('./island-studio/tool-model.mjs');
const {atomic}=require('../updater/common.cjs');
const {validPlace}=require('./island-geometry.cjs');
const {sensorAlerts,defaultTimes,validTime,validOptions,reconcile}=require('./workspace-alerts.cjs');
const legacyPages=['todo','ai','site','ssh','tools'];
const standard=['todo','alerts','clip','files'];
const pages=[...standard,'ai','site','ssh','tools'];
function languageFor(preference,systemLocale){
  if(preference&&preference!=='system'&&enumerated.locale.includes(preference))return preference;
  const locale=String(systemLocale||'').replaceAll('_','-').toLowerCase();
  if(/^zh(?:-|$)/.test(locale))return /-(hant|hk|mo|tw)(?:-|$)/.test(locale)?'zh-TW':'zh-CN';
  return /^ja(?:-|$)/.test(locale)?'ja-JP':'en-US';
}
function visiblePages(p){return p.order.filter(id=>!p.hide.includes(id));}
// v108/v109 stored desktop-only visibility. All four island tabs were always visible.
function expandLegacy(order,hide){
  return {order:[...standard,...order.filter(id=>id!=='todo')],hide:hide.filter(id=>id!=='todo')};
}
function restore(saved){
  if(Array.isArray(saved?.order)&&saved.order.length===legacyPages.length&&
     new Set(saved.order).size===legacyPages.length&&saved.order.every(id=>legacyPages.includes(id))&&
     Array.isArray(saved.hide)&&saved.hide.every(id=>legacyPages.includes(id))){
    saved={...saved,...expandLegacy(saved.order,saved.hide)};
  }
  return validate(saved);
}
const enumerated={
  searchEngine:engines,
  chatKey:['Space','J','K','off'],
  locale:['system','zh-CN','zh-TW','en-US','ja-JP'],
  theme:['system','light','night'],tone:['blue','iris','pine'],density:['normal','compact'],
  dock:['top','left','right','floating','off'],metric:['link','activity','reminders'],
  workload:['economy','balanced'],monitor:['primary','current'],
};
const switches=['autoHide','wallpaper','reduce','hover','showName','autoUpdate','quiet','fileNotices','todoNotices','siteNotices','mailNotices','updateNotices','remoteNotices','cpuNotices','ramNotices','diskNotices','latencyNotices'];
function migrated(directory){
  const names={todo:'todo',aiChat:'ai',websiteStatus:'site',serverStatus:'ssh',calculator:'tools',worldClock:'tools',toolbox:'tools',urlFavorites:'tools',wallpaperMarket:'tools'};
  let items=[];
  try{items=JSON.parse(fs.readFileSync(path.join(directory,'eIsland_store/notchshare-page-layout.json'),'utf8'));}catch{}
  if(!Array.isArray(items))items=[];
  const order=[],visible=new Set();
  for(const row of items){
    const id=names[row?.id];
    if(!pages.includes(id))continue;
    if(!order.includes(id))order.push(id);
    if(row.visible===true)visible.add(id);
  }
  // Preserve explicit choices from the original layout. New installs can
  // start a chat or add a website without first finding Page Management.
  if(!order.length){visible.add('ai');visible.add('site');}
  return expandLegacy([...order,...legacyPages.filter(id=>!order.includes(id))],legacyPages.filter(id=>!visible.has(id)));
}
const pauses=[0,5,30,60,360,720,1440];
function muteDeadline(minutes,now=Date.now()){
  if(!pauses.includes(minutes))throw Error('invalid_request');
  return minutes ? now+minutes*60000 : 0;
}
function quiet(p,now=Date.now()){return p.quiet===true||p.muteUntil>now;}
function defaults(directory,platform=process.platform){
  return {toolGrid:initialGrid(),searchEngine:'bing',locale:'system',todoPreset:'none',todoOptions:defaultTimes(),chatKey:'Space',wallpaper:true,theme:'system',tone:'blue',density:'normal',dock:'top',autoHide:true,placement:null,hover:true,reduce:false,showName:true,metric:'link',
    workload:platform==='win32'?'balanced':'economy',monitor:'primary',autoUpdate:true,quiet:false,muteUntil:0,
    cpuNotices:true,ramNotices:true,diskNotices:true,latencyNotices:true,mailNotices:true,
    fileNotices:true,todoNotices:true,siteNotices:true,updateNotices:true,remoteNotices:true,...migrated(directory)};
}
function validate(patch){
  const fail=()=>{throw Error('invalid_request');};
  if(!patch||typeof patch!=='object'||Array.isArray(patch))fail();
  for(const [name,value] of Object.entries(patch)){
    if(name==='toolGrid'&&validGrid(value))continue;
    if(name==='muteUntil'&&Number.isSafeInteger(value)&&value>=0&&value<=8640000000000000)continue;
    if(name==='todoPreset'&&validTime(value))continue;
    if(name==='todoOptions'&&validOptions(value))continue;
    if(name==='placement'&&validPlace(value))continue;
    if(Object.hasOwn(enumerated,name)&&enumerated[name].includes(value))continue;
    if(switches.includes(name)&&typeof value==='boolean')continue;
    if(['hide','order'].includes(name)&&Array.isArray(value)&&new Set(value).size===value.length&&
      value.every(id=>pages.includes(id))&&(name==='order'?value.length===pages.length:value.length<pages.length))continue;
    fail();
  }
  return patch;
}
class Preferences {
  constructor(directory,platform){
    this.directory=directory;this.platform=platform;
    this.file=path.join(directory,'workspace-settings.json');this.value=defaults(directory,platform);
    this.first=!fs.existsSync(this.file);this.error='';
    if(!this.first)try{
      if(fs.statSync(this.file).size>16384)throw Error();
      this.value=reconcile({...this.value,...restore(JSON.parse(fs.readFileSync(this.file,'utf8')))});
    }catch{this.error='storage_error';this.value.autoUpdate=false;}
  }
  save(patch,reset=false){
    if(this.error&&!reset)throw Error('storage_error');
    const next=reset?defaults(this.directory,this.platform):{...this.value,...validate(patch)};
    if(!reset&&!Object.hasOwn(patch,'placement')&&('dock' in patch||'monitor' in patch)){
      if('dock' in patch||next.dock!=='floating')next.placement=null;
      else if(next.placement&&patch.monitor)next.placement={...next.placement,display:-1};
    }
    reconcile(next);
    try{atomic(this.file,next);}catch{throw Error('storage_error');}
    this.error='';this.value=next;return next;
  }
}
// Treat only an explicit minimize or hide as time away. A covered Mac
// window may report isVisible() === false while the user still needs it.
class WindowActivity{
  constructor(){this.foreground();}
  foreground(){this.mode='active';this.since=0;}
  hide(now=Date.now()){this.mode='hidden';this.since=now;}
  minimize(now=Date.now()){this.mode='minimized';this.since=now;}
  get releasable(){return this.mode==='hidden';}
  idle(now=Date.now()){
    return this.mode!=='active'&&now-this.since>=(this.releasable?12000:60000);
  }
}
// The GUI and the supervisor have separate gates. A slow native chooser or
// a transfer which starts during download must never authorize a restart.
function canRestart({state,active=false,editing=false,held=false,automatic=false,visible=false,restorePrompts}){
  if(!state||!state.id||active||editing||held||state.verificationOpen||state.pairCodeRequest||state.kvm?.active||
     state.remote?.credential||state.remote?.setting||state.remote?.host?.pending?.length||
     state.remote?.incoming?.some(s=>['waiting','approved'].includes(s.state))||
     (state.remote?.controller&&state.remote.controller.state!=='ended')||
     state.pairs?.length||state.modules?.views?.['server-ops']?.pairs?.length||
     state.modules?.views?.['server-ops']?.requests?.some(r=>['recognizing','shown','submitted','verifying'].includes(r.state))||
     state.transfers?.some(t=>!['completed','failed','cancelled','declined','expired','paused'].includes(t.state)))return false;
  if(!automatic)return true;
  if(visible||state.error==='core_unavailable'||state.desktop?.error)return false;
  // Acknowledgement can wait across a restart if the same reminder will be restored.
  return !state.desktop?.prompts?.length||restorePrompts?.()===true;
}
function compact(state,preferences){
  const peers=state.peers||[];
  const selected=peers.find(p=>p.id===state.sharing?.peer)||(!state.sharing?.peer&&peers.length===1?peers[0]:undefined);
  const live=state.transfers?.filter(t=>['sending','receiving','offered','preparing','transferring','waiting'].includes(t.state)).length||0;
  const incoming=state.transfers?.filter(t=>t.direction==='receive'&&t.state==='offered').length||0;
  const received=state.transfers?.reduce((last,t)=>t.direction==='receive'&&t.state==='completed'?Math.max(last,Number(t.updated)||0):last,0)||0;
  // Interactive sessions already show their own persistent Stop banner.
  const remoteActive=!!state.remote?.incoming?.some(s=>s.state==='approved'&&!s.interactive);
  const count=(state.desktop?.prompts?.length||0)+(state.desktop?.advanceReminders?.length||0)+(state.modules?.urgent||0)+(state.pairs?.length||0)+(state.pairCodeRequest?1:0);
  return {link:state.error==='core_unavailable'?'error':!peers.length?'empty':!selected?'multiple':!selected.online?'offline':selected.path==='direct'?'direct':'relay',
    delay:selected?.online&&Number.isFinite(selected.rtt_ms)?Math.max(0,Math.round(selected.rtt_ms)):null,live,count,
    keyboard:!!state.kvm?.enabled,active:!!state.kvm?.active,clip:!!state.clipboard?.enabled,update:state.updates?.state==='staged',
    incoming,received,remoteActive,metric:preferences.metric,dock:preferences.dock,autoHide:preferences.autoHide,placement:preferences.placement,hover:preferences.hover,reduce:preferences.reduce||preferences.workload==='economy'};
}
// If multiple peers are online and none is selected, report the slowest measured
// round trip. Missing samples stay neutral, including a freshly paired machine.
function linkDelay(state){
  if(state?.error==='core_unavailable')return null;
  const samples=(state?.peers||[]).filter(peer=>peer.online&&Number.isFinite(peer.rtt_ms)&&peer.rtt_ms>=0);
  const chosen=samples.find(peer=>peer.id===state?.sharing?.peer);
  return chosen?Math.round(chosen.rtt_ms):samples.length?Math.round(Math.max(...samples.map(peer=>peer.rtt_ms))):null;
}
function presentation(pref,state,locale,latency){
  return {...pref,language:languageFor(pref.locale,locale),pages:visiblePages(pref),delay:linkDelay(state),
    sensors:sensorAlerts(pref,state,latency),mutedLatency:latency?.muted(pref,state)??[],servers:state?.sshServers||[]};
}
module.exports={muteDeadline,quiet,Preferences,WindowActivity,canRestart,compact,defaults,validate,visiblePages,languageFor,linkDelay,presentation};
