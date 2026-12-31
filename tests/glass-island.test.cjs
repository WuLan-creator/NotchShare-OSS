'use strict'
const {test}=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {createHash}=require('node:crypto')
const {Preferences,validate,presentation}=require('../ui/app/workspace-settings.cjs')
const {defaultTimes,sensorAlerts,LatencyNotices}=require('../ui/app/workspace-alerts.cjs')
const {chatShortcut}=require('../ui/app/chat-shortcut.cjs')
const {layout}=require('../ui/app/island-studio/modules.js')
const {workspaceView}=require('../ui/app/island-studio/island-view.cjs')
const {createQuickChat}=require('../ui/app/island-studio/island-chat.cjs')
const {createLocalChat,smallestLocalModel,answer}=require('../ui/app/island-studio/local-chat.cjs')

test('four PNG layers are byte-for-byte the supplied prototype artwork',()=>{
  const cat=fs.readFileSync(require.resolve('../ui/app/island-studio/cat.js'),'utf8')
  const rig=JSON.parse(cat.match(/^const CAT_ASSETS = (\{.*\});?$/m)[1])
  const expected={
    head:'271b6e940c80b4a8f9c2d376b837f4f1c1c3df3c0a6082274aea0268fe837e99',
    body:'83647d9f1589601950198ae8cb56278d352e272be43b6c6cd0a76b342b6b0c58',
    tail:'54b5a0ab8163a7fc8021b8b36b315763d4d82e8448332d7dabba62e44f100fe7',
    sclera:'35bc053606e459cc29d9b5fe5541d5224f5e738914047562e4b8878e650b6a2c'
  }
  for(const [part,digest] of Object.entries(expected)){
    const bytes=Buffer.from(rig[part].src.split(',').at(-1),'base64')
    assert.equal(createHash('sha256').update(bytes).digest('hex'),digest)
  }
})

test('island width stays fixed for every tab count and ignores unknown IDs',()=>{
  const pages=['todo','alerts','clip','files','ai','site','ssh','tools']
  for(let n=1;n<=8;n++)assert.equal(layout(pages.slice(0,n)).width,584)
  assert.equal(layout([...pages,'ai','test']).width,584)
})

test('telemetry respects each switch, stale samples, device identity, privacy and inclusive limits',()=>{
  const state={sshServers:[{name:'first',cpu:89,ram:20,disk:null},{name:'second',cpu:90,ram:92,disk:100},
    {name:'offline',online:false,cpu:99},{name:'stale',stale:true,ram:99}],
    peers:[{name:'local',rtt_ms:299,online:true},{name:'away',rtt_ms:300,online:true},{rtt_ms:600,online:false}]}
  const rows=sensorAlerts({},state)
  assert.deepEqual(rows.map(r=>[r.index,r.metric,r.value]),[[2,'cpu',90],[2,'ram',92],[2,'disk',100],[2,'latency',300]])
  for(const row of rows){
    const p={[row.metric+'Notices']:false}
    assert.deepEqual(sensorAlerts(p,state),rows.filter(r=>r.metric!==row.metric))
  }
  assert.equal(sensorAlerts({}, {...state,error:'core_unavailable'}).length,3)
  assert.deepEqual(sensorAlerts({}, {...state,siteV2:{locked:true}}),[])
  assert.deepEqual(workspaceView({pages:['alerts'],sensors:rows},true).sensors,[])
  assert.deepEqual(workspaceView({pages:['alerts'],sensors:rows},false).sensors,rows)
})

