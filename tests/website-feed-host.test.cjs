'use strict';
const assert=require('node:assert/strict'),test=require('node:test'),path=require('node:path');
const {ModuleHost}=require('../ui/app/module-host.cjs');
const {websiteFeedIpc}=require('../ui/app/website-feed-ipc.cjs');
const server='feed-fixture',png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+jkQAAAAASUVORK5CYII=';
const card={server,id:'request',revision:1,expires:500,state:'pending',job_id:'job',failures:0,image_base64:png,image_mime:'image/png',auto_allowed:true,auto_refresh_allowed:true};
const site={id:server,name:'local fixture',allowed:true,online:true,reasonLabels:Object.assign(Object.create({inherited:'not public'}),{good:'请人工检查'}),detailFields:['http_status','fake','http_status']};
function setup(mode='disabled'){
 let native,release;
 const config={id:server,name:'Configured Site',endpoint:'https://local.example.invalid:8443/config/',manual:true,manualOnline:true},calls=[],coreCalls=[],expands=[];
 const f={rows:[config],raw:{servers:[{...site}],requests:[{...card}]},view(){return this.rows;},snapshot(){return this.raw;},
  async action(a,p){calls.push([a,structuredClone(p)]);return {ok:true};}};
 const core={call:async(a,p)=>{
  coreCalls.push(a);
  if(a==='module_list'){
   if(mode==='offline')throw Error();
   if(mode==='stalled')return new Promise(r=>{release=r;});
   return {modules:[{id:'server-ops',enabled:mode==='active',state:mode==='active'?'running':'disabled'}]};
  }
  if(a==='module_view')return {id:'server-ops',state:'running',enabled:true,pairs:[],servers:[site,{...site,id:'native'}],requests:[card,{...card,server:'native',id:'native-card'}]};
  return true;
 }};
 const h=new ModuleHost({feeds:f,core,now:()=>100000,changed:(_s,n)=>{native=n;},expand:(...args)=>expands.push(args)});
 return {h,f,config,calls,coreCalls,expands,native:()=>native,release:()=>release({modules:[]}),state:()=>h.state.views['server-ops'],pull:async()=>{h.update();await h.pending;},
  act:(name,extra={})=>h.action('module_action',{module:'server-ops',name,data:{server,id:card.id,revision:1,...extra}})};
}
for(const mode of ['disabled','offline','active','stalled'])test('manual feed survives '+mode+' native IPC and stays out of native consumers',async()=>{
 const t=setup(mode);
 try{
  if(mode==='stalled'){t.h.update();assert(t.state());}else await t.pull();
  const v=t.state(),s=v.servers.find(s=>s.id===server);
  assert.equal(s.name,'Configured Site');assert.equal(s.websiteOrigin,'https://local.example.invalid:8443');
  assert.equal(s.manualOnline,true);assert.deepEqual(s.reasonLabels,{good:'请人工检查'});assert.deepEqual(s.detailFields,['http_status']);
  assert.equal(v.servers.filter(x=>x.id===server).length,1);assert.equal(v.requests.filter(x=>x.server===server).length,1);
  assert.equal(v.requests.find(x=>x.server===server).auto_allowed,false);assert.equal(t.h.state.items.find(x=>x.id==='server-ops').enabled,true);
  assert(!JSON.stringify(t.native()).includes(server));assert.equal(t.expands[0][0],true);
  if(mode==='active')assert.equal(t.native().views['server-ops'].requests[0].server,'native');
  const before=t.coreCalls.length;
  for(const op of ['auto_claim','auto_release','auto_refresh','repair_request','revoke'])await assert.rejects(t.act(op),/module_action/);
  await t.act('shown');assert.equal(t.calls.length,0);
  await t.act('submit',{answer:'fixture'});assert.deepEqual(t.calls,[['module_action',{module:'server-ops',name:'submit',data:{server,id:card.id,revision:1,answer:'fixture'}}]]);
  t.h.refreshFeeds();assert.equal(t.state().requests.find(x=>x.server===server).state,'submitted');
  await assert.rejects(t.act('submit',{answer:'again'}),/handled/);assert.equal(t.coreCalls.length,before);
  if(mode==='stalled'){t.release();await t.h.pending;}
 }finally{t.h.close();}
});
test('feed permission, revision, removal and template empty vs absent',async()=>{
 const t=setup();try{
  t.config.manual=false;await t.pull();assert.equal(t.state().requests.length,0);assert.equal(t.expands.length,0);
  t.config.manual=true;t.config.manualOnline=false;t.f.raw.servers[0].detailFields=[];t.h.refreshFeeds();
  assert.deepEqual(t.state().servers[0].detailFields,[]);await assert.rejects(t.act('refresh'),/offline/);assert.equal(t.expands.length,0);
  delete t.f.raw.servers[0].detailFields;t.config.manualOnline=true;t.h.refreshFeeds();assert(!Object.hasOwn(t.state().servers[0],'detailFields'));
  await assert.rejects(t.act('refresh',{revision:2}),/revision/);await t.act('refresh');
  assert.equal(t.calls.length,1);assert.equal(t.calls[0][1].name,'refresh');
  t.f.rows=[];t.h.refreshFeeds();assert(!t.state());assert.equal(t.h.state.items[0].enabled,false);
  await assert.rejects(t.act('submit',{answer:'fixture'}));assert.equal(t.calls.length,1);
 }finally{t.h.close();}
});
test('native multi-file picker releases on cancel, error, success and close; renderer receives no paths or grant',async()=>{
 const holds=[],picked=[],connected=[],rows=[];let next,resolve,count=0;
 const feeds={choose:async paths=>{picked.push(paths);return {id:server,endpoint:'https://fixture.invalid/base/',name:'demo',manual:true,grant:'private'};},
  async connect(id,manual){connected.push([id,manual]);},remove:async()=>{},view:()=>rows};
 const ipc=websiteFeedIpc({feeds,hold:v=>holds.push(v),changed:()=>count++,choose:()=>next});
 next={canceled:true};assert.equal(await ipc.choose(),null);
 next={filePaths:[path.resolve('fixture.txt')]};await assert.rejects(ipc.choose(),/JSON/);
 next={filePaths:['website.json','template.json'].map(f=>path.resolve(f))};assert.deepEqual(await ipc.choose(),{id:server,name:'demo',endpoint:'https://fixture.invalid/base/',manual:true});assert.deepEqual(picked,[next.filePaths]);
 await ipc.connect(server,false);assert.deepEqual(connected,[[server,false]]);
 await assert.rejects(ipc.connect(server,'true'));await assert.rejects(ipc.remove('native'));await ipc.remove(server);assert.equal(count,2);
 next=new Promise(r=>{resolve=r;});const pending=ipc.choose();await assert.rejects(ipc.choose());ipc.close();resolve({canceled:true});await assert.rejects(pending);
 assert.deepEqual(holds,[true,false,true,false,true,false,true,false]);
});
test('IPC preserves known Chinese reasons and never forwards unexpected exceptions or raw status errors',async()=>{
 let message='';
 const fail=async()=>{throw Object.assign(Error(message),{code:'server_ops_not_authorized'});};
 const feeds={choose:fail,connect:fail,remove:fail,view:()=>[{id:server,name:'site',endpoint:'https://fixture.invalid/base/',manual:true,error:message}]};
 const ipc=websiteFeedIpc({feeds,choose:async()=>({filePaths:[path.resolve('test.json')]}),hold:()=>{},changed:()=>{}});
 try{
  for(message of ['连接预览已失效，请重新选择文件。','网站连接或展示模板格式无效。','系统凭据库不可用，或凭据与网站连接不匹配。','网站拒绝请求（HTTP 403）。']){
   for(const call of [()=>ipc.choose(),()=>ipc.connect(server,true),()=>ipc.remove(server)])await assert.rejects(call(),e=>e.message===message);
   assert.equal(ipc.view()[0].error,message);
  }
  message='CANARY: G:/private/config.json Bearer token';
  for(const call of [()=>ipc.choose(),()=>ipc.connect(server,true),()=>ipc.remove(server)])await assert.rejects(call(),e=>!e.message.includes('CANARY')&&/[\u3400-\u9fff]/u.test(e.message));
  assert(!JSON.stringify(ipc.view()).includes('CANARY'));
 }finally{ipc.close();}
});

