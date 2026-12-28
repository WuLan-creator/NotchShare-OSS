'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),os=require('os'),path=require('path');
const {Sharing}=require('../ui/app/sharing.cjs'),{Kvm}=require('../ui/app/kvm.cjs');
function fixture(platform='win32'){
  const folder=fs.mkdtempSync(path.join(os.tmpdir(),'notch-sharing-')),calls=[];
  const kvm={state:{enabled:false},async configure(enabled,peer,role,side){calls.push(['kvm',enabled,role]);this.state={enabled,peer,role,side};},async layout(side,stamp){this.stamp=stamp;this.state.side=side;},async syncLayout(){return {side:this.state.side,clock:this.stamp.clock,origin:this.stamp.origin};},async pause(){this.state.enabled=false;calls.push(['pause-kvm']);},async local(){this.state.active=false;}};
  const clip={state:{enabled:false},async configure(enabled,peer){calls.push(['clip',enabled]);this.state={enabled,peer};},async pause(){this.state.enabled=false;calls.push(['pause-clip']);}};
  const core={async call(a){if(a==='status')return {id:'local'};return {};}};
  const file=path.join(folder,'sharing.json'),s=new Sharing({core,kvm,clip,file,platform});return {s,kvm,clip,core,calls,file,cleanup:()=>fs.rmSync(folder,{recursive:true})};
}
test('pairing alone never grants clipboard sharing; relay pauses only keyboard after opt-in',async()=>{
  const f=fixture();try{
    const peer={id:'paired',online:true,path:'direct'};await f.s.update({peers:[peer]});assert.equal(f.clip.state.enabled,false);assert.equal(f.kvm.state.role,'duplex');assert.equal(f.kvm.state.side,'right');
    assert.equal(f.s.settings.clipboard,false);assert.equal(f.calls.some(c=>c[0]==='clip'),false);
    await f.s.set('clipboard',true,'paired');await f.s.update({peers:[peer]});assert.equal(f.clip.state.enabled,true);
    await f.s.update({peers:[{...peer,path:'relay'}]});assert.equal(f.kvm.state.enabled,false);assert.equal(f.clip.state.enabled,true);assert.equal(f.s.settings.keyboard,true);
    f.s.lastAttempt=0;await f.s.update({peers:[peer]});assert.equal(f.kvm.state.enabled,true);
  }finally{f.cleanup();}
});
test('upgrades retain the saved clipboard choice and the legacy default only for a saved peer',async()=>{
  const f=fixture();
  try{
    for(const [settings,enabled] of [[{peer:'old'},true],[{peer:'old',clipboard:true},true],
      [{peer:'old',clipboard:false},false],[{},false],[{peer:''},false]]){
      fs.writeFileSync(f.file,JSON.stringify(settings));
      const restored=new Sharing({core:f.core,kvm:f.kvm,clip:f.clip,file:f.file});
      assert.equal(restored.state.clipboard,enabled);
    }
  }finally{f.cleanup();}
});
test('direct public path is rejected before native capture while clipboard remains enabled',async()=>{
  const f=fixture();try{await f.s.set('clipboard',true,'paired');f.core.call=async()=>{throw Error('kvm_lan_required');};await f.s.update({peers:[{id:'paired',online:true,path:'direct'}]});assert.equal(f.clip.state.enabled,true);assert.equal(f.kvm.state.enabled,false);assert.equal(f.s.state.reason,'kvm_lan_required');assert.equal(f.calls.some(c=>c[0]==='kvm'),false);}finally{f.cleanup();}
});
test('UOS default mirrors Windows; live layout and explicit pause survive restart',async()=>{
  const f=fixture('linux');try{assert.equal(f.s.settings.side,'left');await f.s.set('clipboard',true,'paired');await f.s.update({peers:[{id:'paired',online:true,path:'direct'}]});await f.s.layout('right');assert.equal(f.kvm.state.enabled,true);await f.s.set('keyboard',false);await f.s.update({peers:[{id:'paired',online:true,path:'direct'}]});assert.equal(f.kvm.state.enabled,false);assert.equal(f.clip.state.enabled,true);const next=new Sharing({core:f.core,kvm:f.kvm,clip:f.clip,file:f.file,platform:'linux'});assert.equal(next.settings.side,'right');assert.equal(next.settings.keyboard,false);assert.equal(next.settings.clipboard,true);}finally{f.cleanup();}
});
test('multiple paired devices require selection; removing peer stops both features',async()=>{
  const f=fixture();try{await f.s.update({peers:[{id:'one'},{id:'two'}]});assert.equal(f.calls.length,0);assert.equal(f.s.state.reason,'peer_missing');await f.s.update({peers:[{id:'one',online:true,path:'direct'}]});await f.s.update({peers:[]});assert.equal(f.clip.state.enabled,false);assert.equal(f.kvm.state.enabled,false);}finally{f.cleanup();}
});