test('upgrades old preferences and persists ordering, default fallback, hotkey and reminder switches',t=>{
  const base=fs.realpathSync(os.tmpdir())
  const dir=fs.mkdtempSync(path.join(base,'ns-glass-'))
  t.after(()=>{
    assert.equal(path.dirname(fs.realpathSync(dir)),base)
    assert.match(path.basename(dir),/^ns-glass-[\w-]{6}$/)
    fs.unlinkSync(path.join(dir,'workspace-settings.json'));fs.rmdirSync(dir)
  })
  fs.writeFileSync(path.join(dir,'workspace-settings.json'),JSON.stringify({todoPreset:'min10',todoNotices:false}))
  const prefs=new Preferences(dir,'win32')
  assert.deepEqual(prefs.value.todoOptions,defaultTimes())
  const options=prefs.value.todoOptions.slice()
  options.splice(2,0,{id:'min30',enabled:true},{id:'min15',enabled:true})
  prefs.save({todoOptions:options,todoPreset:'min30',chatKey:'K',cpuNotices:false})
  const after=new Preferences(dir,'win32')
  assert.equal(after.value.todoPreset,'min30')
  assert.equal(after.value.chatKey,'K')
  const copy=workspaceView(presentation(after.value,{},'zh-CN'),false)
  assert.deepEqual(copy.todoOptions,options)
  assert.equal(copy.todoNotices,false)
  assert.equal(after.value.cpuNotices,false)
  after.save({todoOptions:options.map(row=>({...row,enabled:!['none','min30'].includes(row.id)}))})
  assert.equal(after.value.todoPreset,'min1')
  for(const invalid of [[],options.slice(1),options.map(row=>({...row,enabled:false})),
    [...options,{id:'min0',enabled:true}],[...options,{id:'min43201',enabled:true}],
    [...options,options[1]],[...options,{id:'min99',enabled:'true'}],[...options,{id:'minX',enabled:true}]]){
    assert.throws(()=>validate({todoOptions:invalid}))
  }
  assert.throws(()=>validate({chatKey:'Alt+F4'}))
  assert.throws(()=>validate({sensors:[]}))
})

test('accelerator rebinding avoids double registration and never unregisters another owner',()=>{
  const calls=[],keys=new Map()
  const s=chatShortcut({
    register(k,f){calls.push(k);if(k.endsWith('+K'))return false;keys.set(k,f);return true},
    unregister(k){assert.ok(keys.delete(k))}
  },()=>calls.push('focus'))
  const initial={chatKey:'Space',dock:'top'}
  s.configure(initial);s.configure(initial)
  const listener=keys.get('CommandOrControl+Alt+Space')
  listener()
  assert.deepEqual(calls,['CommandOrControl+Alt+Space','focus'])
  s.configure({...initial,chatKey:'K'});listener()
  assert.equal(s.ready,false);assert.equal(calls.length,3)
  s.configure({...initial,chatKey:'J'});assert.equal(s.ready,true)
  s.configure({...initial,dock:'off'});assert.equal(keys.size,0)
  s.configure(initial);s.configure({...initial,chatKey:'off'});s.release()
  assert.equal(keys.size,0)
})

test('offline helper answers on demand, never evaluates code, never crosses a model or lock change',async()=>{
  const context=()=>({language:'zh-CN',sensors:[{name:'B',metric:'cpu',value:94}]})
  let queries=0,locked=false
  const local=createLocalChat({context,discover:false,fetch:async()=>queries++})
  await local.prepare()
  let current=null
  const chat=createQuickChat({models:()=>current,allowed:()=>!locked,local})
  const {revision,mode}=chat.profile()
  assert.equal(mode,'basic-offline')
  assert.equal((await chat.send('计算 20% * 125',revision)).text,'25')
  assert.equal((await chat.send('25 公里是多少米',revision)).text,'25000 米')
  assert.match((await chat.send('服务器状态',revision)).text,/B · CPU 94%/)
  assert.equal(answer('in 2 days','en-US',[],new Date(2026,11,31)),'Saturday, January 2, 2027')
  assert.match(answer('process.exit(1)','en-US'),/model/)
  assert.equal(queries,0)
  current={status:()=>({profiles:[{id:'picked',name:'Demo'}],selected:{profileId:'picked',model:'user'}})}
  await assert.rejects(chat.send('do not forward',revision),/model_changed/)
  assert.equal(chat.profile().name,'Demo')
  locked=true
  assert.throws(()=>chat.profile(),/chat_locked/)
})

