'use strict';
const assert=require('node:assert/strict'),path=require('node:path');
const {read}=require('../../ui/app/site-invitation.cjs');
const {SiteCenter}=require('../../ui/app/site-center.cjs');
const {exchange}=require('../../ui/app/site-v2-transport.cjs');
const [,,file,port,mode]=process.argv;
const invite=read(file);
assert.equal(invite.endpoint,'https://example.org/notchshare/v2/');
const endpoint='http://127.0.0.1:'+port+'/notchshare/v2/';
const storage={isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=>'gnome_libsecret',
  encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
const statuses=[];
const center=new SiteCenter({directory:path.dirname(file),localDemo:true,storage,exchange:async(...args)=>{
  const r=await exchange(...args);statuses.push(r.status);return r;
}});
(async()=>{
 const {id,canAct}=await center.preview({endpoint,code:invite.code,canAct:true});
 assert.equal(canAct,true);
 center.save({id});
 const row=center.rows.get(id),view=()=>center.view().sources[0];
 await center.read(row);await center.read(row);
 if(mode==='approval-demo')assert.equal(view().name,'example.org · 审批演示');
 else {
   assert.equal(view().notices.length,1);
   assert.equal(view().notices[0].count,2);
 }
 assert.equal(view().tasks.length,2);
 for(const option of ['allow',mode==='approval-demo'?'deny':null]){
   const task=view().tasks.find(v=>v.kind===(option?'approval':'text'));
   const req={sourceId:id,taskId:task.id,revision:task.revision};
   if(option){
     const before=statuses.length;
     await assert.rejects(center.submit({...req,option}),/confirmation_required/);
     assert.equal(statuses.length,before);
     await center.submit({...req,option,confirmed:true});
   }else await center.submit({...req,answer:'sample'});
   assert.equal(view().receipt,undefined);
   await center.read(row);
   assert.deepEqual(view().receipt,{task_id:task.id,revision:task.revision,state:option==='deny'?'rejected':'accepted'});
 }
 assert.equal(view().tasks.length,0);
 assert.equal(statuses.filter(s=>s===202).length,2);
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>center.close());
