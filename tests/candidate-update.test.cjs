'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {spawn}=require('node:child_process');
const {verify,verifyFile,extract}=require('../ui/updater/common.cjs');
const {activate}=require('../ui/updater/supervisor.cjs');
const {Updates,health,updateNotification}=require('../ui/app/updates.cjs');
test('only a verified automatic update advertises an unattended install',()=>{
  for (const [locale,word] of [['zh-CN',/自动安装/],['en-US',/automatically/]]) {
    assert.match(updateNotification(locale,100,true).body,word);
    assert.doesNotMatch(updateNotification(locale,100,false).body,word);
    assert.doesNotMatch(updateNotification(locale,100).body,word);
  }
});
const {GitHubUpdateSource}=require('../ui/app/github-updates.cjs');
const {releaseFiles,publish}=require('../tools/candidate/github-release.cjs');
function tar(entries){const chunks=[];for(const [name,data,type='0']of entries){const body=Buffer.from(data),head=Buffer.alloc(512);head.write(name,0,100);head.write('0000755\0',100);head.write('0000000\0',108);head.write('0000000\0',116);head.write(body.length.toString(8).padStart(11,'0')+'\0',124);head.write('00000000000\0',136);head.fill(32,148,156);head.write(type,156);head.write('ustar\0',257);head.write('00',263);let sum=0;for(const b of head)sum+=b;head.write(sum.toString(8).padStart(6,'0')+'\0 ',148);chunks.push(head,body,Buffer.alloc((512-body.length%512)%512));}chunks.push(Buffer.alloc(1024));return zlib.gzipSync(Buffer.concat(chunks));}
function fixture(){const root=fs.mkdtempSync(path.join(os.tmpdir(),'ns-update-'));const keys=crypto.generateKeyPairSync('ed25519');const publicKey=keys.publicKey.export({type:'spki',format:'pem'});fs.writeFileSync(path.join(root,'release-public.pem'),publicKey);fs.writeFileSync(path.join(root,'current.json'),JSON.stringify({version:1,previous:null}));const archive=path.join(root,'update.tar.gz');const data=tar([['ui/app/candidate.cjs','//fixture'],['out/candidate/index.html','<main>fixture</main>'],[`target/release/notchd${process.platform==='win32'?'.exe':''}`,'fixture']]);fs.writeFileSync(archive,data);const target={platform:process.platform,arch:process.arch,current:1,runtime:'45.2.1'};const asset={platform:target.platform,arch:target.arch,ipc:1,runtime:target.runtime,size:data.length,sha256:crypto.createHash('sha256').update(data).digest('hex')};function sign(manifest){const bytes=Buffer.from(JSON.stringify(manifest));return {payload:bytes.toString('base64'),signature:crypto.sign(null,bytes,keys.privateKey).toString('base64')};}const manifest={version:2,targets:{[`${target.platform}-${target.arch}`]:asset}};return{root,keys,publicKey,target,asset,archive,manifest,sign,envelope:sign(manifest)};}

function githubFixture(mac=false,channel='candidate') {
  const f=fixture();
  const bytes={win32:Buffer.from('signed windows package'),linux:Buffer.from('signed uos package')};
  if(mac)bytes.darwin=Buffer.from('signed intel macOS package');
  const assetIds={win32:20,linux:30,darwin:40};
  const token='github_pat_'+crypto.randomBytes(24).toString('hex');
  const storage={isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=> 'gnome_libsecret',encryptString:value=>Buffer.from(value).reverse(),decryptString:value=>Buffer.from(value).reverse().toString()};
  const targets={};
  const assets=Object.entries(bytes).map(([platform,data])=>{
    const sha256=crypto.createHash('sha256').update(data).digest('hex');
    targets[platform+'-x64']={platform,arch:'x64',ipc:1,runtime:'45.2.1',size:data.length,sha256};
    const name=sha256+'.tar.gz';
    fs.writeFileSync(path.join(f.root,name),data);
    return {name,id:assetIds[platform],state:'uploaded',size:data.length};
  });
  const commit='a'.repeat(40);
  const envelope=f.sign({version:2,channel,source_commit:commit,targets});
  const manifest=JSON.stringify(envelope);
  assets.unshift({name:'manifest.json',id:10,state:'uploaded',size:manifest.length});
  fs.writeFileSync(path.join(f.root,'manifest.json'),manifest);
  return {...f,bytes,token,storage,assets,manifest,commit};
}

