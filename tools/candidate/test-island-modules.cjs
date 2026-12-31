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
const {sensorAlerts,LatencyNotices}=require('../../ui/app/workspace-alerts.cjs')
const latency=new LatencyNotices(profile)
const twoPeers={peers:[{id:'fixture-1',online:true,name:'Office',rtt_ms:371},{id:'fixture-2',online:true,name:'Home',rtt_ms:544}]}
let model={revision:'m1',name:'Example AI',model:'Local QA'}
let delayedProfile
const source={id:'alpha',availability:'online',name:'Alpha',tasks:[],notices:[],canAct:true}
const state={
  workspace:{language:'zh-CN',locked:false,pages:defaultPages,
    servers:[{name:'East <QA>',cpu:12,ram:33,disk:96},{name:'192.0.2.118',failed:true,cpu:null,ram:null,disk:null}]},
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
    if(action==='mail'){
      const mail=state.workspace.mail
      if(!state.workspace.locked&&a==='contacts'&&mail.accounts.some(acc=>acc.id===b.accountId)){
        return {result:{ok:true,view:mail,contacts:[{name:'陈雨桐',email:'chen@example.org'},
          {name:'Alex Morgan',email:'alex@example.org',recent:true}]}}
      }
      const item=mail?.items.find(i=>i.accountId===b.accountId&&i.id===b.id)
      if(!item||state.workspace.locked)return {result:{ok:false,error:'mail_locked'}}
      if(a==='download'||a==='showFile'){
        assert.equal(b.viewId,'synthetic-view')
        assert.equal(b.index,0)
        return {result:{ok:true,view:mail,size:192512}}
      }
      if(a==='translate')return {result:{ok:true,view:mail,translation:'请在星期五前确认出席。'}}
      if(a==='open')win.webContents.send('studio:peek',{page:'mail',accountId:b.accountId,id:b.id})
      if(a==='read'||a==='dismiss'||a==='trash'){
        if(a==='read')item.unread=false
        if(a==='trash')mail.items=mail.items.filter(i=>i!==item)
        mail.alerts=mail.alerts.filter(i=>i!==item)
        win.webContents.send('studio:snapshot',state)
      }
      const rich=item.accountId==='user-2'?require('../../ui/app/mail-rich.cjs').layout(
        '<div style="font-size:12px;color:#3563aa;font-weight:bold">NOTCHSHARE · STUDIO</div>'+
        '<h2>Team design review</h2><p>Please confirm your attendance by <strong>Friday</strong>.</p>'+
        '<table><tr style="background-color:#eef4ff"><td>10:30 – 11:30</td><td>Studio 2 · Tokyo</td></tr></table>'+
        '<a style="background:#1955b9;border-radius:12px;color:white;display:inline-block;padding:7px 12px" href="https://example.org/meeting">View agenda</a>'+
        '<img src="https://example.invalid/not-loaded"><script>throw Error()</script>'):{}
      return {result:{ok:true,view:mail,...(a==='read'&&{message:{...item,replyTo:'chen@example.org',...rich,
        ...(item.accountId==='user-2'&&{viewId:'synthetic-view',attachments:[
          {name:'设计评审 · 会议议程.pdf',size:192512},{name:'Proposed schedule.xlsx',size:46080}
        ]}),
        body:item.accountId==='user-2'?'Please confirm your attendance by Friday.':'私密正文 <img src="https://example.invalid/">\nPlease review.'}})}}
    }
    if(action==='latency-notice'){
      const result=latency.act(a,b,state.workspace,twoPeers)
      state.workspace.sensors=sensorAlerts(state.workspace,twoPeers,latency)
      win.webContents.send('studio:snapshot',state)
      return {result}
    }
    if(action==='notices-pause'){
      const deadline=require('../../ui/app/workspace-settings.cjs').muteDeadline(a)
      state.workspace.muteUntil=deadline
      win.webContents.send('studio:snapshot',state)
      return {result:deadline}
    }
    if(action==='tool'){
      const w=state.workspace
      if(a==='engine')w.searchEngine=b
      else if(a==='note')w.toolData.note=b.note
      else if(a==='timer')w.toolData.timer=b
      else if(a==='search'||a==='bookmark')return {result:true}
      else return {error:'invalid_request'}
      win.webContents.send('studio:snapshot',state)
      return {result:true}
    }
    if(action==='todo-read')return {result:{revision:1,rows:[{id:'row1',text:'One task'}]}}
    if(action==='history-list')return {result:{enabled:true,persistent:true,rows:[
      {id:'sample',origin:'self',preview:'One clip',mime:'text/plain',at:Date.now()}
    ]}}
    if(action==='ai-profile'){
      if(delayedProfile)await delayedProfile
      if(calls.filter(([name])=>name==='ai-profile').length===1)await delay(260)
      return {result:model}
    }
    if(action==='ai-send'){
      if(model?.trial){
        assert.equal(b,model.revision)
        const trial=model.trial={...model.trial,remaining:0}
        win.webContents.send('studio:ai-text',{revision:b,text:'Trial'})
        return {result:{revision:b,text:'Trial answer',trial}}
      }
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
  const activeTab=name=>'.tab-btn.on[data-act='+name+']'
  const fresh=async(selector,text)=>{
    await waitFor('.page.active '+selector+'.fresh-notice')
    assert.equal(await has(activeTab('alerts')),true,'new reminder opens its destination')
    const highlighted=await run("Array.from(document.querySelectorAll('.page.active .fresh-notice'),el=>el.textContent)")
    assert.equal(highlighted.length,1,'only the newly opened reminder gets a halo')
    assert.ok(highlighted[0].includes(text),'halo marks '+text)
    const halo=await run(`(()=>{
      const item=document.querySelector('.page.active .fresh-notice')
      const ring=getComputedStyle(item,'::after')
      const reduce=!!item.closest('[data-reduce=true]')||matchMedia('(prefers-reduced-motion: reduce)').matches
      return ring.pointerEvents==='none'&&ring.maskComposite.includes('exclude')&&
        (reduce ? ring.animationName==='none' : ring.animationIterationCount==='1'&&
          ring.animationName!=='none'&&ring.backgroundImage.includes('conic-gradient'))
    })()`)
    assert.equal(halo,true,'one non-blocking edge animation, static for reduced motion')
  }
  // Replaying snapshots while the strip is collapsed used to reset the page
  // to the first tab. Also check that unseen UI updates do not replay a halo.
  const reopen=async(name,repeat)=>{
    await tab(name)
    await waitFor(activeTab(name))
    await click('[data-act=small]')
    await waitFor('.small .strip')
    await repeat()
    event()
    await delay(120)
    assert.equal(await has('.peek-body'),false,'old reminder must not reopen a preview')
    await click('.strip')
    await waitFor(activeTab(name))
    event()
    await delay(120)
    assert.equal(await has(activeTab(name)),true,'retain '+name+' after reopening and refreshing')
    assert.equal(await has('.page.active .fresh-notice'),false,'old reminder must not animate on reopen')
  }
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
    const width=Math.min(area.width,584)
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
        if(mask&&method==='arc'&&args[2]>20){
          cat.eyes=[...cat.eyes.slice(-1),args[0]]
          cat.points=[...(cat.points||[]).slice(-1),new DOMPoint(args[0],args[1])]
        }
        if(mask&&method==='lineTo')cat.swirls++
        if(method==='fillText'&&args[0]==='♥')cat.hearts++
        if(method==='drawImage'&&args[0]?.width===360&&args[0].height===442){
          const m=this.getTransform(),angle=Math.atan2(m.b,m.a)+Math.atan2(76.02,86.28)
          if(this.canvas.id==='pillCatCanvas'){cat.mini++;cat.miniAngle=angle}
          if(this.canvas.id==='catSpriteCanvas'){
            cat.angle=angle
            if(cat.points?.length===2){
              cat.gaze=cat.points.map((p,i)=>m.transformPoint(p).x-m.transformPoint(i?new DOMPoint(216.84,232.5):new DOMPoint(130.56,156.48)).x)
            }
            const ratio=this.canvas.width/164
            const p=m.transformPoint(new DOMPoint(173.7,194.49))
            cat.mid=[p.x/ratio,p.y/ratio]
          }
        }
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
  await wait(()=>run('catProbe.eyes.length===2 && catProbe.eyes[0]<128 && catProbe.angle>.76'),'left pointer tilts right')
  await run('catProbe.move(-80,24)')
  await wait(()=>run('catProbe.angle>.78 && catProbe.eyes[0]<128'),'above shoulder holds tilt')
  await run('catProbe.move(210,160)')
  await wait(()=>run('catProbe.angle<-.76'),'right pointer tilts left')
  await run('catProbe.move(79.4,260)')
  await wait(()=>run('Math.abs(catProbe.angle)<.02'),'upright below neck')
  await run('catProbe.move(...catProbe.mid)')
  await wait(()=>run('catProbe.eyes[0]>135 && catProbe.eyes[1]<212'),'converge between eyes')
  await wait(()=>run('catProbe.swirls>100'),'dizzy animation')
  await run('catProbe.move(-130,175)')
  await wait(()=>run('catProbe.eyes[0]<128'),'return to normal')
  await run('catProbe.move(77,28);catProbe.move(113,28);catProbe.move(80,28)')
  await wait(()=>run('catProbe.hearts>0'),'stroke head')
  await click('#catHit')
  await wait(()=>run("!document.querySelector('#catBubble').textContent.includes('呼噜')"),'tap')
  await run("document.querySelector('#catHit').dispatchEvent(new MouseEvent('dblclick'))")
  await wait(()=>run("document.querySelector('#catBubble').textContent.includes('歪头')"),'double click')
  await click('[data-act=small]')
  await waitFor('.stowed .strip')
  assert.equal(await has('#pillCatCanvas'),false)
  assert.equal(await has('.strip>i'),false)
  await click('.strip')
  event({sensors:[{metric:'latency',name:'Test',value:355,index:1}]})
  await waitFor('[data-act=alerts] b')
  await click('[data-act=small]')
  await wait(()=>run('catProbe.mini>0 && Math.abs(catProbe.miniAngle)<.001'),'upright collapsed cat')
  event({sensors:[]})
  await waitFor('.stowed .strip')
  await click('.strip')
  await run("(()=>{const a=document.querySelector('.text');a.value='a';a.dispatchEvent(new Event('input',{bubbles:true}))})()")
  await wait(()=>run('catProbe.gaze.every(x=>x<-.8)'),'typing at left')
  await run("(()=>{const a=document.querySelector('.text');a.value='W'.repeat(35);a.dispatchEvent(new Event('input',{bubbles:true}))})()")
  await wait(()=>run('catProbe.gaze.every(x=>x>.8)'),'gaze follows the caret')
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
  await reopen('files',async()=>{
    event({language:'en-US'})
    await wait(()=>run("document.documentElement.lang==='en-US'"),'receive preferences while collapsed')
    event({language:'zh-CN'})
    await wait(()=>run("document.documentElement.lang==='zh-CN'"),'restore locale while collapsed')
  })
  await waitFor('.drop-buttons')
  await tab('tasks')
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
  await fresh('.reminder-focus','397 ms')
  await run(get('.island')+".dispatchEvent(new PointerEvent('pointerleave'))")
  await waitFor('.strip')
  event({sensors:[{...sensor,value:355}]})
  await delay(180)
  assert.equal(await has('.peek-body'),false,'same high reading should not nag')
  await click('.strip')
  await waitFor(activeTab('ai'))
  await reopen('clip',()=>event({sensors:[{...sensor,value:362}]}))
  await waitFor('.clip-body')
  await tab('alerts')
  await wait(()=>run(get('.linked-alert-rows')+".textContent.includes('362 ms')"),'latest high reading')
  assert.equal(await has('.page.active .fresh-notice'),false,'same sensor with a new value is not a new incident')
  await click('[data-act=small]')
  await waitFor('.strip')
  event({sensors:[],quiet:true})
  event({sensors:[sensor]})
  await delay(180)
  assert.equal(await has('.peek-body'),false,'DND suppresses popups')
  await click('.strip')
  await tab('alerts')
  assert.ok(await run(get('.linked-alert-rows')+".textContent.includes('325 ms')"))
  await click('[data-act=live-bell]')
  await wait(()=>calls.some(([name,target])=>name==='desktop'&&target==='bell'),'open reminders directly')
  event({sensors:[sensor],quiet:false})
  await wait(()=>run(get('.island')+".dataset.quiet==='false'"),'dnd off')
  await click('.pause-toggle')
  await waitFor('.pause-menu:popover-open')
  assert.deepEqual(await run("Array.from(document.querySelectorAll('.pause-menu button'),b=>+b.dataset.id)"),[5,30,60,360,720,1440])
  await click('.pause-menu [data-id="30"]')
  await wait(()=>state.workspace.muteUntil>Date.now()+29*60000,'pause for 30 minutes')
  await waitFor('.small.stowed')
  event({sensors:[sensor,{...sensor,index:2,name:'Second'}]})
  await delay(150)
  assert.equal(await has('.peek-body'),false)
  assert.equal(await has('#pillCatCanvas'),false)
  event({muteUntil:Date.now()+180})
  await waitFor('.small:not(.stowed) #pillCatCanvas')
  await click('.strip')
  await tab('alerts')
  await click('.pause-toggle')
  await click('.pause-menu [data-id="5"]')
  await waitFor('.small.stowed')
  await click('.strip')
  await tab('alerts')
  await click('.pause-toggle')
  await wait(()=>run('!!'+get('.pause-menu [data-id="0"]')),'resume choice')
  await click('.pause-menu [data-id="0"]')
  await wait(()=>!state.workspace.muteUntil,'manual resume')
  const peers=sensorAlerts(state.workspace,twoPeers)
  event({sensors:peers})
  await wait(()=>run("document.querySelectorAll('.page.active .latency-notice').length===2"),'per-device latency cards')
  const cards='.page.active .latency-notice'
  assert.ok(await run("Array.from(document.querySelectorAll('.page.active .latency-notice .actions')).every(el=>el.children.length===2&&el.scrollWidth<=el.clientWidth+1)"))
  await click(cards+' [data-act=live-latency-ack]')
  await wait(()=>run("document.querySelectorAll('.page.active .latency-notice').length===1"),'acknowledge one peer')
  assert.equal(await run(get(cards+' h3')+'.textContent'),'Home · 544 ms')
  assert.equal(await has('.page.active .pause-toggle'),true)
  await click(cards+' [data-act=live-latency-mute]')
  await wait(()=>run("!document.querySelector('.page.active .latency-notice')"),'mute the second peer')
  assert.deepEqual(calls.filter(([a])=>a==='latency-notice'),[
    ['latency-notice','ack',peers[0].ref],['latency-notice','mute',peers[1].ref]
  ])
  assert.equal(state.workspace.muteUntil,0)
  assert.equal(await has('[data-act=alerts] b'),false)
  console.log('ok per-device latency actions and count without pausing all reminders')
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
  await wait(()=>run("document.querySelector('.feed-summary').textContent.includes('待办')"),'to-do notices enabled')
  const newDue={...due,id:'due-next',text:'A new reminder'}
  await tab('files')
  await click('[data-act=small]')
  await waitFor('.strip')
  todos(5,[newDue,...many])
  await waitFor('.peek-body')
  await click('.peek-body')
  await fresh('[data-id=due-next]',newDue.text)
  await reopen('files',()=>todos(6,[newDue,...many]))
  await tab('alerts')
  await waitFor('.page.active [data-id=due-next]')
  assert.equal(await has('.page.active .fresh-notice'),false,'a new snapshot of the same due date is not a new alert')
  await click('[data-act=small]')
  await waitFor('.strip')
  const anotherDue={...newDue,id:'due-another',text:'Another new reminder'}
  todos(7,[newDue,anotherDue,...many])
  await waitFor('.peek-body')
  await click('.peek-body')
  await fresh('[data-id=due-another]',anotherDue.text)
  assert.equal(await has('.page.active [data-id=due-next]'),true,'older pending entry remains visible')
  assert.equal(await has('.page.active [data-id=due-next].fresh-notice'),false,'older entry is not highlighted again')
  todos(8,many)
  await wait(()=>run("!document.querySelector('.page.active [data-id=due-next]')"),'completed reminder leaves alert list')
  await click('[data-act=small]')
  source.notices=[{id:'x',kind:'incident',name:'Example incident',at:Date.now()}]
  event()
  await waitFor('.peek-body')
  await click('.peek-body')
  await waitFor('[data-incident].reminder-focus')
  await fresh('[data-incident=x]','Example incident')
  await reopen('tools',()=>event())
  await waitFor('.tg-board')
  await tab('alerts')
  await waitFor('.page.active [data-incident=x]')
  assert.equal(await has('.page.active .fresh-notice'),false,'seen website incident stays listed without repeating the halo')
  console.log('ok reopen last page across snapshots and play the halo once for new latency, to-do and website reminders')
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
      ai:'.ask-text:enabled',site:'.site-status li',ssh:'.server-card',tools:'.tg-query'
    })){
      await tab(name)
      await waitFor(selector)
      await bounds(8)
      assert.ok(await run("['.top-shelf','.list-scroll','.bottom-shelf'].every(k=>document.querySelector('.page.active '+k))"))
      await checkOverflow()
      const undefinedLabels=await run("document.body.innerText.split('\\n').filter(x=>x.includes('undefined'))")
      assert.deepEqual(undefinedLabels,[],name+' '+state.workspace.language+': '+undefinedLabels.join(' '))
      if(name==='ssh') {
        assert.equal(await run("document.querySelectorAll('.server-card').length"),2)
        assert.equal(await run("document.querySelector('.server-card meter').value"),12)
        assert.ok(await run("document.querySelector('.server-card').textContent.includes('East <QA>')"))
        const cards=await run(`Array.from(document.querySelectorAll('.server-card'),node=>{
          const id=node.querySelector('.server-id strong'),hint=node.querySelector('.server-id small')
          return {height:node.offsetHeight,columns:Array.from(node.querySelectorAll('.usage-item'),e=>e.getBoundingClientRect().left),
            text:hint?.textContent,below:hint&&hint.getBoundingClientRect().top>=id.getBoundingClientRect().bottom,
            readings:Array.from(node.querySelectorAll('.usage-item b'),b=>b.textContent),
            meters:Array.from(node.querySelectorAll('meter'),m=>m.value)}
        })`)
        assert.equal(cards[0].height,cards[1].height)
        assert.deepEqual(cards[0].columns,cards[1].columns)
        assert.deepEqual(cards[1].readings,['0%','0%','0%'])
        assert.deepEqual(cards[1].meters,[0,0,0])
        assert.equal(cards[1].text,{'zh-CN':'连接失败','zh-TW':'連線失敗','en-US':'Connection failed','ja-JP':'接続失敗'}[language])
        assert.ok(cards[1].below)
        if(process.env.NOTCH_SHOTS&&language==='zh-CN'){
          const sample=state.workspace.servers
          event({servers:[{...sample[0],name:'192.0.2.68'},sample[1]]})
          await wait(()=>run("document.querySelector('.server-id strong')?.textContent==='192.0.2.68'"),'server example')
          await wc.capturePage(undefined,{stayHidden:true,stayAwake:true})
          await delay(480)
          await wc.capturePage(undefined,{stayHidden:true,stayAwake:true})
          await delay(140)
          fs.mkdirSync(process.env.NOTCH_SHOTS,{recursive:true})
          fs.writeFileSync(path.join(process.env.NOTCH_SHOTS,'island-servers.png'),(await wc.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG())
          event({servers:sample})
        }
      }
    }
  }
  const originalServers=state.workspace.servers
  event({servers:[{name:'Waiting',cpu:null,ram:null,disk:null}]})
  await tab('ssh')
  await wait(()=>run("document.querySelector('.server-card[data-failed=false] .usage-item b')?.textContent==='—'"),'no synthetic zeros while awaiting a reading')
  event({servers:Array.from({length:8},(_,i)=>({name:'Monitoring server '+i,cpu:97,ram:91,disk:100}))})
  await wait(()=>run("document.querySelectorAll('.server-card').length===8"),'full server list')
  assert.ok(await run("Array.from(document.querySelectorAll('.server-card')).every(card=>card.scrollHeight<=card.clientHeight+2 && card.querySelector('meter').getBoundingClientRect().bottom<=card.getBoundingClientRect().bottom)"))
  assert.ok(await run("document.querySelector('.server-list').scrollHeight>document.querySelector('.server-list').clientHeight"))
  event({servers:originalServers})
  await tab('tools')
  console.log('ok four locales, all eight pages, public and paired sites, SSH metrics and tab widths')
  await waitFor('.tg-board')
  await click('[data-act=tool-page]')
  await wait(()=>calls.some(([action,page])=>action==='desktop'&&page==='tools'),'settings opens tools')
  await click('[data-tool-open=calculator]')
  await waitFor('.formula')
  for(const key of ['1','+','2','×','4','='])await click('[data-key="'+key+'"]')
  assert.equal(await run(get('.formula')+'.value'),'9')
  await reopen('tools',async()=>{})
  await waitFor('.formula')
  assert.equal(await run(get('.formula')+'.value'),'9','calculator stays open across collapse')
  await click('[data-module=tool-home]')
  await waitFor('.tg-query')
  const toolData={cities:[{timezone:'Asia/Shanghai',label:'上海'},{timezone:'America/New_York',label:'纽约'}],
    links:['google.com','baidu.com','gemini.google.com','bilibili.com'].map((host,i)=>({key:'key'+i,name:['Google','百度','Gemini','哔哩哔哩'][i],host})),
    note:'One idea',timer:{deadline:0,remaining:900000,completed:false}}
  const toolGrid=[{id:'search4',x:0,y:0},{id:'clock2',x:0,y:2},{id:'timer2',x:2,y:2}]
  event({toolGrid,toolData,searchEngine:'google'})
  await waitFor('.tg-time time')
  await click('[data-bookmark=key1]')
  await click('.tg-engine')
  await waitFor('.tg-providers:popover-open')
  await click('[data-engine=baidu]')
  await wait(()=>state.workspace.searchEngine==='baidu','provider')
  await run("(()=>{const a=document.querySelector('.tg-query');a.value='猫 & Hello';a.dispatchEvent(new KeyboardEvent('keydown',{bubbles:true,key:'Enter'}))})()")
  await click('.tg-go')
  await wait(()=>calls.filter(([a,b,c])=>a==='tool'&&b==='search'&&c==='猫 & Hello').length===2,'Enter and click search')
  await click('.tg-start')
  await wait(()=>toolData.timer.deadline>Date.now(),'start widget timer')
  await click('.tg-start')
  await wait(()=>!toolData.timer.deadline&&toolData.timer.remaining>0,'pause widget timer')
  const second=[{id:'favorites2',x:0,y:0},{id:'note2',x:2,y:0},{id:'calculator2',x:0,y:2},{id:'clock2',x:2,y:2}]
  event({toolGrid:second})
  await waitFor('.tg-expression')
  assert.equal(await run("document.querySelectorAll('.tg-book').length"),4)
  for(const key of ['C','8','÷','4','='])await click('[data-symbol="'+key+'"]')
  assert.equal(await run(get('.tg-expression')+'.value'),'2')
  await run("(()=>{const a=document.querySelector('.tg-sheet');a.value='saved text';a.dispatchEvent(new Event('input',{bubbles:true}))})()")
  await wait(()=>toolData.note==='saved text','save note')
  event({toolGrid:[{id:'noteWide',x:0,y:0},{id:'note2',x:2,y:2}]})
  await waitFor('[data-item=noteWide]')
  assert.deepEqual(await run("Array.from(document.querySelectorAll('.tg-sheet'),i=>i.value)"),['saved text','saved text'])
  event({toolGrid:[{id:'noteTall',x:1,y:0}]})
  await waitFor('[data-item=noteTall]')
  event({locked:true})
  await wait(()=>run("!document.querySelector('.tg-sheet')"),'lock removes notes')
  event({locked:false,toolGrid:undefined,toolData:undefined})
  await waitFor('.strip')
  await click('.strip')
  console.log('ok synced widgets, notes, clocks, timer, calculator, bookmark and search IPC')
  await require('./mail-smoke.cjs')({wc,state,event,wait,waitFor,get,run,click,tab,fresh,has,delay})
  await tab('ai')
  await waitFor('.ask-text:enabled')
  await waitFor('[data-module=send]:enabled')
  await run(get('.ask-text')+'.value="sample"')
  await click('[data-module=send]')
  await waitFor('.assistant:not(.waiting)')
  assert.equal(await run(get('.assistant')+'.textContent'),'Reply to sample')
  assert.deepEqual(calls.findLast(([name])=>name==='ai-send'),['ai-send','sample','m1'])
  await run("(()=>{const a=document.querySelector('.ask-text');a.value='next';a.dispatchEvent(new Event('input'))})()")
  await click('[data-act=small]')
  await waitFor('.small .strip')
  let release
  delayedProfile=new Promise(resolve=>{release=resolve})
  try{
    await click('.strip')
    await waitFor('.ask-text:enabled')
    assert.equal(await has('[data-module=send]:enabled'),true,'send ready before profile refresh')
    assert.equal(await run(get('.ask-text')+'.value'),'next')
    assert.equal(await run(get('.assistant')+'.textContent'),'Reply to sample')
    assert.match(await run(get('.model-label')+'.textContent'),/Local QA/)
  }finally{release();delayedProfile=null}
  console.log('ok quick chat reopens with the previous answer and draft during a delayed refresh')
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
  model={revision:'m3',name:'NotchShare',model:'NotchShare',mode:'notch-free',
    trial:{remaining:1,limit:10,available:true,mode:'lifetime'}}
  wc.send('studio:ai-profile-changed')
  await wait(()=>run(get('.conversation')+".textContent.includes('Cloudflare')"),'trial disclosure before sending')
  await run(get('.ask-text')+'.value="trial text"')
  await click('[data-module=send]')
  await waitFor('.trial-end button')
  assert.equal(await run(get('.assistant')+'.textContent'),'Trial answer')
  const sent=calls.filter(([a])=>a==='ai-send').length
  const opened=calls.filter(([a,b])=>a==='desktop'&&b==='models').length
  await click('.trial-end button')
  await wait(()=>calls.filter(([a,b])=>a==='desktop'&&b==='models').length===opened+1,'trial account path')
  assert.equal(calls.filter(([a])=>a==='ai-send').length,sent,'no extra question after quota exhausted')
  console.log('ok free trial notice, last answer, account handoff')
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
  await waitFor('.tg-query')
  assert.deepEqual(await pages(),['tools','tasks','alerts'])
  await wait(()=>Math.abs(win.getContentBounds().width-584)<=1,'restore fixed width')
  await click('[data-act=small]')
  await click('.strip')
  await waitFor('.tg-query')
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
  await tab('tasks')
  await waitFor('.entry')
  await new Promise(resolve=>{wc.once('did-finish-load',resolve);wc.reload()})
  await waitFor('.entry')
  await delay(180)
  assert.equal(await has(activeTab('tasks')),true,'restore voluntary page after renderer restart')
  assert.equal(await has('.fresh-notice'),false,'do not re-emphasize the same request on reload')
  assert.deepEqual(errors,[])
  console.log('ok request wake-up, submission, legacy alerts fallback, live reordering, collapse and restore')
  host.close()
}
app.whenReady().then(test).then(()=>app.exit(0)).catch(error=>{console.error(error,errors);app.exit(1)})
