'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {SshStatus,address,parseHostKey,sshCommandError}=require('../ui/app/ssh-status.cjs');
const frame=['NS_SSH_V1','at\t1700000000','cpu1\t1\t0\t0\t1\t0\t0\t0\t0','cpu2\t2\t0\t0\t2\t0\t0\t0\t0','load\t0\t0\t0','uptime\t60','memory\t1\t2','swap\t0\t0','disk\t1\t2\t/','process\t1\t1.0\t2\tinit','end'].join('\n');
function scan(seed){const a=Buffer.from('ssh-ed25519'),s=Buffer.alloc(4);s.writeUInt32BE(a.length);return 'example '+a.toString()+' '+Buffer.concat([s,a,Buffer.from([0,0,0,32]),Buffer.alloc(32,seed)]).toString('base64')}
function fixture(t){
 const d=fs.mkdtempSync(path.join(os.tmpdir(),'notch-ssh-test-')),file=path.join(d,'identity');
 fs.writeFileSync(file,'fixture-only');let now=0,seed=1,fail=false,calls=[];
 const a=new SshStatus({directory:d,choose:()=>file,now:()=>now,exec:async(tool,args,input,cwd)=>{
  calls.push(tool);if(tool==='ssh-keyscan')return scan(seed);
  assert.equal(tool,'ssh');assert(args.includes('StrictHostKeyChecking=yes'));assert(args.includes('ClearAllForwardings=yes'));assert.equal(args.at(-1),'sh -s');
  assert.equal(fs.readFileSync(path.join(cwd,'known_hosts'),'utf8'),'notchshare-status '+scan(seed).split(' ').slice(1).join(' ')+'\n');
  if(fail)throw Error('ssh_auth');return frame;
 }});
 t.after(()=>{a.close();for(const n of ['identity','ssh-status-v1.json'])fs.rmSync(path.join(d,n),{force:true});fs.rmdirSync(d)});
 const inspect=async keyRef=>a.inspect({host:'srv.example',user:'reader',port:22,keyRef:keyRef??(await a.chooseKey()).keyRef});
 return {a,d,file,calls,inspect,advance:ms=>now+=ms,rotate:()=>seed++,deny:(value=true)=>fail=value};
}
test('only a single literal host or DNS name, port and login are accepted',()=>{
 for(const h of ['-v','*.example','10.0.0.0/8','a b','user@host','srv;cmd','a\nb','::1%provider'])assert.throws(()=>address({host:h,user:'user',port:22}),/ssh_address/);
 for(const [port,user] of [[0,'user'],[22,'-oOption'],[65536,'user']])assert.throws(()=>address({host:'localhost',user,port}),/ssh_address/);
 assert.equal(address({host:'[::1]',port:22,user:'reader'}).host,'::1');
 assert.throws(()=>parseHostKey('host ssh-ed25519 YWJj'),/ssh_unreachable/);
});
test('classifies native scanner negotiation independently of authentication and reachability',()=>{
 for(const [message,expected] of [
  ['choose_kex: unsupported KEX method sntrup761x25519-sha512@openssh.com','negotiation'],
  ['no matching host key type found','negotiation'],['Connection refused','refused'],
  ['Could not resolve hostname example.invalid','dns'],['Connection timed out','timeout'],
  ['Host key verification failed','changed'],['Permission denied (publickey)','auth'],
 ])assert.equal(sshCommandError('ssh-keyscan',message,1),expected);
});
test('incompatible scanner uses only the requested endpoint and cannot silently authenticate, replace a pin or save a profile',async t=>{
 const f=fixture(t),original=f.a.exec;let bytes=scan(1),calls=0;
 f.a.exec=(tool,...args)=>tool==='ssh-keyscan'?Promise.reject(Error('ssh_negotiation')):original(tool,...args);
 f.a.probe=async(endpoint,signal)=>{calls++;assert.deepEqual(endpoint,{host:'srv.example',port:22});assert(!signal.aborted);return bytes};
 const x=await f.inspect();assert.equal(calls,1);assert.equal(x.fingerprint,parseHostKey(bytes).fingerprint);
 assert.deepEqual(f.calls,[]);assert.equal(f.a.view().hosts.length,0);
 await f.a.connect(x.ticket);assert.deepEqual(f.calls,['ssh']);bytes=scan(2);
 await assert.rejects(f.inspect(),/ssh_changed/);assert.equal(f.a.view().hosts.length,1);
 for(const code of ['ssh_timeout','ssh_refused','ssh_changed','ssh_dns']){
  f.a.exec=async()=>{throw Error(code)};await assert.rejects(f.inspect(),new RegExp(code));
 }
 assert.equal(calls,2);
});
test('key selection, fingerprint, one-use consent, successful read, restart, independent removal',async t=>{
 const f=fixture(t),{a}=f;const x=await f.inspect();assert.match(x.fingerprint,/^SHA256:/);
 assert.deepEqual(f.calls,['ssh-keyscan']);assert.deepEqual(a.view(),{hosts:[]});
 const {id,sample}=await a.connect(x.ticket);assert.equal(sample.processes[0].name,'init');
 await assert.rejects(a.connect(x.ticket),/ssh_expired/);
 assert(!JSON.stringify(a.view()).includes(f.file));assert(!fs.readFileSync(a.file,'utf8').includes('fixture-only'));
 const again=new SshStatus({directory:f.d});
 assert.deepEqual(a.view().hosts,[{id,host:'srv.example',port:22,user:'reader',sample}]);
 assert.deepEqual(again.view().hosts,[{id,host:'srv.example',port:22,user:'reader',sample:null}]);again.close();
 f.advance(16000);assert.equal((await a.read(id)).cpu,50);assert.equal(f.calls.filter(x=>x==='ssh').length,2);
 f.rotate();await assert.rejects(f.inspect(),/ssh_changed/);
 assert(a.remove(id));await assert.rejects(a.read(id),/ssh_missing/);assert(fs.existsSync(f.file));
});
test('failed and expired connections do not persist or return fake samples',async t=>{
 const f=fixture(t);const stale=await f.inspect();f.advance(300001);await assert.rejects(f.a.connect(stale.ticket),/ssh_expired/);
 const x=await f.inspect();f.deny();await assert.rejects(f.a.connect(x.ticket),/ssh_auth/);assert.equal(f.a.view().hosts.length,0);
 await assert.rejects(f.a.inspect({host:'safe',port:22,user:'user',keyRef:f.file}),/ssh_expired/);
});