test('three native builds are resolved locally and cross-checked before desktop signing',()=>{
  const f=githubFixture(true);
  try {
    const {stagedDesktopBuilds}=require('../tools/candidate/desktop-stage.cjs');
    const {targets}=JSON.parse(Buffer.from(JSON.parse(f.manifest).payload,'base64'));
    const check=()=>stagedDesktopBuilds(f.root,100,f.commit);
    for(const [dir,platform] of [['win','win32'],['uos','linux'],['mac','darwin']]){
      if(dir==='mac')assert.throws(check,/missing_native_build_darwin/);
      fs.mkdirSync(path.join(f.root,dir));
      const description={...targets[platform+'-x64'],source_commit:f.commit,version:100,file_count:3000,archive:'/another-computer/missing'};
      fs.writeFileSync(path.join(f.root,dir,'build.json'),JSON.stringify(description));
      fs.writeFileSync(path.join(f.root,'application-'+platform+'-x64-v100.tar.gz'),f.bytes[platform]);
    }
    const info=check();
    assert.deepEqual(info.map(b=>b.platform),['win32','linux','darwin']);
    for(const b of info)assert.equal(path.dirname(b.archive),fs.realpathSync(f.root));
    const description=path.join(f.root,'mac','build.json');
    const original=JSON.parse(fs.readFileSync(description,'utf8'));
    for(const [difference,reason] of [
      [{file_count:4097},/invalid_build_description/],[{source_commit:'f'.repeat(40)},/commit_mismatch/],
      [{runtime:'invalid'},/incompatible/],[{arch:'arm64'},/incompatible/],[{platform:'linux'},/incompatible/],
      [{version:99},/version_mismatch/],[{ipc:2},/incompatible/],[{size:0},/invalid_build_description/]
    ]){
      fs.writeFileSync(description,JSON.stringify({...original,...difference}));
      assert.throws(check,reason);
    }
    fs.writeFileSync(description,JSON.stringify(original));
    fs.writeFileSync(info[2].archive,Buffer.alloc(info[2].size));
    assert.throws(check,/hash_mismatch/);
    fs.writeFileSync(info[2].archive,f.bytes.linux);
    fs.writeFileSync(description,JSON.stringify({...original,sha256:info[1].sha256,size:info[1].size}));
    assert.throws(check,/duplicate_desktop_archive/);
  } finally {fs.rmSync(f.root,{recursive:true});}
});

test('a new desktop release requires all three targets and cannot downgrade GitHub latest',async()=>{
  const f=githubFixture(true);
  try {
    const manifest=JSON.parse(Buffer.from(JSON.parse(f.manifest).payload,'base64'));
    manifest.version=100;
    const save=()=>fs.writeFileSync(path.join(f.root,'manifest.json'),JSON.stringify(f.sign(manifest)));
    save();
    const release=releaseFiles(f.root,f.publicKey);
    assert.equal(Object.keys(release.files).length,4);
    const request=async(url,options)=>{
      assert.equal(options.method,undefined);
      if(url.endsWith('/NotchShare-OSS'))return Response.json({private:true,full_name:'WuLan-creator/NotchShare-OSS'});
      if(url.endsWith('/commits/'+f.commit))return Response.json({sha:f.commit});
      if(url.endsWith('?per_page=100'))return Response.json([{tag_name:'notchshare-v101',draft:false,prerelease:false}]);
      assert.fail('a stale version must not create a draft');
    };
    await assert.rejects(publish(release,f.token,request),/release_must_increase/);
    delete manifest.targets['darwin-x64'];save();
    assert.throws(()=>releaseFiles(f.root,f.publicKey),/three_desktop_targets_required/);
  } finally {fs.rmSync(f.root,{recursive:true});}
});

