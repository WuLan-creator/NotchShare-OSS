'use strict';
const {app,BrowserWindow,Menu,Tray,nativeImage,ipcMain,screen,globalShortcut,shell}=require('electron');
const path=require('node:path'),fs=require('node:fs');
const {Preferences,WindowActivity,compact,presentation,languageFor}=require('./workspace-settings.cjs');
const {muteDeadline,quiet}=require('./workspace-settings.cjs');
const {LatencyNotices}=require('./workspace-alerts.cjs');
const {Island}=require('./workspace-island.cjs');
const {isStudio,isTrial}=require('./island-studio/mode.cjs');
const zh={peek:'显示并移动灵动岛',show:'打开 NotchShare',exit:'退出 NotchShare',title:'NotchShare',
  failure:'启动未完成。请检查系统钥匙串和用户目录是否可用。原有数据已保留。',
  key:'系统钥匙串暂不可用。请先登录并解锁钥匙串，再打开 NotchShare。',
  interrupted:'主界面已关闭，请从托盘重新打开。后台服务仍在运行。'};
const en={peek:'Show and move island',show:'Open NotchShare',exit:'Quit NotchShare',title:'NotchShare',
  failure:'Unable to start. Check the system key store and profile permissions. Your data has been preserved.',
  key:'Unlock your system key store and reopen NotchShare.',
  interrupted:'Reopen the window from the tray. Services are still running.'};
