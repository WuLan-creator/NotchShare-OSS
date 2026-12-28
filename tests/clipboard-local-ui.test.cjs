'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const vm=require('node:vm')

// A synthetic renderer and in-memory responses only. No Electron or system clipboard.
const scripts=['locale.js','clip-view.js'].map(name=>new vm.Script(
  fs.readFileSync(path.join(__dirname,'../ui/app/island-studio',name),'utf8'),{filename:name}))
const tick=()=>new Promise(resolve=>setImmediate(resolve))
const row={origin:'self',id:'local-id',at:Date.now(),mime:'text/plain',preview:'text <img onerror=bad> & note'}
const image={origin:'self',id:'local-image',at:Date.now(),mime:'image/png',bytes:2048}
const result=(rows=[],extra={})=>({ok:true,result:{rows,persistent:true,historyEnabled:true,enabled:false,...extra}})

function mount({reply=result(),locale='zh-CN',showName=true,actions={}}={}){
  const window={}, document={activeElement:null}, events={}, calls=[]
  const context=vm.createContext({window,document,setTimeout,clearTimeout})
  for(const script of scripts)script.runInContext(context)
  const el={classList:{add(){}},contains:()=>false,setAttribute(){},removeAttribute(){},
    addEventListener(name,fn){events[name]=fn},replaceChildren(){this.innerHTML=''},
    querySelector:()=>null,querySelectorAll:()=>[]}
  const api={
    list:async()=>reply,onChanged:fn=>{events.changed=fn},
    copy:async id=>{calls.push(['copy',id]);return {ok:true,result:true}},
    remove:async id=>{calls.push(['remove',id]);reply=result();return {ok:true,result:true}},
    clear:async()=>{calls.push(['clear']);reply=result();return {ok:true,result:true}},
    image:async()=>({ok:false}),...actions
  }
  const t=window.StudioLocale[locale]
  const view=window.mountClipView({el,api,t,showName})
  async function click(action,index=0,detail=0){
    const button={dataset:{clipAction:action},closest:()=>({dataset:{clipRow:String(index)}})}
    events.click({target:{closest:()=>button},detail})
    await tick()
  }
  return {el,view,words:t.clipWords,calls,click,changed:events.changed,set:r=>{reply=r}}
}

test('desktop labels explain independent local recording and sync in all four languages',async ()=>{
  const {collaborationStrings}=await import('../ui/eisland/src/renderer/components/workspace/collaboration-strings.ts')
  for(const locale of ['zh-CN','zh-TW','en-US','ja-JP']){
    const labels=collaborationStrings(locale)
    for(const key of ['clipRecord','clipRecordHint','clipSessionHint','clipSync','clipSyncHint']){
      assert.ok(labels[key]?.trim(),locale+' '+key)
      if(locale==='en-US')assert.doesNotMatch(labels[key],/\p{Script=Han}/u)
    }
    assert.notEqual(labels.clipRecord,labels.clipSync)
    assert.match(labels.clipRecordHint,/3/)
  }
})

test('all four locales explain local history when unpaired and differentiate a disabled recorder',async ()=>{
  for(const locale of ['zh-CN','zh-TW','en-US','ja-JP']){
    const m=mount({locale}),w=m.words
    await m.view.show()
    for(const label of [w.recordOn,w.paused,w.emptyHint,w.secure])assert.ok(m.el.innerHTML.includes(label))
    assert.ok(!m.el.innerHTML.includes(w.pausedHint))
    m.set(result([],{historyEnabled:false,persistent:false,enabled:true,peers:[{name:'Companion',online:true}]}))
    m.changed()
    await tick()
    for(const label of [w.recordOff,w.online,w.pausedHint,w.temporary])assert.ok(m.el.innerHTML.includes(label))
    assert.doesNotMatch(m.el.innerHTML,/undefined/)
    m.view.hide()
  }
})

