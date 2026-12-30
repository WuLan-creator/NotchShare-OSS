'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const os=require('node:os')
const {randomBytes}=require('node:crypto')
const {MailService}=require('../ui/app/mail-service.cjs')
const {desktopOptions}=require('../ui/app/mail-desktop.cjs')
const fixture=id=>({id:'9:'+id,subject:'Private subject '+id,from:'Any <person@example.org>',
  date:1777000000000+id,snippet:'请先核对第一句话。第二句不应出现。',unread:true})
const connection={provider:'imap',email:'inbox@example.org',password:'fixture-only-password',smtpHost:'smtp.example.org'}
const body='Private first line. <img src="https://invalid.example/">'
const draft={to:'person@example.com',subject:'review',body}
function setup(t){
  const directory=fs.mkdtempSync(path.join(os.tmpdir(),'ns-mail-'))
  const vault=new Map()
  const s={directory,items:[fixture(2),fixture(1)],reads:[],sends:[],receipts:[],network:true,changed:0,count:0,notices:true}
  s.storage={isEncryptionAvailable:()=>!s.unavailable,getSelectedStorageBackend:()=>s.weak?'basic_text':'gnome_libsecret',
    encryptString(text){
      const key=randomBytes(24)
      if(s.diskFull)throw Error('access denied')
      vault.set(key.toString('hex'),text)
      s.decrypted=text
      return key
    },
    decryptString(cipher){
      if(!vault.has(cipher.toString('hex')))throw Error('bad cipher')
      return vault.get(cipher.toString('hex'))
    }}
  s.driver={
    normalize:({provider,email,password,smtpHost})=>({provider,email,password,smtpHost}),
    authorize:async(provider,{clientId})=>({email:provider+'@example.org',provider,clientId,refreshToken:'initial-private'}),
    async list(){s.count++;return s.items},
    async read(_,id){s.reads.push(id);return {...s.items.find(i=>i.id===id),body}},
    async send(_,fields){s.sends.push(fields);return true}
  }
  s.start=()=>{
    s.app?.close()
    s.app=new MailService({directory,storage:s.storage,locked:()=>!!s.locked,online:()=>s.network,
      notices:()=>s.notices,changed:()=>s.changed++,imap:s.driver,oauth:s.driver,
      chooseGoogle:async()=>({clientId:'from-dialog'}),confirmSend:async fields=>{s.receipts.push(fields);return s.confirm===true}})
    s.app.start()
    return s.app
  }
  s.start()
  s.add=async(fields=connection)=>{
    const r=await s.app.act('connect',fields)
    assert.equal(r.ok,true,r.error)
    s.id=r.id
    return r
  }
  s.call=(op,fields={})=>s.app.act(op,{accountId:s.id,...fields})
  t.after(()=>{
    s.app.close()
    for(const name of fs.readdirSync(directory)){
      assert.match(name,/^(?:mail-accounts\.json(?:\.[0-9a-f]+\.tmp)?|desktop\.json|preview-google\.enc)$/)
      fs.unlinkSync(path.join(directory,name))
    }
    fs.rmdirSync(directory)
  })
  return s
}