test('real WebsiteFeeds with two selected JSON files propagates expired preview, invalid template and unavailable encrypted storage',async t=>{
 const fs=require('node:fs/promises'),os=require('node:os'),{WebsiteFeeds}=require('../ui/app/website-feeds.cjs');
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'notch-feed-ipc-'));
 const conn=path.join(root,'connection.json'),tmpl=path.join(root,'template.json');let now=100000;
 const feeds=new WebsiteFeeds({directory:root,safeStorage:{isEncryptionAvailable:()=>false},now:()=>now});
 const ipc=websiteFeedIpc({feeds,choose:async()=>({filePaths:[tmpl,conn]}),hold:()=>{},changed:()=>{}});
 t.after(async()=>{ipc.close();feeds.close();for(const file of [conn,tmpl])await fs.unlink(file);await fs.rmdir(root);});
 await fs.writeFile(conn,JSON.stringify({schema:'notchshare.website.v1',name:'fixture',endpoint:'https://example.invalid/base/',grant:'G'.repeat(40),scopes:['status','manual']}));
 await fs.writeFile(tmpl,JSON.stringify({schema:'notchshare.template.v1',fields:['unsafe']}));
 await assert.rejects(ipc.choose(),{message:'网站连接或展示模板格式无效。'});
 await fs.writeFile(tmpl,JSON.stringify({schema:'notchshare.template.v1',fields:[]}));
 const p=await ipc.choose();assert.match(p.id,/^feed-/);assert.deepEqual(Object.keys(p).sort(),['endpoint','id','manual','name']);
 await assert.rejects(ipc.connect(p.id,true),{message:'系统凭据库不可用，或凭据与网站连接不匹配。'});
 now+=600000;await assert.rejects(ipc.connect(p.id,true),{message:'连接预览已失效，请重新选择文件。'});
});

