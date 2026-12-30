'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const vm=require('node:vm')
const {layout,calculate}=require('../ui/app/island-studio/modules.js')
const {workspaceView,publicStatus}=require('../ui/app/island-studio/island-view.cjs')
const {createQuickChat}=require('../ui/app/island-studio/island-chat.cjs')
const {ModelProfiles}=require('../ui/app/model-profiles.cjs')
const {presentation,visiblePages}=require('../ui/app/workspace-settings.cjs')
const defaults=['todo','alerts','clip','files']
const pages=[...defaults,'ai','site','ssh','tools']

test('the desktop and island share the same order and four default pages',()=>{
  assert.deepEqual(layout(),{panes:['tasks','alerts','clip','files'],width:584})
  for(let n=1;n<=8;n++){
    const prefs={order:pages.toReversed(),hide:pages.slice(n),locale:'en-US'}
    const expected=visiblePages(prefs)
    const workspace=workspaceView(presentation(prefs,{},'en-US'),false)
    assert.deepEqual(workspace.pages,expected)
    assert.deepEqual(layout(workspace.pages).panes,expected.map(id=>id==='todo'?'tasks':id))
    assert.equal(layout(workspace.pages).width,584)
  }
  assert.deepEqual(layout(['__proto__','invalid','ai','ai','clip']).panes,['ai','clip'])
  assert.deepEqual(layout([]).panes,['tasks'])
})

test('SSH view shares sanitized dock metrics, hides locked readings and never accepts stale zeros',()=>{
  const privateFields={password:'do-not-forward',key:'key-data',url:'https://example.test/credentials'}
  const source={...privateFields,pages,language:'ja-JP',servers:[
    {...privateFields,name:'East\u0000',cpu:2.6,ram:0,disk:101},
    {name:'West',cpu:0,ram:30,disk:50,stale:true},
    {name:'North',cpu:0,ram:30,disk:50,online:false},
    {name:'South',failed:true,cpu:87,ram:92,disk:96,error:'private'}
  ]}
  const projection=workspaceView(source,false)
  assert.deepEqual(projection,{language:'ja-JP',pages,todoPreset:'none',locked:false,servers:[
    {name:'East',cpu:3,ram:0,disk:null},
    {name:'West',cpu:null,ram:null,disk:null},
    {name:'North',cpu:null,ram:null,disk:null},
    {name:'South',failed:true,cpu:null,ram:null,disk:null}
  ]})
  assert.deepEqual(workspaceView({...source,pages:defaults},false).servers,[])
  assert.deepEqual(workspaceView(source,true).servers,[])
  assert.deepEqual(workspaceView({pages:['constructor','site','site']},false).pages,['site'])
})

test('site health does not expose paths or classify a stale or first failed check as a new incident',()=>{
  const now=1700000000000
  const site={url:'https://account:secret@example.test/private?token=a#secret',status:'healthy',checked:now}
  const projection=publicStatus([site,{...site,checked:now-75001},{...site,status:'timeout'},
    {...site,status:'timeout',alerted:true},{...site,expires:now},{url:'file:///private'}],false,now)
  assert.deepEqual(projection,['healthy','waiting','waiting','issue','waiting'].map(state=>({name:'example.test',state})))
  assert.equal(publicStatus([site],true,now)[0].state,'waiting')
})

test('the calculator handles decimal math, precedence and signs without evaluating input as code',()=>{
  for(const [question,answer] of [['1 + 2 × 3','7'],['(2+3)÷(-4)','-1.25'],['0.1+.2','0.3'],['−8 - (-9)','1'],['2e+2×3','600']])
    assert.equal(calculate(question),answer)
  for(const question of ['0/0','1/0','2**3','()','(1+2','1x','1.00.2','3e999','3.'.repeat(90),'Date.now()','1;process.exit(1)',null])
    assert.equal(calculate(question),null)
})

test('four locales have the same island and nested message keys',()=>{
  const context={window:{}}
  vm.runInNewContext(fs.readFileSync(require.resolve('../ui/app/island-studio/locale.js'),'utf8'),context)
  const dictionary=context.window.StudioLocale
  assert.deepEqual(Object.keys(dictionary),['zh-CN','zh-TW','en-US','ja-JP'])
  const keys=(object,path='')=>Object.entries(object).flatMap(([key,value])=>{
    if(typeof value==='object')return keys(value,path+key+'.')
    assert.ok(typeof value==='string'&&value.trim(),path+key)
    return [path+key]
  })
  const labels=keys(dictionary['zh-CN'])
  for(const [locale,copy] of Object.entries(dictionary)){
    assert.equal(copy.language,locale)
    assert.deepEqual(keys(copy),labels)
    for(const id of layout(pages).panes)assert.ok(copy[id],id)
    for(const id of ['ai','site','ssh','tools']){
      assert.ok(copy[id+'Title'])
      assert.ok(copy[id+'Hint'])
    }
  }
  assert.equal(dictionary['zh-CN'].ram,'内存')
  assert.equal(dictionary['en-US'].ram,'RAM')
})