test('two inboxes, equal message ids, out-of-order arrivals, local read and restart are independent',async t=>{
  const s=setup(t)
  const first=await s.app.act('authorize',{provider:'google',custom:true})
  assert.ok(first.ok)
  await s.add()
  s.items.splice(1,0,{...fixture(3),date:fixture(2).date-1})
  const other={accountId:first.id,id:'9:3'}
  const mail=await s.app.act('refresh',other)
  assert.deepEqual(mail.view.alerts.map(i=>i.accountId),[first.id])
  assert.equal((await s.call('refresh')).view.alerts.length,2)
  const opened=await s.app.act('read',other)
  assert.equal(opened.message.localOnly,true)
  assert.equal(opened.message.unread,false)
  assert.deepEqual(opened.view.alerts.map(i=>i.accountId),[s.id])
  assert.ok(!s.decrypted.includes('Private subject'))
  s.start()
  const restored=await s.app.act('refresh',other)
  assert.equal(restored.view.items.find(i=>i.id===other.id).unread,false)
  assert.deepEqual((await s.call('refresh')).view.alerts.map(i=>i.accountId),[s.id])
  s.items.push({...fixture(0),date:1})
  assert.equal((await s.app.act('refresh',other)).view.alerts.length,1)
})
test('30s background arrivals signal changes; opening during next poll waits, marks read and clears only that alert',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1700000000000})
  const s=setup(t)
  await s.add()
  const before=s.changed,marks=[]
  s.items.unshift(fixture(4),fixture(3))
  s.driver.markRead=async(_,id)=>marks.push(id)
  t.mock.timers.tick(30000)
  await new Promise(resolve=>setImmediate(resolve))
  assert.ok(s.changed>before)
  assert.equal(s.app.view().alerts.length,2)
  const hold=Promise.withResolvers()
  s.driver.list=async()=>hold.promise
  t.mock.timers.tick(30000)
  const reading=s.call('read',{id:'9:3'})
  hold.resolve(s.items)
  const result=await reading
  assert.ok(result.ok)
  assert.deepEqual(marks,['9:3'])
  assert.equal(result.message.localOnly,false)
  assert.deepEqual(result.view.alerts.map(i=>i.id),['9:4'])
  assert.equal((await s.call('refresh')).view.items.find(i=>i.id==='9:3').unread,false)
  s.items[1].unread=false
  await s.call('refresh')
  s.items[1].unread=true // A later deliberate mark-as-unread must sync, without a new arrival.
  const again=await s.call('refresh')
  assert.equal(again.view.items[1].unread,true)
  assert.deepEqual(again.view.alerts.map(i=>i.id),['9:4'])
})
test('a read or mark failure cannot lose a message, and recovery does not re-announce the same one',async t=>{
  const s=setup(t)
  await s.add()
  s.items.unshift(fixture(3))
  await s.call('refresh')
  const read=s.driver.read
  s.driver.read=async()=>{throw Error('mail_offline')}
  const fields={id:'9:3'}
  const failed=await s.call('read',fields)
  assert.equal(failed.error,'mail_offline')
  assert.equal(failed.view.alerts.length,1)
  assert.ok(failed.view.items[0].unread)
  s.driver.read=read
  s.driver.markRead=async()=>{throw Error('mail_offline')}
  const opened=await s.call('read',fields)
  assert.ok(opened.message.localOnly)
  assert.equal(opened.view.alerts.length,0)
  assert.equal((await s.call('refresh')).view.items[0].unread,false)
})
test('renewal preserves pending cards, checks the address, and keeps contacts out of state and disk',async t=>{
  const s=setup(t)
  const first=await s.app.act('authorize',{provider:'google',custom:true})
  const accountId=first.id
  s.items.unshift(fixture(3))
  await s.app.act('refresh',{accountId})
  const connect={accountId,provider:'google'}
  const issue=s.driver.authorize
  s.driver.authorize=async()=>({provider:'google',email:'other@example.org'})
  assert.equal((await s.app.act('authorize',connect)).error,'mail_account')
  s.driver.authorize=async(...args)=>({...await issue(...args),contacts:true,manage:true})
  const replacement=await s.app.act('authorize',connect)
  assert.equal(replacement.id,accountId)
  assert.equal(replacement.view.alerts[0].id,'9:3')
  s.driver.contacts=async()=>({entries:[{name:'Test Contact',email:'person@example.org'}]})
  const directory=await s.app.act('contacts',{accountId})
  assert.deepEqual(directory.contacts,[{name:'Test Contact',email:'person@example.org'}])
  assert.ok(!JSON.stringify(directory.view).includes('Test Contact')&&!s.decrypted.includes('Test Contact'))
})
function downloadTarget(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'notch-mail-file-'))
  const file=path.join(dir,'下载结果.zip')
  t.after(()=>{
    assert.equal(path.dirname(path.resolve(dir)),path.resolve(os.tmpdir()))
    assert.match(path.basename(dir),/^notch-mail-file-[a-zA-Z0-9]+$/)
    const items=fs.readdirSync(dir)
    for(const name of items){
      assert.ok(name===path.basename(file)||/^\.notchshare-[a-f0-9-]+\.part$/.test(name))
      fs.unlinkSync(path.join(dir,name))
    }
    fs.rmdirSync(dir)
    assert.ok(!items.some(name=>name.endsWith('.part')))
  })
  return file
}