test('a background layout timeout leaves an active input session alone and the next poll retries',async()=>{
  const f=fixture(),peer={id:'paired',online:true,path:'direct'};
  try{
    await f.s.update({peers:[peer]});
    const sync=f.kvm.syncLayout.bind(f.kvm);
    let retry=false;
    f.kvm.syncLayout=async()=>{if(!retry)throw Error('kvm_timeout');return sync();};
    f.kvm.state.active=true;
    await f.s.update({peers:[peer]});
    assert.equal(f.s.state.reason,'kvm_timeout');
    assert.equal(f.kvm.state.active,true);
    assert.equal(f.kvm.state.enabled,true);
    retry=true;await f.s.update({peers:[peer]});
    assert.equal(f.s.state.reason,'');assert.equal(f.kvm.state.active,true);
    await f.s.update({peers:[{...peer,path:'relay'}]});
    assert.equal(f.kvm.state.enabled,false);
  }finally{f.cleanup();}
});
test('local input releases incoming session immediately and rejects an in-flight old poll',async()=>{
  let event,unblock;const commands=[];
  const core={async call(a){if(a==='kvm_poll')return {enabled:true,active:true,sending:false,session:'old-session',events:[{type:'key',code:29,down:true}]};if(a==='kvm_local')return new Promise(r=>{unblock=r;});return {};}};
  const k=new Kvm({core,ownership:()=>false,native:e=>{event=e;return {ready:Promise.resolve({width:1920,height:1080}),send:v=>commands.push(v),stop:()=>{}};}});
  try{await k.configure(true,'paired','duplex');await k.tick();assert.equal(k.state.direction,'receive');event({event:'local'});assert.equal(k.state.active,false);assert.equal(k.state.enabled,true);assert.equal(commands.at(-1).op,'release');const count=commands.filter(v=>v.op==='apply').length;await k.tick();assert.equal(commands.filter(v=>v.op==='apply').length,count);unblock({});await k.localTask;await k.tick();assert.equal(commands.filter(v=>v.op==='apply').length,count);}finally{k.close();}
});
test('native input-proof failure releases the shared session and keeps a visible reason',async()=>{
  const commands=[],calls=[];let event;
  const k=new Kvm({core:{async call(a){calls.push(a);if(a==='kvm_begin')return {width:1920,height:1080,session:'generated'};return {};}},ownership:()=>false,native:e=>{event=e;return {ready:Promise.resolve({width:1920,height:1080}),send:v=>commands.push(v),stop:()=>{}};}});
  try{await k.configure(true,'paired','duplex');await k.start();event({event:'exit',code:'kvm_input_unavailable'});if(k.localTask)await k.localTask;assert.equal(k.state.active,false);assert.equal(k.state.enabled,true);assert.equal(k.state.error,'kvm_input_unavailable');assert.ok(calls.includes('kvm_local'));assert.equal(commands.at(-1).op,'release');}finally{k.close();}
});

