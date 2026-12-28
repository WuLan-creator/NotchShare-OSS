'use strict';
const fs=require('fs'),path=require('path');
const {atomic}=require('../updater/common.cjs');
const {draft,arranged,serialize}=require('./desktop-arrangement.cjs');
const {valid}=require('./screen-layout.mjs');
class Sharing {
  constructor({core,kvm,clip,file,permissions,platform=process.platform}){
    Object.assign(this,{core,kvm,clip,file,permissions,platform});this.settings={keyboard:true,clipboard:false,side:platform==='linux'?'left':'right',clock:0,origin:'',peer:''};
    try{const s=JSON.parse(fs.readFileSync(file,'utf8'));for(const k of ['keyboard','clipboard'])if(typeof s[k]==='boolean')this.settings[k]=s[k];if(['left','right'].includes(s.side))this.settings.side=s.side;if(Number.isSafeInteger(s.clock)&&s.clock>=0)this.settings.clock=s.clock;if(typeof s.origin==='string'&&s.origin.length<=64)this.settings.origin=s.origin;if(typeof s.peer==='string')this.settings.peer=s.peer;
      // Legacy profiles with a saved target predate the opt-in switch. Keep
      // their previous default, but never grant a new pairing access on its own.
      if(this.settings.peer&&typeof s.clipboard==='undefined')this.settings.clipboard=true;
      if(Array.isArray(s.participants))this.settings.participants=[...new Set(s.participants.filter(id=>typeof id==='string'))].slice(0,8);
      if(s.board&&valid(s.board.screens)&&Number.isSafeInteger(s.board.clock)&&s.board.clock>=1&&s.board.screens.some(t=>t.id===s.board.origin))this.settings.board=s.board;
    }catch{}
    this.state={...this.settings,reason:''};this.closed=false;this.lastAttempt=0;
  }
  save(){fs.mkdirSync(path.dirname(this.file),{recursive:true});atomic(this.file,this.settings);this.state={...this.state,...this.settings};}
  async set(feature,enabled,peer){
    if(!['keyboard','clipboard'].includes(feature)||typeof enabled!=='boolean')throw new Error('invalid_request');
    if(peer&&this.settings.peer&&peer!==this.settings.peer)throw Error('peer_missing');
    if(this.closed)throw Error('update_busy');
    this.settings[feature]=enabled;if(peer)this.settings.peer=peer;this.save();
    if(!enabled)await (feature==='keyboard'?this.kvm:this.clip).pause();this.lastAttempt=0;return this.state;
  }
  async select(peer){
    if(typeof peer!=='string'||this.closed||this.busy||this.remoteSuspended||this.kvm.state.active||this.clip.sending||this.clip.applying)throw Error('update_busy');
    this.busy=true;
    try{
      const status=await this.core.call('status');
      if(!status.peers.some(p=>p.id===peer))throw Error('peer_missing');
      if(this.settings.peer===peer)return this.state;
      if(this.kvm.state.active||this.remoteSuspended)throw Error('update_busy');
      const prior=status.peers.find(p=>p.id===this.settings.peer);
      const distinct=this.settings.participants!==undefined||this.settings.board||prior;
      if(distinct&&this.settings.participants===undefined)this.settings.participants=
        this.platform!=='darwin'&&prior&&prior.system?.platform!=='darwin'?[prior.id]:[];
      if(!distinct)await this.kvm.pause();
      await this.clip.pause();
      // Changing targets can only preserve an existing, explicit clipboard grant.
      const clipboard=!!(this.settings.clipboard&&this.clip.group?.includes(this.settings.peer)&&this.clip.group.includes(peer));
      this.settings={...this.settings,peer,clipboard,...(!distinct?{keyboard:false,clock:0,origin:''}:{})};
      this.save();this.lastAttempt=0;return this.state;
    }finally{this.busy=false;}
  }
  async layout(side){
    if(!['left','right'].includes(side))throw new Error('invalid_request');
    const status=await this.core.call('status');this.settings={...this.settings,side,clock:Math.max(Date.now(),this.settings.clock+1),origin:status.id};this.save();
    if(this.kvm.state.enabled){await this.kvm.layout(side,this.settings);await this.kvm.syncLayout();}else this.kvm.state={...this.kvm.state,side};
    return this.state;
  }
  async arrange(fields){
    if(this.closed||this.busy||this.kvm.state.active||this.kvm.starting)throw Error('update_busy');
    this.busy=true;
    try{
      const status=await this.core.call('status');
      const next=arranged(status,this.settings,this.platform,fields);
      if(this.kvm.state.active||this.kvm.starting)throw Error('update_busy');
      if(this.kvm.state.enabled&&(this.settings.participants||[this.settings.peer]).some(id=>!next.participants.includes(id))){
        await this.kvm.pause();
      }
      this.settings=next;this.save();
      this.state={...this.state,participants:next.participants,screens:next.board.screens};
      this.lastAttempt=0;return this.state;
    }finally{this.busy=false;}
  }
  async mesh(status,plan){
    const {participants,screens,board}=plan;
    const {keyboard}=this.settings;
    let reason='';
    const eligible=status.peers.filter(p=>participants.includes(p.id)&&p.online&&p.path==='direct'&&
      (p.input||p.system?.platform!=='darwin'&&this.platform!=='darwin'));
    if(this.locked)reason='kvm_locked';
    else if(this.remoteSuspended)reason='remote_kvm_paused';
    else if(this.platform==='darwin'&&!this.permissions?.keyboard)reason='kvm_mac_input';
    else if(this.platform==='darwin'&&!this.kvm.state.enabled&&this.kvm.state.error==='kvm_mac_input'&&this.lastAttempt){
      if(this.checkedFailure!==this.lastAttempt){
        this.checkedFailure=this.lastAttempt;
        await this.permissions.refresh();
      }
      if(!this.permissions.keyboard)reason='kvm_mac_input';
    }
    if(!reason&&!participants.length)reason='kvm_choose';
    if(!reason&&!eligible.length)reason='kvm_lan_required';
    if(!keyboard||reason){
      if(this.kvm.state.enabled)await this.kvm.pause();
      this.state={...this.state,available:[],reason:keyboard?reason:''};return;
    }
    const peers=eligible.map(p=>p.id).sort();
    const available=eligible.filter(p=>p.input?p.input.enabled:
      p.id===this.settings.peer&&this.platform!=='darwin'&&p.system?.platform!=='darwin').map(p=>p.id).sort();
    const routes={local:status.id,screens,peers,available,board:serialize(board)};
    if(!this.kvm.state.enabled){
      if(Date.now()-this.lastAttempt<3000)return;
      this.lastAttempt=Date.now();
      // Probe once on enable, not per motion or periodic screen refresh. Rust
      // independently verifies a private direct path before every input stream.
      let allowed=false;
      for(const peer of peers){
        try{await this.core.call('kvm_lan',{peer});allowed=true;break;}
        catch(e){if(peer===peers.at(-1))throw e;}
      }
      if(!allowed||this.closed||this.locked||this.remoteSuspended||!this.settings.keyboard)return;
      await this.kvm.configure(true,peers[0],'duplex',this.settings.side,routes);
    }else{
      const active=this.kvm.state.active||this.kvm.starting;
      if(!active||!peers.includes(this.kvm.state.target))await this.kvm.setRoutes(routes);
    }
    if(this.closed||this.locked||this.remoteSuspended||!this.settings.keyboard){await this.kvm.pause();return;}
    this.state={...this.state,available,reason:available.length?'':'kvm_peer_pending'};
  }
  forget(id){
    this.clip.forgetPeer?.(id);
    const old=this.settings;
    const lost=old.peer===id;
    const participants=old.participants?.filter(p=>p!==id);
    this.settings={...old,participants,board:undefined,
      ...(lost?{clipboard:false,keyboard:participants?.length?old.keyboard:false}:{}),
    };
    this.save();this.lastAttempt=0;
  }
  async update(status){
    if(this.busy||this.closed)return;this.busy=true;
    try{
      const peers=status.peers||[];let peer=peers.find(p=>p.id===this.settings.peer);if(!peer&&!this.settings.peer&&peers.length===1){peer=peers[0];this.settings.peer=peer.id;this.save();}
      const plan=status.id?draft(status,this.settings,this.platform):null;
      if(plan){
        if(plan.board!==this.settings.board){
          // A peer can describe positions, never enable another keyboard.
          this.settings={...this.settings,board:plan.board,participants:plan.participants};this.save();
        }
        this.state={...this.state,screens:plan.screens,participants:plan.participants,permissions:this.permissions?.state};
      }
      if(this.clip.group && Array.isArray(status.peers)){
        const gone=this.clip.group.find(id=>!peers.some(p=>p.id===id));
        if(gone){
          if(this.clip.state.enabled)await this.clip.pause();
          this.clip.forgetPeer(gone);
        }
      }
      if(!peer&&this.clip.state.enabled)await this.clip.pause();
      if(peer&&this.settings.clipboard){
        const next=this.clip.route?.(peer.id,peers)||peer.id;
        try{
          if(!this.clip.state.enabled)await this.clip.configure(true,next);
          else if(this.clip.state.peer!==next){
            if(this.clip.preferred&&this.clip.group?.includes(peer.id))await this.clip.switchPeer(next);
            else await this.clip.configure(true,next);
          }
          if(this.closed||!this.settings.clipboard)await this.clip.pause();
        }catch(e){this.clip.state={...this.clip.state,error:e.message};}
      }
      if(plan&&(this.settings.participants!==undefined||plan.board||this.platform==='darwin'||peer?.system?.platform==='darwin')){
        await this.mesh(status,plan);return;
      }
      if(!peer){if(this.kvm.state.enabled)await this.kvm.pause();this.state={...this.state,reason:peers.length?'peer_missing':'',available:[]};return;}
      if(this.platform==='darwin'||peer.system?.platform==='darwin'){
        if(this.kvm.state.enabled)await this.kvm.pause();
        this.state={...this.state,reason:this.settings.keyboard?'kvm_platform':''};return;
      }
      const local=peer.online&&peer.path==='direct';
      if(this.locked||this.remoteSuspended||!this.settings.keyboard||!local){if(this.kvm.state.enabled)await this.kvm.pause();this.state={...this.state,available:[],reason:this.locked?'kvm_locked':this.remoteSuspended?'remote_kvm_paused':this.settings.keyboard?'kvm_lan_required':''};return;}
      if(!this.kvm.state.enabled||this.kvm.state.peer!==peer.id){
        if(Date.now()-this.lastAttempt<3000)return;this.lastAttempt=Date.now();
        await this.core.call('kvm_lan',{peer:peer.id});await this.kvm.configure(true,peer.id,'duplex',this.settings.side);await this.kvm.layout(this.settings.side,this.settings);
        if(this.closed||this.locked||this.remoteSuspended||!this.settings.keyboard){await this.kvm.pause();return;}
      }
      let layout;
      try{layout=await this.kvm.syncLayout();}
      catch(e){
        // A missed layout reply says nothing about the bound input stream.
        // Keep the diagnostic and retry next poll. Frame ACKs and the native
        // watchdog still release input independently if that stream stalls.
        if(e.message!=='kvm_timeout')throw e;
        this.state={...this.state,reason:e.message};return;
      }
      if(layout.side!==this.settings.side||layout.clock!==this.settings.clock||layout.origin!==this.settings.origin){this.settings={...this.settings,side:layout.side,clock:layout.clock,origin:layout.origin};this.save();}
      this.state={...this.state,available:[peer.id],reason:''};
    }catch(e){
      if(e.message==='kvm_mac_input'&&this.permissions)await this.permissions.refresh();
      this.state={...this.state,reason:/^[a-z_]+$/.test(e.message)?e.message:'kvm_connection_failed'};if(['kvm_lan_required','kvm_network_quality'].includes(e.message)&&this.kvm.state.enabled)await this.kvm.pause();else if(this.kvm.state.active)await this.kvm.local().catch(()=>{});}
    finally{this.busy=false;}
  }
  close(){this.closed=true;}
}
module.exports={Sharing};
