'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {ClipboardSync,password,sensitive}=require('../ui/app/clipboard-sync.cjs');
const {ClipboardPort}=require('../ui/app/clipboard-port.cjs');
test('Electron 45 async ClipboardItem interface is used without legacy synchronous methods',async()=>{
  const marker='electron application/osclipboard;format="CanUploadToCloudClipboard"';let written;
  const api={async read(){return [{types:['text/plain',marker],async getType(type){return type==='text/plain'?new Blob(['中文\t😀\n']):new Blob([Buffer.alloc(4)]);}}];},async writeText(value){written=value;},async write(items){written=items;}};
  const port=new ClipboardPort({clipboard:api,ClipboardItem:class{constructor(items){this.items=items;}},nativeImage:{}});
  const formats=await port.availableFormats();assert(formats.includes('CanUploadToCloudClipboard'));assert.equal(await port.readText(),'中文\t😀\n');assert.equal(await sensitive(port,formats,'editor'),true);
  await port.writeText('等待异步提交');assert.equal(written,'等待异步提交');port.release();assert.deepEqual(port.items,[]);
});
function setup(options={}){
  let text='本机旧内容',reads=0,writes=0,stops=0,changes;
  const sent=[],core={pending:null,async call(action,f={}){
    if(action==='clip_config'){if(!f.enabled)this.pending=null;return {};}
    if(action==='clip_begin'){this.upload={mime:f.mime,size:f.size,data:[]};return {id:'generated'};}
    if(action==='clip_chunk'){this.upload.data.push(Buffer.from(f.data));return {};}
    if(action==='clip_commit'){sent.push(Buffer.concat(this.upload.data));return {delivered:true};}
    if(action==='clip_peek')return {item:this.pending?{id:this.pending.id,mime:'text/plain',size:this.pending.data.length}:null};
    if(action==='clip_read')return {data:Array.from(this.pending.data.subarray(f.offset,f.offset+128*1024))};
    if(action==='clip_ack'){this.pending=null;return {};}
    throw new Error('unexpected_test_action');
  }};
  const clipboard={availableFormats(){reads++;return ['text/plain'];},readText(){reads++;return text;},writeText(v){writes++;text=v;}};
  const sync=new ClipboardSync({core,clipboard,nativeImage:{},ownership:()=>false,watcher:(changed,failed)=>{changes={changed,failed};return {ready:Promise.resolve(),stop(){stops++;}};},...options});
  return {sync,core,sent,get text(){return text;},set text(v){text=v;},get reads(){return reads;},get writes(){return writes;},get stops(){return stops;},get changes(){return changes;}};
}
test('password/secret formats and password-manager sources are excluded before reading contents',async()=>{
  assert.equal(password('AbCd1234!'),true);assert.equal(password('普通中文 文本\nHello'),false);
  assert.equal(await sensitive({},['x-kde-passwordManagerHint'],'editor'),true);
  assert.equal(await sensitive({},[],'KeePassXC'),true);
  assert.equal(await sensitive({readBuffer:async()=>Buffer.alloc(4)},['CanUploadToCloudClipboard'],'editor'),true);
  assert.equal(await sensitive({readBuffer:async()=>Buffer.from([1,0,0,0])},['CanIncludeInClipboardHistory'],'editor'),false);
});
test('paused default never reads clipboard and legacy ownership blocks registration',async()=>{
  const f=setup();await f.sync.capture('editor');assert.equal(f.reads,0);
  f.sync.ownership=()=>true;await assert.rejects(f.sync.configure(true,'peer'),/clipboard_legacy_owner/);assert.equal(f.changes,undefined);assert.equal(f.reads,0);f.sync.close();
});
function localHistory(t) {
  const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'notch-history-'));
  const {createHistory}=require('../ui/app/clipboard-history.cjs');
  const history=createHistory({directory,storage:null,changed:()=>f.sync.historyChanged()});
  const f=setup({history});
  f.sync.setPeers([]);
  t.after(async()=>{f.sync.close();await history.close();fs.rmSync(directory,{recursive:true,force:true});});
  return {fixture:f,directory,history};
}
test('unpaired cold start records new text and images, excludes private data and never calls the network',async t=>{
  const {fixture:f,history}=localHistory(t);
  const calls=[];
  f.core.call=async action=>{calls.push(action);throw Error('offline');};
  await f.sync.startLocal();
  assert.equal(f.reads,0);assert.equal(f.sync.state.historyEnabled,true);assert.equal(f.sync.state.enabled,false);
  assert.equal(f.sync.timer,undefined);
  f.text='local text';
  await f.sync.capture('editor');
  f.text='AbCd1234!';
  await f.sync.capture('editor');
  f.text='do not store';
  await f.sync.capture('KeePassXC');
  const [saved]=history.list();
  assert.equal(history.list().length,1);
  assert.equal(saved.source,'local');assert.equal(saved.preview,'local text');
  await f.sync.restore(saved.id);
  assert.equal(f.text,'local text');
  await f.sync.capture('editor');
  assert.equal(history.list().length,1);
  const png=Buffer.from('89504e470d0a1a0a','hex');
  f.sync.clipboard.availableFormats=()=>['image/png'];
  f.sync.clipboard.readImage=()=>({toPNG:()=>png});
  await f.sync.capture('editor');
  assert.equal(history.page().total,2);assert.equal(f.sync.state.historyRevision,2);
  assert.deepEqual((await history.read(history.list()[0].id)).data,png);
  await history.remove(saved.id);await history.clear();
  assert.equal(f.sync.state.historyRevision,4);assert.deepEqual(calls,[]);
});
test('one listener survives offline, pairing, sync and pause; a delayed local event is never sent on connect',async t=>{
  const {fixture:f,history}=localHistory(t);
  await f.sync.startLocal();
  const original=f.changes;
  f.text='unpaired copy';
  original.changed('editor');
  await f.sync.configure(true,'peer');
  assert.equal(f.sync.timer,undefined);
  f.sync.setPeers([{id:'peer',online:true}]);
  assert.ok(f.sync.timer);
  await new Promise(resolve=>setTimeout(resolve,110));
  assert.equal(history.list()[0].preview,'unpaired copy');
  assert.equal(f.sent.length,0);
  f.text='send this one';
  await f.sync.capture('editor');
  assert.deepEqual(f.sent.map(value=>value.toString()),['send this one']);
  f.core.pending={id:'peer-item',data:Buffer.from('remote copy')};
  await f.sync.receive();
  assert.equal(f.text,'remote copy');assert.equal(history.list()[0].source,'peer');
  f.sync.setPeers([{id:'peer',online:false},{id:'unselected',online:true}]);
  assert.equal(f.sync.timer,undefined);
  f.text='offline copy';
  await f.sync.capture('editor');
  assert.equal(history.list()[0].preview,'offline copy');assert.equal(f.sent.length,1);
  assert.equal(await f.sync.restore(history.list()[1].id),true);
  assert.equal(f.sent.length,1);
  await f.sync.configure(false);
  f.sync.setPeers([{id:'peer',online:true}]);
  f.text='sync disabled';
  await f.sync.capture('editor');
  assert.equal(history.list()[0].preview,'sync disabled');assert.equal(f.sent.length,1);
  assert.equal(original,f.changes);assert.equal(f.stops,0);
});
test('local history opt-out survives launch and does not block separately permitted sharing',async t=>{
  const {fixture:f,history,directory}=localHistory(t);
  await f.sync.startLocal();
  await f.sync.setHistory(false);
  assert.equal(f.stops,1);
  const again=require('../ui/app/clipboard-history.cjs').createHistory({directory,storage:null});
  const g=setup({history:again});
  t.after(async()=>{g.sync.close();await again.close();});
  await g.sync.startLocal();
  assert.equal(g.changes,undefined);assert.equal(g.sync.state.historyEnabled,false);
  f.sync.setPeers([{id:'peer',online:true}]);
  await f.sync.configure(true,'peer');
  f.text='sync without storing';
  await f.sync.capture('editor');
  assert.equal(history.list().length,0);assert.equal(f.sent.length,1);
  await f.sync.pause();assert.equal(f.stops,2);
  await f.sync.setHistory(true);
  f.text='local again';
  await f.sync.capture('editor');
  assert.equal(history.list()[0].preview,'local again');
});
test('lock and opt-out invalidate clipboard reads even if the user unlocks before completion',async t=>{
  const {fixture:f,history}=localHistory(t);
  await f.sync.startLocal();
  const started=Promise.withResolvers(),finish=Promise.withResolvers();
  f.sync.clipboard.readText=()=>{started.resolve();return finish.promise;};
  const read=f.sync.capture('editor');
  await started.promise;
  f.sync.locked=true;
  assert.equal(f.sync.state.locked,true);
  f.changes.changed('editor');
  await assert.rejects(f.sync.setHistory(false),/clipboard_locked/);
  f.sync.locked=false;
  finish.resolve('old content');
  await read;
  assert.deepEqual(history.list(),[]);
  f.changes.changed('editor');
  await f.sync.setHistory(false);await f.sync.setHistory(true);
  await new Promise(resolve=>setTimeout(resolve,110));
  assert.deepEqual(history.list(),[]);
});
test('local listener failure is visible and recoverable without enabling sync',async t=>{
  const {fixture:f}=localHistory(t);
  await f.sync.startLocal();
  const stale=f.changes;
  stale.failed();
  assert.equal(f.sync.state.historyError,'clipboard_listener_failed');
  assert.equal(f.sync.state.enabled,false);
  await f.sync.startLocal();
  assert.equal(f.sync.state.historyError,'');
  stale.failed();
  assert.equal(f.stops,1);assert.equal(f.sync.state.historyError,'');
  const read=f.sync.clipboard.readText;
  f.sync.clipboard.readText=()=>{throw Error('synthetic OS read error');};
  await assert.rejects(f.sync.capture('editor'),/synthetic/);
  assert.equal(f.sync.state.historyError,'clipboard_history_read');
  f.sync.clipboard.readText=read;
  await f.sync.capture('editor');
  assert.equal(f.sync.state.historyError,'');
});
test('desktop and island history share a guarded store with redacted names and lock-safe restore',async t=>{
  const fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
  const {createRequire,wrap}=require('node:module');
  const directory=fs.mkdtempSync(path.join(require('node:os').tmpdir(),'notch-clip-access-'));
  t.after(()=>fs.rmSync(directory,{recursive:true,force:true}));
  const file=require.resolve('../ui/app/island-studio/link.cjs'),local=createRequire(file);
  const m={exports:{}};
  const load=id=>{
    if(id==='electron')return {app:{getPath:()=>directory}};
    if(id==='./window.cjs')return {};
    return local(id);
  };
  vm.runInThisContext(wrap(fs.readFileSync(file,'utf8')))(m.exports,load,m,file,path.dirname(file));
  const studio=m.exports.createLive({qa:true,preferences:{showName:true},allowed:()=>false});
  const f=setup({history:studio.history});
  t.after(async()=>{f.sync.close();studio.close();await studio.history.close();});
  let visible=true;
  const action=(op,value)=>studio.historyAction('history-'+op,value,null,()=>visible);
  await assert.rejects(action('list'),/clipboard_locked/);
  studio.bind({clip:f.sync});
  const id='a'.repeat(64);
  studio.update({peers:[{id,name:'Other desktop',online:true}],workspace:{pages:['clip']}});
  await new Promise(resolve=>setImmediate(resolve));
  await f.sync.startLocal();
  f.text='created locally';
  await f.sync.capture('editor');
  const page=await action('list',0);
  assert.equal(page.persistent,false);assert.equal(f.sync.state.persistent,false);
  assert.equal(page.enabled,false);assert.equal(page.historyEnabled,true);
  assert.equal(page.rows[0].origin,'self');assert.equal(page.rows[0].preview,'created locally');
  assert.equal(page.rows[0].data,undefined);
  const peerItem=await studio.history.add({mime:'text/plain',source:id,data:Buffer.from('shared earlier')});
  assert.equal((await action('list')).rows[0].source,'Other desktop');
  studio.configure({showName:false});
  const hidden=await action('list');
  assert.equal(hidden.rows[0].source,'');assert.equal(hidden.rows[0].origin,'peer');
  const copying=action('copy',peerItem);
  visible=false;
  await assert.rejects(copying,/clipboard_missing|clipboard_locked/);assert.equal(f.writes,0);
  await assert.rejects(action('list'),/clipboard_locked/);
  visible=true;f.sync.locked=true;
  for(const op of ['list','copy','image','remove','clear','config'])await assert.rejects(action(op,peerItem),/clipboard_locked/);
  f.sync.locked=false;
  assert.equal(await action('copy',peerItem),true);
  assert.equal(f.text,'shared earlier');assert.equal(f.sent.length,0);
  assert.equal(await action('remove',peerItem),true);assert.equal(await action('clear'),true);
  assert.equal((await action('list')).total,0);assert.equal(await action('config',false),true);
  assert.equal((await action('list')).historyEnabled,false);
});
test('Unicode/tab/newline text is sent without change and a received write does not echo',async()=>{
  const f=setup();await f.sync.configure(true,'peer');
  try{
    f.text='中文\t日本語\nРусский 😀\n';await f.sync.capture('editor');assert.equal(f.sent[0].toString(),f.text);
    const incoming='来自对方\t多行\n😀';f.core.pending={id:'remote',data:Buffer.from(incoming)};
    await f.sync.receive();assert.equal(f.text,incoming);assert.equal(f.writes,1);
    await f.sync.capture('editor');assert.equal(f.sent.length,1);assert.equal(f.sync.state.received,1);
  }finally{f.sync.close();}
});
test('pause during IPC download prevents a late write and stops native listener',async()=>{
  const f=setup();await f.sync.configure(true,'peer');let release;
  const original=f.core.call.bind(f.core);f.core.call=async(a,p)=>a==='clip_read'?new Promise(resolve=>{release=()=>resolve({data:Array.from(Buffer.from('remote'))});}):original(a,p);
  f.core.pending={id:'inflight',data:Buffer.from('remote')};const work=f.sync.receive();
  while(!release)await new Promise(resolve=>setImmediate(resolve));
  await f.sync.pause();release();await work;assert.equal(f.writes,0);assert.equal(f.text,'本机旧内容');assert.equal(f.stops,1);assert.equal(f.sync.state.enabled,false);f.sync.close();
});
test('superseded incoming item is not applied after chunks arrive',async()=>{
  const f=setup();await f.sync.configure(true,'peer');const original=f.core.call.bind(f.core);
  f.core.pending={id:'old',data:Buffer.from('旧')};
  f.core.call=async(a,p)=>{const result=await original(a,p);if(a==='clip_read')f.core.pending={id:'new',data:Buffer.from('新')};return result;};
  try{await f.sync.receive();assert.equal(f.writes,0);}finally{f.sync.close();}
});
test('listener failure pauses sync instead of leaving an enabled indicator',async()=>{
  const f=setup();await f.sync.configure(true,'peer');f.changes.failed();await new Promise(resolve=>setImmediate(resolve));assert.equal(f.sync.state.enabled,false);assert.equal(f.sync.state.error,'clipboard_listener_failed');assert.equal(f.stops,1);f.sync.close();
});