test('an idle poll arriving after a fresh begin cannot release its capture',async()=>{
  let finishPoll;const commands=[];
  const core={async call(action){if(action==='kvm_poll')return new Promise(resolve=>{finishPoll=resolve;});if(action==='kvm_begin')return {width:1920,height:1080,session:'fresh'};return {};}};
  const k=new Kvm({core,ownership:()=>false,native:()=>({ready:Promise.resolve({width:1920,height:1080}),send:value=>commands.push(value),stop:()=>{}})});
  try{await k.configure(true,'paired','duplex');const oldPoll=k.tick();await k.start();assert.equal(k.state.active,true);finishPoll({enabled:true,active:false,events:[]});await oldPoll;assert.equal(k.state.active,true);assert.equal(k.state.direction,'send');assert.equal(commands.at(-1).op,'capture');}finally{k.close();}
});

test('startup retries a failed native adapter then restores KVM after remote control ends',async()=>{
  const f=fixture();try{
    const peer={id:'paired',online:true,path:'direct'},configure=f.kvm.configure.bind(f.kvm);let attempts=0;
    await f.s.set('clipboard',true,'paired');
    f.kvm.configure=async(...args)=>{if(++attempts===1)throw Error('kvm_native_failed');return configure(...args);};
    await f.s.update({peers:[{...peer,online:false}]});assert.equal(f.kvm.state.enabled,false);assert.equal(f.s.settings.keyboard,true);
    f.s.lastAttempt=0;await f.s.update({peers:[peer]});assert.equal(f.s.state.reason,'kvm_native_failed');assert.equal(f.s.settings.keyboard,true);
    f.s.lastAttempt=0;await f.s.update({peers:[peer]});assert.equal(f.kvm.state.enabled,true);
    f.s.remoteSuspended=true;await f.s.update({peers:[peer]});assert.equal(f.kvm.state.enabled,false);assert.equal(f.s.state.reason,'remote_kvm_paused');assert.equal(f.clip.state.enabled,true);
    f.s.remoteSuspended=false;f.s.lastAttempt=0;await f.s.update({peers:[peer]});assert.equal(f.kvm.state.enabled,true);assert.equal(f.s.state.reason,'');
  }finally{f.cleanup();}
});

test('a removed target does not delegate its grants to the last other peer',async()=>{
  const f=fixture();
  try{
    const other={id:'other',online:true,path:'direct'};
    await f.s.set('clipboard',true,'previous');
    await f.s.update({peers:[{...other,id:'previous'}]});
    await f.s.update({peers:[other]});
    assert.equal(f.s.settings.peer,'previous');assert.equal(f.clip.state.enabled,false);
    assert.equal(f.kvm.state.enabled,false);assert.equal(f.s.state.reason,'peer_missing');
    f.core.call=async()=>({peers:[other]});
    await f.s.select('other');await f.s.update({peers:[other]});
    assert.equal(f.s.settings.peer,'other');assert.equal(f.s.settings.clipboard,false);
    assert.equal(f.s.settings.keyboard,false);
  }finally{f.cleanup();}
});
test('a Mac at either end never starts the unsupported input adapter',async()=>{
  for(const [local,remote] of [['darwin','linux'],['win32','darwin']]){
    const f=fixture(local);
    try{
      const state={peers:[{id:'target',online:true,path:'direct',system:{platform:remote}}]};
      await f.s.set('clipboard',true,'target');
      await f.s.update(state);await f.s.update(state);
      assert.equal(f.s.state.reason,'kvm_platform');
      assert.equal(f.kvm.state.enabled,false);assert.equal(f.clip.state.enabled,true);
      assert.deepEqual(f.calls,[['clip',true]]);
    }finally{f.cleanup();}
  }
});