test('SSH summary shares a read with the detail panel and stops showing expired samples',async t=>{
 const f=fixture(t),{a}=f;
 assert.equal(a.overview(),null);
 const {id}=await a.connect((await f.inspect()).ticket);
 assert.equal(a.overview().sample.cpu,50);
 assert(!Object.hasOwn(a.overview().sample,'processes'));
 f.advance(30000);
 a.overview();
 await a.read(id);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(f.calls.filter(tool=>tool==='ssh').length,2);
 assert.equal(a.overview().sample.at,30000);
 f.deny();
 f.advance(45001);
 assert.equal(a.overview().sample,null);
 await assert.rejects(a.read(id),/ssh_auth/);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(a.overview().error,'ssh_auth');
 assert(a.remove(id));
 assert.equal(a.overview(),null);
});

test('details return the last samples without waiting for SSH and background polling keeps the viewed host warm',async t=>{
 const f=fixture(t),{a}=f;
 const first=await a.connect((await f.inspect()).ticket);
 const ticket=await a.inspect({host:'second.example',user:'reader',port:22,keyRef:(await a.chooseKey()).keyRef});
 const second=await a.connect(ticket.ticket);
 await a.read(second.id,true);
 f.advance(30000);
 const login=delayCommand(a,'ssh');
 a.overview();
 assert.deepEqual(a.view().hosts.map(h=>h.sample),[first.sample,second.sample]);
 login.resume();
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(f.calls.filter(tool=>tool==='ssh').length,4);
 f.advance(44999);assert(a.view().hosts.every(h=>h.sample));
 f.advance(1);assert(a.view().hosts.every(h=>h.sample===null));
 await a.read(second.id);
 f.advance(8000);f.deny();
 await assert.rejects(a.read(second.id),/ssh_auth/);
 assert.equal(a.view().hosts[1].sample,null);
});