test('private GitHub update selects the native package, drops credentials on redirects and restores the verified download',async()=>{
  const f=githubFixture();
  try{
    for(const platform of ['win32','linux']){
      const profile=path.join(f.root,platform);fs.mkdirSync(profile);
      let requests=0;
      const source=new GitHubUpdateSource(profile,f.storage,async(url,options)=>{
        requests++;
        if(url.endsWith('/releases/latest'))return Response.json({tag_name:'notchshare-v2',assets:f.assets});
        if(url.endsWith('/assets/10'))return new Response(f.manifest);
        if(url.includes('/assets/')){
          assert.equal(options.headers.Authorization,'Bearer '+f.token);
          assert.ok(url.endsWith(platform==='win32'?'/20':'/30'));
          return new Response(null,{status:302,headers:{Location:'https://release-assets.githubusercontent.com/download'}});
        }
        assert.equal(options.headers,undefined);
        assert.equal(options.redirect,'error');
        return new Response(f.bytes[platform]);
      });
      const target={platform,arch:'x64',current:1,runtime:'45.2.1'};
      assert.equal(await source.check(f.publicKey,target,()=>assert.fail()),null);
      assert.equal(requests,0);
      source.saveToken(f.token);
      assert.equal(source.configured,true);
      assert.ok(!fs.readFileSync(source.authority,'utf8').includes(f.token));
      const staged=await source.check(f.publicKey,target,()=>{});
      assert.deepEqual(fs.readFileSync(staged.archive),f.bytes[platform]);
      assert.equal(requests,4);
      const reopened=new GitHubUpdateSource(profile,f.storage,()=>assert.fail('verified cache was not reused'));
      assert.equal((await reopened.check(f.publicKey,target,()=>assert.fail())).version,2);
      reopened.saveToken('');
      assert.equal(reopened.configured,false);
    }
  }finally{fs.rmSync(f.root,{recursive:true});}
});

test('failed GitHub downloads leave no staged package and retry without restarting',async()=>{
  const f=githubFixture();
  let mode='foreign redirect';
  try{
    const source=new GitHubUpdateSource(f.root,f.storage,async(url)=>{
      if(url.endsWith('/releases/latest'))return Response.json({tag_name:'notchshare-v2',assets:f.assets});
      if(url.endsWith('/10'))return new Response(f.manifest);
      assert.ok(url.endsWith('/20'));
      if(mode==='foreign redirect')return new Response(null,{status:302,headers:{Location:'https://example.invalid/asset'}});
      if(mode==='partial archive')return new Response(f.bytes.win32.subarray(0,3));
      return new Response(f.bytes.win32);
    });
    const target={platform:'win32',arch:'x64',current:1,runtime:'45.2.1'};
    source.saveToken(f.token);
    await assert.rejects(source.check(f.publicKey,target,()=>{}),/update_github_redirect/);
    assert.equal(source.restore(f.publicKey,target),null);
    mode='partial archive';
    await assert.rejects(source.check(f.publicKey,target,()=>{}),/update_hash_mismatch/);
    assert.equal(fs.existsSync(path.join(source.cache,'download.part')),false);
    mode='healthy archive';
    const notices=[];
    const updates=new Updates(f.root,{call:async()=>({pairs:[],transfers:[{state:'receiving'}]})},{
      github:{configured:true,check:(key,_target,loading)=>source.check(key,target,loading)},
      onStaged:version=>notices.push(version),
    });
    assert.equal((await updates.check()).state,'staged');
    await updates.check();
    assert.deepEqual(notices,[2]);
    await assert.rejects(updates.ensureIdle(),/update_busy/);
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.root,'current.json'))).version,1);
  }finally{fs.rmSync(f.root,{recursive:true});}
});

test('expired GitHub authorization still allows signed updates from paired devices',async()=>{
  const f=fixture();
  try{
    const core={call:async action=>{
      if(action==='status')return {peers:[{id:'paired',online:true}],pairs:[],transfers:[]};
      if(action==='update_manifest')return {available:true,envelope:f.envelope};
      assert.equal(action,'update_download');
      return {path:f.archive};
    }};
    const updates=new Updates(f.root,core,{github:{configured:true,check:async()=>{throw Error('update_github_unauthorized');}}});
    const state=await updates.check();
    assert.equal(state.state,'staged');
    assert.equal(state.source,'peer');
    assert.equal(state.github_error,'update_github_unauthorized');
  }finally{fs.rmSync(f.root,{recursive:true});}
});