test('history remains readable and reusable locally when sync is off, paused, or the peer goes offline',async ()=>{
  for(const state of [{},{historyEnabled:false},{enabled:true,error:'clipboard_paused'},
    {enabled:true,peers:[{name:'Mac',online:false}]}]){
    const m=mount({reply:result([row,image],state)})
    await m.view.show()
    assert.match(m.el.innerHTML,/text .*note/)
    assert.doesNotMatch(m.el.innerHTML,/<img|local-id|local-image/)
    assert.match(m.el.innerHTML,/clip-thumb/)
    assert.ok(m.el.innerHTML.includes(m.words.self))
    if(state.peers)assert.ok(m.el.innerHTML.includes(m.words.offline))
    await m.click('copy')
    await m.click('copy',1)
    assert.deepEqual(m.calls,[['copy',row.id],['copy',image.id]])
    assert.ok(m.el.innerHTML.includes(m.words.copied))
    await m.click('remove')
    assert.ok(m.el.innerHTML.includes(m.words.removed))
    assert.ok(!m.el.innerHTML.includes('onerror'))
    m.view.hide()
  }
})

test('history storage failure and peer name privacy do not erase local results',async ()=>{
  const peer={...row,id:'other-id',origin:'peer',source:'Private name',preview:'other device text'}
  const m=mount({showName:false,reply:result([row,peer],{enabled:true,peers:[{name:peer.source,online:true}],
    historyError:'clipboard_history_storage',persistent:false})})
  await m.view.show()
  for(const label of [m.words.problems.clipboard_history_storage,m.words.temporary,m.words.self,m.words.peer,peer.preview])
    assert.ok(m.el.innerHTML.includes(label))
  assert.doesNotMatch(m.el.innerHTML,/Private name/)
  await m.click('clear')
  assert.deepEqual(m.calls,[])
  await m.click('confirm')
  assert.deepEqual(m.calls,[['clear']])
  assert.doesNotMatch(m.el.innerHTML,/other device text/)
  m.view.hide()
})

test('lock purges text immediately and prevents a late pending read from repainting',async ()=>{
  const m=mount({reply:result([row])})
  await m.view.show()
  const delayed=Promise.withResolvers()
  m.set(delayed.promise)
  m.changed()
  m.changed(true)
  assert.ok(m.el.innerHTML.includes(m.words.locked))
  assert.doesNotMatch(m.el.innerHTML,/onerror|clip-pick/)
  delayed.resolve(result([row]))
  await tick()
  assert.doesNotMatch(m.el.innerHTML,/onerror|clip-pick/)
  m.set({...result([row]),error:'clipboard_locked',ok:false})
  m.changed(false)
  await tick()
  assert.ok(m.el.innerHTML.includes(m.words.locked))
  assert.doesNotMatch(m.el.innerHTML,/onerror|clip-pick/)
  m.set(result([row]))
  m.changed(false)
  await tick()
  assert.match(m.el.innerHTML,/clip-pick/)
  m.view.hide()
  assert.equal(m.el.innerHTML,'')
})

test('lock cancels an image click before a delayed restore can run',async ()=>{
  const m=mount({reply:result([image])})
  await m.view.show()
  await m.click('copy',0,1)
  m.changed(true)
  assert.doesNotMatch(m.el.innerHTML,/clip-thumb/)
  await new Promise(resolve=>setTimeout(resolve,575))
  assert.deepEqual(m.calls,[])
  m.view.hide()
})

test('offline double-click requests only a preview, lock drops the in-flight image and clears its canvas',async ()=>{
  const pending=Promise.withResolvers()
  const m=mount({reply:result([image]),actions:{
    image:(id,mode)=>{m.calls.push([id,mode]);return pending.promise}
  }})
  const canvas={hidden:false,isConnected:true,width:1,height:1}
  const lookup={'.clip-list':{scrollTop:0,querySelector:()=>null},button:{focus(){}},'.clip-large':canvas}
  m.el.querySelector=selector=>lookup[selector]??null
  m.el.querySelectorAll=()=>m.el.innerHTML.includes('clip-large')?[canvas]:[]
  await m.view.show()
  await m.click('copy',0,1)
  await m.click('copy',0,2)
  assert.match(m.el.innerHTML,/clip-large/)
  m.changed(true)
  pending.resolve({ok:true,result:{width:10,height:10,png:new Uint8Array(1)}})
  await tick()
  assert.deepEqual(m.calls,[[image.id,'large']])
  assert.ok(canvas.hidden&&canvas.width===0&&canvas.height===0)
  assert.ok(m.el.innerHTML.includes(m.words.locked))
  assert.doesNotMatch(m.el.innerHTML,/clip-large/)
  m.view.hide()
})
