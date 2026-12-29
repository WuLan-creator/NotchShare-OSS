'use strict';
// This path never returns a password or a key path to the renderer. Keep sensitive
// clipboard entries out of local history and device sync, including simple passwords.
const {randomUUID}=require('node:crypto');
const raw=name=>'electron application/osclipboard;format="'+name+'"';
const marker=raw('application/x-notchshare-private');
const consent={
 'zh-CN':['复制登录密码','密码将在系统剪贴板保留 30 秒，其他应用可能读取或记录它。仅在可信设备上继续。','复制密码','取消'],
 'zh-TW':['複製登入密碼','密碼會保留在系統剪貼簿 30 秒，其他應用程式可能讀取或記錄。請只在可信任的裝置繼續。','複製密碼','取消'],
 'ja-JP':['ログインパスワードをコピー','システムのクリップボードに最大 30 秒残ります。他のアプリが読み取ったり記録したりする場合があります。信頼できる端末でのみ続行してください。','コピー','キャンセル'],
 'en-US':['Copy login password','The password stays on the system clipboard for up to 30 seconds. Other apps may read or record it. Continue only on a trusted device.','Copy password','Cancel']
};
class SshClipboard{
 constructor({clipboard,ClipboardItem,platform=process.platform,getSync}){
  Object.assign(this,{clipboard,ClipboardItem,platform,getSync});
  this.current=null;
 }
 async confirm(owner,dialog,locale,account){
  const [message,detail,yes,no]=consent[locale]||consent['en-US'];
  const {response}=await dialog.showMessageBox(owner,{type:'question',title:'NotchShare',message,
   detail:account+'\n\n'+detail,buttons:[no,yes],defaultId:0,cancelId:0,noLink:true});
  return response===1;
 }
 async copy(text,active){
  const sync=this.getSync();
  if(!sync||sync.locked||!active())throw Error('ssh_expired');
  const id=randomUUID(),values={'text/plain':new Blob([text],{type:'text/plain'}),[marker]:new Blob([id])};
  if(this.platform==='win32'){
   values[raw('CanIncludeInClipboardHistory')]=new Blob([new Uint8Array(4)]);
   values[raw('CanUploadToCloudClipboard')]=new Blob([new Uint8Array(4)]);
   values[raw('ExcludeClipboardContentFromMonitorProcessing')]=new Blob(['1']);
  }else if(this.platform==='darwin')values[raw('org.nspasteboard.ConcealedType')]=new Blob(['1']);
  else values[raw('x-kde-passwordManagerHint')]=new Blob(['secret']);
  sync.suppressed.set(sync.key('text/plain',Buffer.from(text)),Date.now()+35000);
  try{await this.clipboard.write([new this.ClipboardItem(values)]);}
  catch{throw Error('ssh_clipboard');}
  clearTimeout(this.current?.timer);
  this.current={id,timer:setTimeout(()=>void this.clear(),30000)};
  this.current.timer.unref?.();
  if(!active())await this.clear();
 }
 async clear(){
  const current=this.current;
  if(!current)return;
  clearTimeout(current.timer);
  try{
   // Never clear the user's next copy, even if it contains identical text.
   const item=(await this.clipboard.read()).find(i=>i.types.includes(marker));
   if(item&&(await (await item.getType(marker)).text())===current.id&&this.current===current)
    await this.clipboard.clear();
  }catch{/* Clipboard ownership may already have changed. */}
  finally{if(this.current===current)this.current=null;}
 }
}
module.exports={SshClipboard};
