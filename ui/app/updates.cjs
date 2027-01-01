'use strict';
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');
const {verify,verifyFile,atomic}=require('../updater/common.cjs');
const release=require('./product-version.cjs');
const updateError=error=>/^update_[a-z_]+$/.test(error.message)?error.message:'update_download_failed';
class Updates{
  constructor(root,core,{github,onStaged=()=>{}}={}){this.root=root;this.core=core;this.github=github;this.onStaged=onStaged;this.autoBlocked=0;this.busy=false;this.staged=null;this.state={state:root?'current':'development',version:Number(process.env.NOTCH_RELEASE_VERSION||1),product:release.display(release.build),error:'',public_channel:github?.publicChannel===true,github_configured:github?.configured===true,github_error:''};
    if(root){try{const previous=JSON.parse(fs.readFileSync(path.join(root,'last-update.json'),'utf8'));if(['rolled_back','rollback_pending'].includes(previous.state)){this.autoBlocked=previous.failedVersion||Number.MAX_SAFE_INTEGER;this.state={...this.state,state:'rolled_back',error:previous.error};}}catch{}}}
  start(){
    if(!this.root||this.timer)return;
    this.initial=setTimeout(()=>void this.check(),3000);
    this.timer=setInterval(()=>void this.check(),this.github?.publicChannel?10800000:process.platform==='win32'?300000:600000);
  }
  stop(){
    this.closed=true;
    clearTimeout(this.initial);clearTimeout(this.peersTimer);
    clearInterval(this.timer);
  }
  setGitHubToken(token){
    if(!this.root||!this.github)throw Error('update_github_key_store');
    if(this.busy)throw Error('update_busy');
    this.github.saveToken(token);
    this.state={...this.state,github_configured:this.github.configured,github_error:'',error:''};
    if(this.github.configured)void this.check();
    return this.state;
  }
  stage(candidate){
    this.staged=candidate;this.stagedAt=Date.now();
    this.state={...this.state,state:'staged',checked_at:Date.now(),available_version:candidate.version,available_product:release.display(candidate.version,candidate.product),source:candidate.source,auto_blocked:candidate.version<=this.autoBlocked};
    if(!this.closed){
      try{this.onStaged(candidate.version,candidate.product);}catch{/* Settings keeps the restart action even if the OS notification fails. */}
    }
    return this.state;
  }
  observePeers(peers){
    if(!this.root||this.closed||this.github?.publicChannel)return;
    const mac=process.platform==='darwin';
    const available=peers.some(p=>p.online&&(mac||p.system?.platform==='darwin'));
    if(available&&!this.peerOnline&&Date.now()-(this.lastPeerCheck||0)>60000){
      clearTimeout(this.peersTimer);
      this.peersTimer=setTimeout(()=>{
        this.lastPeerCheck=Date.now();
        if(mac){void this.check();}else{void this.mirror();}
      },mac?30000:750);
      this.peersTimer.unref?.();
    }
    this.peerOnline=available;
  }
  async mirror(){
    if(this.github?.publicChannel||!this.peerOnline||!this.root||this.closed||this.mirroring||process.platform==='darwin'||
       !this.github?.configured||!this.github.mirrorMac||Date.now()-(this.lastMirror||0)<60000)return;
    this.mirroring=true;this.lastMirror=Date.now();
    try{
      const version=await this.github.mirrorMac(fs.readFileSync(path.join(this.root,'release-public.pem')));
      this.state={...this.state,mirror_version:version,mirror_error:''};
    }catch(e){
      this.state={...this.state,mirror_error:/^update_[a-z_]+$/.test(e.message)?e.message:'update_download_failed'};
    }finally{this.mirroring=false;}
  }
  async check(){
    if(!this.root||this.closed||this.busy)return this.state;
    void this.mirror();
    if(this.staged&&!this.state.auto_blocked)return this.state;
    const retained=this.staged?this.state:null;
    const publicChannel=this.github?.publicChannel===true;
    this.busy=true;this.state={...this.state,state:'checking',error:'',github_error:''};
    try{
      const publicKey=fs.readFileSync(path.join(this.root,'release-public.pem'));
      const target={platform:process.platform,arch:process.arch,current:this.staged?.version||this.state.version,runtime:'45.2.1'};
      if(this.github){
        try{
          const release=await this.github.check(publicKey,target,()=>{this.state={...this.state,state:'downloading'};},null,!!retained);
          if(release)return this.stage(release);
        }catch(error){this.state={...this.state,github_error:updateError(error)};}
        this.state={...this.state,state:'checking'};
      }
      // The official release index is authoritative for a public install. A
      // paired machine can run another distribution with a different signer.
      // Consult it only if the index or asset could not be reached, never in
      // place of a rejected signature, hash, redirect or manifest.
      const fallback=!publicChannel||this.state.github_error==='update_download_failed';
      const peers=fallback?(await this.core.call('status')).peers:[];
      let peerError='';
      let rejectedSignature=false;
      for(const peer of peers){
        if(!peer.online)continue;
        try{
          const offer=await this.core.call('update_manifest',{peer:peer.id});
          if(!offer.available)continue;
          const checked=verify(offer.envelope,publicKey,target);
          if(publicChannel&&checked.manifest.channel!=='desktop')continue;
          this.state={...this.state,state:'downloading'};
          const result=await this.core.call('update_download',{peer:peer.id,hash:checked.asset.sha256,size:checked.asset.size});
          verifyFile(result.path,checked.asset);
          if(publicChannel)this.state={...this.state,github_error:''};
          return this.stage({envelope:offer.envelope,archive:result.path,version:checked.manifest.version,product:checked.manifest.product_version,source:'peer'});
        }catch(error){
          if(error.message==='update_bad_signature')rejectedSignature=true;
          if(!['update_old_version','update_wrong_target'].includes(error.message))peerError=updateError(error);
          this.state={...this.state,state:'checking'};
        }
      }
      // The UI has a single error slot. Distinguish an untrusted *peer*
      // from a release that failed signature verification on GitHub.
      const error=!publicChannel?peerError:
        rejectedSignature?'update_github_peer_signature':this.state.github_error;
      this.state={...this.state,state:(this.state.github_error||error)?'failed':'current',checked_at:Date.now(),error};
    }catch(error){this.state={...this.state,state:'failed',error:(publicChannel&&this.state.github_error)||updateError(error)};}
    finally{
      if(retained&&this.staged?.version===retained.available_version){
        // Keep the manual retry, not a stale error from a previous check.
        const installError=retained.error==='update_prepare_failed'?retained.error:'';
        this.state={...this.state,state:'staged',error:this.state.error||installError};
      }
      this.busy=false;
    }
    return this.state;
  }
  async ensureIdle(){
    if(this.busy||this.mirroring)throw new Error('update_busy');
    if(!this.root||!this.staged)throw new Error('update_not_staged');
    const status=await this.core.call('status');
    if(status.pairs.length||status.transfers.some(t=>!['completed','failed','cancelled','declined','expired','paused'].includes(t.state)))throw new Error('update_busy');
  }
  async apply(check=()=>true){
    await this.ensureIdle();
    const executable=path.join(this.root,'runtime',process.platform==='win32'?'electron.exe':'electron');
    const child=spawn(executable,[path.join(__dirname,'../updater/supervisor.cjs')],{env:{...process.env,ELECTRON_RUN_AS_NODE:'1'},detached:true,windowsHide:true,stdio:['pipe','pipe','ignore']});
    child.stdin.on('error',()=>{});
    child.stdin.end(JSON.stringify({root:this.root,envelope:this.staged.envelope,archive:this.staged.archive,parent_pid:process.pid}));
    await new Promise((resolve,reject)=>{let settled=false;const timer=setTimeout(()=>done(false),15000);
      function done(ok){if(settled)return;settled=true;clearTimeout(timer);ok?resolve():reject(new Error('update_prepare_failed'));}
      let text='';child.once('error',()=>done(false));child.once('exit',()=>done(false));child.stdout.on('data',data=>{text+=data.toString();if(text.length>32)done(false);else if(text.includes('\n'))done(text.trim()==='ready');});
    });child.unref();
    // The supervisor cannot switch versions until this process actually exits.
    await this.ensureIdle();
    if(!check())throw new Error('update_busy');
    this.state={...this.state,state:'restarting'};return true;
  }
}
function updateNotification(locale,version,automatic=false,product){
  const label=release.display(version,product);
  if(locale==='zh-TW')return {title:'NotchShare · 軟體更新',body:label+(automatic?' 已通過驗證。關閉主視窗或最小化 1 分鐘後，閒置時會自動安裝。':' 已通過驗證。請在「更新與關於」中重新啟動安裝。')};
  if(locale==='ja-JP')return {title:'NotchShare · ソフトウェア更新',body:label+(automatic?' を検証しました。閉じるか最小化して 1 分後、未使用時に自動で更新します。':' を検証しました。「更新と情報」で再起動し、インストールしてください。')};
  return /^zh(?:-|$)/i.test(locale)
    ? {title:'NotchShare · 软件更新',body:automatic
      ? `${label} 已通过校验。关闭主窗口或最小化 1 分钟后，空闲时会自动安装。`
      : `${label} 已通过校验。可在「更新与关于」中重启安装。`}
    : {title:'NotchShare · Software update',body:automatic
      ? `${label} is verified and will install automatically when idle with the window closed or minimized for a minute.`
      : `${label} is verified. Restart to install from Updates & About.`};
}
async function health(root,core,win){
  const file=process.env.NOTCH_UPDATE_HEALTH_FILE,nonce=process.env.NOTCH_UPDATE_HEALTH_TOKEN;
  if(!root||!file||!nonce)return;
  if(!/^[a-f0-9]{48}$/.test(nonce)||path.dirname(path.resolve(file))!==path.join(path.resolve(root),'.health')||path.basename(file)!==nonce+'.json')throw new Error('update_invalid_health_path');
  const end=Date.now()+25000;
  while(Date.now()<end){const status=await core.call('status');
    const renderer=await win.webContents.executeJavaScript('Boolean((document.querySelector("main[data-page]")||(!document.querySelector("main.wait")&&(document.querySelector("main")||document.querySelector(".island-shell"))))&&window.notchCandidate)&&typeof require==="undefined"&&typeof process==="undefined"');
    if(renderer&&Array.isArray(status.peers)&&Array.isArray(status.transfers)&&!status.error){atomic(file,{nonce,version:Number(process.env.NOTCH_RELEASE_VERSION),core:true,renderer:true});return;}
    await new Promise(resolve=>setTimeout(resolve,500));
  }throw new Error('update_health_failed');
}
module.exports={Updates,health,updateNotification};
