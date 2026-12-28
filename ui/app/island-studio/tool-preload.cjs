'use strict';
// Dedicated, sandbox-compatible bridge for one tool. Do not load the desktop
// preload here. In particular this view has no pairing, remote or account API.
const {contextBridge,ipcRenderer}=require('electron');
const name=process.argv.find(s=>s.startsWith('--notch-tool='))?.split('=')[1];
const hidden=process.argv.includes('--notch-offline-test');
const emit=(type,value)=>ipcRenderer.send('island-tool:signal',type,value);
const call=channel=>(...args)=>ipcRenderer.invoke(channel,...args);
const subscribe=channel=>cb=>{
  if(typeof cb!=='function')return ()=>{};
  const fn=(_event,...args)=>cb(...args);
  ipcRenderer.on(channel,fn);
  return ()=>ipcRenderer.removeListener(channel,fn);
};
let pending=0;
const picker=channel=>async(...args)=>{
  if(hidden)throw Error('test');
  if(!pending++)emit('busy',true);
  try{return await ipcRenderer.invoke(channel,...args);}
  finally{if(!--pending)emit('busy',false);}
};
const readKeys=name==='worldClock'?['worldClockCities','worldClockOverviewTimezones']:
  name==='urlFavorites'?['url-favorites','url-favorites-focus-url']:[];
const api={
  storeRead:key=>readKeys.includes(key)?ipcRenderer.invoke('store:read',key):Promise.resolve(null),
  storeWrite:(key,value)=>readKeys.includes(key)?ipcRenderer.invoke('store:write',key,value):Promise.resolve(false),
  onSettingsChanged:cb=>subscribe('settings:changed')((key,value)=>{if(readKeys.includes(key))cb(key,value);})
};
const permitted={
  software:'https://server.pyisland.com/api/v1/toolbox/software/list',
  translate:'https://server.pyisland.com/api/v1/toolbox/translate',
  networkService:'https://uapis.cn/api/v1/network/ipinfo'
};
if(Object.hasOwn(permitted,name)){
  api.netFetch=async(url,options)=>{
    const target=new URL(url);
    if(hidden||target.origin+target.pathname!==permitted[name]||target.username||target.password)throw Error('unavailable');
    return ipcRenderer.invoke('net:fetch',target.href,options);
  };
}
if(name==='urlFavorites'||name==='software'){
  api.clipboardOpenUrl=async raw=>{
    const url=new URL(raw);
    if(hidden||!['https:','http:'].includes(url.protocol)||url.username||url.password)return false;
    return ipcRenderer.invoke('clipboard:open-url',url.href);
  };
}
if(name==='urlFavorites')api.saveTextFile=picker('app:save-text-file');
if(name==='fileService'||name==='formatFactory'){
  const picked=new Set();
  api.pickFileForHash=async()=>{
    const result=await picker('app:pick-file-for-hash')();
    if(typeof result==='string'&&result)picked.add(result);
    return result;
  };
  api.computeFileHash=(path,algorithm)=>picked.has(path)?ipcRenderer.invoke('app:compute-file-hash',path,algorithm):Promise.resolve(null);
  if(name==='formatFactory'){
    api.loadWallpaperFile=path=>picked.has(path)?ipcRenderer.invoke('wallpaper:load-file',path):Promise.resolve(null);
    api.pickVideoForExtract=picker('format-factory:pick-video');
    api.extractVideoTrack=picker('format-factory:extract-track');
  }
}
if(name==='download'){
  Object.assign(api,{
    downloadGetDefaultDir:call('download:get-default-dir'),downloadList:call('download:list'),
    downloadPickSavePath:picker('download:pick-save-path'),downloadStart:picker('download:start'),
    downloadCancel:call('download:cancel'),downloadPause:call('download:pause'),
    downloadResume:call('download:resume'),downloadRemove:call('download:remove'),
    onDownloadTaskUpdated:subscribe('download:task-updated')
  });
}
if(name==='fileCompression'){
  Object.assign(api,{
    imageCompressionPickImages:picker('image-compression:pick-images'),
    imageCompressionPickOutputDir:picker('image-compression:pick-output-dir'),
    imageCompressionStart:picker('image-compression:start'),imageCompressionList:call('image-compression:list'),
    imageCompressionRemove:call('image-compression:remove'),
    onImageCompressionTaskUpdated:subscribe('image-compression:task-updated')
  });
}
if(name==='download'||name==='fileCompression')api.openInExplorer=picker('app:open-in-explorer');
contextBridge.exposeInMainWorld('api',api);

let last=0,typing=false;
function reportInput(){
  const input=document.activeElement;
  const next=!!(input?.matches('input,textarea,[contenteditable=true]')&&
    (input.value||input.isContentEditable));
  if(typing!==next){typing=next;emit('input',typing);}
}
for(const type of ['input','focusin','focusout'])document.addEventListener(type,reportInput,true);
document.addEventListener('pointermove',()=>{
  const now=performance.now();
  if(now-last<32)return;
  last=now;emit('pointer');
},{passive:true});
for(const type of ['pointerenter','pointerleave'])document.addEventListener(type,()=>emit('pointer'),{passive:true});
window.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&!e.defaultPrevented&&!e.isComposing&&!document.activeElement?.matches('input,textarea'))emit('back');
});
ipcRenderer.on('island-tool:theme',(_event,theme)=>window.dispatchEvent(new CustomEvent('island-theme',{detail:theme})));
