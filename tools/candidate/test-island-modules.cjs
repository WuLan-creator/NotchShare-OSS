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
    if(action==='ai-profile')return {result:model}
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
  event({pages:all})
  await waitFor('.nav [data-act=tools]')
  const width=Math.min(screen.getPrimaryDisplay().workArea.width,792)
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
      await checkOverflow()
      assert.ok(!await run("document.body.innerText.includes('undefined')"))
      if(name==='ssh') {
        assert.equal(await run("document.querySelectorAll('.server-card').length"),2)
        assert.equal(await run("document.querySelector('.server-card meter').value"),12)
        assert.ok(await run("document.querySelector('.server-card').textContent.includes('East <QA>')"))
      }
    }
  }
  console.log('ok four locales, all eight pages, public and paired sites, SSH metrics and tab widths')
  for(const key of ['1','+','2','×','4','='])await click('[data-key="'+key+'"]')
  assert.equal(await run(get('.formula')+'.value'),'9')
  await tab('ai')
  await waitFor('.ask-text:enabled')
  await run(get('.ask-text')+'.value="sample"')
  await click('[data-module=send]')
  await waitFor('.assistant:not(.waiting)')
  assert.equal(await run(get('.assistant')+'.textContent'),'Reply to sample')
  assert.deepEqual(calls.find(([name])=>name==='ai-send'),['ai-send','sample','m1'])
  await click('[data-module=models]')
  await wait(()=>calls.some(([name,target])=>name==='desktop'&&target==='models'),'open model settings')
  model=null
  wc.send('studio:ai-profile-changed')
  await waitFor('.ask-text:disabled')
  assert.equal(await has('.assistant'),false)
  model={revision:'m2',name:'Second',model:'Local QA'}
  wc.send('studio:ai-profile-changed')
  await waitFor('.ask-text:enabled')
  assert.ok(await run(get('.model-label')+".textContent.includes('Second')"))
  event({locked:true})
  await wait(()=>run('!'+get('.ask-text')),'clear AI on lock')
  event({locked:false})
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
