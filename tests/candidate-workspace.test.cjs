'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync, mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { Preferences, WindowActivity, canRestart, compact, validate } = require('../ui/app/workspace-settings.cjs');

function scratch(t) {
  const root = path.resolve(tmpdir());
  const dir = mkdtempSync(path.join(root, 'ns-preferences-'));
  t.after(() => {
    assert.equal(path.dirname(dir), root);
    rmSync(dir, {recursive:true, force:true});
  });
  return dir;
}

test('start with four usable tabs, opt into tools and retain the machine power policy', t => {
  const dir = scratch(t);
  for (const platform of ['linux','darwin','win32']) {
    const p = new Preferences(dir,platform);
    assert.ok(p.first && p.value.autoUpdate);
    assert.equal(p.value.workload,platform === 'win32' ? 'balanced' : 'economy');
    assert.deepEqual(p.value.hide,['ai','site','ssh','tools']);
    assert.deepEqual(p.value.order.slice(0,4),['todo','alerts','clip','files']);
  }
  const p = new Preferences(dir,'linux');
  p.save({hide:['ssh'],theme:'night',dock:'right',workload:'balanced',autoUpdate:false});
  const after = new Preferences(dir,'linux');
  assert.deepEqual(after.value,p.value);
  assert.ok(!after.first && !after.error);
  assert.equal(after.save({},true).workload,'economy');
  assert.equal(after.value.autoUpdate,true);
});

test('deduplicate legacy tools without erasing the legacy settings or changing the visible pages', t => {
  const dir = scratch(t);
  const file = path.join(dir,'eIsland_store','notchshare-page-layout.json');
  mkdirSync(path.dirname(file));
  const before = JSON.stringify([
    {id:'websiteStatus',visible:true},{id:'notchShare',visible:true},
    {id:'worldClock',visible:false},{id:'calculator',visible:true},
    {id:'todo',visible:false},{id:'aiChat',visible:true},{id:'aiChat',visible:false},
  ]);
  writeFileSync(file,before);
  const p = new Preferences(dir,'win32');
  assert.deepEqual(p.value.order,['todo','alerts','clip','files','site','tools','ai','ssh']);
  assert.deepEqual(p.value.hide,['ssh']);
  p.save({hide:['tools','ssh']});
  assert.equal(readFileSync(file,'utf8'),before);
});

test('invalid requests cannot hide core workflows, inject a preference or silently enable updates', t => {
  const dir = scratch(t);
  for (const request of [null,42,[],{order:['site']},{hide:['devices']},{hide:['todo','todo']},
      {theme:'bad'},{dock:'second'},{autoUpdate:1},{password:'abc'},JSON.parse('{"__proto__":{}}')]) {
    assert.throws(()=>validate(request),/invalid_request/);
  }
  const p = new Preferences(dir,'darwin');
  writeFileSync(p.file,'{');
  const damaged = new Preferences(dir,'darwin');
  assert.equal(damaged.error,'storage_error');
  assert.equal(damaged.value.autoUpdate,false);
  assert.throws(()=>damaged.save({autoUpdate:true}),/storage_error/);
  assert.equal(readFileSync(p.file,'utf8'),'{');
  damaged.save({},true);
  assert.equal(new Preferences(dir,'darwin').error,'');
});

test('only explicit backgrounding starts the update clock and minimize preserves the window',()=>{
  const a=new WindowActivity();
  assert.equal(a.idle(999999),false);assert.equal(a.releasable,false);
  a.minimize(10);
  assert.equal(a.idle(60009),false);assert.equal(a.idle(60010),true);
  assert.equal(a.releasable,false);
  a.foreground();
  assert.equal(a.idle(90000),false);
  a.minimize(90001);
  assert.equal(a.idle(90002),false);
  a.hide(91000);
  assert.equal(a.releasable,true);
  assert.equal(a.idle(102999),false);assert.equal(a.idle(103000),true);
  a.foreground();assert.equal(a.releasable,false);assert.equal(a.idle(230000),false);
});
test('automatic installation yields to drafts, full-screen interaction, consent, file and remote work', () => {
  const state = {id:'self'};
  const idle = {state,automatic:true};
  assert.ok(canRestart(idle));
  assert.ok(!canRestart({automatic:true}));
  for (const flag of ['active','editing','held','visible']) assert.ok(!canRestart({...idle,[flag]:true}));
  for (const field of [
    {verificationOpen:true},{pairCodeRequest:{}},{kvm:{active:true}},{remote:{credential:true}},
    {remote:{setting:true}},{remote:{host:{pending:[{}]}}},{remote:{incoming:[{state:'waiting'}]}},
    {remote:{controller:{state:'active'}}},{pairs:[{}]},{desktop:{prompts:[{}]}},{error:'core_unavailable'},
    {modules:{views:{'server-ops':{pairs:[{}]}}}},{modules:{views:{'server-ops':{requests:[{state:'shown'}]}}}},
    ...['offered','sending','receiving','preparing','retrying','transferring','unknown'].map(state=>({transfers:[{state}]})),
  ]) assert.equal(canRestart({...idle,state:{...state,...field}}),false);
  const done = ['completed','failed','cancelled','declined','expired','paused'].map(state=>({state}));
  assert.ok(canRestart({...idle,state:{...state,transfers:done,remote:{controller:{state:'ended'}}}}));
  assert.ok(canRestart({state,visible:true,automatic:false}));
});