test('GitHub publish leaves a draft on upload failure and only publishes after all signed attachments verify',async()=>{
  const f=githubFixture();
  const assets=[];
  let draft, badDigest=true, published=false;
  try{
    const spec=releaseFiles(f.root,f.publicKey);
    const request=async(url,options)=>{
      if(url.endsWith('/NotchShare-OSS'))return Response.json({private:true,full_name:'WuLan-creator/NotchShare-OSS'});
      if(url.endsWith('/commits/'+f.commit))return Response.json({sha:f.commit});
      if(url.endsWith('?per_page=100'))return Response.json(draft?[draft]:[]);
      if(url.endsWith('/releases')){
        const value=JSON.parse(options.body);
        assert.equal(value.draft,true);
        draft={...value,id:5};
        return Response.json(draft);
      }
      if(url.endsWith('/5/assets'))return Response.json(assets);
      if(url.includes('/assets?name=')){
        const name=new URL(url).searchParams.get('name');
        const checked={name,state:'uploaded',size:options.body.length,digest:'sha256:'+crypto.createHash('sha256').update(options.body).digest('hex')};
        if(badDigest)return Response.json({...checked,digest:'invalid'});
        assets.push(checked);
        return Response.json(checked);
      }
      assert.equal(options.method,'PATCH');
      assert.equal(assets.length,3);
      assert.equal(JSON.parse(options.body).draft,false);
      published=true;
      draft={...draft,draft:false};
      return Response.json(draft);
    };
    await assert.rejects(publish(spec,f.token,request),/attachment_mismatch/);
    assert.equal(published,false);
    badDigest=false;
    assert.equal((await publish(spec,f.token,request)).draft,false);
    assert.equal(published,true);
  }finally{fs.rmSync(f.root,{recursive:true});}
});
test('signed release rejects wrong signature, target, runtime and rollback version',()=>{const f=fixture();try{assert.equal(verify(f.envelope,f.publicKey,f.target).manifest.version,2);const other=crypto.generateKeyPairSync('ed25519');assert.throws(()=>verify(f.envelope,other.publicKey,f.target),/bad_signature/);assert.throws(()=>verify(f.envelope,f.publicKey,{...f.target,platform:'other'}),/wrong_target/);assert.throws(()=>verify(f.envelope,f.publicKey,{...f.target,runtime:'other'}),/incompatible/);assert.throws(()=>verify(f.envelope,f.publicKey,{...f.target,current:2}),/old_version/);fs.appendFileSync(f.archive,'bad');assert.throws(()=>verifyFile(f.archive,f.asset),/hash_mismatch/);}finally{fs.rmSync(f.root,{recursive:true});}});
test('archive rejects traversal and links before any outside file is written',()=>{const f=fixture();try{for(const [name,type]of [['../escaped','0'],['linked','2'],['C:/escaped','0']]){const archive=path.join(f.root,crypto.randomUUID()+'.gz');fs.writeFileSync(archive,tar([[name,'bad',type]]));assert.throws(()=>extract(archive,path.join(f.root,crypto.randomUUID())),/unsafe/);}assert.equal(fs.existsSync(path.join(path.dirname(f.root),'escaped')),false);}finally{fs.rmSync(f.root,{recursive:true});}});
test('independent supervisor accepts actual child health and preserves user data',async()=>{const f=fixture();let child;try{const data=path.join(f.root,'user-data.txt');fs.writeFileSync(data,'new user data stays');await activate({root:f.root,archive:f.archive,envelope:f.envelope},{timeoutMs:3000,launch:(root,version,env)=>{child=spawn(process.execPath,['-e','const fs=require("node:fs");fs.writeFileSync(process.env.NOTCH_UPDATE_HEALTH_FILE,JSON.stringify({nonce:process.env.NOTCH_UPDATE_HEALTH_TOKEN,version:2,core:true,renderer:true}));setTimeout(()=>{},1000)'],{env:{...process.env,...env},stdio:'ignore',windowsHide:true});return child;}});assert.equal(JSON.parse(fs.readFileSync(path.join(f.root,'current.json'))).version,2);assert.equal(fs.readFileSync(data,'utf8'),'new user data stays');}finally{if(child)child.kill();fs.rmSync(f.root,{recursive:true});}});
test('new child dying causes supervisor to roll back and start old version',async()=>{const f=fixture();const children=[],versions=[];try{const data=path.join(f.root,'user-data.txt');fs.writeFileSync(data,'created after old release');await assert.rejects(activate({root:f.root,archive:f.archive,envelope:f.envelope},{timeoutMs:3000,launch:(root,version)=>{versions.push(version);const p=spawn(process.execPath,['-e','process.exit(1)'],{stdio:'ignore',windowsHide:true});children.push(p);return p;}}),/health_failed/);assert.deepEqual(versions,[2,1]);assert.equal(JSON.parse(fs.readFileSync(path.join(f.root,'current.json'))).version,1);assert.equal(fs.readFileSync(data,'utf8'),'created after old release');assert.equal(JSON.parse(fs.readFileSync(path.join(f.root,'last-update.json'))).state,'rolled_back');}finally{for(const child of children)child.kill();fs.rmSync(f.root,{recursive:true});}});
test('healthy installed application can update while its saved peer is offline',async()=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'ns-offline-health-'));
  const names=['NOTCH_UPDATE_HEALTH_FILE','NOTCH_UPDATE_HEALTH_TOKEN','NOTCH_RELEASE_VERSION'];
  const previous=names.map(name=>process.env[name]);
  try{
    const nonce=crypto.randomBytes(24).toString('hex'),directory=path.join(root,'.health');
    fs.mkdirSync(directory);
    process.env.NOTCH_UPDATE_HEALTH_TOKEN=nonce;
    process.env.NOTCH_UPDATE_HEALTH_FILE=path.join(directory,nonce+'.json');
    process.env.NOTCH_RELEASE_VERSION='56';
    const core={call:async action=>{assert.equal(action,'status');return {peers:[{id:'saved-device',online:false}],transfers:[]};}};
    const window={webContents:{executeJavaScript:async()=>true}};
    await health(root,core,window);
    assert.deepEqual(JSON.parse(fs.readFileSync(process.env.NOTCH_UPDATE_HEALTH_FILE)),{nonce,version:56,core:true,renderer:true});
    fs.unlinkSync(process.env.NOTCH_UPDATE_HEALTH_FILE);
    await assert.rejects(health(root,{call:async()=>{throw Error('core_unavailable');}},window),/core_unavailable/);
    assert.equal(fs.existsSync(process.env.NOTCH_UPDATE_HEALTH_FILE),false);
  }finally{
    names.forEach((name,index)=>{if(previous[index]===undefined)delete process.env[name];else process.env[name]=previous[index];});
    fs.rmSync(root,{recursive:true});
  }
});