// Deliberately complete a command even after abort, as a queued child exit can.
function delayCommand(a,tool){
 const exec=a.exec;let resume,signal;
 const wait=new Promise(resolve=>{resume=resolve});
 a.exec=async(...args)=>{
  if(!signal&&args[0]===tool){signal=args[4];await wait}
  return exec(...args);
 };
 return {resume,get signal(){return signal}};
}
test('selected key survives ticket expiry and failed login; success consumes this selection and all its tickets',async t=>{
 const f=fixture(t),{a}=f,{keyRef}=await a.chooseKey();f.advance(86400000);
 const old=await f.inspect(keyRef);f.advance(300000);
 await assert.rejects(a.connect(old.ticket),/ssh_expired/);assert(!f.calls.includes('ssh'));
 const attempt=await f.inspect(keyRef);f.deny();await assert.rejects(a.connect(attempt.ticket),/ssh_auth/);
 await assert.rejects(a.connect(attempt.ticket),/ssh_expired/);assert(!fs.existsSync(a.file));f.deny(false);
 const sibling=await f.inspect(keyRef),last=await f.inspect(keyRef);f.advance(299999);
 await a.connect(last.ticket);await assert.rejects(f.inspect(keyRef),/ssh_expired/);
 for(const {ticket} of [last,sibling])await assert.rejects(a.connect(ticket),/ssh_expired/);
 const profile=JSON.parse(fs.readFileSync(a.file,'utf8')).hosts[0];
 assert.deepEqual(Object.keys(profile).sort(),['host','id','identity','key','port','user']);
 assert.equal(a.releaseKey(keyRef),true);
});
test('release revokes only the specified selection, including every ticket for it',async t=>{
 const f=fixture(t),{a}=f,one=(await a.chooseKey()).keyRef,two=(await a.chooseKey()).keyRef;
 const tickets=[await f.inspect(one),await f.inspect(one)],keep=await f.inspect(two);
 assert(a.releaseKey(one));assert(a.releaseKey(one));
 for(const {ticket} of tickets)await assert.rejects(a.connect(ticket),/ssh_expired/);
 await assert.rejects(f.inspect(one),/ssh_expired/);assert(!f.calls.includes('ssh'));
 await a.connect(keep.ticket);assert.equal(a.view().hosts.length,1);
});
test('preload forwards only the selected reference on the dedicated release channel',async t=>{
 const f=fixture(t),{keyRef}=await f.a.chooseKey(),{ticket}=await f.inspect(keyRef);
 let api;const calls=[];
 const electron={contextBridge:{exposeInMainWorld(name,value){assert.equal(name,'notchCandidate');api=value}},
  ipcRenderer:{async invoke(channel,...args){calls.push([channel,...args]);return {ok:true,result:f.a.releaseKey(...args)}}}};
 require('node:vm').runInNewContext(fs.readFileSync(require.resolve('../ui/app/candidate-preload.cjs'),'utf8'),{
  require(name){assert.equal(name,'electron');return electron}
 });
 assert.deepEqual(await api.sshStatus.releaseKey(keyRef,'ignored'),{ok:true,result:true});
 assert.deepEqual(calls,[['candidate:ssh-release-key',keyRef]]);await assert.rejects(f.a.connect(ticket),/ssh_expired/);
});
test('selection limit refuses a new reference without evicting the original',async t=>{
 const f=fixture(t),{a}=f,refs=[];
 for(let i=0;i<8;i++)refs.push((await a.chooseKey()).keyRef);
 await assert.rejects(a.chooseKey(),/ssh_limit/);await f.inspect(refs[0]);
 a.releaseKey(refs[1]);assert.ok((await a.chooseKey()).keyRef);
});
test('closing during the picker does not create a reference or open another picker',async t=>{
 const {a,file}=fixture(t);let finish,calls=0;
 a.choose=()=>{calls++;return new Promise(r=>{finish=r})};
 const picking=a.chooseKey();a.close();finish(file);await assert.rejects(picking,/ssh_missing/);
 await assert.rejects(a.chooseKey(),/ssh_missing/);assert.equal(calls,1);assert.equal(a.keys.size,0);
});
for(const stop of ['release','close'])test(stop+' invalidates outstanding scans and logins before their late replies',async t=>{
 const f=fixture(t),{a}=f,{keyRef}=await a.chooseKey(),{ticket}=await f.inspect(keyRef);
 const scan=delayCommand(a,'ssh-keyscan'),login=delayCommand(a,'ssh');
 const inspecting=f.inspect(keyRef),connecting=a.connect(ticket);
 await assert.rejects(a.connect(ticket),/ssh_expired/);
 if(stop==='release')a.releaseKey(keyRef);else a.close();
 assert(scan.signal.aborted&&login.signal.aborted);scan.resume();login.resume();
 const error=stop==='release'?/ssh_expired/:/ssh_missing/;
 await Promise.all([assert.rejects(inspecting,error),assert.rejects(connecting,error)]);
 assert.equal(a.tickets.size,0);assert.equal(a.cache.size,0);assert(!fs.existsSync(a.file));
});
test('successful save prevents a concurrent inspect from issuing a new ticket',async t=>{
 const f=fixture(t),{a}=f,{keyRef}=await a.chooseKey(),{ticket}=await f.inspect(keyRef);
 const scan=delayCommand(a,'ssh-keyscan'),late=f.inspect(keyRef);await a.connect(ticket);
 assert(scan.signal.aborted);scan.resume();await assert.rejects(late,/ssh_expired/);
 assert.equal(a.tickets.size,0);assert.equal(a.view().hosts.length,1);
});
test('failed save keeps the selection available but requires new consent',async t=>{
 const f=fixture(t),{a}=f,{keyRef}=await a.chooseKey(),first=await f.inspect(keyRef),save=a.save;
 a.save=()=>{throw Error('ssh_storage')};await assert.rejects(a.connect(first.ticket),/ssh_storage/);
 await assert.rejects(a.connect(first.ticket),/ssh_expired/);assert.equal(a.cache.size,0);
 a.save=save;await a.connect((await f.inspect(keyRef)).ticket);
});
test('a pending reconnect cannot recreate a removed login',async t=>{
 const f=fixture(t),{a}=f,{id}=await a.connect((await f.inspect()).ticket);
 const {keyRef}=await a.chooseKey(),{ticket}=await f.inspect(keyRef),login=delayCommand(a,'ssh');
 const connecting=a.connect(ticket);a.remove(id);login.resume();await assert.rejects(connecting,/ssh_missing/);
 assert.deepEqual(a.view().hosts,[]);assert.equal(a.cache.size,0);await f.inspect(keyRef);
});
test('a late read cannot overwrite a newly saved sample for the same login',async t=>{
 const f=fixture(t),{a}=f,{id}=await a.connect((await f.inspect()).ticket);
 f.advance(7000);const login=delayCommand(a,'ssh'),old=a.read(id);
 const fresh=await a.connect((await f.inspect()).ticket);assert.equal(fresh.id,id);
 assert(login.signal.aborted);login.resume();await assert.rejects(old,/ssh_missing/);
 assert.equal(await a.read(id),fresh.sample);
});

