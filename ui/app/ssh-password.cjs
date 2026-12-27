'use strict';
// Password login is offered only after host-key review. No shell arguments,
// environment variables or askpass files ever carry the password.
const {script,parseSample}=require('./ssh-sample.cjs');
const fail=code=>{throw Error('ssh_'+code);};
function valid(value){return typeof value==='string'&&value.length>0&&Buffer.byteLength(value)<=2048&&!value.includes('\0');}
async function available(storage,platform=process.platform){
  try{
    const supported=storage?.isAsyncEncryptionAvailable?
      await storage.isAsyncEncryptionAvailable():storage?.isEncryptionAvailable();
    if(!supported)return false;
    if(platform!=='linux')return true;
    return ['gnome_libsecret','kwallet','kwallet5','kwallet6'].includes(storage.getSelectedStorageBackend?.());
  }catch{return false;}
}
function binding(row){return [row.host,row.port,row.user,row.key];}
async function seal(storage,row,password){
  if(!valid(password))fail('auth');
  if(!await available(storage))fail('secure_store');
  try{
    const value=JSON.stringify([...binding(row),password]);
    const bytes=storage.encryptStringAsync?await storage.encryptStringAsync(value):storage.encryptString(value);
    if(!Buffer.isBuffer(bytes)||bytes.length<1)fail('secure_store');
    return bytes.toString('base64');
  }catch{fail('secure_store');}
}
async function unlock(storage,row){
  if(!await available(storage))fail('secure_store');
  try{
    const bytes=Buffer.from(row.encrypted,'base64');
    const raw=storage.decryptStringAsync?(await storage.decryptStringAsync(bytes)).result:storage.decryptString(bytes);
    const tuple=JSON.parse(raw);
    if(!Array.isArray(tuple)||tuple.length!==5||!binding(row).every((x,i)=>x===tuple[i])||!valid(tuple[4]))fail('secure_store');
    return tuple[4];
  }catch{fail('secure_store');}
}
async function passwordSample(row,password,signal,makeClient=()=>new (require('../vendor/ssh-hostkey/ssh2-probe.cjs').Client)()){
  if(!valid(password))fail('auth');
  if(signal?.aborted)fail('missing');
  const pinned=Buffer.from(row.key.split(' ')[1],'base64');
  const client=makeClient();
  return new Promise((resolve,reject)=>{
    let done=false,mismatch=false,verified=false,bytes=0;
    const output=[];
    const finish=(error,sample)=>{
      if(done)return;
      done=true;
      clearTimeout(timer);
      signal?.removeEventListener('abort',abort);
      try{client.destroy();}catch{}
      if(error)reject(Error('ssh_'+(mismatch?'changed':error)));
      else resolve(sample);
    };
    const abort=()=>finish('missing');
    const timer=setTimeout(()=>finish('timeout'),15000);
    signal?.addEventListener('abort',abort,{once:true});
    client.on('error',e=>finish(e.level==='client-authentication'?'auth':e.level==='client-timeout'?'timeout':'unreachable'));
    client.once('close',()=>finish('unreachable'));
    client.once('ready',()=>{
      if(done||!verified||mismatch)return finish('changed');
      client.exec('sh -s',{pty:false},(err,stream)=>{
        if(err||!stream||done)return finish('unreachable');
        const capture=(b,stdout)=>{
          bytes+=b.length;
          if(bytes>196608)return finish('output');
          if(stdout&&!done)output.push(b);
        };
        stream.on('data',b=>capture(b,true));
        stream.stderr.on('data',b=>capture(b,false));
        stream.on('error',()=>finish('unreachable'));
        stream.on('close',code=>{
          if(code!==0)return finish(code===42?'unsupported':'unreachable');
          try{finish(null,parseSample(Buffer.concat(output).toString('utf8')));}
          catch{finish('output');}
        });
        stream.end(script);
      });
    });
    try{
      const algo=row.key.split(' ')[0];
      client.connect({
        host:row.host,port:row.port,username:row.user,password,readyTimeout:7000,
        algorithms:{serverHostKey:algo==='ssh-rsa'?['rsa-sha2-512','rsa-sha2-256']:[algo]},
        hostVerifier:key=>{
          verified=Buffer.isBuffer(key)&&pinned.equals(key);
          mismatch||=!verified;
          return verified&&!done&&!mismatch;
        },
        authHandler:['password'],tryKeyboard:false,agentForward:false,
      });
    }catch{finish('unreachable');}
  });
}
module.exports={passwordSample,available,valid,seal,unlock};
