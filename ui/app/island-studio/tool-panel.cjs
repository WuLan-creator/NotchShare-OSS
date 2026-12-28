'use strict';
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {suites}=require('./tool-model.mjs');
const allowed=new Set(['worldClock','urlFavorites',...suites]);
const locales=new Set(['zh-CN','zh-TW','en-US','ja-JP']);
const entry=path.resolve(__dirname,'../../eisland/out/renderer/html/IslandTools.html');
const assets=pathToFileURL(path.resolve(__dirname,'../../eisland/out/renderer/assets')).href+'/';

const icons=pathToFileURL(path.resolve(__dirname,'../../eisland/out/renderer/svg')).href+'/';

// The caller supplies the content box in DIP. Don't cover the cat, tab dock,
// or back button, even if a display change overtakes the renderer's resize.
function panelRect(box,bounds){
  const {x,y,width,height}=box||{};
  if(![x,y,width,height].every(Number.isSafeInteger)||width<=0||height<=0)throw Error('invalid_request');
  const left=Math.max(0,x),top=Math.max(0,y);
  const w=Math.min(width,bounds.width-left),h=Math.min(height,bounds.height-top);
  if(w<64||h<48)throw Error('invalid_request');
  return {x:left,y:top,width:w,height:h};
}

function createPanel(win,hiddenQA=false,permitted=()=>true){
  const {WebContentsView,session,screen}=require('electron');
  let current,isolated;
  const alive=()=>!win.isDestroyed()&&!win.webContents.isDestroyed();
  function send(item,type,data={}){
    if(item===current&&alive())win.webContents.send('studio:tool-event',{ticket:item.ticket,type,...data});
  }
  function close(){
    const item=current;
    if(!item)return;
    current=undefined;
    if(alive())win.contentView.removeChildView(item.view);
    if(!item.wc.isDestroyed())item.wc.close({waitForBeforeUnload:false});
  }
  function failed(item){
    if(current!==item)return;
    send(item,'failure');
    close();
  }
  function point(item){
    if(hiddenQA||current!==item||!alive())return;
    const rect=win.getContentBounds(),pt=screen.getCursorScreenPoint();
    const x=pt.x-rect.x,y=pt.y-rect.y;
    send(item,'pointer',{inside:x>=0&&y>=0&&x<rect.width&&y<rect.height,x,y});
  }
  function getSession(){
    if(isolated)return isolated;
    isolated=session.fromPartition('notch-island-tools');
    const canWrite=(wc,permission)=>permission==='clipboard-sanitized-write'&&!hiddenQA&&
      !!wc&&wc===current?.wc&&!wc.isDestroyed()&&wc.isFocused()&&wc.getURL()===current.url;
    isolated.setPermissionRequestHandler((wc,permission,reply)=>reply(canWrite(wc,permission)));
    isolated.setPermissionCheckHandler(canWrite);
    isolated.webRequest.onBeforeRequest((details,reply)=>{
      const u=details.url;
      const local=u===current?.url||u.startsWith(assets)&&!u.substring(assets.length).includes('/');
      const icon=details.resourceType==='image'&&u.startsWith(icons)&&/^(?:app|countries)\/[\w.-]+\.svg$/i.test(u.slice(icons.length));
      const blob=u.startsWith('blob:')&&current?.name==='formatFactory';
      reply({cancel:!(local||icon||blob)});
    });
    isolated.on('will-download',(event,item,contents)=>{
      if(!current||contents!==current.wc||current.name!=='formatFactory'||!item.getURL().startsWith('blob:')){
        event.preventDefault();
      }
    });
    return isolated;
  }
  async function handle(params){
    const {action,ticket,name,language,theme,box}=params||{};
    if(!Number.isSafeInteger(ticket)||ticket<1)throw Error('invalid_request');
    if(action==='close'){
      if(current?.ticket===ticket)close();
      return true;
    }
    if(!alive()||!allowed.has(name)||!locales.has(language)||!['light','dark'].includes(theme))throw Error('invalid_request');
    const bounds=panelRect(box,win.getContentBounds());
    if(action==='resize'){
      if(current?.ticket===ticket&&name===current.name){
        current.view.setBounds(bounds);
        if(current.theme!==theme){
          current.theme=theme;
          current.wc.send('island-tool:theme',theme);
        }
      }
      return true;
    }
    if(action!=='open')throw Error('invalid_request');
    close();
    const page=pathToFileURL(entry);
    page.search=new URLSearchParams({tool:name,language,theme}).toString();
    const view=new WebContentsView({webPreferences:{
      contextIsolation:true,sandbox:true,nodeIntegration:false,devTools:hiddenQA,webSecurity:true,
      disableDialogs:true,session:getSession(),preload:path.join(__dirname,'tool-preload.cjs'),
      additionalArguments:['--notch-tool='+name,...(hiddenQA?['--notch-offline-test']:[])]
    }});
    const wc=view.webContents;
    const item=current={view,wc,ticket,name,theme,url:page.href};
    try{
      view.setVisible(false);
      view.setBackgroundColor('#00000000');
      win.contentView.addChildView(view);
      view.setBounds(bounds);
      wc.setWindowOpenHandler(()=>({action:'deny'}));
      wc.on('will-navigate',e=>e.preventDefault());
      wc.on('will-attach-webview',e=>e.preventDefault());
      wc.on('render-process-gone',()=>failed(item));
      wc.on('destroyed',()=>failed(item));
      wc.ipc.on('island-tool:signal',(e,type,flag)=>{
        if(current!==item||e.senderFrame!==wc.mainFrame||wc.getURL()!==item.url)return;
        if(type==='pointer')point(item);
        else if(type==='input'||type==='busy')send(item,type,{value:!!flag});
        else if(type==='back')send(item,'back');
      });
      require('../tool-services.cjs').attach(wc,{win,tool:name,hidden:hiddenQA,
        allowed:()=>current===item&&wc.getURL()===item.url&&permitted()});
      await wc.loadURL(item.url);
      if(current!==item)return false;
      view.setVisible(true);
      if(theme!==item.theme)wc.send('island-tool:theme',item.theme);
      point(item);
      return true;
    }catch{
      if(current!==item)return false;
      failed(item);
      throw Error('tool_load_failed');
    }
  }
  win.webContents.on('did-start-loading',close);
  win.on('hide',close);
  win.on('closed',close);
  return {handle,close};
}
module.exports={createPanel,panelRect};