test('a verified update can retry after rollback and replace an old partial installation',async()=>{
  const f=fixture(),children=[];
  const request={root:f.root,archive:f.archive,envelope:f.envelope};
  const releaseDir=path.join(f.root,'releases','2');
  fs.mkdirSync(releaseDir,{recursive:true});
  fs.writeFileSync(path.join(releaseDir,'left-by-older-updater'),'incomplete');
  try{
    const failed=(_root,_version)=>{const child=spawn(process.execPath,['-e','process.exit(1)'],{windowsHide:true});children.push(child);return child;};
    await assert.rejects(activate(request,{launch:failed,timeoutMs:3000}),/update_health_failed/);
    assert.equal(fs.existsSync(releaseDir),false);
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.root,'current.json'))).version,1);
    assert.deepEqual(fs.readdirSync(path.join(f.root,'releases')),[]);
    let concurrent;
    const healthy=(_root,version,env)=>{
      const script=`require('node:fs').writeFileSync(process.env.NOTCH_UPDATE_HEALTH_FILE,
        JSON.stringify({nonce:process.env.NOTCH_UPDATE_HEALTH_TOKEN,version:Number(process.argv[1]),core:true,renderer:true}));
        setTimeout(()=>{},2000);`;
      const child=spawn(process.execPath,['-e',script,String(version)],{env:{...process.env,...env},windowsHide:true});
      children.push(child);
      return child;
    };
    await activate(request,{launch:healthy,timeoutMs:3000,prepared:()=>{
      concurrent=assert.rejects(activate(request,{launch:healthy}),/update_locked/);
    }});
    await concurrent;
    assert.equal(JSON.parse(fs.readFileSync(path.join(f.root,'current.json'))).version,2);
    assert.deepEqual(fs.readdirSync(path.join(f.root,'releases')),['2']);
    assert.equal(fs.existsSync(path.join(f.root,'.update.lock')),false);
  }finally{
    for(const child of children)child.kill();
    fs.rmSync(f.root,{recursive:true,force:true,maxRetries:3});
  }
});

