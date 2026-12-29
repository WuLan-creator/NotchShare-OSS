/* eIsland · GPL-3.0-or-later. */
import {useSyncExternalStore} from 'react';
import {validSshHost,validSshPort,validSshUser} from './sshAddressInput';
import {errorCode,result,type SshApi,type SshHost,type SshSample,type SshProfile} from './sshSampling';

type Api=SshApi & {releaseKey?:(keyRef:string)=>Promise<unknown>};
type Fields={host:string;port:string;user:string;method?:'key'|'password';profile?:SshProfile;replaceId?:string};
type Key={keyRef:string;label:string};
type Review={ticket:string;algorithm:string;fingerprint:string;expiresAt:number};
type Action='picker'|'inspect'|'connect';
export interface Draft extends Fields {
  key:Key|null;review:Review|null;pending:Action|null;error:string;ticketExpired:boolean;
}
const blank=():Draft=>({host:'',port:'22',user:'',key:null,review:null,pending:null,error:'',ticketExpired:false});
export const hasEntries=(d:Draft)=>!!(d.host||d.user||d.port!=='22'||d.key||d.replaceId||Object.values(d.profile||{}).some(Boolean));
export const canInspect=(d:Draft)=>(d.method==='password'||!!d.key)&&validSshHost(d.host.trim())&&validSshPort(d.port)&&validSshUser(d.user.trim());
// Main issues single-use tickets for five minutes. A delayed renderer timer is also checked on click.
export const TICKET_MS=300_000;
interface Session {
  draft:Draft;adding:boolean;hosts:SshHost[];selected:string;seed:SshSample|null;
  loaded:boolean;loadError:string;removing:boolean;removeError:string;
}
export class SshSetupSession {
  private state:Session={draft:blank(),adding:false,hosts:[],selected:'',seed:null,loaded:false,loadError:'',removing:false,removeError:''};
  private listeners=new Set<()=>void>();
  private operation:symbol|null=null;
  private outstanding=new Set<Action>();
  private expiry:ReturnType<typeof setTimeout>|undefined;
  private viewJob:Promise<void>|null=null;
  private hostsVersion=0;
  private savedAddDraft:Draft|null=null;
  constructor(private api:Api){}
  snapshot=()=>this.state;
  subscribe=(listener:()=>void)=>{this.listeners.add(listener);return ()=>{this.listeners.delete(listener);};};
  private update(patch:Partial<Session>){
    this.state={...this.state,...patch};
    for(const listener of this.listeners)listener();
  }
  private patch(patch:Partial<Draft>){this.update({draft:{...this.state.draft,...patch}});}
  private release(key:Key|null){
    if(key)try{void this.api.releaseKey?.(key.keyRef).catch(()=>{});}catch{/* Older/closing bridges may be unavailable. */}
  }