const {parseSample,script}=require('../ui/app/ssh-sample.cjs');
const passwords=require('../ui/app/ssh-password.cjs');
const login={host:'srv.example',user:'reader',port:22,method:'password'};
const storage={
  isAsyncEncryptionAvailable:async()=>true,getSelectedStorageBackend:()=> 'gnome_libsecret',
  encryptStringAsync:async text=>Buffer.from(text).reverse(),
  decryptStringAsync:async data=>({result:Buffer.from(data).reverse().toString()}),
};
test('SSH password login pins the reviewed host, uses only the fixed sample and never sends the password in a command',async()=>{
  const {EventEmitter}=require('node:events');
  const row={...login,key:parseHostKey(scan(1)).key};
  const used=[];
  function client(seed){
    const c=new EventEmitter();
    c.connect=options=>{
      assert.equal(options.host,login.host);
      assert.equal(options.username,login.user);
      assert.equal(options.password,'local-test');
      assert.deepEqual(options.authHandler,['password']);
      const valid=options.hostVerifier(Buffer.from(scan(seed).split(' ')[2],'base64'));
      queueMicrotask(()=>valid?c.emit('ready'):c.emit('error',Error('mismatch')));
    };
    c.exec=(command,options,done)=>{
      used.push(command);
      const s=new EventEmitter();s.stderr=new EventEmitter();
      s.end=content=>{
        assert.equal(content,script);
        assert(!content.includes('local-test'));
        s.emit('data',Buffer.from(frame));s.emit('close',0);
      };
      done(null,s);
    };
    c.destroy=()=>{};return c;
  }
  await assert.rejects(passwords.passwordSample(row,'local-test',undefined,()=>client(2)),/ssh_changed/);
  assert.deepEqual(used,[]);
  const sample=await passwords.passwordSample(row,'local-test',undefined,()=>client(1));
  assert.equal(sample.cpu,50);
  assert.deepEqual(used,['sh -s']);
});