test('multi-device sharing requires independent consent, survives a clipboard change and forgets revoked grants',async t=>{
  const f=fixture();t.after(f.cleanup);
  const status={id:'a',peers:[{id:'b',online:true,path:'direct',input:{enabled:true},system:{platform:'linux'}},
    {id:'c',online:true,path:'direct',input:{enabled:false},system:{platform:'darwin'}}]};
  f.core.call=async a=>a==='status'?status:{};
  let routes;
  const configure=f.kvm.configure.bind(f.kvm);
  f.kvm.configure=(...args)=>{routes=args[4];return configure(...args);};
  f.kvm.setRoutes=async r=>{routes=r;};
  await f.s.update(status);
  assert.equal(f.s.state.screens.length,3);
  assert.deepEqual(f.s.state.participants,[]);
  await assert.rejects(f.s.arrange({screens:f.s.state.screens,participants:['stranger']}),/invalid_request/);
  await assert.rejects(f.s.arrange({screens:[f.s.state.screens[0]],participants:['b']}),/invalid_request/);
  await f.s.arrange({screens:f.s.state.screens,participants:['b','c']});
  await f.s.update(status);
  assert.deepEqual(routes.available,['b']);
  assert.deepEqual(routes.peers,['b','c']);
  assert.equal(routes.board.screens.every(v=>v.id.length===64),true);
  assert.equal(Object.keys(routes.board).includes('participants'),false);
  status.peers[1].input.enabled=true;
  await f.s.update(status);assert.deepEqual(routes.available,['b','c']);
  await f.s.select('c');assert.equal(f.s.settings.clipboard,false);
  assert.equal(f.s.settings.keyboard,true);
  f.s.forget('c');assert.deepEqual(f.s.settings.participants,['b']);
  const again=new Sharing({core:f.core,kvm:f.kvm,clip:f.clip,file:f.file});
  assert.deepEqual(again.settings.participants,['b']);assert.equal(again.settings.board,undefined);
});
test('layout sync never delegates access and will not import an unknown computer',async t=>{
  const {serialize}=require('../ui/app/desktop-arrangement.cjs');
  const f=fixture('darwin');t.after(f.cleanup);
  f.s.permissions={keyboard:false,state:{input:false,accessibility:false,screen:false}};
  const board={origin:'a',clock:123,screens:[{id:'b',x:0,y:0},{id:'a',x:0,y:100},{id:'c',x:160,y:100}]};
  const status={id:'b',peers:['a','c'].map(id=>({id,online:true,path:'direct',system:{platform:'win32'},input:{enabled:true,board:serialize(board)}}))};
  f.s.settings.participants=['a'];
  await f.s.update(status);
  assert.deepEqual(f.s.state.screens,board.screens);assert.deepEqual(f.s.state.participants,['a']);
  assert.equal(f.s.state.reason,'kvm_mac_input');assert.equal(f.kvm.state.enabled,false);
  f.s.permissions.keyboard=true;
  const stranger={...board,clock:999,screens:board.screens.map(v=>v.id==='c'?{...v,id:'d'}:v)};
  status.peers[0].input.board=serialize(stranger);await f.s.update(status);
  assert.equal(f.kvm.state.enabled,true);assert.deepEqual(f.s.state.screens,board.screens);
  assert.deepEqual(f.s.state.available,['a']);
  await f.s.set('keyboard',false);await f.s.update(status);
  assert.equal(f.kvm.state.enabled,false);
});
test('Mac checks are passive, coalesced and only open a fixed privacy pane on request',async()=>{
  const {MacPermissions}=require('../ui/app/mac-permissions.cjs');
  const invoked=[],opened=[];
  const access=new MacPermissions({executable:()=>'/app/input',execute:async(_,args)=>{invoked.push(args);return {stdout:'{"accessibility":true,"input":true}'};},
    shell:{openExternal:async url=>opened.push(url)},systemPreferences:{getMediaAccessStatus:()=> 'denied'}});
  await Promise.all([access.refresh(),access.refresh()]);
  assert.deepEqual(invoked,[['permissions']]);assert.deepEqual(opened,[]);
  assert.equal(access.keyboard,true);assert.equal(access.desktop,false);
  await assert.rejects(access.open('https://example.invalid'),/invalid_request/);
  await access.open('screen');assert.equal(opened.length,1);
  assert.match(opened[0],/Privacy_ScreenCapture$/);
});