  load(){
    if(this.viewJob)return this.viewJob;
    const version=this.hostsVersion;
    if(this.state.loadError)this.update({loadError:''});
    // A view requested before a connect/remove must never undo that completed operation.
    this.viewJob=Promise.resolve().then(()=>this.api.view()).then(reply=>{
      const {hosts}=result(reply);
      if(this.hostsVersion!==version)return;
      const selected=hosts.some(h=>h.id===this.state.selected)?this.state.selected:hosts[0]?.id||'';
      const previous=selected===this.state.selected?this.state.seed:null;
      const cached=hosts.find(h=>h.id===selected)?.sample;
      const seed=cached===undefined||cached?.at===previous?.at?previous:cached;
      this.update({hosts,selected,loaded:true,loadError:'',seed});
    }).catch(e=>{if(this.hostsVersion===version)this.update({loadError:errorCode(e)});})
      .finally(()=>{this.viewJob=null;});
    return this.viewJob;
  }
  add(){
    if(!this.state.removing)this.update({adding:true,removeError:''});
  }
  reconnect(host:SshHost){
    if(this.state.removing||this.state.draft.pending||this.state.adding)return;
    // A separate login edit must never overwrite a partly filled new host.
    // Re-check its fingerprint if the user resumes the add form later.
    clearTimeout(this.expiry);
    this.savedAddDraft={...this.state.draft,review:null,ticketExpired:false};
    this.update({adding:true,selected:host.id,removeError:'',draft:{
      ...blank(),host:host.host,user:host.user,port:String(host.port),method:host.method,
      profile:host.profile,replaceId:host.id,
    }});
  }
  async saveProfile(id:string,profile:SshProfile){
    if(!this.api.update)throw Error('ssh_unavailable');
    if(!result(await this.api.update(id,profile)))throw Error('ssh_storage');
    this.hostsVersion++;
    this.update({hosts:this.state.hosts.map(h=>h.id===id?{...h,profile}:h)});
  }
  private resumeAdd(){
    const draft=this.savedAddDraft??blank();
    this.savedAddDraft=null;
    return draft;
  }
  close(){
    if(this.state.draft.replaceId)this.discard();
    else this.update({adding:false});
  }
  select(id:string){
    const host=this.state.hosts.find(h=>h.id===id);
    if(!this.state.adding&&!this.state.removing&&host&&id!==this.state.selected){
      this.update({selected:id,seed:host.sample??null,removeError:''});
      void this.load();
    }
  }
  async remove(id:string){
    if(this.state.removing||this.state.adding||this.state.draft.pending==='connect'||id!==this.state.selected)return;
    this.update({removing:true,removeError:''});
    try{
      if(!result(await this.api.remove(id)))throw Error('ssh_storage');
      this.hostsVersion++;
      const hosts=this.state.hosts.filter(h=>h.id!==id);
      this.update({hosts,selected:hosts[0]?.id||'',seed:hosts[0]?.sample??null});
    }catch(e){this.update({removeError:errorCode(e)});}
    finally{this.update({removing:false});}
  }
  edit(fields:Partial<Fields>,error=''){
    if(this.state.draft.pending)return;
    clearTimeout(this.expiry);
    this.patch({...fields,review:null,error,ticketExpired:false});
  }
  cancelReview(){if(!this.state.draft.pending){clearTimeout(this.expiry);this.patch({review:null});}}
  discard(){
    // Once trust was confirmed, main may already have saved the host.
    if(this.state.draft.pending==='connect')return;
    this.operation=null;
    clearTimeout(this.expiry);
    const {key}=this.state.draft;
    this.update({draft:this.resumeAdd(),adding:false});
    this.release(key);
  }
  private async run(kind:Action,work:(op:symbol)=>Promise<void>){
    if(this.state.draft.pending)return;
    if(this.outstanding.has(kind)){this.patch({error:'ssh_busy'});return;}
    const op=Symbol();this.operation=op;this.outstanding.add(kind);
    clearTimeout(this.expiry);
    this.patch({pending:kind,review:kind==='connect'?this.state.draft.review:null,error:'',ticketExpired:false});
    try{await work(op);}catch(e){
      if(this.operation===op){const error=errorCode(e);this.patch({review:null,error,ticketExpired:kind==='connect'&&error==='ssh_expired'});}
    }finally{
      this.outstanding.delete(kind);
      if(this.operation===op){this.operation=null;this.patch({pending:null});}
    }
  }
  pick(){
    return this.run('picker',async op=>{
      const selected=result(await this.api.chooseKey());
      if(!selected)return;
      const key={keyRef:selected.keyRef,label:selected.label.split(/[\\/]/).pop()||''};
      const old=this.state.draft.key;
      if(this.operation!==op){if(old?.keyRef!==key.keyRef)this.release(key);return;}
      this.patch({key});
      if(old?.keyRef!==key.keyRef)this.release(old);
    });
  }
  inspect(){
    const d=this.state.draft;
    if(!canInspect(d)||d.review)return;
    const fields={host:d.host.trim(),user:d.user.trim(),port:Number(d.port),
      ...(d.profile?{profile:d.profile}:{}),...(d.replaceId?{replaceId:d.replaceId}:{}),
      ...(d.method==='password'?{method:'password' as const}:{keyRef:d.key!.keyRef})};
    return this.run('inspect',async op=>{
      const info=result(await this.api.inspect(fields));
      if(this.operation!==op)return;
      const review={...info,expiresAt:Date.now()+TICKET_MS};
      this.patch({review});
      this.expiry=setTimeout(()=>this.expire(review),TICKET_MS);
    });
  }
  checkExpiry(){
    const {review,pending}=this.state.draft;
    if(review&&!pending&&Date.now()>=review.expiresAt)this.expire(review);
  }
  private expire(review:Review){
    if(this.state.draft.review===review)this.patch({review:null,error:'ssh_expired',ticketExpired:true});
  }
  connect(review:Review,password?:string,remember=false){
    const d=this.state.draft;
    if(d.pending||d.review!==review)return;
    if(d.method==='password'&&!password){this.patch({error:'ssh_auth'});return;}
    if(Date.now()>=review.expiresAt){this.expire(review);return;}
    const address={host:d.host.trim(),port:Number(d.port),user:d.user.trim()};
    return this.run('connect',async op=>{
      const {id,sample}=result(await this.api.connect(d.method==='password'?{ticket:review.ticket,password:password!,remember}:review.ticket));
      if(this.operation!==op)return;
      const current=this.state.hosts.find(h=>h.id===id);
      const next={...address,id,method:d.method||'key' as const,profile:d.profile??current?.profile,
        temporary:d.method==='password'&&!remember,keyLabel:d.method==='password'?'':d.key?.label,sample,checkedAt:Date.now()};
      const hosts=current?this.state.hosts.map(h=>h.id===id?next:h):[...this.state.hosts,next];
      this.hostsVersion++;
      this.update({draft:this.resumeAdd(),adding:false,hosts,selected:id,seed:sample,loaded:true,loadError:'',removeError:''});
      this.release(d.key);
    });
  }
}

const sessions=new WeakMap<SshApi,SshSetupSession>();
export function sshSessionFor(api:SshApi){
  let session=sessions.get(api);
  if(!session){session=new SshSetupSession(api);sessions.set(api,session);}
  return session;
}
export function useSshSession(session:SshSetupSession){
  return useSyncExternalStore(session.subscribe,session.snapshot);
}
