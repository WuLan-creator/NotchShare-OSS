'use strict';
const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CodexAccount, authorizationUrl, quotaWindows } = require('../ui/app/codex-account.cjs');

const authUrl = 'https://auth.openai.com/oauth/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A1455%2Fauth%2Fcallback';
const sample = (windowDurationMins, usedPercent) => ({ windowDurationMins, usedPercent, resetsAt: (Date.now() + 60000) / 1000 });

test('a fresh island with no account does not scan for an executable',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'notch-first-'));
  const account=new CodexAccount({directory,executable:()=>assert.fail('unrelated CLI lookup')});
  t.after(()=>{account.close();fs.rmdirSync(directory);});
  await account.refreshForChat();
  assert.equal(account.profile(),null);
});

test('island model readiness is independent of account usage windows',async t=>{
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'notch-ready-'));
  let complete,fetchCount=0;
  const quota=new Promise(resolve=>{complete=resolve;});
  const rpc=Object.assign(new EventEmitter(),{
    async initialize(){},close(){},
    async call(method){
      if(method==='account/read')return {account:{type:'chatgpt'}};
      if(method==='model/list'){fetchCount++;return {data:[{model:'chat-example'}]};}
      if(method==='account/rateLimits/read')return quota;
      throw Error('unexpected RPC');
    }
  });
  const account=new CodexAccount({directory,executable:()=>'/fixture/codex',connect:()=>rpc});
  fs.mkdirSync(account.home);
  t.after(()=>{complete({});account.close();fs.rmSync(directory,{recursive:true,force:true});});
  await Promise.all([account.refreshForChat(),account.refreshForChat()]);
  assert.equal(account.profile().models[0],'chat-example');
  assert.equal(fetchCount,1);
  assert(account.reading);
  await account.refreshForChat();
  complete({rateLimits:{secondary:sample(10080,10)}});
  await account.reading;
  assert.equal(account.view().limits.week.remaining,90);
  assert.equal(fetchCount,1);
});

test('quota windows are shown only for supported periods and never use another metering bucket', () => {
  const primary = sample(300, 4), secondary = sample(10080, 20);
  assert.deepEqual(quotaWindows({ rateLimits: { limitId:'codex',primary,secondary } }),
    { week:{ remaining:80,resetsAt:secondary.resetsAt*1000 } });
  const monthly = sample(43200, 10);
  assert.equal(quotaWindows({ rateLimitsByLimitId:{ codex:{ primary:monthly } } }).month.remaining,90);
  assert.deepEqual(quotaWindows({ rateLimits:{ limitId:'other', secondary } }),{});
  assert.deepEqual(quotaWindows({ rateLimits:{ secondary:{...secondary,resetsAt:0} } }),{});
});

test('only official HTTPS authorization with a loopback callback can open', () => {
  assert.equal(new URL(authorizationUrl(authUrl)).hostname,'auth.openai.com');
  for (const candidate of [authUrl.replace('auth.openai.com','example.org'),authUrl.replace('localhost','example.org'),
    authUrl.replace('https:','http:'),authUrl.replace('auth%2Fcallback','anything')]) {
    assert.throws(() => authorizationUrl(candidate),/model_account_auth/);
  }
});

test('official account login refreshes models and usage, streams sandboxed chat and signs out', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(),'notch-codex-account-'));
  let signedIn=false, opened;
  const messages=[];
  const rpc=Object.assign(new EventEmitter(),{
    async initialize(){},
    async call(method,params){
      messages.push({method,params});
      if(method==='account/read')return {account:signedIn?{type:'chatgpt'}:null};
      if(method==='account/login/start')return {type:'chatgpt',loginId:'flow-id',authUrl};
      if(method==='model/list')return {data:[{model:'codex-model', supportedReasoningEfforts:[{reasoningEffort:'high'}]}]};
      if(method==='account/rateLimits/read')return {rateLimits:{ secondary:sample(10080,25) }};
      if(method==='thread/start'){
        assert.equal(params.permissions,'notchshare-chat');
        assert.equal(params.modelProvider,'notchshare-openai-https');
        assert.equal(params.approvalPolicy,'never');
        assert.equal(params.sandbox,undefined);
        assert.deepEqual(params.environments,[]);
        assert.equal(params.cwd,account.cwd);
        return {thread:{id:'thread-1',ephemeral:true}};
      }
      if(method==='turn/start'){
        assert.equal(params.sandboxPolicy,undefined);
        setImmediate(()=>{
          rpc.emit('event',{method:'item/agentMessage/delta',params:{threadId:'thread-1',delta:'hello'}});
          rpc.emit('event',{method:'turn/completed',params:{threadId:'thread-1',turn:{status:'completed'}}});
        });
        return {turn:{id:'turn-1'}};
      }
      if(method==='account/logout'){signedIn=false;return {};}
      throw Error('unexpected RPC '+method);
    },
    close(){this.closed=true;this.emit('closed');},
  });
  const account = new CodexAccount({directory,executable:()=>'/fixture/codex',connect:()=>rpc,openExternal:async url=>{opened=url;}});
  t.after(()=>{account.close();fs.rmSync(directory,{recursive:true,force:true});});
  assert.equal((await account.login()).state,'signingIn');
  assert.equal(opened,authUrl);
  signedIn=true;
  rpc.emit('event',{method:'account/login/completed',params:{loginId:'flow-id',success:true}});
  await account.reading;
  assert.deepEqual(account.profile().models,['codex-model']);
  assert.equal(account.view().limits.week.remaining,75);
  const output=[];
  await account.chat('codex-model',[{role:'user',content:'say hello'}],'high',new AbortController().signal,text=>output.push(text));
  assert.deepEqual(output,['hello']);
  const start=messages.find(row=>row.method==='turn/start').params;
  assert.equal(start.threadId,'thread-1');
  assert.equal(start.effort,'high');
  await account.reading;
  assert.equal((await account.logout()).state,'signedOut');
  assert.equal(account.profile(),null);
  assert.deepEqual(account.view().limits,{});
});