test('local model selection rejects cloud proxies, non-chat and heavy models, probing only on demand',async()=>{
  const entry={name:'chat:1b',size:800000000,details:{format:'gguf'}}
  const list={models:[{...entry,name:'embed'},{...entry,name:'chat:cloud'},{...entry,remote_host:'remote'},
    {...entry,name:'large',size:7000000000},{...entry,name:'../../path'},{...entry,details:{}}]}
  assert.equal(smallestLocalModel(list),'')
  list.models.push(entry)
  const calls=[]
  const local=createLocalChat({context:()=>({language:'en-US'}),fetch:async(url,body)=>{
    calls.push(url)
    if(url==='/api/tags')return list
    assert.equal(body.model,'chat:1b')
    assert.equal(body.stream,false)
    assert.equal(body.keep_alive,0)
    assert.deepEqual(body.messages,[{role:'user',content:'Hello'}])
    return {message:{content:'Local response'}}
  }})
  assert.deepEqual(calls,[])
  await Promise.all([local.prepare(),local.prepare()])
  const quick=createQuickChat({models:()=>null,allowed:()=>true,local})
  const p=quick.profile()
  assert.equal(p.name,'Ollama')
  assert.equal((await quick.send('Hello',p.revision)).text,'Local response')
  assert.deepEqual(calls,['/api/tags','/api/chat'])
})

test('reading a reminder is remembered across restarts without saving its content',async()=>{
  const {create}=require('../ui/app/island-studio/notice-memory.js')
  let raw=null,writes=0
  const open=()=>create(()=>raw,(_,value)=>{raw=value;writes++})
  const memory=open()
  for(const type of ['todo','site','request','sensor']){
    assert.equal(memory.take(type,'private-source-17'),true)
    assert.equal(memory.take(type,'private-source-17'),false)
  }
  await Promise.resolve()
  assert.equal(writes,1)
  assert.equal(raw.includes('private-source-17'),false)
  const after=open()
  assert.equal(after.take('site','private-source-17'),false)
  assert.equal(after.take('site','private-source-18'),true)
  after.reconcileSensors(new Set(['private-source-17']))
  assert.equal(after.take('sensor','private-source-17'),false)
  after.reconcileSensors(new Set())
  assert.equal(after.take('sensor','private-source-17'),true)
  after.forget('todo','private-source-17')
  assert.equal(after.take('todo','private-source-17'),true)
})

test('large simultaneous sets do not retrigger the first notice on every render',async()=>{
  const {create}=require('../ui/app/island-studio/notice-memory.js')
  let written
  const memory=create(()=>'{invalid',(_,data)=>{written=data})
  const rows=Array.from({length:800},(_,i)=>({id:'row'+i}))
  const key=item=>item.id
  assert.equal(memory.dueBatch(rows,key),rows[0])
  assert.equal(memory.dueBatch(rows,key),undefined)
  const extra={id:'next'}
  assert.equal(memory.dueBatch([...rows,extra],key),extra)
  await Promise.resolve()
  assert.ok(JSON.parse(written).length<=512)
})

test('a peer rename or reorder preserves the threshold episode without storing its id',()=>{
  const peer={id:'paired-device-id',name:'host',rtt_ms:305,online:true}
  const a=sensorAlerts({},{peers:[peer]})[0]
  const b=sensorAlerts({showName:false},{peers:[{}, {...peer,rtt_ms:390,name:'renamed'}]})[0]
  assert.equal(a.ref,b.ref)
  assert.notEqual(a.ref,peer.id)
  assert.equal(b.name,'')
  assert.equal(workspaceView({pages:['alerts'],sensors:[a]},false).sensors[0].ref,a.ref)
})

function latencyScenario(t){
  const base=fs.realpathSync(os.tmpdir())
  const dir=fs.mkdtempSync(path.join(base,'ns-latency-'))
  t.after(()=>{
    assert.equal(path.dirname(fs.realpathSync(dir)),base)
    assert.match(path.basename(dir),/^ns-latency-[\w-]{6}$/)
    fs.rmSync(path.join(dir,'latency-notices.json'),{force:true})
    fs.rmdirSync(dir)
  })
  const a={id:'test-peer-alpha',name:'Example A',online:true,rtt_ms:371}
  const b={id:'test-peer-beta',name:'Example B',online:true,rtt_ms:544}
  const pref=new Preferences(dir).value
  const state={peers:[a,b],sshServers:[{id:a.id,name:'Server',cpu:95}]}
  const [cpu,first,second]=sensorAlerts(pref,state)
  return {dir,pref,state,a,b,cpu,first,second}
}