test('Gmail reader to native Save As to disk uses only the live attachment, without exposing its path, bytes or key',async t=>{
  const s=setup(t),destination=downloadTarget(t),payload=randomBytes(413227),lookups=[],revealed=[]
  const result=await s.app.act('authorize',{provider:'google',custom:true})
  const accountId=result.id,id='m101'
  const row=s.app.rows.get(accountId)
  Object.assign(row.account,{clientId:'app.apps.googleusercontent.com',accessToken:'test-only',expiresAt:Date.now()+3600000})
  row.items=[{accountId,id,unread:false}]
  s.app.oauth=require('../ui/app/mail-oauth.cjs').createOAuth({fetch:async url=>{
    lookups.push(url)
    if(url.endsWith('/attachments/only-server-knows'))return Response.json({data:payload.toString('base64url'),size:payload.length})
    return Response.json({id,payload:{mimeType:'multipart/mixed',parts:[
      {mimeType:'text/plain',body:{data:Buffer.from('Test').toString('base64url')}},
      {mimeType:'application/zip',filename:'../a/..\\项目\u202e.zip',body:{attachmentId:'only-server-knows',size:payload.length}},
    ]}})
  }})
  let cancelled=true,prompt
  const win={isDestroyed:()=>false,isVisible:()=>true,isMinimized:()=>false}
  const native=desktopOptions({dialog:{showSaveDialog:async(owner,settings)=>{
    assert.equal(owner,win)
    prompt=settings
    return {canceled:cancelled,filePath:destination}
  }},downloads:()=>path.dirname(destination),parent:()=>win,shell:{showItemInFolder:path=>revealed.push(path)},
    language:()=>'zh-CN',locked:()=>false,env:{}})
  s.app.chooseAttachment=native.chooseAttachment
  s.app.revealAttachment=native.revealAttachment
  const opened=await s.app.act('read',{accountId,id})
  assert.ok(opened.ok,opened.error)
  assert.deepEqual(opened.message.attachments,[{name:'项目.zip',size:payload.length,approximate:false}])
  assert.ok(!JSON.stringify(opened).includes('only-server-knows'))
  assert.equal(lookups.length,1)
  const req={accountId,id,viewId:opened.message.viewId,index:0}
  assert.equal((await s.app.act('download',{...req,viewId:'stale'})).error,'mail_missing')
  assert.equal((await s.app.act('download',{...req,id:'different'})).error,'mail_missing')
  for(const changed of [{index:1},{index:'0'},{index:-1},{path:'test'},{url:'file:xyz'},{key:'other'}])
    assert.equal((await s.app.act('download',{...req,...changed})).error,'mail_invalid')
  assert.equal(prompt,undefined)
  assert.equal((await s.app.act('download',req)).error,'mail_cancelled')
  assert.equal(prompt.defaultPath,path.join(path.dirname(destination),'项目.zip'))
  assert.equal(lookups.length,1)
  assert.equal(fs.existsSync(destination),false)
  cancelled=false
  const saved=await s.app.act('download',req)
  assert.ok(saved.ok,saved.error)
  assert.equal(saved.size,payload.length)
  assert.equal(lookups.length,2)
  assert.ok(payload.equals(fs.readFileSync(destination)))
  assert.ok(!JSON.stringify(saved).includes('下载结果'))
  assert.ok(!s.decrypted.includes('only-server-knows'))
  assert.equal(revealed.length,0)
  s.network=false
  assert.ok((await s.app.act('showFile',req)).ok)
  assert.deepEqual(revealed,[destination])
  await s.app.act('forget',{viewId:req.viewId})
  assert.equal((await s.app.act('showFile',req)).error,'mail_missing')
  assert.equal(revealed.length,1)
})

test('truncated, interrupted, cancelled and locked downloads preserve the previous file and allow retry',async t=>{
  const s=setup(t),destination=downloadTarget(t)
  await s.add()
  fs.writeFileSync(destination,'original')
  const attachments=[{name:'large',size:33*1024*1024},{name:'small.txt',size:4}]
  s.driver.read=async(_,id)=>({...fixture(1),id,body,attachments})
  const opened=await s.call('read',{id:'9:1'})
  const req={id:'9:1',index:1,viewId:opened.message.viewId}
  s.app.chooseAttachment=()=>destination
  let action
  s.driver.download=async(_account,_id,_file,{write,signal})=>{
    await write(Buffer.from('ab'))
    if(action==='short')return
    if(action==='interrupted')throw Error('mail_offline')
    if(action==='cancel'){
      await s.app.act('cancelDownload',{viewId:req.viewId})
      assert.equal(signal.aborted,true)
    }
    if(action==='lock')s.locked=true
    await write(Buffer.from('cd'))
  }
  assert.equal((await s.call('download',{...req,index:0})).error,'mail_file_large')
  for(const [mode,error] of [['short','mail_file_invalid'],['interrupted','mail_offline'],['cancel','mail_cancelled'],['lock','mail_locked']]){
    action=mode
    assert.equal((await s.call('download',req)).error,error)
    s.locked=false
    assert.equal(fs.readFileSync(destination,'utf8'),'original')
    assert.deepEqual(fs.readdirSync(path.dirname(destination)),[path.basename(destination)])
  }
  action='success'
  assert.equal((await s.call('download',req)).size,4)
  assert.equal(fs.readFileSync(destination,'utf8'),'abcd')
})

test('cancelling while waiting for a background refresh never opens a late Save As dialog',async t=>{
  const s=setup(t)
  await s.add()
  s.driver.read=async()=>({...fixture(1),body,attachments:[{name:'test.txt',size:1}]})
  const opened=await s.call('read',{id:'9:1'})
  const viewId=opened.message.viewId,barrier=Promise.withResolvers()
  const row=s.app.rows.get(s.id)
  row.poll=barrier.promise
  let prompted=false
  s.app.chooseAttachment=()=>{prompted=true}
  s.driver.download=assert.fail
  const pending=s.call('download',{id:'9:1',viewId,index:0})
  await s.app.act('cancelDownload',{viewId})
  barrier.resolve()
  assert.equal((await pending).error,'mail_cancelled')
  assert.equal(prompted,false)
})

