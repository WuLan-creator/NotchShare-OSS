'use strict';
// Usage: node tools/public/sign.cjs packages|host <input directory> <version> <signing PEM> <commit>
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {verify}=require('../../ui/updater/common.cjs');
const [action,dir,versionStr,keyFile,commit]=process.argv.slice(2);
const version=Number(versionStr);
const release=require('../../ui/app/product-version.cjs');
if(!['packages','host'].includes(action)||!dir||!keyFile||!Number.isSafeInteger(version)||version<1||!/^[a-f0-9]{40}$/.test(commit))throw Error('usage');
const publicKey=fs.readFileSync(path.join(__dirname,'release-public.pem'));
const sign=obj=>{
 const payload=Buffer.from(JSON.stringify(obj));
 const signature=crypto.sign(null,payload,fs.readFileSync(keyFile));
 if(!crypto.verify(null,payload,publicKey,signature))throw Error('key mismatch');
 const envelope={payload:payload.toString('base64'),signature:signature.toString('base64')};
 fs.writeFileSync(path.join(dir,'manifest.json'),JSON.stringify(envelope)+'\n',{flag:'wx'});
 return envelope;
};
function asset(name){
 const bytes=fs.readFileSync(path.join(dir,name));
 if(!bytes.length||bytes.length>64*1024*1024)throw Error('size');
 return {sha256:crypto.createHash('sha256').update(bytes).digest('hex'),size:bytes.length};
}
if(action==='host'){
 const files={};
 for(const name of ['Install-Host.ps1','LICENSE','NotchHostService.exe','THIRD_PARTY_LICENSES.txt','THIRD_PARTY_NOTICES.md','host-network.exe','rdp-host.ps1'])files[name]=asset(name);
 sign({schema:1,role:'hostd',version,protocol:1,platform:'win32-x64',source_commit:commit,files});
 require('../../ui/app/host-installer.cjs').verify(dir,publicKey);
}else{
 if(version!==release.build||release.productVersion!==require('../../package.json').version)throw Error('release version mismatch');
 const targets={};
 for(const platform of ['win32','linux','darwin']){
   const source=platform+'-x64.tar.gz';
   const digest=asset(source);
   targets[platform+'-x64']={platform,arch:'x64',ipc:1,runtime:'45.2.1',...digest};
   fs.copyFileSync(path.join(dir,source),path.join(dir,digest.sha256+'.tar.gz'),fs.constants.COPYFILE_EXCL);
 }
 const envelope=sign({version,product_version:release.productVersion,channel:'desktop',source_commit:commit,targets});
 for(const entry of Object.values(targets))verify(envelope,publicKey,{...entry,current:0});
}