test('an unattended restart keeps a saved overdue reminder, and yields to edits or storage failures', t => {
  const { FocusedDesktop } = require('../ui/app/focused-desktop.cjs');
  const { EventEmitter } = require('node:events');
  const directory = scratch(t);
  let alerts = 0;
  const start = () => new FocusedDesktop({ directory, screen:new EventEmitter(), manageWindow:false,
    changed:()=>{}, attention:()=>{ alerts++; }, now:()=>10000 });
  const desktop = start();
  t.after(()=>desktop.close());
  desktop.replaceTodos([{id:7,text:'pending',done:false,dueAt:1000}]);
  desktop.tick();
  const state = {id:'self',desktop:desktop.state()};
  const idle = {state,automatic:true,restorePrompts:()=>desktop.canRestorePrompts()};
  assert.deepEqual(state.desktop.prompts,[7]);
  assert.equal(alerts,1);
  assert.ok(canRestart(idle));
  for (const flag of ['active','editing','held','visible']) assert.ok(!canRestart({...idle,[flag]:true}));
  const restored = start();
  t.after(()=>restored.close());
  restored.tick();
  assert.deepEqual(restored.state().prompts,[7]);
  assert.deepEqual(restored.state().todos,state.desktop.todos);
  assert.equal(alerts,1);
  assert.ok(!canRestart({...idle,state:{...state,desktop:{error:'desktop_storage_failed'}}}));
  for (const raw of ['[]','{']) {
    writeFileSync(desktop.todoFile,raw);
    assert.ok(!canRestart(idle));
    assert.equal(readFileSync(desktop.todoFile,'utf8'),raw);
  }
});

test('ambient status stays anonymous and does not imply consent when several peers exist', () => {
  const peers = [{id:'one',online:true,path:'direct',rtt_ms:1.51,name:'private_name'}, {id:'two',online:false}];
  const s = {peers,transfers:[{state:'offered',names:['private_file']}],clipboard:{enabled:true,text:'private_clip'}};
  const prefs = {metric:'link',dock:'top',workload:'economy'};
  assert.equal(compact(s,prefs).link,'multiple');
  const a = compact({...s,sharing:{peer:'one'}},prefs);
  assert.equal(a.link,'direct');
  assert.equal(a.delay,2);
  assert.ok(a.reduce && a.clip && a.live===1);
  assert.doesNotMatch(JSON.stringify(a),/private|one|two/);
  assert.equal(compact({...s,sharing:{peer:'two'}},prefs).link,'offline');
  assert.equal(compact({...s,error:'core_unavailable'},prefs).link,'error');
});

test('only expose supported remote control directions and leave legacy peers negotiable', async () => {
  const {remoteTargetSupported: allowed} = await import('../ui/island/remote-target.ts');
  for (const from of ['win32','darwin','linux']) {
    assert.equal(allowed(from,'darwin'),true);
    assert.equal(allowed(from,'linux'),true);
    assert.equal(allowed(from,'win32'),true);
    assert.equal(allowed(from,'android'),false);
    assert.equal(allowed(from,undefined),true);
  }
});

test('docked island fully hides without a mouse target and stays hidden for unrelated work',()=>{
  const {compactHidden,received}=require('../ui/app/island-geometry.cjs');
  const blank=compact({peers:[],transfers:[]},{dock:'top',autoHide:true});
  assert.equal(compactHidden(blank,{}),true);
  for(const flag of ['moving','offering','preview'])assert.equal(compactHidden(blank,{[flag]:true}),false);
  for(const dock of ['left','right','floating'])assert.equal(compactHidden({...blank,dock},{}),false);
  assert.equal(compactHidden({...blank,autoHide:false},{}),false);
  assert.equal(compactHidden({...blank,remoteActive:true},{}),false);
  const remote=interactive=>compact({remote:{incoming:[{state:'approved',interactive}]}},{dock:'top',autoHide:true});
  assert.equal(compactHidden(remote(true),{}),true);
  assert.equal(compactHidden(remote(false),{}),false);
  const activity=transfer=>compact({transfers:[transfer]},{dock:'top',autoHide:true});
  const incoming=activity({direction:'receive',state:'offered'});
  const done=activity({direction:'receive',state:'completed',updated:101});
  assert.equal(received(blank,incoming),true);
  assert.equal(received(incoming,incoming),false);
  assert.equal(received(incoming,done),true);
  assert.equal(received(done,done),false);
  assert.equal(received(undefined,done),false);
  assert.equal(received(blank,activity({direction:'send',state:'offered'})),false);
});
test('drag positions survive restart, handle negative coordinates, unplugging and a top menu bar',t=>{
  const {frame,dropped}=require('../ui/app/island-geometry.cjs');
  const folder=scratch(t);
  const prefs=new Preferences(folder,'darwin');
  const screen={id:22,workArea:{x:-1680,y:24,width:1680,height:1000}};
  assert.equal(prefs.value.autoHide,true);
  const moved=dropped({x:-500,y:570},screen);
  assert.equal(moved.dock,'floating');prefs.save(moved);
  const restored=new Preferences(folder,'darwin');
  assert.deepEqual(frame(screen.workArea,restored.value),{x:-500,y:570,width:212,height:36});
  const other={x:0,y:0,width:720,height:400};
  const position=frame(other,restored.value,true);
  assert.ok(position.x>=0&&position.x+position.width<=720&&position.y+position.height<=400);
  const pinned=dropped({x:-300,y:44},screen);
  assert.equal(pinned.dock,'top');
  assert.deepEqual(frame(screen.workArea,{...pinned,hover:true},true),{x:-300,y:24,width:212,height:66});
  for(const placement of [{x:.5,y:1,display:22,extra:true},{x:-1,y:.3,display:22},{x:1,y:NaN,display:22},[]]){
    assert.throws(()=>validate({placement}),/invalid_request/);
  }
  restored.save({dock:'top'});assert.equal(restored.value.placement,null);
});
