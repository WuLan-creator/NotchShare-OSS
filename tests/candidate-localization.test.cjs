'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');

const locales=['zh-CN','zh-TW','en-US','ja-JP'];
test('shared desktop labels follow language changes without reloading remote or transfer state',async t=>{
  const original=global.document;
  t.after(()=>{if(original===undefined)delete global.document;else global.document=original;});
  const catalog=await import('../ui/island/candidate-text.ts');
  const {labels,states,errors,errorText,candidateLocale,captchaRefreshOutcomes,widgetLabels}=catalog;
  const element={lang:''};
  global.document={documentElement:element};
  const knownLabels=['远程控制','遠端控制','Remote control','リモート操作'];
  const knownStates=['传输中','傳輸中','Transferring','転送中'];
  const collections=['labels','states','errors','updateStates','moduleLabels','moduleStates','serverOpsStates',
    'captchaRefreshOutcomes','islandLabels','serverStatusLabels','widgetLabels','attachmentStates'];
  const inspect=(value,key,english)=>{
    if(typeof value==='object'){
      assert.ok(value&&Object.keys(value).length,key);
      for(const [name,child] of Object.entries(value))inspect(child,key+'.'+name,english);
    }else{
      assert.ok(typeof value==='string'&&value.trim(),key);
      if(english)assert.doesNotMatch(value,/\p{Script=Han}/u,key);
    }
  };
  for(const i of [0,2,1,3,0]){
    element.lang=locales[i];
    assert.equal(candidateLocale(),locales[i]);
    assert.equal(labels.remote,knownLabels[i]);
    assert.equal(states.transferring,knownStates[i]);
    assert.equal(widgetLabels.locale,locales[i]);
    assert.equal(widgetLabels.week.length,7);
    assert.equal(captchaRefreshOutcomes.timed_out.title,catalog.moduleLabels.refreshTimedOut);
    assert.equal(errorText('clipboard_paused'),errors.clipboard_paused);
    assert.equal(errorText('unknown private error'),labels.failed);
    assert.equal(errorText('__proto__'),labels.failed);
    for(const name of collections)inspect(catalog[name],name,i===2);
  }
  for(const [lang,expected] of [['en-GB','en-US'],['zh-HK','zh-TW'],['zh-Hant','zh-TW'],['zh-Hans','zh-CN'],['ja','ja-JP'],['fr','en-US']]){
    element.lang=lang;
    assert.equal(candidateLocale(),expected);
  }
});

test('ID and invitation strings are complete in all four languages',()=>{
  const keys=(tree,prefix='')=>Object.entries(tree).flatMap(([key,value])=>{
    if(typeof value==='object')return keys(value,prefix+key+'.');
    assert.ok(typeof value==='string'&&value.trim(),prefix+key);
    return prefix+key+' '+(value.match(/\{\{[^}]+\}\}/g)||[]).sort().join(',');
  }).sort();
  const messages=locales.map(locale=>{
    const {pairMethods,devicePair}=JSON.parse(fs.readFileSync(path.join(__dirname,'../ui/eisland/i18n',locale+'.json'),'utf8'));
    assert.ok(pairMethods.byId&&pairMethods.byInvite&&pairMethods.crossNetwork&&pairMethods.local);
    assert.match(devicePair.switchWarning,/\{\{name\}\}/);
    return keys({pairMethods,devicePair});
  });
  for(const catalog of messages.slice(1))assert.deepEqual(catalog,messages[0]);
});