test('Unix rollback waits for the failing process group before starting the saved version',
  {skip:process.platform==='win32'},async()=>{
    const f=fixture(),children=[];
    const stopped=path.join(f.root,'stopped');
    try{
      await assert.rejects(activate({root:f.root,archive:f.archive,envelope:f.envelope},{timeoutMs:1100,launch:(_root,version)=>{
        if(version===1){
          // The child writes this marker only after handling SIGTERM and finishing cleanup.
          assert.equal(fs.readFileSync(stopped,'utf8'),'exiting');
          assert.equal(children[0].exitCode,0);
        }
        const script=version===2?`process.on('SIGTERM',()=>setTimeout(()=>{
          require('node:fs').writeFileSync(process.argv[1],'exiting');
          process.exit(0);
        },200));setInterval(()=>{},1000);`:'process.exit(0)';
        const child=spawn(process.execPath,['-e',script,stopped],{detached:true,stdio:'ignore',windowsHide:true});
        children.push(child);
        return child;
      }}),/update_health_failed/);
      assert.equal(children.length,2);
      assert.equal(JSON.parse(fs.readFileSync(path.join(f.root,'current.json'))).version,1);
    }finally{
      for(const child of children)child.kill();
      fs.rmSync(f.root,{recursive:true,force:true});
    }
});

test('only the signed Intel archive and envelope reach the device mirror',async()=>{
  const f=githubFixture(true);
  try{
    const profile=path.join(f.root,'user');
    const published=path.join(profile,'published');
    fs.mkdirSync(published,{recursive:true});
    fs.writeFileSync(path.join(published,'manifest.json'),'keep');
    let downloads=0;
    const source=new GitHubUpdateSource(profile,f.storage,async(url,options)=>{
      assert.equal(options.headers.Authorization,'Bearer '+f.token);
      if(url.endsWith('/releases/latest'))return Response.json({tag_name:'notchshare-v2',assets:f.assets});
      if(url.endsWith('/assets/10'))return new Response(f.manifest);
      assert.ok(url.endsWith('/assets/40'));downloads++;
      return new Response(f.bytes.darwin);
    });
    assert.equal(await source.mirrorMac(f.publicKey),null);
    source.saveToken(f.token);
    assert.equal(await source.mirrorMac(f.publicKey),2);
    assert.equal(await source.mirrorMac(f.publicKey),2);
    assert.equal(downloads,1);
    const folder=path.join(published,'darwin-x64'),hash=crypto.createHash('sha256').update(f.bytes.darwin).digest('hex');
    assert.deepEqual(fs.readdirSync(folder).sort(),[hash+'.tar.gz','manifest.json'].sort());
    assert.equal(fs.readFileSync(path.join(folder,'manifest.json'),'utf8'),f.manifest);
    assert.deepEqual(fs.readFileSync(path.join(folder,hash+'.tar.gz')),f.bytes.darwin);
    assert.equal(fs.readFileSync(path.join(published,'manifest.json'),'utf8'),'keep');
    assert.equal(fs.existsSync(source.marker),false);
    assert.equal(fs.existsSync(source.archive),false);
    const result=releaseFiles(f.root,f.publicKey);
    assert.equal(Object.keys(result.files).length,4);
  }finally{fs.rmSync(f.root,{recursive:true});}
});

test('a failed source does not mask the signed offer on a second paired machine',async()=>{
  const f=fixture();
  try{
    const core={call:async(action,args)=>{
      if(action==='status')return {peers:[{id:'a',online:true},{id:'b',online:true}]};
      if(args.peer==='a')throw Error('update_connect_failed');
      if(action==='update_manifest')return {available:true,envelope:f.envelope};
      return {path:f.archive};
    }};
    const updates=new Updates(f.root,core);
    const state=await updates.check();
    assert.equal(state.state,'staged');assert.equal(state.source,'peer');
    assert.equal(state.error,'');
  }finally{fs.rmSync(f.root,{recursive:true});}
});

test('a failed auto-install preserves manual retry but never pins future updates',async()=>{
  const f=fixture();
  try{
    let available=2;
    const github={configured:true,check:async(_key,target)=>{
      if(target.current>=available)return null;
      return {source:'github',version:available};
    }};
    const u=new Updates(f.root,{call:async()=>({peers:[]})},{github});
    u.autoBlocked=2;await u.check();assert.equal(u.state.auto_blocked,true);
    await u.check();assert.equal(u.state.state,'staged');assert.equal(u.staged.version,2);
    available=3;await u.check();assert.equal(u.state.auto_blocked,false);assert.equal(u.staged.version,3);
  }finally{fs.rmSync(f.root,{recursive:true});}
});

