'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {supportURL}=require('../ui/app/desktop-support.cjs');
const {languageFor,Preferences,presentation,visiblePages,linkDelay}=require('../ui/app/workspace-settings.cjs');
const {display,build,productVersion,releaseTag,matches}=require('../ui/app/product-version.cjs');
const {updateNotification}=require('../ui/app/updates.cjs');

test('user facing release names do not expose anti-rollback counters',()=>{
  assert.equal(productVersion,require('../package.json').version);
  assert.ok(build>109);
  assert.equal(display(110),'V1.1');
  assert.equal(display(111),'V1.2');
  assert.equal(display(112),'V1.3');
  assert.equal(display(113),'V1.3.1');
  assert.equal(display(114),'V1.4');
  assert.equal(display(115),'V1.4.1');
  assert.equal(display(116),'V1.4.2');
  for (const tag of ['v1.4.2', 'notchshare-v116']) {
    assert.equal(matches(releaseTag(tag), {version: 116, product_version: '1.4.2'}), true);
    assert.equal(matches(releaseTag(tag), {version: 115, product_version: '1.4.1'}), false);
  }
  for (const tag of ['v1.4.1', 'notchshare-v115']) {
    assert.equal(matches(releaseTag(tag), {version: 115, product_version: '1.4.1'}), true);
  }
  for (const tag of ['v1.4.0', 'notchshare-v114']) {
    assert.equal(matches(releaseTag(tag), {version: 114, product_version: '1.4.0'}), true);
    assert.equal(matches(releaseTag(tag), {version: 113, product_version: '1.3.1'}), false);
  }
  for (const tag of ['v1.3.1', 'notchshare-v113']) {
    assert.equal(matches(releaseTag(tag), {version: 113, product_version: '1.3.1'}), true);
  }
  for (const tag of ['v1.3.0', 'notchshare-v112']) {
    assert.equal(matches(releaseTag(tag), {version: 112, product_version: '1.3.0'}), true);
  }
  assert.equal(display(111,'1.1.1'),'V1.1.1');
  assert.match(updateNotification('en-US',110).body,/V1\.1 /);
  assert.match(updateNotification('zh-CN',111,true,'1.2.0').body,/V1\.2 已/);
  assert.match(updateNotification('ja-JP',110).body,/を検証/);
  assert.match(updateNotification('zh-TW',110).body,/通過驗證/);
  const release={version:110,product_version:'1.1.0'};
  assert.equal(matches(releaseTag('notchshare-v110'),release),true);
  assert.equal(matches(releaseTag('v1.1.0'),release),true);
  for(const tag of ['notchshare-v109','v01.1.0','v1.2.0','v1.1','v1.1.0-beta','notchshare-v9007199254740992',null,{},'v1.1.0/']){
    assert.equal(matches(releaseTag(tag),release),false);
  }
  assert.equal(matches(releaseTag('v1.1.0'),{version:110}),false);
});

test('system preference, manually chosen locale and eight page preferences survive a restart',t=>{
  for(const [raw,expected] of Object.entries({'zh_Hant_HK':'zh-TW','zh-Hans':'zh-CN','zh-SG':'zh-CN','ja':'ja-JP','en-GB':'en-US','fr-FR':'en-US'}))
    assert.equal(languageFor('system',raw),expected);
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ns-settings-'));
  t.after(()=>{fs.rmSync(path.join(dir,'workspace-settings.json'),{force:true});fs.rmdirSync(dir);});
  const prefs=new Preferences(dir,'win32');
  assert.deepEqual(visiblePages(prefs.value),['todo','alerts','clip','files','ai','site']);
  assert.equal(presentation(prefs.value,null,'en').language,'en-US');
  prefs.save({locale:'zh-CN',hide:[],dock:'right'});
  const next=new Preferences(dir,'win32');
  assert.equal(presentation(next.value,null,'en').language,'zh-CN');
  assert.equal(visiblePages(next.value).length,8);
  assert.equal(next.value.dock,'right');
  assert.throws(()=>next.save({locale:'invalid'}),/invalid_request/);
  assert.throws(()=>next.save({hide:next.value.order}),/invalid_request/);
  next.save({hide:['todo','clip','tools'],locale:'system'});
  const after=new Preferences(dir,'win32');
  assert.deepEqual(visiblePages(after.value),['alerts','files','ai','site','ssh']);
  assert.equal(presentation(after.value,null,'ja').language,'ja-JP');
});

test('link indicator prefers the selected peer and ignores unknown readings',()=>{
  const peers=[{id:'a',online:true,rtt_ms:0},{id:'b',online:true,rtt_ms:101},{id:'c',online:false,rtt_ms:999}];
  assert.equal(linkDelay({peers}),101);
  assert.equal(linkDelay({peers,sharing:{peer:'a'}}),0);
  assert.equal(linkDelay({peers,error:'core_unavailable'}),null);
  assert.equal(linkDelay({peers:[{online:true,rtt_ms:-1},{online:true,rtt_ms:null}]}),null);
});

test('feedback requires deliberate review and uses only the canonical GitHub repository',()=>{
  const sample={target:'issue',type:'bug',title:'Tabs & panels #42',detail:'First\nSecond',consent:true};
  const url=new URL(supportURL({...sample,token:'ignored',url:'https://invalid.example'}));
  assert.equal(url.origin,'https://github.com');
  assert.equal(url.pathname,'/WuLan-creator/NotchShare-OSS/issues/new');
  assert.equal(url.searchParams.get('title'),'[Bug] Tabs & panels #42');
  assert.equal(url.searchParams.get('body'),'First\nSecond');
  assert.equal(url.searchParams.size,2);
  assert.equal(new URL(supportURL({target:'signin'})).searchParams.get('return_to'),'/WuLan-creator/NotchShare-OSS/issues');
  for(const target of ['signup','security','license','guide','connect','issues','web','english','upstream']){
    assert.equal(new URL(supportURL({target})).origin,'https://github.com');
  }
  for(const change of [{consent:false},{title:'  '},{type:'prototype'},{target:'constructor'},{target:'file:///x'},{detail:'https://private.example'},{detail:'server 192.0.2.1'},{detail:'密码：占位符'},{detail:'x'.repeat(421)}]){
    assert.throws(()=>supportURL({...sample,...change}),/invalid_request/);
  }
});
