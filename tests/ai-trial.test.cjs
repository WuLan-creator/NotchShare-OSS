'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {AiTrial, TRIAL, LOCAL, trialMessages} = require('../ui/app/ai-trial.cjs');
const {ModelProfiles} = require('../ui/app/model-profiles.cjs');
const {createQuickChat} = require('../ui/app/island-studio/island-chat.cjs');
const {createLocalChat} = require('../ui/app/island-studio/local-chat.cjs');

function fixture(t, implementation) {
  const tmp = fs.realpathSync(os.tmpdir());
  const directory = fs.mkdtempSync(path.join(tmp, 'notch-ai-test-'));
  const calls = [], updates = [];
  const fetch = async (url, options) => {
    calls.push({url,options});
    return implementation(new URL(url).pathname, options);
  };
  const makeTrial = () => new AiTrial({directory, fetch, locale:()=>'zh-CN'});
  const trial = makeTrial();
  const kimi = {available:()=>false, status:()=>({}), active:new Map(), abort:()=>{}};
  const local = createLocalChat({context:()=>({language:'en-US'}), discover:false});
  const models = new ModelProfiles({directory,kimi,local,trial,changed:s=>updates.push(s)});
  t.after(()=>{
    models.close();
    assert.equal(fs.realpathSync(directory),directory);
    assert.equal(path.dirname(directory),tmp);
    assert.match(path.basename(directory),/^notch-ai-test-[a-zA-Z0-9]{6}$/);
    fs.rmSync(directory,{recursive:true,force:true});
  });
  return {trial, models, updates, calls, directory, makeTrial};
}
const q = content => ({role:'user',content});
const a = content => ({role:'assistant',content});
const status = remaining => Response.json({available:true,limit:10,remaining,mode:'lifetime'});
test('the island can type and send on a selected trial without waiting for other accounts or a slow first quota check',async t=>{
  let finish;
  const remote=new Promise(resolve=>{finish=resolve;});
  const {models,trial,calls}=fixture(t,path=>path.endsWith('/status')?remote:stream(chunk('ready')+'data: [DONE]\n\n'));
  models.select({profileId:TRIAL,model:'NotchShare'});
  let reads=0;
  models.codex={profile:()=>null,refresh:()=>{reads++;return Promise.resolve();},view:()=>({})};
  const chat=createQuickChat({models:()=>models,allowed:()=>true});
  for(let i=0;i<10;i++)await models.prepareIsland();
  const picked=chat.profile();
  assert.equal(picked.mode,TRIAL);
  assert.equal(reads,0);
  assert.equal(calls.length,1);
  assert.equal((await chat.send('test',picked.revision)).text,'ready');
  finish(status(10));await trial.reading;
  assert.equal(chat.profile().trial.remaining,9);
  assert.equal(reads,0);
});

test('an unresolved implicit account is checked before picking a different provider',async t=>{
  const {models,calls}=fixture(t,()=>status(5));
  let selected=null;
  models.codex={profile:()=>selected,refreshForChat:async()=>{
    await Promise.resolve();
    selected={id:'openai-chatgpt-account',name:'Testing',models:['test-model'],protocol:'responses',url:'https://example.org'};
  }};
  await models.prepareIsland();
  assert.equal(models.quickStatus().selected.profileId,selected.id);
  assert.equal(calls.length,0);
});
const chunk = text => 'data: '+JSON.stringify({choices:[{delta:{content:text},reasoning:'private'}]})+'\r\n\r\n';
function stream(body, remaining=9) {
  const bytes = Buffer.from(body);
  return new Response(new ReadableStream({start(controller) {
    for (let i=0;i<bytes.length;i+=2) controller.enqueue(bytes.subarray(i,i+2));
    controller.close();
  }}),{headers:{'Content-Type':'text/event-stream; charset=utf-8','X-Trial-Remaining':String(remaining),'X-Trial-Limit':'10'}});
}

