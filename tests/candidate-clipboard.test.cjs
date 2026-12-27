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
function setup(){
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
  const sync=new ClipboardSync({core,clipboard,nativeImage:{},ownership:()=>false,watcher:(changed,failed)=>{changes={changed,failed};return {ready:Promise.resolve(),stop(){stops++;}};}});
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