test('public installers, docs and website help share the update source and keep the v108 app identity',()=>{
  const repo='WuLan-creator/NotchShare-OSS';
  const source=new GitHubUpdateSource(__dirname,{},async()=>assert.fail('unexpected network request'),true);
  assert.equal(source.api,'https://api.github.com/repos/'+repo);
  const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
  const origin='https://github.com/'+repo;
  for(const file of ['README.md','README.en.md']){
    for(const name of ['NotchShare-Windows-x64-Setup.exe','NotchShare-macOS-Intel.zip','notchshare-uos-amd64.deb','SHA256SUMS']){
      assert.ok(read(file).includes(origin+'/releases/latest/download/'+name),file+' '+name);
    }
  }
  assert.ok(read('ui/app/eisland-runtime.cjs').includes(origin+'/blob/main/docs/website.md'));
  const windows=read('tools/public/windows.nsi'),linux=read('tools/public/desktop.py');
  assert.ok(windows.includes(origin)&&windows.includes('NotchShare-Desktop-1'));
  assert.ok(linux.includes('Homepage: '+origin)&&linux.includes('Package: notchshare-desktop'));
  assert.ok(read('ui/updater/mac-entry.cjs').includes('NotchShare Desktop Runtime'));
});

test('public updates require a signed release and never read or send a private token',async()=>{
 const f=githubFixture(true,'desktop');
 try{
   const source=new GitHubUpdateSource(f.root,{isEncryptionAvailable:()=>assert.fail()},async(url,{headers})=>{
     assert.ok(url.startsWith('https://api.github.com/repos/WuLan-creator/NotchShare-OSS/releases/'));
     assert.equal(headers.Authorization,undefined);
     if(url.endsWith('/latest'))return Response.json({tag_name:'notchshare-v2',assets:f.assets});
     if(url.endsWith('/10'))return new Response(f.manifest);
     assert.ok(url.endsWith('/40'));return new Response(f.bytes.darwin);
   },true);
   fs.writeFileSync(source.authority,JSON.stringify({secret:'not a real token'}));
   assert.throws(()=>source.saveToken(f.token),/invalid_token/);
   assert.equal(source.token(),'');
   assert.equal(source.configured,true);
   const staged=await source.check(f.publicKey,{platform:'darwin',arch:'x64',current:1,runtime:'45.2.1'},()=>{});
   assert.deepEqual(fs.readFileSync(staged.archive),f.bytes.darwin);
 }finally{fs.rmSync(f.root,{recursive:true,force:true});}
});


test('an up-to-date public release never queries a paired machine with a different signer',async()=>{
 const f=fixture();
 try{
   const envelope=f.sign({...f.manifest,channel:'desktop',version:115,product_version:'1.4.1'});
   const assets=[{name:'manifest.json',id:10,state:'uploaded',size:JSON.stringify(envelope).length}];
   let reads=0,manifests=0,tag='notchshare-v115';
   const source=new GitHubUpdateSource(f.root,{},async url=>{
     if(url.endsWith('/latest'))return Response.json({tag_name:tag,assets});
     assert.ok(url.endsWith('/10'));manifests++;return Response.json(envelope);
   },true);
   const updates=new Updates(f.root,{call:async()=>{reads++;throw Error('unexpected_peer');}},{github:source});
   updates.state.version=115;
   for(tag of ['notchshare-v115','v1.4.1']){
     const state=await updates.check();
     assert.equal(state.state,'current');assert.equal(state.error,'');assert.equal(state.github_error,'');
     assert.ok(state.checked_at);assert.equal(reads,0);
   }
   assert.equal(manifests,1);
 }finally{fs.rmSync(f.root,{recursive:true,force:true});}
});

test('a missing or unusable public release is never reported as up to date',async()=>{
 const f=fixture();
 try{
   const envelope=f.sign({channel:'desktop',version:2,targets:{}});
   const assets=[{name:'manifest.json',id:10,state:'uploaded',size:JSON.stringify(envelope).length}];
   for(const [response,expected] of [
     [new Response(null,{status:404}),'update_download_failed'],
     [Response.json({tag_name:'unknown'}),'update_invalid_manifest'],
     [Response.json({tag_name:'notchshare-v2',assets}),'update_wrong_target']
   ]){
     const source=new GitHubUpdateSource(f.root,{},async url=>url.endsWith('/latest')?response:Response.json(envelope),true);
     const updates=new Updates(f.root,{call:async()=>({peers:[]})},{github:source});
     updates.state.version=1;
     const state=await updates.check();
     assert.equal(state.state,'failed');assert.equal(state.error,expected);
   }
 }finally{fs.rmSync(f.root,{recursive:true,force:true});}
});