function harness(){
  const calls=[],aborts=[],text=[]
  const model={name:'Local',url:'https://private.test',protocol:'chat',id:'model-01',hasKey:true,encrypted:'sealed',models:['test']}
  let allowed=true
  const service={
    status:()=>({profiles:[model],selected:{profileId:model.id,model:'test'}}),
    chat:async(job,emit)=>{
      calls.push(job)
      emit({id:job.id,type:'chunk',text:'Full ',reasoning:'private'})
      emit({id:job.id,type:'chunk',text:'reply'})
    },
    abort:id=>aborts.push(id)
  }
  const chat=createQuickChat({models:()=>service,allowed:()=>allowed,emit:e=>text.push(e)})
  return {chat,calls,model,text,service,aborts,deny(){allowed=false}}
}

test('chat projects only a display profile, requires explicit model continuity and bounds conversation memory',async()=>{
  const {chat,calls,model}=harness()
  const info=chat.profile()
  assert.deepEqual(Object.keys(info).sort(),['model','name','revision'])
  assert.doesNotMatch(JSON.stringify(info),/private|sealed|model-01|https:/)
  await assert.rejects(chat.send(' ',info.revision),/invalid_request/)
  await assert.rejects(chat.send('x'.repeat(8001),info.revision),/invalid_request/)
  for(let i=0;i<8;i++){
    const response=await chat.send(' Question '+i+' ',info.revision)
    assert.deepEqual(response,{revision:info.revision,text:'Full reply'})
  }
  assert.equal(calls.at(-1).messages.length,13)
  assert.equal(calls.at(-1).messages[0].content,'Question 1')
  model.url='https://different.test'
  await assert.rejects(chat.send('private question',info.revision),/model_changed/)
  assert.equal(calls.length,8)
  const next=chat.profile()
  assert.notEqual(next.revision,info.revision)
  await chat.send('new question',next.revision)
  assert.deepEqual(calls.at(-1).messages,[{role:'user',content:'new question'}])
})

test('lock or disabling a module cancels a stream, blocks stale replies and clears the model session',async()=>{
  const {chat,service,aborts,text,deny}=harness()
  let deliver,finish
  service.chat=({id},emit)=>new Promise(resolve=>{
    deliver=()=>emit({type:'chunk',id,text:'private'})
    finish=resolve
  })
  const {revision}=chat.profile()
  const request=chat.send('Waiting',revision)
  assert.equal(chat.busy,true)
  await assert.rejects(chat.send('Duplicate',revision),/model_busy/)
  deny()
  deliver()
  finish()
  await assert.rejects(request,/chat_locked/)
  assert.equal(aborts.length,1)
  assert.equal(chat.busy,false)
  assert.deepEqual(text,[])
  assert.throws(()=>chat.profile(),/chat_locked/)
})

test('actual ModelProfiles validation accepts island requests and strips private reasoning',async()=>{
  const model=new ModelProfiles({kimi:{
    available:()=>true,status:()=>({configured:true,model:'test',region:'cn'}),
    chat:async({id,messages},emit)=>{
      assert.deepEqual(messages,[{role:'user',content:'Ping'}])
      emit({type:'chunk',id,text:'Pong',reasoning:'hidden'})
      await new Promise(resolve=>setTimeout(resolve,110))
      return {completed:true}
    },
    active:new Map(),abort:()=>{}
  },directory:__dirname})
  model.read=()=>({profiles:[],selected:null})
  const chunks=[]
  const chat=createQuickChat({models:()=>model,allowed:()=>true,emit:data=>chunks.push(data)})
  const {revision}=chat.profile()
  assert.deepEqual(await chat.send('Ping',revision),{revision,text:'Pong'})
  assert.deepEqual(chunks,[{revision,text:'Pong'}])
})

test('login redirects show homepage latency; blocked, offline and old probes cannot fake a healthy result',()=>{
  const now=100000, site={mode:'http',url:'https://example.org/login',checked:now,status:'healthy',code:303,loginRedirect:true,responseMs:41}
  const [online,limited,stale]=publicStatus([site,{...site,status:'auth',code:403,alerted:true},{...site,checked:1}],false,now)
  assert.deepEqual(online,{name:'example.org',state:'healthy',responseMs:41})
  assert.deepEqual(limited,{name:'example.org',state:'restricted',responseMs:41})
  assert.deepEqual(stale,{name:'example.org',state:'waiting'})
  assert.deepEqual(publicStatus([site],true,now),[stale])
})