test('an island failure flag follows the latest SSH check, without faking zeros or exporting error details',async t=>{
  const {a,advance}=fixture(t)
  a.withPassword=async()=>parseSample(frame)
  const {id}=await a.connect({ticket:(await a.inspect(login)).ticket,password:'fixture',remember:false})
  const ok=a.indicators()[0]
  assert.equal(ok.cpu,50)
  advance(31000)
  let attempts=0
  a.withPassword=async()=>{attempts++;throw Error('ssh_timeout')}
  await assert.rejects(a.read(id),/ssh_timeout/)
  assert.deepEqual(a.indicators(),[{name:login.host,failed:true,cpu:null,ram:null,disk:null}])
  assert.equal(a.overview().error,'ssh_timeout')
  assert.equal(attempts,1)
  a.withPassword=async()=>parseSample(frame)
  await a.read(id)
  assert.deepEqual(a.indicators(),[ok])
})

test('session-only passwords never enter a profile, history or the indicator payload',async t=>{
  const {a,d,calls,advance}=fixture(t);let reads=0;
  a.withPassword=async(row,secret)=>{assert.equal(secret,'session-only');reads++;return parseSample(frame);};
  const review=await a.inspect(login);
  assert.deepEqual(calls,['ssh-keyscan']);
  assert.equal(reads,0);
  const request={ticket:review.ticket,password:'session-only',remember:false};
  const {id}=await a.connect(request);
  await assert.rejects(a.connect(request),/ssh_expired/);
  assert.deepEqual(a.indicators(),[{name:login.host,cpu:50,ram:50,disk:50}]);
  assert(!JSON.stringify(a.view()).includes('session-only'));
  assert(!fs.existsSync(path.join(d,'ssh-status-v1.json')));
  advance(3000);a.indicators();assert.equal(reads,1);
  advance(28000);a.indicators();await new Promise(resolve=>setImmediate(resolve));
  assert.equal(reads,2);
  a.remove(id);
  assert.equal(a.sessions.size,0);assert.deepEqual(a.indicators(),[]);
});