const ja={...en,peek:'アイランドを表示して移動',show:'NotchShare を開く',exit:'NotchShare を終了',interrupted:'トレイからもう一度開いてください。'};
const tw={...zh,peek:'顯示並移動靈動島',show:'開啟 NotchShare',exit:'結束 NotchShare',interrupted:'請從系統匣重新開啟主視窗。'};
function systemLocale(){
  try{return app.getPreferredSystemLanguages?.()?.[0]||app.getLocale();}catch{return app.getLocale();}
}
const labels=(locale=languageFor('system',systemLocale()))=>({'zh-CN':zh,'zh-TW':tw,'ja-JP':ja}[locale]||en);
function failureMessage(error){return error?.message==='key_store_unavailable'?labels().key:labels().failure;}
// A loaded HTML file can still have a single-colour compositor surface.
// Sample just this window, in memory, once when the trial creates the desktop.
function painted(image){
  if(image.isEmpty())return false;
  const pixels=image.resize({width:96,height:64}).toBitmap();
  let min=765,max=0;
  for(let i=0;i<pixels.length;i+=4){
    if(pixels[i+3]<220)continue;
    const light=pixels[i]+pixels[i+1]+pixels[i+2];
    min=Math.min(min,light);max=Math.max(max,light);
    if(max-min>80)return true;
  }
  return false;
}
function showDesktop(win,windowsTrial){
  if(win.isMinimized())win.restore();
  win.show();
  // A Windows process started with SW_HIDE can lose its first show request.
  // A painted webContents does not guarantee that the native window is visible.
  if(windowsTrial&&!win.isVisible()&&!win.isMinimized()){
    win.hide();
    win.show();
  }
  win.focus();
}
function image(size=32){
  // Original blue N. BGRA native bitmap works without a DOM or external font.
  const pixels=Buffer.alloc(size*size*4);
  for(let j=0;j<size;j++)for(let i=0;i<size;i++){
    const x=i/size,y=j/size,dx=Math.max(0,Math.abs(x-.5)-.22),dy=Math.max(0,Math.abs(y-.5)-.22);
    if(dx*dx+dy*dy>.27*.27)continue;
    const t=j*size*4+i*4;
    const n=y>=.21&&y<=.79&&(Math.abs(x-.27)<.07||Math.abs(x-.73)<.07||Math.abs(y-1.18*x+.09)<.11&&x>.27&&x<.73);
    pixels.set(n?[255,255,255,255]:[246,123-Math.round(y*50),40,255],t);
  }
  return nativeImage.createFromBitmap(pixels,{width:size,height:size});
}
function create({out,test,changed}){
  const dir=app.getPath('userData'),prefs=new Preferences(dir);
  const latency=new LatencyNotices(dir);
  const system=systemLocale(),language=()=>languageFor(prefs.value.locale,system);
  const label=()=>labels(language());
  let chatKey;
  const {ToolSources,searchURL}=require('./tool-sources.cjs');
  const sources=new ToolSources(dir);
  const stateView=()=>({toolSources:prefs.value.hide.includes('tools')?undefined:sources.snapshot(),chatShortcutReady:chatKey?.ready,...presentation(prefs.value,lastState,system,latency),error:prefs.error||island?.error||'',platform:process.platform});
  const hidden=test&&process.env.NOTCH_QA_HIDDEN==='1',mac=process.platform==='darwin';
  const testRelease=hidden&&process.env.NOTCH_QA_RELEASE==='1';
  const preview=test&&!hidden&&isTrial()&&!process.env.NOTCH_INSTALL_ROOT&&process.env.NOTCH_ISLAND_PREVIEW==='1';
  const first=prefs.first,background=process.env.NOTCH_BACKGROUND==='1'||!!process.env.NOTCH_UPDATE_HEALTH_FILE||(!test&&!first&&mac&&app.getLoginItemSettings().wasOpenedAtLogin);
  if(first&&!test)try{prefs.save({});}catch{prefs.error='storage_error';}
  let win=null,tray,island,services,updateWindow=()=>{},isReady=false,disposed=false,quitting=false;
  let editing=false,held=false,lastState,lastBounds,queued={},closeTimer,creating,pendingDrop=null,hiddenRoute,acknowledge;
  const activity=new WindowActivity();
  const send=(channel,data)=>{if(win&&!win.isDestroyed()&&isReady)win.webContents.send(channel,data);};
  const visible=()=>!!win&&!win.isDestroyed()&&(activity.mode==='active'||(win.isVisible()&&!win.isMinimized()));
  const noteWindow=value=>{win=value;changed(value);updateWindow(value);};
  const releaseAfterIdle=()=>{
    clearTimeout(closeTimer);
    if(disposed||quitting||(hidden&&!testRelease)||!win||!activity.releasable||visible()||editing||held)return;
    closeTimer=setTimeout(()=>{
      if(!win||win.isDestroyed()||!activity.releasable||visible()||editing||held||pendingDrop||creating||quitting)return;
      lastBounds=win.getNormalBounds();
      win.destroy();
    },testRelease?750:prefs.value.workload==='economy'?10000:45000);
    closeTimer.unref();
  };
  const hide=()=>{
    if(!win||win.isDestroyed())return;
    if(mac&&win.isFullScreen()){win.once('leave-full-screen',hide);win.setFullScreen(false);return;}
    win.hide();activity.hide();releaseAfterIdle();
  };
  const flush=()=>{
    if(!isReady||acknowledge)return;
    if(Object.keys(queued).length){send('notchshare:navigate',queued);queued={};}
    if(pendingDrop&&services){
      try{send('notchshare:navigate',{page:'files',view:'drop',selection:services.stage(pendingDrop)});}
      catch{send('notchshare:navigate',{page:'files',view:'drop',dropFailed:true});}
      pendingDrop=null;
    }
  };
  const ready=()=>{
    isReady=true;
    if(acknowledge)acknowledge();
    else flush();
  };
  async function renderDesktop(current){
    const trial=path.join(__dirname,process.platform==='win32'?'../eisland/out/renderer':'../trial-renderer','html/Workspace.html');
    const file=isTrial()&&workspace.studio&&fs.existsSync(trial)
      ?trial:path.join(out,'renderer/html/Workspace.html');
    if(!workspace.studio||process.platform!=='win32')return current.loadFile(file);
    // The v102 renderer signals workspace_ready only after its preload and
    // authenticated state have mounted. Do not display the empty native frame
    // or deliver pending routes to a renderer that may have to be recreated.
    const wc=current.webContents;
    for(let attempt=0;attempt<2;attempt++){
      isReady=false;
      let timeout;
      const mounted=new Promise(resolve=>{acknowledge=resolve;});
      try{
        await current.loadFile(file);
        timeout=setTimeout(acknowledge,3000);
        await mounted;
        if(current.isDestroyed())return;
        for(let pass=0;pass<3;pass++){
          wc.invalidate();
          const image=await wc.capturePage(undefined,{stayHidden:true});
          if(current.isDestroyed()||painted(image))return;
          await new Promise(resolve=>setTimeout(resolve,100));
        }
      }finally{
        clearTimeout(timeout);
        acknowledge=undefined;
      }
    }
    throw Error('workspace_blank_frame');
  }
  async function load(){
    if(creating)return creating;
    if(win&&!win.isDestroyed())return;
    const area=screen.getPrimaryDisplay().workArea;
    const b=lastBounds&&screen.getAllDisplays().some(d=>d.workArea.x<=lastBounds.x+60&&d.workArea.x+d.workArea.width>=lastBounds.x+60&&d.workArea.y<=lastBounds.y+22&&d.workArea.y+d.workArea.height>=lastBounds.y+22)?lastBounds:
      {width:Math.min(1080,area.width),height:Math.min(710,area.height)};
    const current=new BrowserWindow({...b,title:labels().title,show:false,autoHideMenuBar:true,
      minWidth:Math.min(760,area.width),minHeight:Math.min(520,area.height),icon:image(64),frame:mac,
      ...(mac?{titleBarStyle:'hiddenInset',trafficLightPosition:{x:19,y:15}}:{}),
      backgroundColor:'#edf4fd',webPreferences:{preload:path.join(out,'preload/index.js'),sandbox:true,
        contextIsolation:true,nodeIntegration:false,webSecurity:true,backgroundThrottling:!hidden||testRelease,devTools:test}});
    noteWindow(current);isReady=false;
    if(!mac)current.setMenu(null);
    current.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    const toolPages=[path.join(out,'renderer/html/Workspace.html'),path.join(__dirname,'../trial-renderer/html/Workspace.html')]
      .map(file=>require('node:url').pathToFileURL(file).href);
    require('./tool-services.cjs').attach(current.webContents,{win:current,hidden,
      allowed:()=>current===win&&!disposed&&!lastState?.siteV2?.locked&&
        toolPages.includes(current.webContents.getURL())});
    current.webContents.on('will-navigate',e=>e.preventDefault());
    current.webContents.on('will-attach-webview',e=>e.preventDefault());
    current.webContents.on('render-process-gone',()=>{if(!current.isDestroyed())current.destroy();});
    current.on('close',e=>{if(!quitting){e.preventDefault();hide();}});
    current.on('minimize',()=>{
      if(current===win){clearTimeout(closeTimer);activity.minimize();}
    });
    const foreground=()=>{if(current===win){clearTimeout(closeTimer);activity.foreground();}};
    current.on('restore',foreground);
    current.on('show',()=>{if(!current.isMinimized())foreground();});
    current.on('closed',()=>{
      if(current!==win)return;
      acknowledge?.();
      noteWindow(null);isReady=false;editing=false;
      if(!Object.keys(queued).length&&hiddenRoute)queued={...hiddenRoute};
    });
    if(!mac)current.webContents.on('before-input-event',(event,key)=>{
      if(key.type==='keyDown'&&key.alt&&key.key==='F4'){event.preventDefault();hide();}
    });
    creating=renderDesktop(current).catch(error=>{
      // A failed load must not leave a reusable but permanently blank window.
      if(!current.isDestroyed())current.destroy();
      throw error;
    }).finally(()=>{creating=undefined;});
    return creating;
  }
  async function show(route={}){
    if(disposed||quitting)return;
    if(route.close){hide();return;}
    if(route.activate===false){
      if(!visible()||editing||held)return;
      // Passive attention is represented by a badge, never a navigation.
      return;
    }
    clearTimeout(closeTimer);activity.foreground();
    if(route.page||route.view)queued={...route};
    await load();
    if(!win||win.isDestroyed())return;
    if(!hidden){
      showDesktop(win,workspace.studio&&process.platform==='win32');
      if(workspace.studio)win.webContents.invalidate();
    }
    flush();
  }
  const open=route=>void show(route).catch(()=>{if(tray)tray.setToolTip(label().interrupted);});
  const handleDrop=files=>{
    if(!Array.isArray(files)||files.length===0||files.length>64||!files.every(f=>typeof f==='string'&&path.isAbsolute(f)))return;
    pendingDrop=files;open({page:'files',view:'files',activate:true});
  };
  const refresh=()=>{
    if(!lastState)return;
    workspace.studio?.update(lastState);
    island?.update(compact(lastState,prefs.value));
  };
  const latencyNotice=(operation,ref)=>{
    latency.act(operation,ref,prefs.value,lastState);
    lastState.workspace=stateView();
    refresh();
    send('candidate:update',lastState);
    return true;
  };
  // Dragging writes exactly the same preference record as the settings pane.
  // Never feed a drag back into configure(), which would interrupt the drag.
  const setIsland=(value)=>{
    const next=prefs.save(value);
    chatKey?.configure(next);
    island?.configure(next);
    if(lastState){
      lastState.workspace=stateView();
      refresh();
      send('candidate:update',lastState);
    }
    return next;
  };
  const showIsland=()=>{
    if(workspace.studio){workspace.studio.peek();return true;}
    if(prefs.value.dock==='off')setIsland({dock:'top'});
    island?.peek();
    return true;
  };
  const onReady=e=>{
    if(!win||win.isDestroyed()||e.sender!==win.webContents||e.senderFrame!==e.sender.mainFrame)return;
    ready();
  };
  const toolIcons=()=>hidden||prefs.value.hide.includes('tools')||
    !prefs.value.toolGrid.some(({id})=>id==='search4'||id==='favorites2')?{}:sources.icons();
  const workspace={
    bind(fn){updateWindow=fn;fn(win);},
    get preferences(){return prefs.value;},
    get language(){return language();},
    visible,editing:()=>editing||!!pendingDrop||!!creating||!!workspace.studio?.busy,
    idle:()=>!visible()&&activity.idle(),
    get economy(){return prefs.value.workload==='economy';},
    onState(state){lastState=state;latency.observe(state);state.workspace=stateView();refresh();},
    allowed(kind){return !quiet(prefs.value)&&prefs.value[kind]!==false;},
    action(action,fields){
      switch(action){
        case 'workspace_ready':ready();return true;
        case 'workspace_get':return stateView();
        case 'workspace_tool_icons':return visible()?toolIcons():{};
        case 'workspace_support':{
          if(!visible()||!win||win.isDestroyed()||(!test&&!win.isVisible()))throw Error('invalid_request');
          const url=require('./desktop-support.cjs').supportURL(fields);
          if(test)return url;
          return shell.openExternal(url).then(()=>true);
        }
        case 'workspace_show_island':return showIsland();
        case 'workspace_latency_notice':
          if(!visible()||!win||win.isDestroyed()||win.isMinimized())throw Error('invalid_request');
          return latencyNotice(fields.operation,fields.ref);
        case 'workspace_settings':case 'workspace_reset':{
          if(action==='workspace_reset')latency.reset();
          const previous=prefs.value,value=prefs.save(fields,action==='workspace_reset');
          const reposition=action==='workspace_reset'||Object.hasOwn(fields,'dock')||Object.hasOwn(fields,'monitor');
          if(reposition||value.autoHide!==previous.autoHide||value.placement!==previous.placement)island?.configure(value);
          chatKey?.configure(value);
          workspace.studio?.configure(value,{collapse:reposition});
          if(previous.locale!==value.locale)rebuildMenu();
          if(lastState)lastState.workspace=stateView();
          refresh();
          return stateView();
        }
        case 'workspace_editing':editing=fields.busy===true;if(!editing)releaseAfterIdle();return true;
        case 'workspace_route':
          if(['devices','transfer','clip','todo','alerts','ai','site','ssh','tools'].includes(fields.page))hiddenRoute={page:fields.page,view:'restore'};
          return true;
        case 'workspace_minimize':win?.minimize();return true;
        case 'workspace_zoom':if(win?.isMaximized())win.unmaximize();else win?.maximize();return true;
        case 'workspace_hide':hide();return true;
        default:throw Error('unknown_action');
      }
    },
  };
  const restore=()=>open({activate:true});
  function rebuildMenu(){
    if(!tray||tray.isDestroyed())return;
      tray.setToolTip(label().title+(isTrial()?' · 灵动岛试用':''));
      const items=[{label:label().show,click:restore},{label:label().peek,click:()=>{try{showIsland();}catch{restore();}}},{type:'separator'},{label:label().exit,click:()=>app.quit()}];
      if(preview&&process.platform==='win32'){
        const name={'zh-CN':'打开试用邮箱','zh-TW':'開啟試用信箱','ja-JP':'メールを試す'}[workspace.language]||'Preview mail';
        items.splice(2,0,{label:name,click:()=>services?.previewMailbox?.()});
      }
      const menu=Menu.buildFromTemplate(items);
      if(mac){
        tray.setContextMenu(menu);
        Menu.setApplicationMenu(Menu.buildFromTemplate([{label:label().title,submenu:[{label:label().show,click:restore},{role:'hide'},{role:'quit'}]},{role:'editMenu'},{role:'windowMenu'}]));
      }else{
        tray.setContextMenu(menu);
      }
  }
  async function start(runtime){
    if(isStudio()&&['win32','darwin','linux'].includes(process.platform)){
      workspace.studio=require('./island-studio/link.cjs').createLive({open,allowed:workspace.allowed,qa:test,preview,preferences:prefs.value,onMove:setIsland,latencyNotice,
        async tool(name,value){
          if(name==='icons')return toolIcons();
          if(name==='engine')return setIsland({searchEngine:value}).searchEngine;
          const target=name==='bookmark'?sources.resolve(value):name==='search'?searchURL(prefs.value.searchEngine,value):null;
          if(!target)throw Error('invalid_request');
          if(!hidden)await shell.openExternal(target);
          return true;
        },
        pauseNotices:minutes=>setIsland({muteUntil:muteDeadline(minutes)}).muteUntil});
    }
    app.on('window-all-closed',()=>{});
    app.on('before-quit',()=>{quitting=true;});
    app.on('activate',restore);
    app.on('second-instance',restore);
    ipcMain.on('notchshare:workspace-ready',onReady);
    if(!test||preview){
      tray=new Tray(image(mac?18:32));
      rebuildMenu();
      if(!mac)tray.on('click',restore);
      if(!test)globalShortcut.register('CommandOrControl+Alt+Shift+N',restore);
      if(workspace.studio){
        chatKey=require('./chat-shortcut.cjs').chatShortcut(globalShortcut,()=>{
          if(quitting||disposed||!lastState||!workspace.studio.canOpenChat)return;
          try{
            // Only an explicit invocation enables a previously hidden tab.
            if(prefs.value.hide.includes('ai')){
              workspace.action('workspace_settings',{hide:prefs.value.hide.filter(page=>page!=='ai')});
              send('candidate:update',lastState);
            }
            workspace.studio.peek('ai',lastState);
          }catch{console.warn('island_shortcut_unavailable');}
        });
        chatKey.configure(prefs.value);
      }
      if(!workspace.studio) island=new Island({move:setIsland,open:mode=>{
        if(mode==='files')open({page:'files',view:'incoming',activate:true});
        else if(mode==='remote')open({page:'devices',view:'remote',activate:true});
        else restore();
      },drop:handleDrop});
      island?.configure(prefs.value);
    }
    // Start the renderer and core together. A health-check launch stays hidden
    // until the real renderer acknowledges both its preload and the backend.
    // The trial starts on the strip. Defer all desktop rendering and its GPU
    // surfaces until the user actually opens a desktop page.
    const lazyDesktop=workspace.studio&&background&&!process.env.NOTCH_UPDATE_HEALTH_FILE;
    const loading=lazyDesktop?Promise.resolve():load();
    const starting=runtime.start({window:win,workspace,open,test,
      hold:value=>{held=value;if(!value)releaseAfterIdle();},quit:()=>app.quit()});
    [services]=await Promise.all([starting,loading]);
    if(workspace.studio) await workspace.studio.start();
    if(preview){
      const openedMail=process.argv.includes('--preview-mail')&&services.previewMailbox?.();
      if(!openedMail)workspace.studio?.peek();
    }
    if(!background&&!hidden)restore();
    else if(!win)activity.hide();
    else if(!hidden&&!win.isVisible()&&!win.isMinimized()){activity.hide();releaseAfterIdle();}
    flush();
    const stop=services.stop;
    return {...services,toolChanged(key){
      if(sources.invalidate(key)&&lastState&&!prefs.value.hide.includes('tools')){
        lastState.workspace=stateView();
        refresh();
        send('candidate:update',lastState);
      }
    },stop:async()=>{
      disposed=true;quitting=true;clearTimeout(closeTimer);
      ipcMain.removeListener('notchshare:workspace-ready',onReady);
      chatKey?.release();
      workspace.studio?.close();island?.close();tray?.destroy();if(!test)globalShortcut.unregister('CommandOrControl+Alt+Shift+N');
      await stop();
    }};
  }
  return {start};
}
module.exports={create,failureMessage,showDesktop};