test('the free trial is lazy, coalesces status checks and retains a private installation ID across restarts', async t=>{
  const {calls,models,trial,makeTrial,directory,updates}=fixture(t,()=>status(8));
  assert.equal(models.status().selected.profileId,TRIAL);
  assert.equal(calls.length,0);
  assert.deepEqual(fs.readdirSync(directory),[]);
  await Promise.all([models.prepare(),models.prepare(),trial.refresh(),trial.refresh()]);
  assert.equal(calls.length,1);
  assert.equal(calls[0].url,'https://ai.tendercctegiec.top/v1/status');
  assert.equal(calls[0].options.redirect,'error');
  assert.equal(calls[0].options.credentials,'omit');
  assert.equal(calls[0].options.method,'POST');
  const key=calls[0].options.headers.Authorization;
  assert.match(key,/^Bearer [a-f0-9]{64}$/);
  assert.equal(updates.at(-1).trial.remaining,8);
  assert.ok(!JSON.stringify(updates).includes(key.slice(7)));
  const restarted=makeTrial();
  await restarted.refresh();
  assert.equal(calls[1].options.headers.Authorization,key);
  assert.deepEqual(fs.readdirSync(directory),['ai-trial-id']);
  if(process.platform!=='win32')assert.equal(fs.statSync(path.join(directory,'ai-trial-id')).mode&0o077,0);
  restarted.close();
});

test('the trial accepts only three complete turns and bounded plain text, never system instructions or attachments',()=>{
  const history=Array.from({length:9},(_,i)=>[q('Q'+i),a('A'+i)]).flat();
  assert.deepEqual(trialMessages([{role:'system',content:'secret'},...history,q('new')]),[...history.slice(-6),q('new')]);
  assert.deepEqual(trialMessages([q('a'),a('x'.repeat(6000)),q('last')]),[q('last')]);
  assert.equal(trialMessages([q('😺'.repeat(2000))])[0].content.length,4000);
  assert.throws(()=>trialMessages([q('a'.repeat(2001))]),/model_trial_length/);
  assert.throws(()=>trialMessages([q('<attachment name="file">secret</attachment>')]),/model_trial_length/);
  assert.throws(()=>trialMessages([a('no prompt')]),/model_context/);
});

test('desktop streams split UTF-8, trims request fields and updates quota without persisting messages',async t=>{
  const {calls,models,updates,directory}=fixture(t,()=>stream(': ping\r\n\r\n'+chunk('你')+chunk('好😺')+'data: [DONE]'));
  const selection=models.status().selected;
  const output=[];
  await models.chat({id:'a',selection, messages:[{role:'system',content:'private'},{...q('hello'),key:'secret'}]},event=>output.push(event));
  assert.deepEqual(output.map(e=>e.text),['你','好😺']);
  assert.ok(output.every(e=>!e.reasoning));
  assert.equal(calls[0].url,'https://ai.tendercctegiec.top/v1/chat');
  assert.deepEqual(JSON.parse(calls[0].options.body),{locale:'zh-CN',messages:[q('hello')]});
  assert.equal(updates.at(-1).trial.remaining,9);
  assert.deepEqual(fs.readdirSync(directory),['ai-trial-id']);
});

test('the island gets only a display profile, the final reply and an exhausted-trial card state',async t=>{
  const {models,calls}=fixture(t,route=>route==='/v1/status'?status(1):stream(chunk('Last answer')+'data: [DONE]\n\n',0));
  await models.prepare();
  await models.trial.refresh();
  const deltas=[];
  const island=createQuickChat({models:()=>models,allowed:()=>true,emit:e=>deltas.push(e.text)});
  const profile=island.profile();
  assert.equal(profile.mode,TRIAL);
  assert.equal(profile.trial.remaining,1);
  assert.doesNotMatch(JSON.stringify(profile),/Bearer|https:|[a-f0-9]{64}/);
  const reply=await island.send('question',profile.revision);
  assert.deepEqual(deltas,['Last answer']);
  assert.equal(reply.text,'Last answer');
  assert.equal(reply.trial.remaining,0);
  assert.equal(calls.length,2);
});

