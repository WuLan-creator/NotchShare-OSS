'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {EventEmitter}=require('node:events');
const {createRequire,wrap}=require('node:module');
const geo=require('../ui/app/island-studio/dock-geometry.cjs');
const {validPlace}=require('../ui/app/island-geometry.cjs');

const monitor={id:7,workArea:{x:-1440,y:-20,width:1440,height:900}};
const bar={width:132,height:12};
const expanded={width:792,height:412};
const frame=(dock,size=bar,patch={})=>geo.frame(monitor.workArea,geo.preferences({dock,...patch}),size);
test('top, side edges and default float use the current display work area',()=>{
  assert.deepEqual(frame('top'),{x:-786,y:-20,width:132,height:6});
  assert.deepEqual(frame('top',bar,{autoHide:false}),{x:-786,y:-20,width:132,height:12});
  assert.deepEqual(frame('left'),{x:-1440,y:295,width:76,height:270});
  assert.deepEqual(frame('right'),{x:-76,y:295,width:76,height:270});
  assert.deepEqual(frame('floating'),{x:-786,y:24,width:132,height:12});
  for(const width of [408,504,600,696,792]){
    const large={width,height:412};
    assert.equal(frame('top',large).x+width/2,-720);
    assert.equal(frame('right',large).x,-width);
    assert.equal(frame('left',large).y,224);
    assert.equal(frame('floating',large).y,24);
  }
});
test('moving away from an anchor floats and round-trips without width-dependent drift',()=>{
  for(const dock of ['top','left','right']){
    const result=geo.dropped(frame(dock),monitor,dock!=='top');
    assert.equal(result.dock,dock);
    assert.ok(validPlace(result.placement));
  }
  const shifted=geo.dropped({...frame('top'),x:-1234},monitor);
  assert.equal(shifted.dock,'floating');
  assert.deepEqual(frame(shifted.dock,bar,shifted),{x:-1234,y:-20,width:132,height:12});
  const moved=geo.dropped({...frame('right'),x:-705,y:269},monitor,true);
  assert.equal(moved.dock,'floating');
  assert.ok(validPlace(moved.placement));
  const rect=frame('floating',bar,moved),large=frame('floating',expanded,moved);
  assert.equal(rect.x+rect.width/2,-705+38);
  assert.equal(rect.y+rect.height/2,269+135);
  assert.equal(large.y,rect.y);
  assert.equal(large.x+large.width/2,rect.x+rect.width/2);
});
test('tiny and offset work areas clip both content and native input to the screen',()=>{
  for(const area of [{x:120,y:70,width:230,height:188},{x:0,y:0,width:1,height:1},monitor.workArea]){
    for(const size of [bar,expanded]){
      for(const dock of ['left','right','top','floating']){
        const rect=geo.frame(area,{dock,autoHide:true,placement:{x:1,y:1,display:7}},size);
        assert.ok(rect.x>=area.x&&rect.y>=area.y);
        assert.ok(rect.x+rect.width<=area.x+area.width&&rect.y+rect.height<=area.y+area.height);
        const rows=geo.shape(rect,geo.side(dock)&&geo.compact(size));
        assert.equal(rows.reduce((height,r)=>height+r.height,0),rect.height);
        for(const r of rows)assert.ok(r.x>=0&&r.y>=0&&r.width>0&&r.height>0&&r.x+r.width<=rect.width&&r.y+r.height<=rect.height);
      }
    }
  }
});
test('server presentation omits connection fields and never substitutes zero for unknown usage',async()=>{
  const {model}=await import('../ui/app/island-studio/dock-model.mjs');
  const data=geo.telemetry({delay:21,locale:'zh-TW',servers:[
    {name:'  West\n',password:'not sent',host:'private',keyFile:'hidden',cpu:0,ram:40.6,disk:100},
    {name:'East',online:false,cpu:44,ram:24,disk:20},
    {name:'North',cpu:-10,ram:Infinity,disk:101}
  ]});
  assert.deepEqual(data.servers[0],{name:'West',cpu:0,ram:41,disk:100});
  assert.deepEqual(model(data,0).readings.map(r=>r.value),['0%','41%','100%']);
  assert.equal(model(data,2999).name,'West');
  assert.equal(model(data,3000).name,'East');
  assert.equal(model(data,6000).name,'North');
  assert.equal(model(data,9000).name,'West');
  for(const when of [3000,6000])assert.deepEqual(model(data,when).readings.map(r=>r.value),['—','—','—']);
  assert.equal(model({servers:[]}).count,0);
});
test('the preview and actual strip share cutoffs, locales and carousel timing',async()=>{
  const {model,THRESHOLD,PERIOD}=await import('../ui/app/island-studio/dock-model.mjs');
  assert.equal(THRESHOLD,100);
  assert.equal(PERIOD,3000);
  for(const delay of [null,undefined,-1,'44',Infinity])assert.equal(model({delay}).quality,'unknown');
  for(const delay of [0,1,99])assert.equal(model({delay}).quality,'good');
  for(const delay of [100,150,501])assert.equal(model({delay}).quality,'slow');
  for(const [locale,labels] of Object.entries({'zh-CN':['内存','硬盘'],'zh-TW':['記憶體','硬碟'],'en-US':['RAM','Disk'],'ja-JP':['メモリ','ディスク']})){
    assert.deepEqual(model({locale}).readings.map(r=>r.label),['CPU',...labels]);
  }
});
test('rotation tracks wall-clock boundaries and stops while hidden or detached',async t=>{
  const {subscribeRotation}=await import('../ui/app/island-studio/dock-model.mjs');
  const doc=new EventTarget();
  const before=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'document',{value:doc,configurable:true});
  t.after(()=>{
    if(before)Object.defineProperty(globalThis,'document',before);
    else delete globalThis.document;
  });
  t.mock.timers.enable({apis:['Date','setTimeout'],now:2250});
  const calls=[];
  const detach=subscribeRotation(()=>calls.push(Date.now()));
  t.mock.timers.tick(749);
  assert.deepEqual(calls,[]);
  t.mock.timers.tick(1);
  assert.deepEqual(calls,[3000]);
  doc.hidden=true;
  doc.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(7000);
  assert.deepEqual(calls,[3000]);
  doc.hidden=false;
  doc.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(2000);
  assert.deepEqual(calls,[3000,10000,12000]);
  detach();
  doc.dispatchEvent(new Event('visibilitychange'));
  t.mock.timers.tick(3000);
  assert.deepEqual(calls,[3000,10000,12000]);
});

