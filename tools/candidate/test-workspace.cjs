'use strict';
const {spawnSync}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const root=path.resolve(__dirname,'../..');
const temp=fs.realpathSync(process.platform==='win32'?os.tmpdir():'/tmp');
const profile=fs.mkdtempSync(path.join(temp,'ns-work-'));
const screenshots=fs.mkdtempSync(path.join(temp,'ns-shots-'));
const target=process.env.NOTCH_SHOTS||path.join(root,'.local/workspace-shots');
try{
  const app=process.env.NOTCH_TEST_ELECTRON||path.join(process.env.LOCALAPPDATA||'','Programs/NotchShare Candidate/runtime/electron.exe');
  const result=spawnSync(app,[path.join(__dirname,'workspace-smoke.cjs')],{
    cwd:root,windowsHide:true,stdio:'inherit',timeout:170000,env:{...process.env,NOTCH_QA_PROFILE:profile,NOTCH_SHOTS:screenshots}
  });
  fs.mkdirSync(target,{recursive:true});
  for(const name of fs.readdirSync(screenshots))if(/^[a-z0-9-]+\.png$|^result\.json$/.test(name)){
    fs.copyFileSync(path.join(screenshots,name),path.join(target,name));
  }
  const report=JSON.parse(fs.readFileSync(path.join(screenshots,'result.json'),'utf8'));
  if(result.status!==0||!report.ok||report.timeout||!report.singleWindow||!report.sandbox)throw Error('desktop_smoke_failed');
}finally{
  for(const item of [profile,screenshots])if(fs.realpathSync(item)===item&&path.dirname(item)===temp&&/^ns-(work|shots)-[\w-]{6}$/.test(path.basename(item))){
    fs.rmSync(item,{recursive:true,force:true,maxRetries:8});
  }
}