test('a later peer timeout and a retained manual retry never pin a stale signature warning',async()=>{
 const f=fixture();
 try{
   let offline=true,latest=2;
   const github={publicChannel:true,check:async(_key,target)=>{
     if(offline)throw Error('update_download_failed');
     return target.current>=latest?null:{source:'github',version:latest};
   }};
   const core={call:async(action,fields)=>{
     if(action==='status')return {peers:[{id:'old',online:true},{id:'slow',online:true}]};
     if(fields.peer==='slow')throw Error('update_connect_failed');
     return {available:true,envelope:{...f.envelope,signature:''}};
   }};
   const updates=new Updates(f.root,core,{github});
   updates.autoBlocked=2;updates.stage({source:'github',version:2});
   assert.equal((await updates.check()).error,'update_github_peer_signature');
   offline=false;
   const recovered=await updates.check();
   assert.equal(recovered.state,'staged');assert.equal(recovered.error,'');
   assert.equal(recovered.github_error,'');assert.equal(recovered.auto_blocked,true);
   latest=3;assert.equal((await updates.check()).available_version,3);
   assert.equal(updates.state.auto_blocked,false);
 }finally{fs.rmSync(f.root,{recursive:true,force:true});}
});

test('an official integrity failure cannot be masked by a paired computer',async()=>{
 const f=fixture();
 try{
   for(const code of ['update_bad_signature','update_hash_mismatch','update_invalid_manifest','update_github_redirect']){
     const github={publicChannel:true,check:async()=>{throw Error(code);}};
     let reads=0;
     const updates=new Updates(f.root,{call:async()=>{reads++;throw Error('unexpected_peer');}},{github});
     const state=await updates.check();
     assert.equal(state.state,'failed');assert.equal(state.error,code);assert.equal(reads,0);assert.equal(updates.staged,null);
   }
 }finally{fs.rmSync(f.root,{recursive:true,force:true});}
});

test('a failed public download keeps its cause, and only a verified public fallback can stage',async()=>{
 const f=fixture(),other=fixture();
 try{
   const github={publicChannel:true,check:async()=>{throw Error('update_download_failed');}};
   const offers=[
     other.sign({...f.manifest,channel:'desktop'}),
     f.sign({...f.manifest,channel:'candidate'}),
     f.sign({...f.manifest,channel:'desktop'})
   ];
   const downloads=[];
   let peers=0;
   const core={call:async(action,fields)=>{
     if(action==='status'){
       if(!peers)throw Error('core_unavailable');
       return {peers:offers.slice(0,peers).map((_,id)=>({id,online:true}))};
     }
     if(action==='update_manifest')return {available:true,envelope:offers[fields.peer]};
     downloads.push(fields.peer);return {path:f.archive};
   }};
   const updates=new Updates(f.root,core,{github});
   updates.state.version=1;
   for(peers=0;peers<3;peers++){
     const state=await updates.check();
     assert.equal(state.state,'failed');assert.equal(state.github_error,'update_download_failed');
     assert.equal(state.error,peers?'update_github_peer_signature':'update_download_failed');
     assert.equal(updates.staged,null);assert.deepEqual(downloads,[]);
   }
   const state=await updates.check();
   assert.equal(state.state,'staged');assert.equal(state.source,'peer');
   assert.equal(state.error,'');assert.equal(state.github_error,'');assert.deepEqual(downloads,[2]);
 }finally{for(const v of [f,other])fs.rmSync(v.root,{recursive:true,force:true});}
});

test('a public profile refuses a private channel envelope, even in its archive cache',async()=>{
 const f=githubFixture(true);
 try{
   const source=new GitHubUpdateSource(f.root,{},async url=>url.endsWith('/latest')?
     Response.json({tag_name:'notchshare-v2',assets:f.assets}):new Response(f.manifest),true);
   const target={platform:'darwin',arch:'x64',current:1,runtime:'45.2.1'};
   fs.mkdirSync(source.cache);
   fs.writeFileSync(source.marker,f.manifest);
   fs.writeFileSync(source.archive,f.bytes.darwin);
   assert.equal(source.restore(f.publicKey,target),null);
   await assert.rejects(source.check(f.publicKey,target,()=>assert.fail()),/update_invalid_manifest/);
 }finally{fs.rmSync(f.root,{recursive:true,force:true});}
});