test('quota errors, throttling and interrupted streams never fall through to a paid service',async t=>{
  const replies=[
    Response.json({error:'quota_exhausted',limit:10},{status:429}),
    Response.json({error:'rate_limited'},{status:429}),
    Response.json({error:'unavailable'},{status:503}),
    stream('data: {"error":"unavailable"}\n\n'),
    stream(chunk('partial')),
    new Response('<html>bad proxy</html>')
  ];
  const {models,calls}=fixture(t,()=>replies.shift());
  for (const err of ['model_trial_quota','model_trial_rate',...Array(4).fill('model_trial_unavailable')]) {
    await assert.rejects(models.chat({id:crypto.randomUUID(),messages:[q('test')]},()=>{}),e=>e.message===err);
    if(err==='model_trial_quota')assert.equal(models.status().trial.remaining,0);
  }
  assert.equal(calls.length,6);
  assert.ok(calls.every(({url})=>url==='https://ai.tendercctegiec.top/v1/chat'));
});

test('existing account, custom API and local modes keep control of their own questions',async t=>{
  const {models,calls}=fixture(t,()=>{throw Error('unexpected fetch');});
  const old=models.status().selected;
  const saved=models.save({name:'Existing',url:'http://127.0.0.1:11434/v1',models:['local-2'],protocol:'chat'});
  assert.equal(saved.selected.model,'local-2');
  await models.prepare();
  await assert.rejects(models.chat({id:'old',selection:old,messages:[q('private')]},()=>{}),/model_changed/);
  const account={id:'openai-chatgpt-account',models:['user-choice'],account:'codex'};
  models.codex={profile:()=>account,view:()=>({state:'signedIn'}),refresh:async()=>{}};
  assert.equal((await models.prepare()).selected.model,'local-2');
  models.select({profileId:account.id,model:account.models[0]});
  assert.equal((await models.prepare()).selected.model,'user-choice');
  models.select({profileId:LOCAL,model:'Local'});
  const replies=[];
  await models.chat({id:'local',messages:[q('2+2')]},event=>replies.push(event.text));
  assert.ok(replies.length);
  assert.equal(calls.length,0);
});

test('a late balance check cannot undo the decrement from a finished stream', async t=>{
  let resolveStatus;
  const pending=new Promise(resolve=>{resolveStatus=resolve;});
  const {models,trial}=fixture(t,route=>route==='/v1/status'?pending:stream(chunk('OK')+'data: [DONE]\n\n',1));
  const refresh=trial.refresh();
  await models.chat({id:'last',messages:[q('test')]},()=>{});
  resolveStatus(status(2));
  await refresh;
  assert.equal(trial.view().remaining,1);
});

test('manual status recovers from outages, honors daily rollover and never changes the selected profile',async t=>{
  let now=100;
  const replies=[
    new Response('x'.repeat(8200)),
    Response.json({available:true,limit:20,remaining:0,mode:'daily'}),
    Response.json({available:true,limit:20,remaining:20,mode:'daily'})
  ];
  const {models,calls,trial}=fixture(t,()=>replies.shift());
  trial.now=()=>now;
  models.select({profileId:LOCAL,model:'Local'});
  await models.prepare();
  assert.equal(calls.length,0);
  assert.equal((await models.prepare(true)).trial.available,false);
  await models.prepare(true);
  assert.equal(calls.length,1);
  now+=3100;
  const zero=await models.prepare(true);
  assert.equal(zero.selected.profileId,LOCAL);
  assert.deepEqual(zero.trial,{available:true,limit:20,remaining:0,mode:'daily'});
  now+=3100;
  const reset=await models.prepare(true);
  assert.equal(reset.trial.remaining,20);
  assert.equal(calls.length,3);
  assert.ok(calls.every(c=>c.url.endsWith('/status')));
});

test('no balance refresh while answering, no request for cancelled input', async t=>{
  let resume;
  const waiting=new Promise(resolve=>{resume=resolve;});
  const {calls,trial}=fixture(t,()=>waiting);
  await assert.rejects(trial.chat([q('cancel')],AbortSignal.abort(),()=>{}),/model_timeout/);
  const pending=trial.chat([q('first')],new AbortController().signal,()=>{});
  await assert.rejects(trial.chat([q('second')],new AbortController().signal,()=>{}),/model_busy/);
  await trial.refresh(true);
  assert.equal(calls.length,1);
  resume(stream(chunk('Hi')+'data: [DONE]\n\n',3));
  await pending;
  assert.equal(trial.view().remaining,3);
});

