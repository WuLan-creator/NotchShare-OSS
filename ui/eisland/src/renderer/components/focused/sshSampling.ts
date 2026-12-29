/* eIsland · GPL-3.0-or-later. */
import type {CandidateSDK,Response,SshSample} from '@notchshare/../sdk/candidate';
export type {SshHost,SshSample,SshCheck,SshProfile} from '@notchshare/../sdk/candidate';
export type SshApi=CandidateSDK['sshStatus'];
const codes=new Set(['address','key','secure_store','profile_exists','expired','unavailable','timeout','auth','changed','unreachable','negotiation','refused','dns','unsupported','output','storage','busy','missing','limit','clipboard'].map(s=>'ssh_'+s));
export const sshError=(code:unknown):string=>typeof code==='string'&&codes.has(code)?code:'ssh_unavailable';
export function result<T>(reply:Response<T>):T {if(!reply.ok)throw Error(sshError(reply.error));return reply.result;}
export function errorCode(e:unknown) {return sshError(e instanceof Error?e.message:'');}
export const POLL_MS=15000,STALE_MS=45000;
export interface Reading {sample:SshSample|null;checking:boolean;error:string}
type Watch={id:string;emit:(r:Reading)=>void;state:Reading;due:boolean};

/** Keep only the current selection. An old read can finish, but cannot publish or start an obsolete poll. */
export class SshSampler {
  private current:Watch|null=null;
  private pending=false;
  private timer:ReturnType<typeof setTimeout>|undefined;
  constructor(private readonly api:Pick<SshApi,'read'>){}
  watch(id:string,seed:SshSample|null,emit:Watch['emit']){
    clearTimeout(this.timer);
    const remaining=seed?POLL_MS-Math.max(0,Date.now()-seed.at):0;
    const w:Watch={id,emit,state:{sample:seed,error:'',checking:false},due:remaining<=0};
    this.current=w;emit(w.state);
    if(w.due)void this.read();else this.schedule(w,remaining);
    return ()=>{
      if(this.current===w){clearTimeout(this.timer);this.current=null;}
    };
  }
  refresh(){
    if(!this.current||this.current.state.checking)return;
    clearTimeout(this.timer);this.current.due=true;void this.read();
  }
  private schedule(w:Watch,delay=POLL_MS){
    this.timer=setTimeout(()=>{if(this.current===w){w.due=true;void this.read();}},delay);
  }
  private async read(){
    const w=this.current;
    if(!w||!w.due||this.pending)return;
    this.pending=true;w.due=false;
    w.state={...w.state,checking:true,error:''};w.emit(w.state);
    try{
      const sample=result(await this.api.read(w.id));
      if(this.current===w)w.state={sample,checking:false,error:''};
    }catch(e){
      if(this.current===w)w.state={sample:null,checking:false,error:errorCode(e)};
    }finally{
      this.pending=false;
      if(this.current===w){
        w.emit(w.state);
        if(!w.state.error||['ssh_busy','ssh_timeout','ssh_unreachable'].includes(w.state.error))this.schedule(w);
      }else if(this.current?.due){void this.read();}
    }
  }
}
const samplers=new WeakMap<SshApi,SshSampler>();
export function samplerFor(api:SshApi){
  let sampler=samplers.get(api);
  if(!sampler){sampler=new SshSampler(api);samplers.set(api,sampler);}
  return sampler;
}