test('acknowledging one latency incident survives restart and re-arms only on a healthy reading',t=>{
  const {dir,pref,state,a,b,cpu,first,second}=latencyScenario(t)
  let notices=new LatencyNotices(dir)
  assert.equal(notices.act('ack',first.ref,pref,state),true)
  assert.deepEqual(sensorAlerts(pref,state,notices),[cpu,second])
  notices=new LatencyNotices(dir)
  for(const frame of [{peers:[]},{peers:[{...a,online:false,rtt_ms:0}]},{peers:[{...a,stale:true,rtt_ms:12}]},
    {peers:[{...a,rtt_ms:null}]},{peers:[{...a,rtt_ms:-1}]},{peers:[{...a,rtt_ms:299}],siteV2:{locked:true}},
    {peers:[{...a,rtt_ms:20}],error:'core_unavailable'},{peers:[{...a,rtt_ms:300}]}]){
    notices.observe(frame)
    assert.deepEqual(sensorAlerts(pref,state,notices),[cpu,second])
  }
  const reordered={peers:[b,{...a,name:'Renamed',rtt_ms:589}]}
  notices.observe(reordered)
  const view=presentation(pref,reordered,'zh-CN',notices)
  assert.equal(view.sensors.length,1)
  assert.equal(view.sensors[0].ref,second.ref)
  assert.equal(view.delay,589)
  assert.deepEqual(workspaceView(view,false).sensors,view.sensors)
  notices.observe({peers:[{...a,rtt_ms:299}]})
  assert.deepEqual(sensorAlerts(pref,state,new LatencyNotices(dir)),[cpu,first,second])
  assert.equal(pref.muteUntil,0)
  assert.equal(pref.latencyNotices,true)
})

test('muting one device persists across recovery and can be undone without changing global preferences',t=>{
  const {dir,pref,state,a,b,cpu,first,second}=latencyScenario(t)
  const notices=new LatencyNotices(dir)
  notices.act('mute',second.ref,pref,state)
  const saved=fs.readFileSync(notices.file,'utf8')
  assert.deepEqual(JSON.parse(saved),[[second.ref,'mute']])
  const after=new LatencyNotices(dir)
  after.observe({peers:[a,{...b,rtt_ms:1}]})
  assert.deepEqual(sensorAlerts(pref,state,after),[cpu,first])
  const view=presentation({...pref,showName:false},{peers:[{...b,online:false},a]},'en-US',after)
  assert.deepEqual(view.mutedLatency,[{ref:second.ref,name:'',index:1}])
  assert.equal(workspaceView(view,false).mutedLatency,undefined)
  assert.deepEqual(after.muted(pref,{...state,siteV2:{locked:true}}),[])
  after.act('restore',second.ref,pref,{peers:[{...b,online:false}]})
  assert.deepEqual(sensorAlerts(pref,state,new LatencyNotices(dir)),[cpu,first,second])
  after.act('mute',first.ref,pref,state)
  after.reset()
  assert.deepEqual(new LatencyNotices(dir).muted(pref,state),[])
})

test('latency actions reject stale, forged, disabled and locked requests and fail safely on disk errors',t=>{
  const {dir,pref,state,a,first}=latencyScenario(t)
  const notices=new LatencyNotices(dir)
  for(const [action,id,settings,snapshot] of [
    ['ack',a.id],['mute','0123456789abcdef'],['restore',first.ref],['unknown',first.ref],
    ['mute',first.ref,{...pref,latencyNotices:false}],['ack',first.ref,pref,{...state,siteV2:{locked:true}}],
    ['ack',first.ref,pref,{peers:[{...a,online:false}]}],['mute',first.ref,pref,{peers:[{...a,rtt_ms:280}]}]
  ])assert.throws(()=>notices.act(action,id,settings??pref,snapshot??state),/invalid_request/)
  assert.equal(fs.existsSync(notices.file),false)
  notices.file=path.join(dir,'absent','latency-notices.json')
  assert.throws(()=>notices.act('mute',first.ref,pref,state),/storage_error/)
  assert.deepEqual(sensorAlerts(pref,state,notices),sensorAlerts(pref,state))
})
