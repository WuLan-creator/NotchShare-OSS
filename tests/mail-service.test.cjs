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
  await tick(119999)
  assert.equal(s.count,1)
  s.network=false
  await tick(1)
  assert.equal(s.app.view().accounts[0].error,'mail_offline')
  s.network=true
  await tick(239999)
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
