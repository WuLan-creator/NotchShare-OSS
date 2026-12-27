'use strict'
// Exercise the actual sandboxed preload, tabs and native window boundaries with
// isolated fixtures. No user profile, model provider, website or core is used.
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const temp=fs.realpathSync(os.tmpdir())
if(!process.versions.electron) {
  const exe=process.env.NOTCH_TEST_ELECTRON || require('electron')
  const dir=fs.mkdtempSync(path.join(temp,'ns-modules-qa-'))
  try {
    const run=require('node:child_process').spawnSync(exe,[__filename,'--modules-qa'],{
      windowsHide:true,stdio:'inherit',timeout:60000,env:{...process.env,NOTCH_MODULES_TEST_DIR:dir}
    })
    if(run.error)throw run.error
    process.exitCode=run.status??1
  }finally{
    assert.equal(fs.realpathSync(dir),dir)
    assert.equal(path.dirname(dir),temp)
    assert.match(path.basename(dir),/^ns-modules-qa-[a-zA-Z0-9]{6}$/)
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:10})
  }
  return
}

const {app,ipcMain,screen}=require('electron')
assert.ok(process.argv.includes('--modules-qa'))
const profile=fs.realpathSync(process.env.NOTCH_MODULES_TEST_DIR)
assert.equal(path.dirname(profile),temp)
assert.match(path.basename(profile),/^ns-modules-qa-[a-zA-Z0-9]{6}$/)
assert.deepEqual(fs.readdirSync(profile),[])
app.enableSandbox()
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('disable-background-networking')
app.commandLine.appendSwitch('mute-audio')
app.commandLine.appendSwitch('disable-renderer-backgrounding')
app.commandLine.appendSwitch('disable-background-timer-throttling')
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows')
app.setName('NotchShare Modules QA')
app.setPath('userData',profile)
app.setPath('sessionData',profile)
const defaultPages=['todo','alerts','clip','files']
const all=[...defaultPages,'ai','site','ssh','tools']
const calls=[],errors=[]
let model={revision:'m1',name:'Example AI',model:'Local QA'}
const source={id:'alpha',availability:'online',name:'Alpha',tasks:[],notices:[],canAct:true}
const state={
  workspace:{language:'zh-CN',locked:false,pages:defaultPages,
    servers:[{name:'East <QA>',cpu:12,ram:33,disk:96},{name:'West',cpu:null,ram:null,disk:null}]},
  sites:{alerts:[],total:1,online:true},siteV2:{locked:false,sources:[source]},siteNotices:true,
  publicStatus:[{name:'example.test',state:'healthy'}],peers:[],transfers:[]
}
function attach(win) {
  win.webContents.on('console-message',event=>{
    if(event.level==='error')errors.push(event.message)
  })
  ipcMain.handle('studio:request',async(event,action,a,b)=>{
    assert.equal(event.sender,win.webContents)
    calls.push([action,a,b])
    if(action==='snapshot')return {result:state}
    if(action==='todo-read')return {result:{revision:1,rows:[{id:'row1',text:'One task'}]}}
    if(action==='history-list')return {result:{enabled:true,persistent:true,rows:[
      {id:'sample',origin:'self',preview:'One clip',mime:'text/plain',at:Date.now()}
    ]}}
    if(action==='ai-profile'){
      if(calls.filter(([name])=>name==='ai-profile').length===1)await delay(260)
      return {result:model}
    }
    if(action==='ai-send'){
      win.webContents.send('studio:ai-text',{revision:'m1',text:'Reply'})
      return {result:{revision:'m1',text:'Reply to '+a}}
    }
    if(['ai-clear','ai-cancel','desktop','site_v2_action'].includes(action))return {result:true}
    errors.push('unexpected action '+action)
    return {error:'unexpected_ipc'}
  })
}
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function test() {
  const host=require('../../ui/app/island-studio/window.cjs').createWindow({
    profile,qa:true,live:{attach},preferences:{dock:'top',autoHide:false}
  })
  const {win}=host, wc=win.webContents
  const run=code=>wc.executeJavaScript(code)
  const get=selector=>'document.querySelector('+JSON.stringify(selector)+')'
  const click=selector=>run(get(selector)+'.click()')
  const tab=name=>click('.nav [data-act='+name+']')
  const has=selector=>run('!!'+get(selector)+'?.offsetWidth')
  const event=(patch={})=>{
    Object.assign(state.workspace,patch)
    wc.send('studio:snapshot',state)
  }
  const wait=async(check,name)=>{
    const deadline=Date.now()+4500
    while(!await check()){
      assert.equal(win.isVisible(),false)
      assert.ok(Date.now()<deadline,name+' '+errors.join(', '))
      await delay(40)
    }
  }
  const waitFor=s=>wait(()=>has(s),s)
  const pages=()=>run("Array.from(document.querySelectorAll('.nav button'),el=>el.dataset.act)")
  const checkOverflow=async()=>{
    const issues=await run("Array.from(document.querySelectorAll('.island,.hero,.nav,.nav button,.times button,.utility,.keys,.site-form,.clip-tools,.site-status,.drop-buttons')).filter(el=>el.offsetWidth&&el.scrollWidth-el.clientWidth>1).map(el=>[el.className,el.textContent.slice(0,60),el.scrollWidth,el.clientWidth])")
    assert.deepEqual(issues,[])
  }
  await host.ready
  await waitFor('.entry')
  assert.equal(win.isVisible(),false)
  assert.deepEqual(await pages(),['tasks','alerts','clip','files'])
  assert.equal(calls.some(([name])=>name==='ai-profile'),false)
  const bounds=async n=>{
    const area=screen.getPrimaryDisplay().workArea
    const width=Math.min(area.width,408+44*Math.max(0,n-4))
    const height=Math.min(area.height,582)
    await wait(()=>Math.abs(win.getContentBounds().width-width)<=1&&Math.abs(win.getContentBounds().height-height)<=1,
      'fixed panel '+width+'x'+height)
    await wait(()=>run("(()=>{const d=document.querySelector('.tab-dock');return Math.abs((d.clientWidth-8)/"+n+
      "-document.querySelector('.dock-lens').offsetWidth)<=1})()"),'equal tab spaces')
  }
  await bounds(4)
  // Inspect the actual off-screen eye mask and pill canvas in the hidden renderer.
  // No production-only test hooks and no audio output.
  wc.setBackgroundThrottling(false)
  function probeCat(){
    const surface=document.querySelector('.island'),art=surface.querySelector('#catSpriteCanvas')
    const cat=window.catProbe={eyes:[],swirls:0,hearts:0,mini:0}
    // Windows throttles hidden BrowserWindow RAF down to 1 Hz. Give just the
    // rig a frame clock so its 650 ms convergence is still observable in CI.
    const raf=window.requestAnimationFrame,cancel=window.cancelAnimationFrame
    window.requestAnimationFrame=fn=>fn.name==='renderCatFrame'
      ? -setTimeout(()=>fn(performance.now()),16) : raf.call(window,fn)
    window.cancelAnimationFrame=id=>id<0?clearTimeout(-id):cancel.call(window,id)
    window.dispatchEvent(new Event('resize'))
    const proto=CanvasRenderingContext2D.prototype, saved={}
    for(const method of ['arc','lineTo','fillText','drawImage']){
      saved[method]=proto[method]
      proto[method]=function(...args){
        const mask=this.canvas.width===360&&this.canvas.height===442
        if(mask&&method==='arc'&&args[2]>20)cat.eyes=[...cat.eyes.slice(-1),args[0]]
        if(mask&&method==='lineTo')cat.swirls++
        if(method==='fillText'&&args[0]==='♥')cat.hearts++
        if(method==='drawImage'&&this.canvas.id==='pillCatCanvas')cat.mini++
        return saved[method].apply(this,args)
      }
    }
    cat.restore=()=>{
      Object.assign(proto,saved)
      window.requestAnimationFrame=raf
      window.cancelAnimationFrame=cancel
      delete window.catProbe
    }
    cat.move=(x,y)=>{
      const rect=art.getBoundingClientRect()
      surface.dispatchEvent(new PointerEvent('pointermove',{clientX:rect.x+x,clientY:rect.y+y}))
    }
    cat.move(-130,170)
  }
  await run('('+probeCat.toString()+')()')
  await wait(()=>run('catProbe.eyes.length===2 && catProbe.eyes[0]<128'),'both pupils follow left')
  await run('catProbe.move(168,166)')
  await wait(()=>run('catProbe.eyes[0]>134 && catProbe.eyes[1]>217'),'both pupils follow right')
  await run('catProbe.move(57,57)')
  await wait(()=>run('catProbe.eyes[0]>135 && catProbe.eyes[1]<212'),'converge between eyes')
  await wait(()=>run('catProbe.swirls>100'),'dizzy animation')
  await run('catProbe.move(-130,175)')
  await wait(()=>run('catProbe.eyes[0]<128'),'return to normal')
  await run('catProbe.move(24,28);catProbe.move(80,28);catProbe.move(25,28)')
  await wait(()=>run('catProbe.hearts>0'),'stroke head')
  await click('#catHit')
  await wait(()=>run("!document.querySelector('#catBubble').textContent.includes('呼噜')"),'tap')
  await run("document.querySelector('#catHit').dispatchEvent(new MouseEvent('dblclick'))")
  await wait(()=>run("document.querySelector('#catBubble').textContent.includes('歪头')"),'double click')
  await click('[data-act=small]')
  await wait(()=>run('catProbe.mini>0'),'collapsed cat')
  await click('.strip')
  await run("(()=>{const a=document.querySelector('.text');a.value='a';a.dispatchEvent(new Event('input',{bubbles:true}))})()")
  await wait(()=>run('catProbe.eyes[0]<128'),'typing at left')
  await run("(()=>{const a=document.querySelector('.text');a.value='W'.repeat(25);a.dispatchEvent(new Event('input',{bubbles:true}))})()")
  await wait(()=>run('catProbe.eyes[0]>133'),'gaze follows the caret')
  await run("(()=>{const a=document.querySelector('.text');a.value='';a.dispatchEvent(new Event('input',{bubbles:true}));catProbe.restore()})()")
  await bounds(4)
  console.log('ok real cat layers, gaze, convergence, recovery, pet, tap, tilt, peek and typing')
  const wheel=(el,dy)=>run(get(el)+".dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,deltaY:"+dy+"}))")
  const now=Date.now()
  const todos=(revision,rows)=>wc.send('studio:todos',{revision,rows})
  const many=Array.from({length:35},(_,i)=>({id:'task'+i,text:'Row '+i,dueAt:now+60000}))
  todos(2,many)
  await wait(()=>run("document.querySelectorAll('.entry').length===35"),'long list')
  await run("window.testDockLeak=0;document.body.addEventListener('wheel',()=>window.testDockLeak++)")
  assert.equal(await wheel('.quick',140),false)
  await wait(()=>run(get('.items')+'.scrollTop>0'),'wheel from fixed shelf')
  const y=await run(get('.items')+'.scrollTop')
  await run('window.testDockLeak=0')
  assert.equal(await wheel('.tab-dock',-120),false)
  assert.equal(await run(get('.items')+'.scrollTop'),y)
  assert.equal(await has('.tab-btn.on[data-act=tasks]'),true)
  assert.equal(await run(get('.dock-lens')+'.dataset.bouncing'),'true')
  for(const name of ['alerts','clip','files','files']){
    assert.equal(await wheel('.tab-dock',120),false)
    await waitFor('.tab-btn.on[data-act='+name+']')
  }
  assert.equal(await run(get('.dock-lens')+'.dataset.bouncing'),'true')
  for(const name of ['clip','alerts','tasks']){
    assert.equal(await wheel('.tab-dock',-120),false)
    await waitFor('.tab-btn.on[data-act='+name+']')
  }
  assert.equal(await run('window.testDockLeak'),0)
  const times=['none','min1','min30','min10','tomorrow','min15','custom']
  event({todoOptions:times.map(id=>({id,enabled:id!=='none'})),todoPreset:'min15'})
  await waitFor('.times .on[data-act=min15]')
  assert.deepEqual(await run("Array.from(document.querySelectorAll('.times button'),b=>b.dataset.act)"),times.slice(1))
  await click('.times [data-act=min30]')
  assert.equal(await has('.times .on[data-act=min30]'),true)
  for(let n=5;n<=8;n++){
    event({pages:all.slice(0,n)})
    await wait(()=>run("document.querySelectorAll('.nav button').length==="+n),'tabs '+n)
    await bounds(n)
  }
  await click('[data-act=small]')
  await waitFor('.strip')
  host.peek('ai')
  await waitFor('.ask-text')
  await wait(()=>run(get('.ask-text')+'===document.activeElement'),'hotkey focus')
  await run("(()=>{const a=document.querySelector('.ask-text');a.value='fast';a.dispatchEvent(new Event('input'));a.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}))})()")
  await waitFor('.assistant:not(.waiting)')
  assert.equal(await run(get('.assistant')+'.textContent'),'Reply to fast')
  await click('[data-module=reset]')
  await click('[data-act=small]')
  const sensor={metric:'latency',value:325,name:'Remote A',index:1}
  event({sensors:[sensor]})
  await waitFor('.peek-body')
  assert.equal(win.getContentBounds().height,124)
  assert.ok(await run(get('.peek-body')+".textContent.includes('325 ms')"))
  event({sensors:[{...sensor,value:397}]})
  await wait(()=>run(get('.peek-body')+".textContent.includes('397 ms')"),'live reading in compact alert')
  await run(get('.peek-body')+".dispatchEvent(new PointerEvent('pointerenter'))")
  await waitFor('.reminder-focus')
  assert.ok(await run(get('.reminder-focus')+".textContent.includes('397 ms')"))
  assert.equal(await has('.tab-btn.on[data-act=alerts]'),true)
  await run(get('.island')+".dispatchEvent(new PointerEvent('pointerleave'))")
  await waitFor('.strip')
  event({sensors:[{...sensor,value:355}]})
  await delay(180)
  assert.equal(await has('.peek-body'),false,'same high reading should not nag')
  event({sensors:[],quiet:true})
  event({sensors:[sensor]})
  await delay(180)
  assert.equal(await has('.peek-body'),false,'DND suppresses popups')
  await click('.strip')
  await tab('alerts')
  assert.ok(await run(get('.linked-alert-rows')+".textContent.includes('325 ms')"))
  await click('[data-act=live-bell]')
  await wait(()=>calls.some(([name,target])=>name==='desktop'&&target==='bell'),'open reminders directly')
  event({sensors:[],quiet:false})
  await click('[data-act=small]')
  const due={id:'due',text:'Priority reminder',alert:true,dueAt:now-500,nextPrompt:now-500}
  todos(3,[due,...many])
  await waitFor('.peek-body')
  assert.equal(await run(get('.peek-body strong')+'.textContent'),due.text)
  event({todoNotices:false})
  await waitFor('.strip')
  await click('.strip')
  await tab('alerts')
  assert.ok(!await run(get('.linked-alert-rows')+".textContent.includes('Priority reminder')"))
  assert.equal(await has('[data-act=alerts] b'),false)
  todos(4,many)
  event({todoNotices:true})
  await click('[data-act=small]')
  source.notices=[{id:'x',kind:'incident',name:'Example incident',at:Date.now()}]
  event()
  await waitFor('.peek-body')
  await click('.peek-body')
  await waitFor('[data-incident].reminder-focus')
  event({siteNotices:false,cpuNotices:false,ramNotices:false,diskNotices:false,latencyNotices:false})
  await wait(()=>run("!document.querySelector('.feed-summary').textContent.includes('服务器')"),'show current alert sources only')
  await wait(()=>run("!document.querySelector('[data-incident]')"),'remove disabled incidents')
  source.notices=[]
  event({siteNotices:true,cpuNotices:true,ramNotices:true,diskNotices:true,latencyNotices:true,sensors:[],todoPreset:'none',todoOptions:undefined})
  await tab('tasks')
  console.log('ok wheel boundaries, fixed shelves, presets, hotkey, sensor de-duplication, DND and focused alerts')
  event({pages:all})
  await waitFor('.nav [data-act=tools]')
  const width=Math.min(screen.getPrimaryDisplay().workArea.width,584)
  await wait(()=>Math.abs(win.getContentBounds().width-width)<=1,'width for eight pages')
  for(const language of ['zh-CN','en-US','ja-JP','zh-TW']) {
    event({language})
    await wait(()=>run('document.documentElement.lang==='+JSON.stringify(language)),language)
    for(const [name,selector] of Object.entries({
      tasks:'.entry',alerts:'.linked-alert-rows',clip:'.clip-body',files:'.drop-buttons',
      ai:'.ask-text:enabled',site:'.site-status li',ssh:'.server-card',tools:'.formula'
    })){
      await tab(name)
      await waitFor(selector)
      await bounds(8)
      assert.ok(await run("['.top-shelf','.list-scroll','.bottom-shelf'].every(k=>document.querySelector('.page.active '+k))"))
      await checkOverflow()
      assert.ok(!await run("document.body.innerText.includes('undefined')"))
      if(name==='ssh') {
        assert.equal(await run("document.querySelectorAll('.server-card').length"),2)
        assert.equal(await run("document.querySelector('.server-card meter').value"),12)
        assert.ok(await run("document.querySelector('.server-card').textContent.includes('East <QA>')"))
      }
    }
  }
  const originalServers=state.workspace.servers
  event({servers:Array.from({length:8},(_,i)=>({name:'Monitoring server '+i,cpu:97,ram:91,disk:100}))})
  await tab('ssh')
  await wait(()=>run("document.querySelectorAll('.server-card').length===8"),'full server list')
  assert.ok(await run("Array.from(document.querySelectorAll('.server-card')).every(card=>card.scrollHeight<=card.clientHeight+2 && card.querySelector('meter').getBoundingClientRect().bottom<=card.getBoundingClientRect().bottom)"))
  assert.ok(await run("document.querySelector('.server-list').scrollHeight>document.querySelector('.server-list').clientHeight"))
  event({servers:originalServers})
  await tab('tools')
  console.log('ok four locales, all eight pages, public and paired sites, SSH metrics and tab widths')
  for(const key of ['1','+','2','×','4','='])await click('[data-key="'+key+'"]')
  assert.equal(await run(get('.formula')+'.value'),'9')
  await tab('ai')
  await waitFor('.ask-text:enabled')
  await waitFor('[data-module=send]:enabled')
  await run(get('.ask-text')+'.value="sample"')
  await click('[data-module=send]')
  await waitFor('.assistant:not(.waiting)')
  assert.equal(await run(get('.assistant')+'.textContent'),'Reply to sample')
  assert.deepEqual(calls.findLast(([name])=>name==='ai-send'),['ai-send','sample','m1'])
  await click('[data-module=models]')
  await wait(()=>calls.some(([name,target])=>name==='desktop'&&target==='models'),'open model settings')
  model=null
  wc.send('studio:ai-profile-changed')
  await waitFor('[data-module=send]:disabled')
  await wait(()=>has('.assistant').then(shown=>!shown),'clear old provider')
  assert.equal(await has('.assistant'),false)
  model={revision:'m2',name:'Second',model:'Local QA'}
  wc.send('studio:ai-profile-changed')
  await waitFor('.ask-text:enabled')
  await wait(()=>run(get('.model-label')+".textContent.includes('Second')"),'new provider')
  event({locked:true})
  await wait(()=>run('!'+get('.ask-text')),'clear AI on lock')
  event({locked:false})
  await waitFor('.island.small')
  await click('.strip')
  await tab('ai')
  await waitFor('.ask-text:enabled')
  assert.equal(await has('.assistant'),false)
  console.log('ok calculator, AI provider selection, send, reply, settings and lock clearing')
  await click('[data-act=small]')
  await waitFor('.strip')
  source.tasks=[{id:'task',revision:1,kind:'text',title:'Reply here',body:'Example request',
    expires_at:new Date(Date.now()+60000).toISOString(),input:{max_length:64}}]
  event()
  await waitFor('.site-form input')
  assert.equal(await has('.nav [data-act=site].on'),true)
  await run(get('.site-form input')+'.value="reply"')
  event({servers:[]})
  await wait(()=>run(get('.site-form input')+'.value==="reply"'),'preserve active website editor')
  await click('.site-form button')
  await wait(()=>calls.some(([name])=>name==='site_v2_action'),'submit website request')
  assert.equal(calls.filter(([name])=>name==='site_v2_action').length,1)
  source.tasks=[]
  event({pages:['tools','todo','alerts']})
  await waitFor('.formula')
  assert.deepEqual(await pages(),['tools','tasks','alerts'])
  await wait(()=>Math.abs(win.getContentBounds().width-408)<=1,'restore narrow window')
  await click('[data-act=small]')
  await click('.strip')
  await waitFor('.formula')
  await tab('tasks')
  await waitFor('.entry')
  event({language:'en-US'})
  await wait(()=>run("document.documentElement.lang==='en-US'"),'language change')
  await checkOverflow()
  source.tasks=[{id:'second',revision:1,kind:'captcha',title:'New image',needs_image:true,refreshable:true,
    expires_at:new Date(Date.now()+60000).toISOString()}]
  event()
  await waitFor('.site-task-controls button')
  assert.equal(await has('.nav [data-act=alerts].on'),true)
  assert.equal(await run(get('.site-task-controls button')+'.textContent'),'Get code')
  assert.equal(win.isVisible(),false)
  assert.deepEqual(errors,[])
  console.log('ok request wake-up, submission, legacy alerts fallback, live reordering, collapse and restore')
  host.close()
}
app.whenReady().then(test).then(()=>app.exit(0)).catch(error=>{console.error(error,errors);app.exit(1)})