test('attachment names retain useful suffixes but cannot escape the dialog directory or spoof the extension',()=>{
  const {describe}=require('../ui/app/mail-attachments.cjs')
  const name=value=>describe({name:value,type:'application/pdf'},0).name
  assert.equal(name('C:\\a\\NUL.zip'),'_NUL.zip')
  assert.equal(name('...'),'attachment-1.pdf')
  assert.equal(name('a.zip:evil'),'a.zip_evil')
  assert.equal(name('link.LnK'),'link.LnK.download')
  assert.equal(name('a\u2066.jpeg\r\n  '),'a.jpeg')
  const long=name('文件📁'.repeat(200)+'.docx')
  assert.ok(Buffer.byteLength(long)<220&&long.endsWith('.docx'))
})

test('trash and external links are restricted to the opened message and use native confirmation',async t=>{
  const s=setup(t),actions=[]
  await s.add()
  const opened={id:'9:1'}
  s.driver.read=async()=>({...fixture(1),body,links:['https://example.org/'],reference:'<abc@example.org>'})
  s.driver.trash=async(_,id)=>actions.push(id)
  s.app.openLink=async url=>{actions.push(url);return true}
  assert.equal((await s.call('trash',opened)).error,'mail_missing')
  const result=await s.call('read',opened)
  assert.ok(!result.message.links)
  assert.equal((await s.call('link',{...opened,index:3})).error,'mail_invalid')
  assert.ok((await s.call('link',{...opened,index:0,url:'file:///ignored'})).ok)
  assert.equal((await s.call('trash',opened)).error,'mail_cancelled')
  assert.equal(s.app.view().items.length,2)
  s.app.confirmTrash=async()=>true
  assert.equal((await s.call('trash',{id:'9:2'})).error,'mail_missing')
  assert.ok((await s.call('trash',opened)).ok)
  assert.deepEqual(actions,['https://example.org/','9:1'])
  assert.equal(s.app.view().items.length,1)
  assert.equal((await s.call('trash',opened)).error,'mail_missing')
  assert.equal(s.app.opened,null)
})
test('leaving the reader releases only that message, including after late navigation',async t=>{
  const s=setup(t)
  await s.add()
  const one=await s.call('read',{id:'9:2'}),two=await s.call('read',{id:'9:1'})
  await s.app.act('forget',{viewId:one.message.viewId})
  assert.equal(s.app.opened.id,'9:1')
  await s.app.act('forget',{viewId:two.message.viewId})
  assert.equal(s.app.opened,null)
  assert.equal((await s.call('translate',{id:'9:1'})).error,'mail_missing')
})
test('untrusted HTML becomes a bounded, inert tree, with links kept outside the tree',()=>{
  const {layout}=require('../ui/app/mail-rich.cjs')
  const {rich,links}=layout('<h2 style="color:#abcdef;position:fixed" onclick="never()">Title</h2>'+
    '<table><tr><td>Data</td></tr></table><p style="display:none">hidden</p><svg><text>tracking</text></svg>'+
    '<form>form body</form><iframe src="https://example.invalid"></iframe><img src="https://example.invalid/tracker">'+
    '<script>steal()</script><style>body{background:url(https://example.invalid)}</style>'+
    '<a href="file:///path">Files</a><a href="javascript:x">X</a><a href="https://example.org/test">Details</a>')
  assert.deepEqual(rich[0],{tag:'h2',style:{color:'#abcdef'},children:['Title']})
  assert.equal(rich[1].tag,'table')
  assert.deepEqual(links,['https://example.org/test'])
  assert.doesNotMatch(JSON.stringify(rich),/never|position|hidden|tracking|form body|tracker|steal|javascript|file:|https:/)
  assert.deepEqual(layout('<div>'.repeat(60)+'text'+'</div>'.repeat(60)),{})
  assert.deepEqual(layout('x'.repeat(300000)),{})
})
test('translation uses only the selected provider, POSTs masked message text, and never falls back on error',async()=>{
  const {translate}=require('../ui/app/mail-translate.cjs')
  const source='Hello new@example.org https://example.org/login 921584'
  const options={engine:'google',from:'auto',to:'zh-CN'}
  const log=[]
  const fetch=async(url,opts)=>{
    assert.equal(opts.method,'POST')
    assert.equal(opts.credentials,'omit')
    assert.equal(opts.redirect,'error')
    assert.ok(!opts.headers.Authorization)
    assert.doesNotMatch(url,/Hello|example\.org/)
    const form=new URLSearchParams(opts.body)
    const text=form.get('q')
    assert.doesNotMatch(text,/example\.org|921584|https:/)
    log.push(new URL(url).hostname)
    if(form.has('langpair'))return Response.json({responseStatus:200,responseData:{translatedText:text}})
    return Response.json([[[text]]])
  }
  for(const engine of ['google','mymemory'])assert.equal(await translate(source,{...options,engine},{fetch}),source)
  assert.deepEqual(log,['translate.googleapis.com','api.mymemory.translated.net'])
  let count=0
  await assert.rejects(translate(source,options,{fetch:async()=>{count++;return new Response('',{status:429})}}),/mail_quota/)
  assert.equal(count,1)
  await assert.rejects(translate(source,{...options,engine:'https://example.invalid'},{fetch:assert.fail}),/mail_invalid/)
  await assert.rejects(translate(source,{...options,to:'evil'},{fetch:assert.fail}),/mail_invalid/)
})
test('empty installation never polls; initial sync does not turn historical unread messages into reminders',async t=>{
  const s=setup(t)
  assert.equal(s.app.timer,null)
  assert.equal(s.count,0)
  const reply=await s.add()
  assert.ok(s.app.timer)
  assert.deepEqual(reply.view.alerts,[])
  assert.equal(reply.view.items[0].snippet,'请先核对第一句话。')
  assert.ok(!JSON.stringify(reply).includes(connection.password))
  s.items.unshift(fixture(3))
  const r=await s.call('refresh')
  assert.deepEqual(r.view.alerts.map(i=>i.id),['9:3'])
  assert.equal(r.view.alerts[0].from,s.items[0].from)
  assert.equal(r.view.alerts[0].date,s.items[0].date)
  assert.ok(!s.decrypted.includes('Private subject'))
  assert.ok(!s.decrypted.includes('person@example.org'))
  const file=fs.readFileSync(s.app.file,'utf8')
  for(const k of [connection.email,connection.password,body,'9:3','第一句'])assert.ok(!file.includes(k))
  s.start()
  await s.call('refresh')
  assert.equal(s.app.view().alerts.length,1)
  const dismissed=await s.call('dismiss',{id:'9:3'})
  assert.equal(dismissed.view.alerts.length,0)
  assert.equal(dismissed.view.items.length,3)
  assert.deepEqual(s.reads,[])
  s.start()
  assert.equal((await s.call('refresh')).view.alerts.length,0)
  assert.ok((await s.call('remove')).ok)
  assert.equal(s.app.timer,null)
  assert.equal(s.start().view().accounts.length,0)
})
test('Microsoft Translator is opt-in, sends only masked text to its official endpoint and never leaks its key',async t=>{
  const s=setup(t)
  await s.add()
  s.app.config.translator={key:'test-translation-only',region:'eastasia'}
  const view=s.app.view()
  assert.equal(view.microsoftTranslator,true)
  assert.equal(JSON.stringify(view).includes('test-translation-only'),false)
  const {translate}=require('../ui/app/mail-translate.cjs')
  const params={engine:'microsoft',from:'auto',to:'zh-CN'}
  const calls=[]
  const fetch=async(url,options)=>{
    calls.push({url,options})
    return Response.json([{translations:[{text:'你好'}]}])
  }
  await assert.rejects(translate('Hi',params,{fetch}),/mail_translate/)
  assert.equal(await translate('Hi person@example.org',params,{fetch,microsoft:s.app.config.translator}),'你好')
  assert.equal(calls.length,1)
  const {url,options}=calls[0]
  assert.equal(url,'https://api.cognitive.microsofttranslator.com/translate?api-version=3.0&to=zh-Hans')
  assert.equal(options.headers['Ocp-Apim-Subscription-Key'],'test-translation-only')
  assert.equal(options.headers['Ocp-Apim-Subscription-Region'],'eastasia')
  assert.equal(options.credentials,'omit')
  assert.equal(options.redirect,'error')
  assert.deepEqual(JSON.parse(options.body),[{Text:'Hi ⟦0⟧'}])
})