test('Finder reveals only the running Mac app, never a renderer path, helper or external URL',async()=>{
  const {MacPermissions}=require('../ui/app/mac-permissions.cjs');
  const shown=[],shell={showItemInFolder:p=>shown.push(p),openExternal:()=>assert.fail('unexpected URL')};
  const app='/Users/test user/Applications/NotchShare.app';
  const access=new MacPermissions({appExecutable:app+'/Contents/MacOS/NotchShare',shell});
  assert.deepEqual(await access.open('finder'),access.state);
  assert.deepEqual(shown,[app]);
  for(const pane of ['file:///tmp/example','/Applications/Other.app',{pane:'finder'},'finder/../test']){
    await assert.rejects(access.open(pane),/invalid_request/);
  }
  for(const appExecutable of ['NotchShare.app/Contents/MacOS/NotchShare','/Other.app/Contents/MacOS/NotchShare',
     app+'/Contents/MacOS/notch-input',app+'/../NotchShare.app/Contents/MacOS/NotchShare']){
    await assert.rejects(new MacPermissions({appExecutable,shell}).open('finder'),/invalid_request/);
  }
  assert.deepEqual(shown,[app]);assert.equal(access.keyboard,false);assert.equal(access.desktop,false);
});

test('joining an arranged group adopts positions, explicit drag wins without granting the third peer',()=>{
  const {arranged,serialize,draft}=require('../ui/app/desktop-arrangement.cjs');
  const board={origin:'a',clock:104,screens:[{id:'a',x:0,y:0},{id:'b',x:0,y:100},{id:'c',x:160,y:100}]};
  const status={id:'c',peers:['a','b'].map(id=>({id,online:true,path:'direct',system:{platform:'linux'},
    input:{enabled:true,board:serialize(board)}}))};
  const settings={keyboard:true,participants:[],side:'left'};
  const before=draft(status,settings,'darwin');
  const joined=arranged(status,settings,'darwin',{screens:before.screens,participants:['a']});
  assert.deepEqual(joined.board,board);
  assert.deepEqual(joined.participants,['a']);
  const edit=[{id:'c',x:0,y:0},{id:'a',x:160,y:0},{id:'b',x:160,y:100}];
  const changed=arranged(status,settings,'darwin',{screens:edit,participants:['a']});
  assert.deepEqual(changed.board.screens,edit);assert.ok(changed.board.clock>104);
  assert.equal(changed.board.origin,'c');
});

test('Mac clipboard peer does not reverse the primary desktop order before joining',()=>{
  const {draft}=require('../ui/app/desktop-arrangement.cjs');
  const mac={id:'mac',peers:[{id:'pc',system:{platform:'win32'}},{id:'uos',system:{platform:'linux'}}]};
  const result=draft(mac,{keyboard:true,peer:'pc',side:'right'},'darwin');
  assert.deepEqual(result.screens.map(v=>v.id),['pc','uos','mac']);
});
test('an explicit clipboard group survives target changes and offline peers, but never revocation',async()=>{
  const f=fixture();
  try{
    const peers=[{id:'left',online:true,path:'relay'},{id:'right',online:false}];
    f.s.settings.peer='left';f.s.settings.keyboard=false;f.clip.group=['left','right'];
    await f.s.set('clipboard',true,'left');
    f.clip.forgetPeer=id=>{assert.equal(id,'left');f.clip.group=undefined;};
    f.core.call=async()=>({peers});
    await f.s.update({peers});
    assert.equal(f.clip.group.length,2);
    await f.s.select('right');
    assert.equal(f.s.settings.clipboard,true);
    await f.s.update({peers});
    await f.s.update({peers:[peers[1]]});
    assert.equal(f.clip.group,undefined);
    assert.deepEqual(f.clip.state,{enabled:true,peer:'right'});
  }finally{f.cleanup();}
});