test('preload through runtime opens feed verification, guards other routes, restores and closes',async()=>{
 const fs=require('node:fs'),vm=require('node:vm'),{createRequire,wrap}=require('node:module');
 const handlers=new Map(),routes=[],holds=[],consumers=[],notices=[];
 let host,web,alerts,reminder,remote,partial=false,now=100000,feedClosed=false;
 const frame={},wc={mainFrame:frame,send(){}},win={webContents:wc,isDestroyed:()=>false},event={sender:wc,senderFrame:frame};
 class Quiet{
  constructor(o={}){this.options=o;this.state={host_ready:false,prompts:[]};}
  initialize(){} listen(){} restore(){} save(){} seed(){} opened(){} update(){} start(){} close(){} pause(){} view(){return {};}
 }
 const electron={app:{getPath:()=>'',getLocale:()=>'zh-CN'},powerMonitor:new (require('node:events').EventEmitter)(),safeStorage:{},net:{isOnline:()=>true},dialog:{showOpenDialog:async()=>({canceled:true})},
  Notification:class {static isSupported(){return true;}on(_n,cb){notices.push(cb);}show(){}},
  ipcMain:{handle:(k,fn)=>handlers.set(k,fn),removeHandler:k=>handlers.delete(k)}};
 const core={call:async a=>a==='module_list'?{modules:[]}:a==='status'?{transfers:[],id:'desktop'}:true,child:{kill(){}}};
 const fakeFeeds={view:()=>[{id:server,name:'Fixture',endpoint:'https://fixture.invalid/base/',manual:true,manualOnline:true}],snapshot:()=>({servers:[site],requests:partial?[]:[card]}),close(){feedClosed=true;}};
 const overrides={
  './island-studio/local-chat.cjs':{createLocalChat:()=>new Quiet()},
  './site-invitation.cjs':{bind:()=>({connect:async()=>false,close(){}})},
  './tailscale.cjs':{Tailscale:class extends Quiet{stop(){} lock(){} forget(){} manual(){} }},
  './island-studio/mode.cjs':require('../ui/app/island-studio/mode.cjs'),
  electron,'./core-client.cjs':{startCore:async()=>core},'./website-feeds.cjs':{WebsiteFeeds:class {constructor(){return fakeFeeds;}}},
  './module-host.cjs':{ModuleHost:class extends ModuleHost{constructor(o){super({...o,now:()=>now,setTimer:()=>0,clearTimer(){}});host=this;}},notificationText:{title:'QA',body:()=>''}},
  './site-ops.cjs':{SiteAlerts:class extends Quiet{constructor(o){super();alerts=o.alert;}}},
  './site-repair.cjs':{SiteRepairBridge:class extends Quiet{update(n){consumers.push(n);}}},
  './captcha-assistant.cjs':{CaptchaAssistant:class extends Quiet{update(n){consumers.push(n);}}},
  './focused-desktop.cjs':{FocusedDesktop:class extends Quiet{constructor(o){super();reminder=o.attention;this.state=()=>({prompts:[],todos:[]});}}},
  './mac-permissions.cjs':{MacPermissions:class extends Quiet{async refresh(){return this.state;}}},
  './remote.cjs':{Remote:class extends Quiet{constructor(o){super();remote=o.attention;}}},
  './widget-state.cjs':{Widgets:class extends Quiet{read(){return {}; }},SystemStatus:class {sample(){return {};}}},
  './startup.cjs':{get:()=>({}),menu(){}},'./updates.cjs':{Updates:class extends Quiet{stop(){}},health:async()=>{}},
  './clipboard-sync.cjs':require('../ui/app/clipboard-sync.cjs'), // No studio or clipboard listener in this fixture.
  './ssh-clipboard.cjs':require('../ui/app/ssh-clipboard.cjs'), // Exercise shutdown with no pending password.
 };
 function load(name){
  const file=require.resolve('../ui/app/'+name+'.cjs'),local=createRequire(file),m={exports:{}};
  const req=id=>{
   if(id in overrides)return overrides[id];
   if(['./website-feed-ipc.cjs','./site-verification.cjs','./core-executable.cjs','./mail-service.cjs','./mail-desktop.cjs'].includes(id)||!id.startsWith('./'))return local(id);
   return new Proxy({},{get:()=>Quiet});
  };
  vm.runInThisContext(wrap(fs.readFileSync(file,'utf8')))(m.exports,req,m,file,path.dirname(file));return m.exports;
 }
 const runtime=load('eisland-runtime');
 Object.assign(electron,{contextBridge:{exposeInMainWorld:(_k,api)=>{web=api;}},ipcRenderer:{invoke:(k,...a)=>Promise.resolve().then(()=>handlers.get(k)(event,...a))}});
 load('candidate-preload');const running=await runtime.start({window:win,open:r=>routes.push(r),hold:v=>holds.push(v),directory:'unused',test:false});
 try{
  await host.pending;assert.equal(routes[0].verification,'open');assert.equal(routes[0].activate,false);assert(consumers.length>0);assert(!JSON.stringify(consumers).includes(server));
  assert.equal((await web.action('status')).result.websiteFeeds[0].id,server);
  assert.equal(await web.websiteChoose(),null);assert.equal(holds.at(-1),true);
  await assert.rejects(async()=>handlers.get('candidate:website-remove')({...event,senderFrame:{}},server),/无权/);
  const start=routes.length;alerts();reminder();remote();for(const cb of notices.slice(1))cb();assert.equal(routes.length,start);
  host.focus(true);host.focus(false);assert.equal(holds.at(-1),true);
  partial=true;now+=1000;host.refreshFeeds();assert.deepEqual(routes.at(-1),{verification:'restore',close:true});assert.equal(holds.at(-1),false);
  await web.todoDeadlineFocus(true);await web.inputFocus(false);assert.equal(holds.at(-1),true);
  await web.todoDeadlineFocus(false);assert.equal(holds.at(-1),false);
  const issue={server,site:'site_fixture'};
  const afterRestore=routes.length;alerts(issue);assert.equal(routes.length,afterRestore);
  notices.at(-1)();assert.deepEqual(routes.at(-1),{page:'server',view:'sites',siteIssue:issue,activate:true});
  remote();assert.equal(routes.at(-1).view,'remote');
 }finally{await running.stop();assert(feedClosed);assert.equal(handlers.size,0);assert.deepEqual(electron.powerMonitor.eventNames(),[]);}
});