test('disabling alerts clears pending cards even after a restart; later arrivals can alert again',async t=>{
  const s=setup(t)
  await s.add()
  s.items.unshift(fixture(3))
  assert.equal((await s.call('refresh')).view.alerts.length,1)
  s.notices=false
  s.app.clearNotices()
  s.notices=true
  s.start()
  assert.equal((await s.call('refresh')).view.alerts.length,0)
  s.items.unshift(fixture(4))
  assert.deepEqual((await s.call('refresh')).view.alerts.map(i=>i.id),['9:4'])
  assert.equal(s.app.view().items.length,4)
})
test('opening an alert shows only the selected plain text; close and read have no server-side delete',async t=>{
  const s=setup(t)
  s.items=[]
  await s.add()
  s.items=[fixture(4),fixture(3),{...fixture(1),unread:false}]
  const value=await s.call('refresh')
  assert.equal(value.view.alerts.length,2)
  assert.equal((await s.call('read',{id:'9:5'})).error,'mail_missing')
  assert.deepEqual(s.reads,[])
  const read=await s.call('read',{id:'9:3'})
  assert.equal(read.message.body,body)
  assert.equal(read.view.items.length,3)
  assert.deepEqual(read.view.alerts.map(i=>i.id),['9:4'])
  assert.ok(!JSON.stringify(s.app.view()).includes('Private first line'))
  assert.ok(!s.decrypted.includes('Private first line'))
  s.items[0].unread=false
  const after=await s.call('refresh')
  assert.equal(after.view.alerts.length,0)
  s.driver.read=async()=>({...fixture(1),body})
  assert.equal((await s.call('read',{id:'9:3'})).error,'mail_missing')
})
test('muting is respected, old messages resurfacing at the back of a page do not cause new alerts',async t=>{
  const s=setup(t)
  await s.add()
  s.items.push(fixture(0))
  assert.equal((await s.call('refresh')).view.alerts.length,0)
  s.notices=false
  s.items.unshift(fixture(3))
  assert.equal((await s.call('refresh')).view.alerts.length,0)
  s.notices=true
  assert.equal((await s.call('refresh')).view.alerts.length,0)
  s.items.unshift(fixture(4))
  assert.equal((await s.call('refresh')).view.alerts.length,1)
  s.notices=false
  assert.equal(s.app.view().alerts.length,0)
})
test('delayed IMAP arrival can have an older send date. UID validity changes start a silent baseline',async t=>{
  const s=setup(t)
  await s.add()
  s.items.push({...fixture(3),date:1})
  assert.deepEqual((await s.call('refresh')).view.alerts.map(m=>m.id),['9:3'])
  s.items=[{...fixture(5),id:'10:5'}]
  assert.deepEqual((await s.call('refresh')).view.alerts,[])
  s.items.push({...fixture(6),id:'10:6',date:2})
  assert.deepEqual((await s.call('refresh')).view.alerts.map(m=>m.id),['10:6'])
})
test('no plaintext fallback, bad storage never overwritten, failures do not expose login data',async t=>{
  const s=setup(t)
  s.weak=true
  s.start()
  assert.equal((await s.app.act('connect',connection)).error,'mail_storage')
  assert.equal(s.count,0)
  s.weak=false
  s.start()
  s.diskFull=true
  assert.equal((await s.app.act('connect',connection)).error,'mail_storage')
  assert.equal(s.app.view().accounts.length,0)
  s.diskFull=false
  s.driver.list=async()=>{throw Error('real error contains '+connection.password)}
  assert.equal((await s.app.act('connect',connection)).error,'mail_offline')
  fs.writeFileSync(s.app.file,'bad')
  s.start()
  assert.equal(s.app.view().secure,false)
  assert.equal((await s.app.act('connect',connection)).error,'mail_storage')
  assert.equal(fs.readFileSync(s.app.file,'utf8'),'bad')
})
test('locking during a fetch cancels it and hides data immediately, even on immediate unlock',async t=>{
  const s=setup(t)
  await s.add()
  const pending=Promise.withResolvers()
  let signal
  s.driver.read=async(_a,_id,options)=>{signal=options.signal;return pending.promise}
  const reply=s.call('read',{id:'9:2'})
  assert.equal((await s.call('read',{id:'9:1'})).error,'mail_busy')
  s.locked=true
  s.app.pause()
  assert.ok(signal.aborted)
  assert.equal(s.app.timer,null)
  assert.equal(s.app.view().accounts.length,0)
  assert.equal((await s.call('refresh')).error,'mail_locked')
  s.locked=false
  s.app.start()
  pending.resolve({...fixture(2),body})
  const late=await reply
  assert.equal(late.ok,false)
  assert.equal(late.message,undefined)
  assert.equal(s.app.view().items.length,0)
})
test('a confirmed plain text send runs once; validation, cancelling, hiding or removing the account stops it',async t=>{
  const s=setup(t)
  await s.add()
  assert.equal((await s.call('send',{...draft,to:'to@example.org\r\ncc:bad'})).error,'mail_invalid')
  assert.equal((await s.call('send',{...draft,subject:'bad\nbcc'})).error,'mail_invalid')
  assert.equal((await s.call('send',{...draft,body:'a'.repeat(20001)})).error,'mail_large')
  assert.equal(s.receipts.length,0)
  assert.equal((await s.call('send',draft)).error,'mail_cancelled')
  assert.equal(s.sends.length,0)
  assert.equal(s.receipts[0].from,connection.email)
  s.confirm=true
  const result=await s.call('send',draft)
  assert.ok(result.ok)
  assert.deepEqual(s.sends,[draft])
  const pending=Promise.withResolvers()
  s.app.confirmSend=()=>pending.promise
  const wait=s.call('send',draft)
  assert.equal((await s.call('send',draft)).error,'mail_busy')
  assert.equal((await s.call('remove')).ok,true)
  pending.resolve(true)
  assert.equal((await wait).error,'mail_cancelled')
  assert.equal(s.sends.length,1)
  await s.add({...connection,smtpHost:''})
  assert.equal((await s.call('send',draft)).error,'mail_invalid')
})
test('OAuth config stays native. Refresh-token rotation is saved even if listing fails, and cancellation wins',async t=>{
  const s=setup(t)
  let reply=await s.app.act('authorize',{provider:'google'})
  assert.equal(reply.error,'mail_oauth_config')
  reply=await s.app.act('authorize',{provider:'google',custom:true})
  assert.ok(reply.ok)
  assert.equal(reply.view.configured.google,true)
  assert.deepEqual(s.app.client('google'),{clientId:'from-dialog'})
  assert.ok(!JSON.stringify(reply).includes('from-dialog'))
  s.id=reply.id
  assert.equal(reply.view.accounts[0].canSend,true)
  assert.equal((await s.app.act('authorize',{provider:'microsoft'})).error,'mail_oauth_config')
  s.driver.list=async account=>{account.refreshToken='rotated-private';throw Error('mail_auth')}
  reply=await s.call('refresh')
  assert.equal(reply.error,'mail_auth')
  assert.ok(s.decrypted.includes('rotated-private'))
  assert.ok(!JSON.stringify(reply).includes('private'))
  const pending=Promise.withResolvers()
  s.driver.authorize=()=>pending.promise
  const login=s.app.act('authorize',{provider:'microsoft',clientId:'qa',custom:true})
  assert.equal((await s.app.act('authorize',{provider:'google'})).error,'mail_busy')
  await s.app.act('cancel')
  pending.resolve({})
  assert.equal((await login).error,'mail_cancelled')
})
test('webmail is restricted to known providers and a visible, unlocked owner. It cannot add accounts',async t=>{
  const s=setup(t),calls=[]
  const options=desktopOptions({shell:{openExternal:url=>calls.push(url)},locked:()=>s.locked,
    parent:()=>({isDestroyed:()=>false,isVisible:()=>!s.hidden,isMinimized:()=>false})})
  s.app.openWebmail=options.openWebmail
  for(const provider of ['google','microsoft','microsoftWork']){
    const reply=await s.app.act('webmail',{provider,url:'https://example.invalid/'})
    assert.ok(reply.ok)
    assert.deepEqual(reply.view.accounts,[])
  }
  assert.deepEqual(calls,['https://mail.google.com/mail/','https://outlook.live.com/mail/','https://outlook.office.com/mail/'])
  for(const provider of ['imap','__proto__','https://example.invalid/']){
    assert.equal((await s.app.act('webmail',{provider})).error,'mail_invalid')
    assert.throws(()=>options.openWebmail(provider),/mail_invalid/)
  }
  s.hidden=true
  assert.equal((await s.app.act('webmail',{provider:'google'})).error,'mail_locked')
  s.locked=true
  assert.equal((await s.app.act('webmail',{provider:'microsoft'})).error,'mail_locked')
  assert.equal(calls.length,3)
})
test('publisher registration allows a new mailbox with no file picker or renderer-provided client ID',async t=>{
  const s=setup(t)
  s.app.config={google:{clientId:'publisher',clientSecret:'publisher-secret'},microsoft:{clientId:'ms-publisher'}}
  assert.deepEqual(s.app.view().configured,{google:true,microsoft:true})
  s.app.chooseGoogle=()=>assert.fail('Unexpected picker')
  for(const provider of ['google','microsoft']){
    const reply=await s.app.act('authorize',{provider,clientId:'ignored'})
    assert.ok(reply.ok)
    assert.equal(s.app.rows.get(reply.id).account.clientId,s.app.config[provider].clientId)
    assert.doesNotMatch(JSON.stringify(reply),/publisher|private|ignored/)
  }
  s.locked=true
  assert.deepEqual(s.app.view().configured,{google:false,microsoft:false})
})
test('background poll observes the idle interval, network backoff and offline pause',async t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1700000000000})
  const s=setup(t)
  await s.add()
  const tick=async ms=>{t.mock.timers.tick(ms);await new Promise(resolve=>setImmediate(resolve))}
  await tick(29999)
  assert.equal(s.count,1)
  s.network=false
  await tick(1)
  assert.equal(s.app.view().accounts[0].error,'mail_offline')
  s.network=true
  await tick(59999)
  assert.equal(s.count,1)
  await tick(1)
  assert.equal(s.count,2)
  s.app.pause()
  await tick(900000)
  assert.equal(s.count,2)
})
test('island IPC projects only enabled summaries, rejects wrong frames and cannot replay the last unlocked snapshot',async t=>{
  const s=setup(t)
  await s.add()
  s.items.unshift(fixture(3))
  await s.call('refresh')
  const file=require.resolve('../ui/app/island-studio/link.cjs')
  const {createRequire,wrap}=require('node:module'),local=createRequire(file),mod={exports:{}}
  let invoke,opened
  const url='app://notchshare/island'
  const electron={app:{getPath:()=>s.directory},ipcMain:{handle:(_,fn)=>{invoke=fn}}}
  const inject=id=>{
    if(id==='electron')return electron
    if(id==='./window.cjs')return {}
    if(id==='../tool-services.cjs')return {observe(){}}
    if(id==='./tool-panel.cjs')return {createPanel:()=>({close(){}})}
    return local(id)
  }
  require('node:vm').runInThisContext(wrap(fs.readFileSync(file,'utf8')))(mod.exports,inject,mod,file,path.dirname(file))
  const studio=mod.exports.createLive({qa:true,preferences:{showName:true},allowed:()=>false})
  const sender={getURL:()=>url,mainFrame:{},send(){}}
  const win={webContents:sender,isDestroyed:()=>false,isVisible:()=>true,isMinimized:()=>false,on(){},once(){}}
  const request=(...args)=>invoke({sender,senderFrame:sender.mainFrame},...args).then(r=>r.result)
  const clip={locked:false,state:{}}
  studio.bind({clip,mail:s.app,openMail:args=>{opened=args;return true}})
  studio.attach(win,url)
  const refresh=async pages=>{
    studio.update({workspace:{pages}})
    await new Promise(resolve=>setImmediate(resolve))
    return request('snapshot')
  }
  const target={accountId:s.id,id:'9:3'}
  try{
    assert.equal((await invoke({sender,senderFrame:{}},'mail','read',target)).error,'denied')
    const alerts=await refresh(['alerts'])
    assert.deepEqual(Object.keys(alerts.workspace.mail),['alerts'])
    assert.equal(alerts.workspace.mail.alerts[0].id,target.id)
    assert.equal((await request('mail','read',target)).error,'mail_locked')
    assert.ok((await request('mail','open',target)).ok)
    assert.deepEqual(opened,target)
    const full=await refresh(['tools','alerts'])
    assert.equal(full.workspace.mail.items.length,3)
    assert.ok(!JSON.stringify(full).includes(connection.password))
    assert.ok(!JSON.stringify(full).includes(body))
    assert.equal((await request('mail','read',target)).message.body,body)
    clip.locked=true
    assert.equal((await request('snapshot')).workspace.mail,undefined)
    assert.equal((await request('mail','read',target)).error,'mail_locked')
    clip.locked=false
    assert.equal((await refresh(['todo'])).workspace.mail,undefined)
    assert.equal((await request('mail','open',target)).error,'mail_locked')
  }finally{
    studio.close()
    await studio.history.close()
    fs.rmdirSync(path.join(s.directory,'notchshare-island-studio'))
  }
})
test('preview picks up only the encrypted app registration and keeps other profiles independent',t=>{
  const s=setup(t),file=path.join(s.directory,'preview-google.enc')
  const opts=()=>desktopOptions({env:{},preview:{directory:s.directory,storage:s.storage}}).config.google
  const config={clientId:'local.apps.googleusercontent.com',clientSecret:'test-key'}
  fs.writeFileSync(file,JSON.stringify(config))
  assert.equal(opts().clientId,undefined)
  fs.writeFileSync(file,s.storage.encryptString(JSON.stringify({...config,token_uri:'https://example.invalid'})))
  assert.deepEqual(opts(),config)
  assert.equal(desktopOptions({env:{}}).config.google.clientId,undefined)
  s.storage.isEncryptionAvailable=()=>false
  assert.equal(opts().clientId,undefined)
})
test('native confirmation defaults to cancel. Import accepts desktop JSON only and ignores supplied URLs',async t=>{
  const s=setup(t)
  let box,opened=0
  const file=path.join(s.directory,'desktop.json')
  const options=desktopOptions({parent:()=>({isDestroyed:()=>false,isVisible:()=>true,isMinimized:()=>false}),
    language:()=>'zh-CN',locked:()=>false,env:{},shell:{openExternal(){opened++}},
    dialog:{showOpenDialog:async()=>({filePaths:[file]}),showMessageBox:async(_o,args)=>{box=args;return {response:0}}}})
  fs.writeFileSync(file,JSON.stringify({web:{client_id:'web'}}))
  await assert.rejects(options.chooseGoogle(),/mail_oauth_config/)
  fs.writeFileSync(file,JSON.stringify({installed:{client_id:'app'}}))
  assert.deepEqual(await options.chooseGoogle(),{clientId:'app'})
  fs.writeFileSync(file,JSON.stringify({installed:{client_id:'app',client_secret:'key',token_uri:'https://example.invalid'}}))
  assert.deepEqual(await options.chooseGoogle(),{clientId:'app',clientSecret:'key'})
  assert.throws(()=>options.openExternal('https://example.invalid/auth'),/mail_oauth_config/)
  options.openExternal('https://accounts.google.com/o/oauth2/v2/auth?test=qa')
  assert.equal(opened,1)
  assert.equal(await options.confirmSend({...draft,from:connection.email}),false)
  assert.equal(box.defaultId,0)
  assert.equal(box.cancelId,0)
  assert.match(box.detail,/person@example.com/)
})