test('remember is opt-in and bound to the reviewed username, endpoint and key',async t=>{
  const {a,d,advance}=fixture(t);
  assert.equal(await passwords.available({...storage,getSelectedStorageBackend:()=> 'basic_text'},'linux'),false);
  const request={password:'sealed-value',remember:true};
  a.withPassword=async()=>parseSample(frame);
  await assert.rejects(a.connect({...request,ticket:(await a.inspect(login)).ticket}),/ssh_secure_store/);
  a.storage=storage;
  const {id}=await a.connect({...request,ticket:(await a.inspect(login)).ticket});
  const raw=fs.readFileSync(path.join(d,'ssh-status-v1.json'),'utf8');
  assert(!raw.includes(request.password));
  const [row]=JSON.parse(raw).hosts;
  assert.equal(await passwords.unlock(storage,row),request.password);
  assert(!JSON.stringify(a.view()).includes(row.encrypted));
  for(const patch of [{host:'other.example'},{port:23},{key:parseHostKey(scan(2)).key},{user:'other'}]){
    await assert.rejects(passwords.unlock(storage,{...row,...patch}),/ssh_secure_store/);
  }
  await assert.rejects(a.connect({...request,ticket:(await a.inspect(login)).ticket,remember:false}),/ssh_profile_exists/);
  let attempts=0;
  a.withPassword=async()=>{attempts++;throw Error('ssh_auth');};
  advance(32000);
  await assert.rejects(a.read(id),/ssh_auth/);
  for(let n=0;n<3;n++){advance(31000);a.overview();a.indicators();}
  await assert.rejects(a.read(id),/ssh_auth/);
  assert.equal(attempts,1);
  assert.equal(a.indicators()[0].cpu,null);
  assert.equal(a.indicators()[0].failed,true);
  a.remove(id);assert.deepEqual(a.view().hosts,[]);
});

