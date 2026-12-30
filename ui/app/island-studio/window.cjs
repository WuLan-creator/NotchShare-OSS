'use strict';
const { app, BrowserWindow, ipcMain, screen, session, powerMonitor } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { isRelease } = require('./mode.cjs');
const geometry = require('./dock-geometry.cjs');

const dir = __dirname;
const page = path.join(dir, 'index.html');
const url = pathToFileURL(page).href;
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
function readAnchor(locationFile) {
  try {
    const p = JSON.parse(fs.readFileSync(locationFile, 'utf8'));
    if (Number.isSafeInteger(p?.id) && [p.center,p.top].every(n=>Number.isFinite(n)&&n>=0&&n<=1)){
      return {dock:p.dock ?? (p.top===0&&p.center===0.5?'top':'floating'),placement:{display:p.id,x:p.center,y:p.top}};
    }
    console.warn('studio_position_invalid');
  } catch (error) {
    if (error.code !== 'ENOENT') console.warn('studio_position_unavailable');
  }
  return {};
}

function createWindow({profile,qa=false,live,preferences,onMove}) {
  // Collapse in the renderer before reading the first live snapshot. A
  // delayed collapse from main could swallow a high-priority task on launch.
  const startCompact=!!live&&!qa;
  const mac = process.platform === 'darwin';
  const ozone = process.platform === 'linux' && app.commandLine.getSwitchValue('ozone-platform');
  const x11 = ozone === 'x11' || (process.platform === 'linux' && ozone !== 'wayland' &&
    !!process.env.DISPLAY && process.env.XDG_SESSION_TYPE !== 'wayland' && !process.env.WAYLAND_DISPLAY);
  const locationFile = path.join(profile,'position.json');
  const ses = live ? session.fromPath(path.join(profile,'linked')) : qa ? session.fromPartition('studio-qa') : session.defaultSession;
  const assets = new Set([
    'index.html','style.css','dock.css','dock.js','dock-model.mjs','tasks.js','locale.js',
    'glass.css','cat.js','surface.css','live-ui.js','clip-view.css','clip-view.js','modules.js','notice-memory.js','studio.js',
    'tool-model.mjs','tool-view.mjs','tool-board.mjs','tool-grid.css',
    'mail-panel.mjs','mail-reader.mjs','mail-strings.mjs','mail-marks.mjs','mail-panel.css','mail-notices.css'
  ].map(name => pathToFileURL(path.join(dir, name)).href));
  ses.webRequest.onBeforeRequest((details, reply) => reply({ cancel: !assets.has(details.url) }));
  ses.on('will-download', event => event.preventDefault());
  ses.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
  ses.setPermissionCheckHandler(() => false);

  // Dock visibility is process-wide. Leave it to the desktop in linked mode.
  if (mac && !live && !qa) app.dock?.hide();
  const win = new BrowserWindow({
    title: 'NotchShare · 灵动岛', show: false, width: 132, height: 12,
    frame: false, transparent: true, hasShadow: false, resizable: false,
    // Keep the thin strip free of native corner insets and accept the
    // initial drag or text-field click while another app is active.
    ...(mac && { roundedCorners: false, acceptFirstMouse: true, minimizable: false }),
    ...(x11 && { roundedCorners: false }),
    // Windows excludes native tool windows from the taskbar and Alt+Tab.
    ...(process.platform === 'win32' && { type: 'toolbar' }),
    thickFrame: false,
    alwaysOnTop: true, skipTaskbar: true, fullscreenable: false, maximizable: false,
    webPreferences: {
      additionalArguments:live?['--notch-studio-live',...(startCompact?['--notch-start-compact']:[]),
        ...(isRelease()?['--notch-island-release']:[])]:[],
      session: ses, sandbox: true, nodeIntegration: false, contextIsolation: true,
      disableDialogs: true, devTools: qa, preload: path.join(dir, 'preload.cjs')
    }
  });
  if (mac) {
    win.setVisibleOnAllWorkspaces(true, {visibleOnFullScreen: true, skipTransformProcessType: true});
  } else {
    win.setMenu(null);
    if (x11) {
      win.setVisibleOnAllWorkspaces(true);
      // A window manager can reposition a newly mapped top-level window.
      win.once('show', place);
    }
  }
  const wc = win.webContents;
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  wc.on('will-navigate', event => event.preventDefault());
  wc.on('render-process-gone', () => {
    console.error('studio_renderer_closed');
    if (!live) app.exit(1);
    else if (!win.isDestroyed()) win.destroy();
  });
  // The linked island and Settings share one persisted placement. Only
  // the standalone preview uses its original position file.
  let prefs=geometry.preferences(preferences??readAnchor(locationFile));
  let data=geometry.telemetry(),sent='',dockReady=false;
  let waitingForCompact=startCompact, pendingCollapse=false, pendingPeek=false;
  let size,drag,displayId,workWidth,workHeight,painted=false,shown=false;
  const alive=()=>!win.isDestroyed()&&!wc.isDestroyed();
  const send=event=>{ if(alive()) wc.send(event); };
  function reveal(){
    if(!qa&&!shown&&size&&painted&&alive()&&prefs.dock!=='off'&&!waitingForCompact){
      shown=true;
      win.showInactive();
    }
  }
  win.once('ready-to-show',()=>{painted=true;reveal();});
  function display(){
    const screens=screen.getAllDisplays();
    const pinned=screens.find(d=>d.id===prefs.placement?.display);
    if(pinned)return pinned;
    if(prefs.monitor==='current'){
      const current=screens.find(d=>d.id===displayId)||screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      displayId=current.id;
      return current;
    }
    return screen.getPrimaryDisplay();
  }
  function place(){
    if(drag||!alive())return;
    if(prefs.dock==='off'){
      if(shown){shown=false;win.hide();}
      return;
    }
    if(!size)return;
    const area=display().workArea;
    if(workWidth!==area.width||workHeight!==area.height){workWidth=area.width;workHeight=area.height;publish();}
    const rect=geometry.frame(area,prefs,size);
    win.setBounds(rect,false);
    // Limit hit-testing even when a window manager enforces larger bounds.
    if(process.platform==='win32'||x11)win.setShape(geometry.shape(rect,geometry.compact(size)&&geometry.side(prefs.dock)));
    reveal();
  }
  function publish(){
    if(!dockReady||!alive())return;
    const {dock,hover,autoHide,reduce,economy}=prefs;
    const next={dock,hover,autoHide,reduce,economy,workWidth,workHeight,locale:data.locale,
      delay:!geometry.side(dock)&&dock!=='off'?data.delay:null,
      servers:geometry.side(dock)?data.servers:[]};
    const key=JSON.stringify(next);
    if(key===sent)return;
    sent=key;
    wc.send('studio:dock',next);
  }
  function telemetry(values){
    data=geometry.telemetry(values);
    publish();
  }
  function configure(value,{collapse=false}={}){
    if(!alive())return;
    const next=geometry.preferences(value);
    const moved=next.dock!==prefs.dock||next.monitor!==prefs.monitor||
      next.placement?.display!==prefs.placement?.display||
      next.placement?.x!==prefs.placement?.x||next.placement?.y!==prefs.placement?.y;
    const layout=moved||collapse||next.autoHide!==prefs.autoHide;
    if((moved||collapse)&&drag)end(false);
    if(moved||collapse)displayId=undefined;
    prefs=next;
    publish();
    if(collapse||next.dock==='off'){
      pendingPeek=false;
      if(dockReady)send('studio:collapse');
      else pendingCollapse=true;
    }
    if(layout)place();
  }
  function savePosition(patch){
    try{
      const saved=onMove?.(patch);
      if(!onMove){
        const {display:id,x:center,y:top}=patch.placement??{display:display().id,x:0.5,y:0};
        fs.writeFileSync(locationFile,JSON.stringify({id,center,top,dock:patch.dock}));
      }
      configure(saved??{...prefs,...patch});
    }catch{console.warn('studio_position_write_failed');}
  }
  function peek(mode){
    if(!alive())return;
    if(prefs.dock==='off')savePosition({dock:'top',placement:null});
    if(prefs.dock==='off')return;
    const target=mode==='ai'||mode?.page==='mail'?mode:undefined;
    if(!dockReady){pendingPeek=target||true;return;}
    waitingForCompact=false;
    if(prefs.monitor==='current')displayId=undefined;
    place();
    if(!qa)win.moveTop();
    if(target&&!qa){
      win.show();
      win.focus();
      wc.focus();
    }
    wc.send('studio:peek',target);
  }
  if(!live)app.on('second-instance',peek);

  function move(){
    if(!drag||!alive())return;
    const cursor=screen.getCursorScreenPoint(),{x,y}=cursor;
    if(drag.lastX===x&&drag.lastY===y)return;
    // Match the renderer's click tolerance, including high-DPI jitter.
    if(!drag.next&&Math.hypot(x-drag.lastX,y-drag.lastY)<=3)return;
    drag.lastX=x;
    drag.lastY=y;
    const target=screen.getDisplayNearestPoint(cursor);
    const rect=geometry.dragging(cursor,drag.offset,target);
    win.setPosition(rect.x,rect.y,false);
    drag.next=geometry.dropped(rect,target,drag.fromCapsule);
  }
  function begin(){
    if(drag||!size||prefs.dock==='off')return;
    const {x,y}=screen.getCursorScreenPoint();
    const b=win.getBounds();
    const {width,height}=geometry.frame(display().workArea,prefs,size);
    drag={size,lastX:x,lastY:y,offset:{x:x-b.x,y:y-b.y,width,height},
      fromCapsule:geometry.side(prefs.dock)&&geometry.compact(size),
      interval:setInterval(move,16),timeout:setTimeout(()=>end(false),30000)};
  }
  function end(save){
    if(!drag)return;
    clearInterval(drag.interval);
    clearTimeout(drag.timeout);
    if(save)move();
    const {next,size:before}=drag;
    drag=null;
    if(save&&next)savePosition(next);
    if(!save||next||size!==before)place();
  }
  function reflow(){
    if(drag)end(false);
    else place();
    if(prefs.placement&&!screen.getAllDisplays().some(d=>d.id===prefs.placement.display))send('studio:collapse');
  }
  function receive(event, action, width, height) {
    if (event.sender !== wc || event.senderFrame !== wc.mainFrame || wc.getURL() !== url) return;
    if(action==='dock-ready'){
      dockReady=true;
      sent='';
      publish();
      if(pendingCollapse){pendingCollapse=false;send('studio:collapse');}
      if(pendingPeek){const mode=pendingPeek;pendingPeek=false;peek(mode);}
    }else if (action === 'resize') {
      if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
      width = clamp(Math.ceil(width), 64, 900);
      height = clamp(Math.ceil(height), 6, 960);
      if (width === size?.width && height === size?.height) return;
      size = { width, height };
      if(geometry.compact(size))waitingForCompact=false;
      place();
    } else if(action==='toggle-pin'&&!drag&&prefs.dock!=='off'){
      savePosition({dock:prefs.dock==='top'?'floating':'top',placement:null});
    } else if (action === 'start') begin();
    else if (action === 'end') end(true);
    else if (action === 'quit' && !live) app.quit();
  }
  const changes = ['display-added', 'display-removed', 'display-metrics-changed'];
  const resume = () => { displayId=undefined; reflow(); send('studio:resume'); };
  powerMonitor.on('resume', resume);
  for (const name of changes) screen.on(name, reflow);
  ipcMain.on('studio:window', receive);
  win.on('blur', () => end(false));
  win.once('closed', () => {
    if(!live)app.off('second-instance',peek);
    powerMonitor.off('resume', resume);
    ipcMain.off('studio:window', receive);
    for (const name of changes) screen.off(name, reflow);
    end(false);
  });
  if (live) live.attach(win,url);
  return {
    win,peek,configure,telemetry,ready:win.loadFile(page),
    // Do not install an unattended update while the island is in use.
    get busy(){return alive()&&prefs.dock!=='off'&&(!!drag||!!size&&!geometry.compact(size)&&size.height!==124);},
    close(){ if(!win.isDestroyed()) win.destroy(); }
  };
}


module.exports = {createWindow};