// Supply only Electron's window and IPC edges. Run the shipping placement,
// drag, collapse and persistence logic against them, without opening a window.
function fixture(){
  const pathToFileURL=require('node:url').pathToFileURL;
  const ipcMain=new EventEmitter(),powerMonitor=new EventEmitter(),app=new EventEmitter();
  app.commandLine={getSwitchValue:()=>''};
  let cursor={x:-400,y:140},filter;
  const main={id:3,workArea:{x:0,y:32,width:1200,height:800}};
  let displays=[main,monitor],saved;
  const screen=Object.assign(new EventEmitter(),{
    getPrimaryDisplay:()=>main,getAllDisplays:()=>displays,getCursorScreenPoint:()=>cursor,
    getDisplayNearestPoint:point=>point.x<0&&displays.length>1?monitor:main
  });
  const messages=[];
  class BrowserWindow extends EventEmitter{
    constructor(options){
      super();
      this.options=options;
      this.webContents=Object.assign(new EventEmitter(),{getURL:()=>this.url,mainFrame:{},isDestroyed:()=>!!this.closed,
        setWindowOpenHandler(){},send:(...args)=>messages.push(args)});
    }
    setBounds(bounds){this.bounds=bounds;}
    setPosition(x,y){this.bounds={...this.bounds,x,y};}
    getBounds(){return this.bounds;}
    setShape(){} setMenu(){} setVisibleOnAllWorkspaces(){} moveTop(){}
    showInactive(){this.shown=true;}
    hide(){this.shown=false;}
    loadFile(file){this.url=pathToFileURL(file).href;return Promise.resolve();}
    isDestroyed(){return !!this.closed;}
    destroy(){this.closed=true;this.emit('closed');}
  }
  const session={fromPath:()=>Object.assign(new EventEmitter(),{
    webRequest:{onBeforeRequest(fn){filter=fn;}},setPermissionRequestHandler(){},setPermissionCheckHandler(){}
  })};
  const filename=require.resolve('../ui/app/island-studio/window.cjs');
  const real=createRequire(filename),mod={exports:{}},electron={ipcMain,powerMonitor,app,screen,BrowserWindow,session};
  vm.runInThisContext(wrap(fs.readFileSync(filename,'utf8')),{filename})(
    mod.exports,name=>name==='electron'?electron:real(name),mod,filename,path.dirname(filename));
  const host=mod.exports.createWindow({profile:__dirname,preferences:{dock:'left'},live:{attach(){}},
    onMove(patch){saved=patch;return patch;}});
  const win=host.win,wc=win.webContents;
  const send=(...args)=>ipcMain.emit('studio:window',{sender:wc,senderFrame:wc.mainFrame},...args);
  win.emit('ready-to-show');
  send('resize',408,456);
  assert.ok(!win.shown);
  send('resize',132,12);
  send('dock-ready');
  const allowed=resource=>{
    let accept;
    filter({url:new URL(resource,win.url).href},({cancel})=>{accept=!cancel;});
    return accept;
  };
  return {host,win,send,allowed,messages,saved:()=>saved,cursor:p=>{cursor=p;},
    disconnect:()=>{displays=[main];screen.emit('display-removed');},ipcMain,powerMonitor};
}
test('the renderer allows its modules and CSS but blocks unrelated files and network requests',()=>{
  const {host,win,allowed}=fixture();
  try{
    const html=fs.readFileSync(new URL(win.url),'utf8');
    for(const [,resource] of html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)){
      assert.ok(allowed(resource),resource);
      assert.ok(fs.existsSync(new URL(resource,win.url)),resource);
    }
    assert.equal(allowed('./dock-model.mjs'),true);
    for(const resource of ['./window.cjs','./preload.cjs','../ssh-status.cjs','https://example.invalid/studio.js']){
      assert.equal(allowed(resource),false);
    }
  }finally{host.close();}
});
test('cold launch is compact before the first snapshot and cannot close the first interactive alert',()=>{
  const {host,win,send,messages}=fixture();
  try{
    assert.ok(win.options.webPreferences.additionalArguments.includes('--notch-start-compact'));
    assert.ok(win.shown);
    send('resize',792,410);
    assert.ok(host.busy);
    assert.equal(messages.some(([event])=>event==='studio:collapse'),false);
    host.configure({dock:'right'},{collapse:true});
    assert.equal(messages.at(-1)[0],'studio:collapse');
  }finally{host.close();}
});
test('the live window follows settings, repeated restore and off → show without pinning updates',()=>{
  const {host,win,send,messages,powerMonitor,ipcMain,saved}=fixture();
  try{
    assert.equal(win.shown,true);
    assert.equal(host.busy,false);
    assert.deepEqual(win.bounds,{x:0,y:297,width:76,height:270});
    const payload={servers:[{name:'North',ram:80,secret:'not transferred'}]};
    host.telemetry(payload);
    assert.deepEqual(messages.at(-1)[1].servers,[{name:'North',cpu:null,ram:80,disk:null}]);
    const n=messages.length;
    host.telemetry(payload);
    assert.equal(messages.length,n);
    host.configure({dock:'right'},{collapse:true});
    assert.deepEqual(win.bounds,{x:1124,y:297,width:76,height:270});
    send('resize',792,400);
    assert.ok(host.busy);
    assert.deepEqual(win.bounds,{x:408,y:232,width:792,height:400});
    host.configure({dock:'top'},{collapse:true});
    assert.equal(messages.at(-1)[0],'studio:collapse');
    send('resize',132,12);
    assert.deepEqual(win.bounds,{x:534,y:32,width:132,height:6});
    const before=messages.length;
    host.configure({dock:'top'},{collapse:true});
    assert.equal(messages.length,before+1);
    assert.equal(messages.at(-1)[0],'studio:collapse');
    host.configure({dock:'off'},{collapse:true});
    assert.equal(win.shown,false);
    host.peek();
    assert.equal(win.shown,true);
    assert.equal(messages.at(-1)[0],'studio:peek');
    assert.deepEqual(saved(),{dock:'top',placement:null});
  }finally{host.close();}
  assert.equal(powerMonitor.listenerCount('resume'),0);
  assert.equal(ipcMain.listenerCount('studio:window'),0);
});
test('a genuine drag updates preferences, a click does not, and disconnection keeps the island reachable',()=>{
  const {host,win,send,cursor,saved,disconnect}=fixture();
  try{
    host.configure({dock:'top',monitor:'current'},{collapse:true});
    assert.deepEqual(win.bounds,frame('top'));
    cursor({x:-720,y:-17});send('start');
    cursor({x:-719,y:-16});send('end');
    assert.equal(saved(),undefined);
    cursor({x:-720,y:-17});send('start');
    cursor({x:-523,y:153});send('end');
    assert.equal(saved().dock,'floating');
    assert.equal(saved().placement.display,monitor.id);
    assert.ok(validPlace(saved().placement));
    assert.deepEqual(win.bounds,{x:-589,y:150,width:132,height:12});
    disconnect();
    assert.ok(win.bounds.x>=0&&win.bounds.y>=32);
  }finally{host.close();}
});
test('show and resume follow the current display without an idle mouse poll',()=>{
  const {host,win,cursor,powerMonitor,messages}=fixture();
  const workWidth=()=>messages.findLast(([event])=>event==='studio:dock')[1].workWidth;
  try{
    host.configure({dock:'left',monitor:'current'},{collapse:true});
    assert.deepEqual(win.bounds,frame('left'));
    assert.equal(workWidth(),1440);
    cursor({x:400,y:100});
    host.peek();
    assert.equal(win.bounds.x,0);
    assert.equal(workWidth(),1200);
    cursor({x:-210,y:200});
    powerMonitor.emit('resume');
    assert.deepEqual(win.bounds,frame('left'));
    assert.equal(workWidth(),1440);
  }finally{host.close();}
});
