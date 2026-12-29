'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {SshClipboard}=require('../ui/app/ssh-clipboard.cjs');
const {ClipboardPort}=require('../ui/app/clipboard-port.cjs');
const {sensitive}=require('../ui/app/clipboard-sync.cjs');

class Item{
  constructor(data){this.data=data;this.types=Object.keys(data);}
  async getType(type){return this.data[type];}
}
function setup(platform){
 let items=[],cleared=0;
 const clipboard={write:async data=>{items=data;},read:async()=>items,clear:async()=>{items=[];cleared++;}};
 const port=new ClipboardPort({clipboard,ClipboardItem:Item});
 const sync={locked:false,suppressed:new Map(),key:(mime,bytes)=>mime+bytes.length};
 const owner=new SshClipboard({platform,clipboard,ClipboardItem:Item,getSync:()=>sync});
 return {owner,clipboard,sync,port,clears:()=>cleared};
}
for(const [platform,hint] of [['win32','CanUploadToCloudClipboard'],['linux','x-kde-passwordManagerHint'],['darwin','org.nspasteboard.ConcealedType']]){
 test('private SSH copy is local only and is cleared only while owned on '+platform,async()=>{
  const {owner,clipboard,port,sync,clears}=setup(platform);
  await owner.copy('unchanged',()=>true);
  const formats=await port.availableFormats();
  assert(formats.includes(hint));
  assert.equal(await sensitive(port,formats),true);
  assert(await sensitive(port,['application/x-notchshare-private']));
  assert.equal(await port.readText(),'unchanged');
  assert.equal(sync.suppressed.size,1);
  if(platform==='win32')assert.equal((await port.readBuffer(hint)).readUInt32LE(0),0);
  await clipboard.write([new Item({'text/plain':new Blob(['unchanged'])})]);
  await owner.clear();
  assert.equal(clears(),0);
  await owner.copy('second',()=>true);
  await owner.clear();
  assert.equal(clears(),1);
  assert.deepEqual(await clipboard.read(),[]);
 });
}
test('locked or inactive windows cannot copy and late completion is cleared',async()=>{
 const {owner,clipboard,sync,clears}=setup('win32');
 sync.locked=true;
 await assert.rejects(owner.copy('not copied',()=>true),/ssh_expired/);
 sync.locked=false;
 await assert.rejects(owner.copy('not copied',()=>false),/ssh_expired/);
 assert.deepEqual(await clipboard.read(),[]);
 let checks=0;
 await owner.copy('during lock',()=>++checks===1);
 assert.equal(clears(),1);
 assert.deepEqual(await clipboard.read(),[]);
 clipboard.write=async()=>{throw Error('internal');};
 await assert.rejects(owner.copy('test',()=>true),/ssh_clipboard/);
});
test('copy permission defaults to cancel and contains no credential',async()=>{
 const {owner}=setup('win32');
 let opts;
 assert.equal(await owner.confirm({}, {showMessageBox:async(_,o)=>{opts=o;return {response:0}}},'zh-CN','viewer@example'),false);
 assert.equal(opts.defaultId,0);assert.equal(opts.cancelId,0);
 assert.match(opts.detail,/viewer@example/);
});
