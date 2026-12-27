'use strict';
// Local-only SSH health profiles. The private file is opened solely by OpenSSH.
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),net=require('node:net');
const {randomUUID,createHash}=require('node:crypto'),{spawn}=require('node:child_process');
const {script,parseSample}=require('./ssh-sample.cjs');
const {probeHostKey}=require('./ssh-discovery.cjs');
const credentials=require('./ssh-password.cjs');
const SNAPSHOT_MAX_AGE=45000;
function fail(code){throw Error('ssh_'+code)}
const uuid=s=>typeof s==='string'&&/^[a-f0-9-]{36}$/.test(s);
function address(x){
 if(!x||typeof x.host!=='string'||typeof x.user!=='string')fail('address');
 let host=x.host.trim().toLowerCase(),user=x.user.trim(),port=x.port;
 if(host.startsWith('[')&&host.endsWith(']'))host=host.slice(1,-1);
 if(!net.isIP(host)&&(!host||host.length>253||!host.split('.').every(x=>/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(x))))fail('address');
 if(host.includes('%')||!/^\w[\w.-]{0,63}$/.test(user)||!Number.isInteger(port)||port<1||port>65535)fail('address');
 return {host,port,user};
}
function parseHostKey(raw){
 const order=['ssh-ed25519','ecdsa-sha2-nistp256','ssh-rsa'];
 for(const algorithm of order)for(const l of raw.split(/\r?\n/)){
  const a=l.trim().split(/\s+/);if(a.length!==3||a[1]!==algorithm||!/^[a-zA-Z0-9+/]+={0,2}$/.test(a[2])||a[2].length>4096)continue;
  const blob=Buffer.from(a[2],'base64');
  if(blob.length<24||blob.toString('base64')!==a[2]||blob.readUInt32BE(0)!==algorithm.length||blob.subarray(4,4+algorithm.length).toString()!==algorithm)continue;
  return {key:algorithm+' '+a[2],algorithm,fingerprint:'SHA256:'+createHash('sha256').update(blob).digest('base64').replace(/=+$/,'')};
 }
 fail('unreachable');
}
function keyPath(file){
 if(typeof file!=='string'||!path.isAbsolute(file)||/[\r\n%]/.test(file)||file.endsWith('.pub'))fail('key');
 try{const f=fs.statSync(file);if(!f.isFile()||f.size<1||f.size>1024*1024)fail('key');return fs.realpathSync(file)}
 catch{fail('key')}
}
const win=process.platform==='win32';
function sshCommandError(tool,stderr,code){
 if(tool==='ssh-keyscan'&&/unsupported kex method|no matching (?:key exchange|host key) (?:method|type)|couldn.t agree a key exchange/i.test(stderr))return 'negotiation';
 if(/connection refused|actively refused/i.test(stderr))return 'refused';
 if(/could not resolve|name or service not known|temporary failure in name resolution|no such host is known|getaddrinfo.*(?:unknown|failed|not known)/i.test(stderr))return 'dns';
 if(/host key verification|host identification has changed/i.test(stderr))return 'changed';
 if(/no matching host key|no matching key exchange/i.test(stderr))return 'negotiation';
 if(/permission denied|load key|signing failed|no such identity|bad permissions/i.test(stderr))return 'auth';
 if(/timed out|timeout/i.test(stderr))return 'timeout';
 return code===42?'unsupported':'unreachable';
}
function run(tool,args,stdin='',cwd,signal){
 const executable=win?path.join(process.env.SystemRoot||'C:\\Windows','System32','OpenSSH',tool+'.exe'):'/usr/bin/'+tool;
 return new Promise((resolve,reject)=>{
  if(signal?.aborted){reject(Error('ssh_missing'));return}
  let child=spawn(executable,args,{cwd,windowsHide:true,shell:false,stdio:['pipe','pipe','pipe'],env:{...process.env,LC_ALL:'C',SSH_ASKPASS_REQUIRE:'never'}});
  let bytes=0,out=[],err=[],reason='';
  const kill=()=>{reason||='timeout';child.kill()};const timer=setTimeout(kill,15000);
  signal?.addEventListener('abort',kill,{once:true});
  const clear=()=>{clearTimeout(timer);signal?.removeEventListener('abort',kill)};
  for(const [stream,chunks] of [[child.stdout,out],[child.stderr,err]])stream.on('data',b=>{
   bytes+=b.length;if(bytes>196608){reason='output';kill()}else chunks.push(b);
  });
  child.stdin.on('error',()=>{});child.stdin.end(stdin);
  child.once('error',e=>{clear();reject(Error(e.code==='ENOENT'?'ssh_unavailable':'ssh_unreachable'))});
  child.once('close',code=>{clear();const stderr=Buffer.concat(err).toString('utf8');
   if(reason||code!==0||(tool==='ssh-keyscan'&&!Buffer.concat(out).toString('utf8').trim())){
    const why=reason||sshCommandError(tool,stderr,code);
    reject(Error('ssh_'+why));return;
   }resolve(Buffer.concat(out).toString('utf8'));
  });
 });
}
class SshStatus{
 constructor({directory,choose,exec=run,probe=probeHostKey,now=Date.now,storage,withPassword=credentials.passwordSample}){
  this.storage=storage;this.withPassword=withPassword;
  this.sessions=new Map();this.indicatorPolls=new Map();this.blocked=new Map();
  this.file=path.join(directory,'ssh-status-v1.json');this.choose=choose;this.exec=exec;this.probe=probe;this.now=now;
  this.keys=new Map();this.tickets=new Map();this.active=new Map();this.cache=new Map();this.closed=false;
  this.reads=new Map();
  this.overviewPoll=null;
  this.selectedPoll=null;
 }
 persistent(){try{
  if(!fs.existsSync(this.file))return [];
  if(fs.statSync(this.file).size>131072)fail('storage');
  const o=JSON.parse(fs.readFileSync(this.file,'utf8'));
  if(o.version!==1||!Array.isArray(o.hosts)||o.hosts.length>8)fail('storage');
  for(const r of o.hosts){address(r);if(!uuid(r.id)||!(r.method==='password'?typeof r.encrypted==='string'&&/^[A-Za-z0-9+/]{1,16382}={0,2}$/.test(r.encrypted):typeof r.identity==='string'&&path.isAbsolute(r.identity))||typeof r.key!=='string'||r.key.includes('\n')||parseHostKey('pin '+r.key).key!==r.key)fail('storage')}
  return o.hosts;
 }catch{fail('storage')}}
 rows(){
  const rows=this.persistent().filter(x=>!this.sessions.has(x.id));
  for(const {row} of this.sessions.values())rows.push(row);
  return rows;
 }
 save(rows){
  // Never serialize passwords or temporary connections.
  rows=rows.filter(r=>!r.temporary);
  const temp=this.file+'.'+randomUUID()+'.tmp';try{
   fs.writeFileSync(temp,JSON.stringify({version:1,hosts:rows}),{flag:'wx',mode:0o600});fs.renameSync(temp,this.file);
  }catch{fail('storage')}finally{fs.rmSync(temp,{force:true})}
 }
 view(){
  const now=this.now();
  return {hosts:this.rows().map(({id,host,port,user})=>{
   const cached=this.cache.get(id);
   const sample=cached&&now>=cached.at&&now-cached.at<SNAPSHOT_MAX_AGE?cached.sample:null;
   return {id,host,port,user,sample};
  })};
 }
 issueTicket(value){
  const now=this.now();
  for(const [id,t] of this.tickets)if(t.expires<=now)this.tickets.delete(id);
  while(this.tickets.size>=8)this.tickets.delete(this.tickets.keys().next().value);
  const id=randomUUID();this.tickets.set(id,{...value,expires:now+300000});return id;
 }
 async chooseKey(){
  if(this.closed)fail('missing');
  const file=await this.choose();if(this.closed)fail('missing');if(!file)return null;
  if(this.keys.size>=8)fail('limit');
  const identity=keyPath(file),keyRef=randomUUID();this.keys.set(keyRef,identity);
  return {keyRef,label:path.basename(identity)};
 }
 releaseKey(keyRef,completedSignal){
  if(this.keys.delete(keyRef)){
   for(const [id,t] of this.tickets)if(t.keyRef===keyRef)this.tickets.delete(id);
   for(const op of this.active.values())if(op.keyRef===keyRef&&op.ac.signal!==completedSignal)op.ac.abort(Error('ssh_expired'));
  }
  return true;
 }
 identity(keyRef){const identity=this.keys.get(keyRef);if(!identity)fail('expired');return identity}
 async operate(name,fn,keyRef){
  if(this.closed)fail('missing');if(this.active.size>=2||this.active.has(name))fail('busy');
  const ac=new AbortController();this.active.set(name,{ac,keyRef});
  try{return await fn(ac.signal)}catch(e){ac.signal.throwIfAborted();throw e}finally{this.active.delete(name)}
 }
 async inspect(fields){
  const addr=address(fields),password=fields.method==='password',keyRef=password?undefined:fields.keyRef;
  if(!password)this.identity(keyRef);
  return this.operate('inspect',async signal=>{
   let raw;
   try{raw=await this.exec('ssh-keyscan',['-T','5','-p',String(addr.port),'-t','ed25519,ecdsa,rsa',addr.host],'',undefined,signal);}
   catch(error){
    signal.throwIfAborted();
    if(error.message!=='ssh_negotiation'&&!(password&&error.message==='ssh_unavailable'))throw error;
    // The compatibility probe gets only the endpoint. The private-key reference
    // and the user's login are never provided before fingerprint confirmation.
    raw=await this.probe({host:addr.host,port:addr.port},signal);
   }
   signal.throwIfAborted();const k=parseHostKey(raw);
   const same=this.rows().find(r=>r.host===addr.host&&r.port===addr.port);if(same&&same.key!==k.key)fail('changed');
   return {ticket:this.issueTicket({...addr,keyRef,password,key:k.key}),algorithm:k.algorithm,fingerprint:k.fingerprint};
  },keyRef);
 }
 async sample(r,signal,secret){
  if(r.method==='password'){
   const password=secret??(r.temporary?this.sessions.get(r.id)?.password:await credentials.unlock(this.storage,r));
   if(signal.aborted)fail('missing');
   return this.withPassword(r,password,signal);
  }
  const identity=keyPath(r.identity);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'notch-ssh-')),pin=path.join(dir,'known_hosts');
  try{
   fs.writeFileSync(pin,'notchshare-status '+r.key+'\n',{mode:0o600});
   const nil=win?'NUL':'/dev/null';
   const args=['-F',nil,'-T','-o','BatchMode=yes','-o','IdentitiesOnly=yes','-o','PreferredAuthentications=publickey','-o','ClearAllForwardings=yes','-o','ForwardAgent=no','-o','StrictHostKeyChecking=yes','-o','GlobalKnownHostsFile='+nil,'-o','UserKnownHostsFile=known_hosts','-o','HostKeyAlias=notchshare-status','-o','CheckHostIP=no','-o','UpdateHostKeys=no','-o','ConnectTimeout=6','-i',identity,'-p',String(r.port),'-l',r.user,r.host,'sh -s'];
   return parseSample(await this.exec('ssh',args,script,dir,signal));
  }finally{fs.rmSync(pin,{force:true});fs.rmdirSync(dir)}
 }
 async connect(request){
  const ticket=typeof request==='string'?request:request?.ticket;
  const t=this.tickets.get(ticket);this.tickets.delete(ticket);
  if(!t||t.expires<=this.now())fail('expired');
  const {keyRef,host,port,user,key}=t,r={host,port,user,key};
  if(t.password){
   if(!credentials.valid(request?.password)||typeof request.remember!=='boolean')fail('auth');
   r.method='password';
   if(request.remember)r.encrypted=await credentials.seal(this.storage,r,request.password);
   else r.temporary=true;
  }else{
   if(typeof request!=='string')fail('expired');
   r.identity=this.identity(keyRef);
  }
  return this.operate('connect',async signal=>{
   const sameLogin=x=>x.host===host&&x.port===port&&x.user===user;
   const known=this.rows(),before=known.find(sameLogin);
   if(known.some(row=>row.host===r.host&&row.port===r.port&&row.key!==r.key))fail('changed');
   // An ephemeral replacement must not bring back an older saved credential on restart.
   if(r.temporary&&before&&!before.temporary)fail('profile_exists');
   if(!before&&known.length>=8)fail('limit');
   const sample=await this.sample(r,signal,t.password?request.password:undefined);signal.throwIfAborted();
   const rows=this.rows(),match=rows.find(sameLogin);
   if(match?.id!==before?.id)fail('missing');
   if(rows.some(x=>x.host===r.host&&x.port===r.port&&x.key!==r.key))fail('changed');
   if(!match&&rows.length>=8)fail('limit');
   const id=match?.id||randomUUID();
   if(r.temporary)this.sessions.set(id,{row:{id,...r},password:request.password});
   else{
    this.save([...this.persistent().filter(x=>x.id!==id),{id,...r}]);
    this.sessions.delete(id);
   }
   this.blocked.delete(id);
   this.indicatorPolls.delete(id);
   this.active.get(id)?.ac.abort(Error('ssh_missing'));
   this.cache.set(id,{at:this.now(),sample});if(keyRef)this.releaseKey(keyRef,signal);return {id,sample};
  },keyRef);
 }
 async read(id,selected=false){const row=this.rows().find(r=>r.id===id);if(!row)fail('missing');
  if(this.blocked.has(id))throw Error(this.blocked.get(id));
  if(selected&&this.selectedPoll?.id!==id)this.selectedPoll={id,next:0,running:false,error:''};
  const old=this.cache.get(id);if(old&&this.now()>=old.at&&this.now()-old.at<7000)return old.sample;
  const pending=this.reads.get(id);
  if(pending)return pending;
  const job=this.operate(id,async signal=>{const sample=await this.sample(row,signal);
   signal.throwIfAborted();if(!this.rows().some(r=>r.id===id))fail('missing');this.cache.set(id,{at:this.now(),sample});return sample});
  this.reads.set(id,job);
  try{return await job}catch(error){
   if(['ssh_changed','ssh_auth','ssh_key','ssh_secure_store'].includes(error.message)){
    this.cache.delete(id);
    // Do not burn through a server's login attempts in a background loop.
    if(row.method==='password')this.blocked.set(id,error.message);
   }
   throw error;
  }finally{this.reads.delete(id)}
 }
 overview(){
  if(this.closed)return null;
  let hosts;
  try{hosts=this.rows()}catch{return {sample:null,error:'ssh_storage'}}
  const [host]=hosts;
  if(!host){this.overviewPoll=null;return null}
  if(this.overviewPoll?.id!==host.id)this.overviewPoll={id:host.id,next:0,running:false,error:''};
  const poll=this.overviewPoll;
  this.refreshSnapshot(poll);
  const selected=this.selectedPoll;
  if(selected&&selected.id!==host.id&&hosts.some(row=>row.id===selected.id))this.refreshSnapshot(selected);
  const now=this.now(),cached=this.cache.get(host.id);
  const summary={host:host.host,sample:null,error:poll.error};
  if(!cached||now<cached.at||now-cached.at>=SNAPSHOT_MAX_AGE||['ssh_changed','ssh_auth','ssh_key'].includes(poll.error))return summary;
  const {cpu,memory,disks}=cached.sample;
  return {...summary,sample:{at:cached.at,cpu,memory,disks:disks.slice(0,2)}};
 }
 indicators(){
  if(this.closed)return [];
  let rows;
  try{rows=this.rows();}catch{return [];}
  const now=this.now(),percent=n=>Number.isFinite(n)?Math.max(0,Math.min(100,Math.round(n))):null;
  const usage=space=>space?.total>0?percent(100*space.used/space.total):null;
  for(const id of this.indicatorPolls.keys())if(!rows.some(row=>row.id===id))this.indicatorPolls.delete(id);
  return rows.map(({id,host,port})=>{
    if(!this.indicatorPolls.has(id))this.indicatorPolls.set(id,{id,next:0,running:false,error:''});
    if(this.active.size<2&&id!==this.overviewPoll?.id&&id!==this.selectedPoll?.id)this.refreshSnapshot(this.indicatorPolls.get(id));
    const cached=this.cache.get(id);
    const sample=cached&&now>=cached.at&&now-cached.at<SNAPSHOT_MAX_AGE?cached.sample:null;
    const root=sample?.disks?.find(d=>d.mount==='/')||sample?.disks?.[0];
    return {name:port===22?host:host+':'+port,cpu:percent(sample?.cpu),ram:usage(sample?.memory),disk:usage(root)};
  });
 }
 refreshSnapshot(poll){
  if(this.blocked.has(poll.id))return;
  const now=this.now(),cached=this.cache.get(poll.id);
  if(!poll.running&&now>=poll.next&&(!cached||now-cached.at>=30000||now<cached.at)){
   poll.running=true;
   void this.read(poll.id).then(
    ()=>{poll.error='';poll.next=this.now()+30000},
    error=>{
     poll.error=error.message;
     poll.next=this.now()+(poll.error==='ssh_busy'?5000:30000);
    },
   ).finally(()=>{poll.running=false});
  }
 }
 remove(id){const rows=this.rows();if(!rows.some(r=>r.id===id))fail('missing');if(!this.sessions.delete(id))this.save(this.persistent().filter(r=>r.id!==id));
 this.indicatorPolls.delete(id);this.blocked.delete(id);this.active.get(id)?.ac.abort(Error('ssh_missing'));this.cache.delete(id);if(this.selectedPoll?.id===id)this.selectedPoll=null;return true}
 close(){this.closed=true;for(const {ac} of this.active.values())ac.abort(Error('ssh_missing'));this.keys.clear();this.tickets.clear();this.cache.clear();this.sessions.clear();this.blocked.clear();this.indicatorPolls.clear()}
}
module.exports={SshStatus,address,parseHostKey,sshCommandError};