test('a clipboard item superseded by a remote copy is not counted as delivered', async () => {
  const f=setup();
  const normal=f.core.call.bind(f.core);
  let superseded=true;
  f.core.call=(action,fields)=>action==='clip_commit'&&superseded?
    Promise.resolve({delivered:true,accepted_newer:false}):normal(action,fields);
  try{
    await f.sync.configure(true,'other');
    await f.sync.capture('editor');
    assert.equal(f.sync.state.sent,0);
    assert.equal(f.sync.state.ignored,1);
    superseded=false;
    await f.sync.capture('editor');
    assert.equal(f.sync.state.sent,1);
  }finally{f.sync.close();}
});

function invitation(){
  return {version:1,nonce:'e'.repeat(32),name:'Shared computer',expires:1234567,
    addr:{id:'a'.repeat(64),addrs:[{Ip:'192.0.2.1:12345'},{Relay:'https://relay.example.org'},{Ip:'[2001:db8::abcd]:12345'}]}};
}
test('a copied NotchShare invitation stays available to paste locally but never syncs or enters history',async t=>{
  const f=setup(),remembered=[];
  t.after(()=>f.sync.close());
  f.sync.history={async add(row){remembered.push(row);}};
  await f.sync.configure(true,'peer');
  const value=JSON.stringify(invitation(),null,2);
  assert.ok(value.length>256);
  f.text=value;
  await f.sync.capture('editor');
  assert.equal(f.text,value);assert.equal(f.writes,0);
  assert.equal(f.sent.length,0);assert.equal(remembered.length,0);assert.equal(f.sync.state.ignored,1);

  // An older peer may still send it. Consume that entry without replacing
  // the user's clipboard, forwarding it, or saving it in local history.
  f.text='local';
  f.core.pending={id:'received',data:Buffer.from(value)};
  await f.sync.receive();
  assert.equal(f.text,'local');assert.equal(f.writes,0);assert.equal(f.core.pending,null);
  assert.equal(f.sent.length,0);assert.equal(remembered.length,0);assert.equal(f.sync.state.ignored,2);

  // History written by older clients can still be restored locally.
  f.sync.history.read=async()=>({mime:'text/plain',data:Buffer.from(value)});
  assert.equal(await f.sync.restore('old'),true);await f.sync.tail;
  assert.equal(f.text,value);assert.equal(f.sent.length,0);
});
test('ordinary JSON, IDs and short numeric text still sync, only the exact invitation structure is excluded',async t=>{
  const f=setup();
  t.after(()=>f.sync.close());
  await f.sync.configure(true,'peer');
  const sample=invitation();
  const normal=[
    '123456','123456789','not json "nonce" "addr"',JSON.stringify({...sample,version:2}),
    JSON.stringify({...sample,nonce:'order-123'}),
    JSON.stringify({...sample,addr:{id:'accounting',addrs:[]}}),
    JSON.stringify({...sample,addr:{id:sample.addr.id}}),
    JSON.stringify({...sample,expires:'2027-01-01'}),
    JSON.stringify({addr:'Office',nonce:sample.nonce}),
  ];
  for(const value of normal){f.text=value;await f.sync.capture('editor');}
  assert.deepEqual(f.sent.map(data=>data.toString('utf8')),normal);
});
test('history rejects pairing invitations at the storage boundary without reserving an entry',async t=>{
  const history=require('../ui/app/clipboard-history.cjs').createHistory({directory:__dirname,storage:null});
  t.after(()=>history.close());
  const add=(entry,source='local')=>history.add({source,mime:'text/plain',data:Buffer.from(JSON.stringify(entry))});
  const sample=invitation();
  for(const source of ['local','peer-1']){
    assert.equal(await add(sample,source),null);
    assert.equal(await add({...sample,addr:{...sample.addr,addrs:[]}},source),null);
  }
  assert.equal(history.list().length,0);
  assert.ok(await add({...sample,addr:{id:'business-record',addrs:[]}}));
  assert.equal(history.list().length,1);
});