test('a corrupt installation identity does not lead to silent quota resets or online requests',async t=>{
  const {directory,calls,trial}=fixture(t,()=>status(10));
  fs.writeFileSync(path.join(directory,'ai-trial-id'),'bad');
  await trial.refresh();
  assert.equal(trial.view().available,false);
  await assert.rejects(trial.chat([q('test')],new AbortController().signal,()=>{}),/model_trial_storage/);
  assert.equal(calls.length,0);
  assert.equal(fs.readFileSync(path.join(directory,'ai-trial-id'),'utf8'),'bad');
});

test('lost login never selects a saved API and stale model requests cannot be sent',async t=>{
  const {models,calls}=fixture(t,()=>{throw Error('unexpected trial request')});
  models.fetch=async()=>{throw Error('unexpected provider request')};
  const configured=models.save({name:'Example',protocol:'chat',url:'http://127.0.0.1:11434/v1',models:['main']});
  const old={...configured.selected,contextId:configured.contextId};
  const profile={id:'openai-chatgpt-account',models:['main'],account:'codex'};
  let active=true;
  models.codex={profile:()=>active?profile:null,view:()=>({state:active?'signedIn':'signedOut'})};
  const account=models.select({profileId:profile.id,model:'main'});
  assert.notEqual(account.contextId,old.contextId);
  active=false;
  assert.equal(models.status().selected.profileId,LOCAL);
  await assert.rejects(models.chat({id:'old',selection:old,messages:[q('private')]},()=>{}),/model_changed/);
  const again=models.select(old);
  assert.notEqual(again.contextId,old.contextId);
  await assert.rejects(models.chat({id:'stale',selection:old,messages:[q('private')]},()=>{}),/model_changed/);
  assert.equal(again.contextId,models.status().contextId);
  assert.equal(calls.length,0);
});

test('losing an implicitly chosen account falls back to local and not the trial',t=>{
  const {models,calls}=fixture(t,()=>{throw Error('unexpected trial request')});
  const profile={id:'openai-chatgpt-account',models:['main'],account:'codex'};
  let active=true;
  models.codex={profile:()=>active?profile:null,view:()=>({state:active?'signedIn':'signedOut'})};
  assert.equal(models.status().selected.profileId,profile.id);
  active=false;
  assert.equal(models.status().selected.profileId,LOCAL);
  assert.equal(calls.length,0);
});

test('desktop history is segmented in both directions and older untagged messages stay local',async()=>{
  const {modelConversation}=await import('../ui/eisland/src/renderer/api/ai/notchModel.ts');
  const pair=id=>[{...q(id),modelContext:id},{...a(id),modelContext:id,finalized:true}];
  const now={...q('new'),modelContext:'active'};
  const history=[q('old'),a('old'),...pair('active'),...pair('other'),...pair('active'),now];
  for (const profileId of [LOCAL,TRIAL,'custom','openai-chatgpt-account']){
    const chosen={profileId,contextId:'active'};
    assert.deepEqual(modelConversation(history,chosen),[...pair('active'),now]);
    assert.deepEqual(modelConversation([q('old'),a('old'),now],chosen),[now]);
    assert.deepEqual(modelConversation([...pair('other'),now],chosen),[now]);
    assert.deepEqual(modelConversation(history,{profileId}),[now]);
  }
  assert.equal(modelConversation([...Array.from({length:8},()=>pair('active')).flat(),now],
    {profileId:TRIAL,contextId:'active'}).length,7);
});

test('trial and account setup strings cover all four UI locales',()=>{
  const catalog=lang=>require('../ui/eisland/i18n/'+lang+'.json').notchModels;
  const zh=catalog('zh-CN');
  for(const lang of ['zh-TW','en-US','ja-JP']){
    const translated=catalog(lang);
    for(const key of Object.keys(zh).filter(k=>/^trial|^account/.test(k)))assert.ok(translated[key],lang+'/'+key);
    for(const key of Object.keys(zh.errors).filter(k=>/^model_(trial|account)_/.test(k)))assert.ok(translated.errors[key],lang+'/'+key);
  }
});