test('editing a label survives restart, updates the island and does not change the pinned login',async t=>{
 const f=fixture(t),{a,d}=f;
 const {id}=await a.connect((await f.inspect()).ticket);
 const before=a.rows()[0],profile={name:'Backup',location:'Tokyo',note:'/backup',expiresOn:'2028-02-29',alternate:'example.net'};
 assert(a.update(id,{...profile,name:' Backup ',host:'bad.example',user:'new',identity:'not-a-key',password:'do-not-save'}));
 assert.deepEqual(a.rows()[0],{...before,profile});
 assert.equal(a.indicators()[0].name,'Backup');
 assert.equal(a.overview().host,'Backup');
 assert.deepEqual(f.calls,['ssh-keyscan','ssh']);
 const view=a.view(true).hosts[0];
 assert.deepEqual(view.profile,profile);
 assert.deepEqual(view.history,[{at:0,cpu:50,ram:50,disk:50}]);
 assert.equal(view.keyLabel,'identity');
 assert(!JSON.stringify(view).includes('notch-ssh-test-'));
 assert(!fs.readFileSync(a.file,'utf8').includes('do-not-save'));
 const reload=new SshStatus({directory:d});t.after(()=>reload.close());
 assert.deepEqual(reload.view(true).hosts[0].profile,profile);
 assert.deepEqual(reload.view(true).hosts[0].history,[]);
 for(const p of [{name:'x\ny'},{location:'\u202eobfuscated'},{note:'x'.repeat(321)},{alternate:'host;cmd'},{expiresOn:'2027-02-29'}]){
  assert.throws(()=>a.update(id,p),/ssh_address/);
  assert.deepEqual(a.view(true).hosts[0].profile,profile);
 }
 a.update(id,{name:'东京备份节点',nameEn:'Tokyo backup'});
 a.language=()=>'en-US';assert.equal(a.indicators()[0].name,'Tokyo backup');assert.equal(a.overview().host,'Tokyo backup');
 a.language=()=>'zh-CN';assert.equal(a.indicators()[0].name,'东京备份节点');
 a.update(id,{name:''});assert.equal(a.indicators()[0].name,before.host);
});
test('manual refresh coalesces, ages out old values and caps per-host check history',async t=>{
 const f=fixture(t),{a}=f;
 const {id}=await a.connect((await f.inspect()).ticket);
 await a.read(id,false,true);
 assert.equal(f.calls.length,2);
 for(let i=0;i<14;i++){
  f.advance(3000);
  await Promise.all([a.read(id,false,true),a.read(id,false,true)]);
 }
 assert.equal(f.calls.length,16);
 let row=a.view(true).hosts[0];
 assert.equal(row.history.length,12);
 assert.equal(row.history[0].at,42000);
 f.advance(45000);assert.equal(a.view(true).hosts[0].sample,null);
 f.deny();await assert.rejects(a.read(id),/ssh_auth/);
 row=a.view(true).hosts[0];
 assert.equal(row.error,'ssh_auth');assert.equal(row.sample,null);
 assert.equal(row.history[0].error,'ssh_auth');
 f.advance(90000);a.indicators();a.overview();
 assert.equal(f.calls.length,17);
 a.remove(id);assert(!a.history.has(id));assert(!a.blocked.has(id));
});
test('replacing an address requires host review and authentication, retaining notes on failure or concurrent change',async t=>{
 const f=fixture(t),{a}=f;
 const {id}=await a.connect((await f.inspect()).ticket);
 a.update(id,{name:'My host'});
 const replace=async()=>a.inspect({host:'new.example',port:2222,user:'operator',keyRef:(await a.chooseKey()).keyRef,replaceId:id});
 const first=await replace();
 f.deny();await assert.rejects(a.connect(first.ticket),/ssh_auth/);
 assert.equal(a.view(true).hosts[0].host,'srv.example');
 f.deny(false);
 const next=await replace();a.update(id,{name:'Renamed'});
 await a.connect(next.ticket);
 const row=a.view(true).hosts[0];
 assert.equal(row.id,id);assert.equal(row.host,'new.example');assert.equal(row.port,2222);
 assert.equal(row.profile.name,'Renamed');assert.equal(row.history.length,1);
 const stale=await replace();a.remove(id);
 await assert.rejects(a.connect(stale.ticket),/ssh_expired/);
});
test('commands never carry passwords, key location stays local, and an alternative never gets a private key',async t=>{
 const f=fixture(t),{a}=f;
 const {id}=await a.connect((await f.inspect()).ticket);
 const copied=[],shown=[];
 const ops={active:()=>true,copy:text=>copied.push(text),show:file=>shown.push(file)};
 a.update(id,{alternate:'tail.example'});
 assert.equal(await a.use(id,'command',ops),true);
 assert.equal(await a.use(id,'alternate',ops),true);
 assert.equal(await a.use(id,'locate',ops),true);
 assert.match(copied[0],/^ssh -i /);assert.match(copied[0],/reader@srv\.example$/);
 assert(!copied[0].includes('fixture-only'));
 assert.equal(copied[1],'ssh reader@tail.example');
 assert.deepEqual(shown,[fs.realpathSync(f.file)]);
 await assert.rejects(a.use(id,'password',ops),/ssh_missing/);
 await assert.rejects(a.use(id,'locate',{...ops,active:()=>false}),/ssh_missing/);
});
test('password copy needs explicit consent and rechecks the selected login, focus and lock after the native prompt',async t=>{
 const {a}=fixture(t);a.storage=storage;a.withPassword=async()=>parseSample(frame);
 const {id}=await a.connect({ticket:(await a.inspect(login)).ticket,remember:true,password:'temporary-fixture'});
 const copied=[],yes={active:()=>true,confirm:async()=>true,copy:value=>copied.push(value)};
 assert(!JSON.stringify(a.view(true)).includes('temporary-fixture'));
 assert.equal(await a.use(id,'password',{...yes,confirm:async()=>false}),false);
 let active=true;
 await assert.rejects(a.use(id,'password',{...yes,active:()=>active,confirm:()=>{active=false;return true}}),/ssh_expired/);
 assert.deepEqual(copied,[]);
 assert.equal(await a.use(id,'password',yes),true);
 assert.equal(await a.use(id,'command',yes),true);
 await assert.rejects(a.use(id,'password',{...yes,confirm:()=>{a.remove(id);return true}}),/ssh_expired/);
 assert.deepEqual(copied,['temporary-fixture','ssh reader@srv.example']);
});
