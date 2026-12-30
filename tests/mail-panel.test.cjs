'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const {mountMail}=require('../ui/app/island-studio/mail-panel.mjs')
const {mailLanguages,mailCopy}=require('../ui/app/island-studio/mail-strings.mjs')
const {mailMarks}=require('../ui/app/island-studio/mail-marks.mjs')
const {createHash}=require('node:crypto')

const t=mailCopy('zh-CN')
const account={id:'one',email:'test@example.test',provider:'google',canSend:true}
const other={id:'two',email:'second@example.test',provider:'imap',canSend:false}
const item={accountId:'one',id:'m1',subject:'Plan',from:'Alice',date:1700000000000,snippet:'Hello.',unread:true}
const empty={secure:true,accounts:[],items:[],alerts:[],configured:{google:false,microsoft:false}}
const state={...empty,accounts:[account,other],items:[item,{...item,accountId:'two',subject:'Another inbox'}]}
const tick=()=>new Promise(resolve=>setImmediate(resolve))

// Small event host for the real controller. The browser handles actual form validation and layout.
function fixture(initial=state,handler=()=>({ok:true}),options={}){
  const listeners={},nodes=new Map(),calls=[]
  let html='',returns=0
  const node=key=>{
    if(!nodes.has(key))nodes.set(key,{dataset:{},textContent:'',focus(){},setAttribute(){},remove(){}})
    return nodes.get(key)
  }
  const host={
    addEventListener(type,fn,{signal}){
      listeners[type]=fn
      signal.addEventListener('abort',()=>delete listeners[type])
    },
    set innerHTML(next){html=next;nodes.clear()},
    querySelector(selector){
      if(!html||selector==='[data-mail-form="compose"]'&&!html.includes('data-mail-form="compose"'))return null
      return node(selector)
    },
    querySelectorAll:selector=>selector.includes('password')?[node('password')]:[],
    replaceChildren(){this.innerHTML=''}
  }
  const api={mail(op,data){calls.push([op,data]);return Promise.resolve(handler(op,data))}}
  const panel=mountMail(host,{state:initial,api,back:()=>returns++,language:'zh-CN',...options})
  return {
    panel,calls,node,get html(){return html},get returns(){return returns},
    click(mail,props={}){
      assert.ok(html.includes('data-mail="'+mail+'"'),mail)
      const button={dataset:{mail,...props},remove(){}}
      listeners.click({target:{closest:()=>button}})
    },
    selectAccount(value){listeners.change({target:{value,matches:selector=>selector==='.mail-select'}})},
    submit(mailForm,values){
      const elements=Object.fromEntries(Object.entries(values).map(([key,value])=>[key,key==='smtp'?{checked:value}:{value}]))
      const event={target:{dataset:{mailForm},elements},preventDefault(){}}
      listeners.submit(event)
      return elements
    }
  }
}

test('mail covers the four island languages, setup choices and every contracted failure',()=>{
  const failures='invalid auth offline tls missing send large cancelled oauth_config storage busy locked limit'.split(' ')
  assert.deepEqual(Object.keys(mailLanguages),['zh-CN','zh-TW','en-US','ja-JP'])
  for(const [language,copy] of Object.entries(mailLanguages)){
    for(const value of Object.values(copy))assert.ok(value?.trim(),language)
    for(const code of failures)assert.ok(copy['mail_'+code])
    const ui=fixture(empty,undefined,{language})
    assert.ok(ui.html.includes(copy.home))
    for(const choice of ['google','microsoft','imap'])assert.ok(ui.html.includes('data-mail="'+choice+'"'))
    assert.doesNotMatch(ui.html,/undefined|type="password"|JSON|clientId|OAuth|data-mail="(google|microsoft)-custom"/)
    assert.ok(ui.html.includes(copy.openWeb)&&ui.html.includes(copy.webHint)&&ui.html.includes(copy.webOnlyHint))
    ui.click('setup')
    assert.match(ui.html,/<details class="mail-advanced">/)
    assert.ok(ui.html.includes(copy.googleGuide)&&ui.html.includes(copy.microsoftGuide))
    ui.click('back')
    assert.match(ui.html,/data-mail-view="add"/)
    assert.deepEqual(ui.calls,[])
    ui.panel.destroy()
  }
})

test('official marks are offline, byte-identical assets. Webmail never invents an in-island login',async()=>{
  const sums={
    google:'0a242131424b796a26247a8edd41d66fa294da6d177897526a19b7e81aedfdb8',
    microsoft:'703e207bb1f322fd288bc4d30f6c4ce2d5f88f2ed126bd98f8e5535b84c67aa3'
  }
  for(const provider of ['google','microsoft']){
    const ui=fixture(empty)
    const url=mailMarks[provider]
    assert.match(url,/^data:image\/(?:svg\+xml|png);base64,/)
    assert.ok(ui.html.includes('<img src="'+url+'"'))
    assert.equal(createHash('sha256').update(Buffer.from(url.split(',')[1],'base64')).digest('hex'),sums[provider])
    ui.click(provider)
    await tick()
    assert.deepEqual(ui.calls,[['webmail',{provider}]])
    assert.match(ui.html,/data-mail-view="add"/)
    assert.equal(ui.node('.mail-live').textContent,t.webOpened)
    ui.panel.destroy()
  }
  const ui=fixture(empty)
  ui.click('setup')
  ui.click('microsoft-work')
  await tick()
  ui.click('google-custom')
  await tick()
  assert.deepEqual(ui.calls,[['webmail',{provider:'microsoftWork'}],['authorize',{provider:'google',custom:true}]])
})

test('attachments in the island use the current view and index only, handle retry and survive translation', async()=>{
  const original={...item,hasAttachments:true}
  let attempt=0
  const ui=fixture({...state,items:[original]},(op,data)=>{
    if(op==='read')return {ok:true,message:{...original,viewId:'session',body:'Hello',
      attachments:[{name:'<img src=x onerror="p()">.xlsx',size:4096},{name:'two.zip',size:1024,error:'mail_file_large'}]}}
    if(op==='download')return attempt++?{ok:true,size:4096}:{ok:false,error:'mail_offline'}
    if(op==='translate')return {ok:true,translation:'你好'}
    return {ok:true}
  })
  assert.ok(ui.html.includes(t.files))
  ui.click('read',{mailId:item.id})
  await tick()
  assert.doesNotMatch(ui.html,/<img/)
  assert.match(ui.html,/&lt;img[^]*4 KiB/)
  assert.ok(ui.html.includes(t.mail_file_large))
  assert.equal(ui.html.match(/data-mail="download"/g).length,1)
  ui.click('download',{index:'0'})
  await tick()
  assert.ok(ui.html.includes(t.retryFile))
  assert.equal(ui.node('.mail-live').textContent,t.mail_offline)
  ui.click('download',{index:'0'})
  await tick()
  assert.ok(ui.html.includes(t.showFile))
  ui.click('showFile',{index:'0'})
  await tick()
  const fields={accountId:'one',id:'m1',viewId:'session',index:0}
  assert.deepEqual(ui.calls.slice(1),[['download',fields],['download',fields],['showFile',fields]])
  ui.click('translateMenu')
  assert.match(ui.html,/value="mymemory" selected/)
  assert.doesNotMatch(ui.html,/value="microsoft"/)
  ui.click('translate')
  await tick()
  assert.equal(ui.node('.mail-text').textContent,'你好')
  assert.ok(ui.html.includes(t.showFile))
  assert.deepEqual(ui.calls.at(-1),['translate',{accountId:'one',id:'m1',engine:'mymemory',from:'auto',to:'zh-CN'}])
  ui.panel.update({locked:true})
  assert.doesNotMatch(ui.html,/xlsx|two\.zip/)
})

test('the translator prefers Microsoft only when configured, and attachment-list failures can reload',async()=>{
  let first=true
  const ui=fixture({...state,microsoftTranslator:true},()=>{
    const result={ok:true,message:{...item,body:'hello',fileListError:first,attachments:first?[]:[{name:'file.txt',size:5}]}}
    first=false
    return result
  })
  ui.click('read',{mailId:item.id})
  await tick()
  assert.equal(ui.node('.mail-text').textContent,'hello')
  ui.click('reloadFiles')
  await tick()
  assert.match(ui.html,/file\.txt/)
  ui.click('translateMenu')
  assert.match(ui.html,/value="microsoft" selected/)
})

test('the inbox shows only its account and treats all sender data and message bodies as text',async()=>{
  const attack='<img src=x onerror="x()">'
  const hostile={...item,from:attack,subject:'Plan <script>',snippet:'First sentence <b>.'}
  const ui=fixture({...state,items:[hostile,state.items[1]]},()=>({ok:true,message:{...hostile,body:attack}}))
  assert.doesNotMatch(ui.html,/<script|<img|Another inbox/)
  assert.match(ui.html,/mail-subject[^]*Plan &lt;script&gt;[^]*mail-from[^]*&lt;img[^]*mail-snippet[^]*First sentence &lt;b&gt;[^]*<time/)
  assert.match(ui.html,/data-unread="true"/)
  ui.click('read',{mailId:item.id})
  await tick()
  assert.deepEqual(ui.calls,[['read',{accountId:'one',id:'m1'}]])
  assert.match(ui.html,/data-mail-view="read"/)
  assert.doesNotMatch(ui.html,/<script|<img/)
  const text=ui.node('.mail-text')
  assert.equal(text.textContent,attack)
  ui.panel.update({...state,items:[]})
  assert.equal(text,ui.node('.mail-text'))
  ui.panel.update({locked:true})
  assert.equal(text.textContent,'')
  assert.ok(ui.html.includes(t.mail_locked))
  assert.doesNotMatch(ui.html,/Plan|example.test|data-mail="compose"/)
})

test('notification targets select the exact account and message and never display a mismatched response',async()=>{
  const target={accountId:'two',id:item.id}
  const ui=fixture(state,()=>({ok:true,message:{...item,body:'must-stay-hidden'}}),{target})
  await tick()
  assert.deepEqual(ui.calls,[['read',target]])
  assert.ok(ui.html.includes('Another inbox'))
  assert.ok(ui.html.includes('data-mail="compose" class="mail-button mail-primary" disabled'))
  assert.equal(ui.node('.mail-live').textContent,t.mail_missing)
  assert.doesNotMatch(ui.html,/must-stay-hidden|data-mail-view="read"/)
  ui.panel.update(state)
  assert.equal(ui.calls.length,1)
})

test('a lock or teardown invalidates a late reader response, blanks the panel and removes listeners',async()=>{
  for(const close of ['lock','destroy']){
    const deferred=Promise.withResolvers()
    const ui=fixture(state,()=>deferred.promise)
    ui.click('read',{mailId:item.id})
    assert.equal(ui.panel.editing,true)
    if(close==='lock')ui.panel.update({...state,locked:true})
    else ui.panel.destroy()
    deferred.resolve({ok:true,view:state,message:{...item,body:'old message'}})
    await tick()
    assert.equal(ui.panel.editing,false)
    assert.doesNotMatch(ui.html,/data-mail-view="read"|Plan|old message|example.test/)
    if(close==='destroy')assert.equal(ui.html,'')
  }
})

test('browser sign-in supports configured providers, Microsoft client IDs and cancellation without stale views',async()=>{
  for(const provider of ['google','microsoft']){
    const deferred=Promise.withResolvers()
    const ui=fixture({...empty,configured:{[provider]:true}},op=>op==='authorize'?deferred.promise:{ok:true})
    ui.click(provider)
    assert.equal(ui.panel.editing,true)
    ui.click('cancel')
    assert.deepEqual(ui.calls,[['authorize',{provider}],['cancel',{}]])
    assert.equal(ui.panel.editing,false)
    deferred.resolve({ok:true,id:account.id,view:state})
    await tick()
    assert.match(ui.html,/data-mail-view="add"/)
    assert.doesNotMatch(ui.html,/example.test/)
  }
  const ui=fixture(empty,()=>({ok:true,id:account.id,view:state}))
  ui.click('setup')
  ui.click('microsoft-custom')
  assert.match(ui.html,/name="clientId"/)
  assert.doesNotMatch(ui.html,/type="password"/)
  ui.submit('microsoft',{clientId:' app-client-id '})
  await tick()
  assert.deepEqual(ui.calls,[['authorize',{provider:'microsoft',clientId:'app-client-id',custom:true}]])
  assert.match(ui.html,/data-mail-view="inbox"/)
})

test('IMAP can be receive-only or use SMTP, clears its password at dispatch and never renders raw errors',async()=>{
  const values={email:' test@example.test ',user:' demo ',password:'example pass ',imapHost:' imap.example.test ',
    imapPort:'993',imapSecure:'tls',smtpHost:'smtp.example.test',smtpPort:'587',smtpSecure:'starttls'}
  for(const smtp of [false,true]){
    const ui=fixture(empty,()=>({ok:false,error:'raw error '+values.password}))
    ui.click('imap')
    assert.match(ui.html,/name="password" autocomplete="off"[^>]+type="password"/)
    assert.match(ui.html,/class="mail-smtp" disabled hidden/)
    const form=ui.submit('imap',{...values,smtp})
    assert.equal(form.password.value,'')
    await tick()
    const expected={provider:'imap',email:'test@example.test',user:'demo',password:values.password,imapHost:'imap.example.test',
      imapPort:993,imapSecure:true,...(smtp?{smtpHost:'smtp.example.test',smtpPort:587,smtpSecure:false}:{})}
    assert.deepEqual(ui.calls,[['connect',expected]])
    assert.equal(ui.node('.mail-live').textContent,t.failure)
    assert.doesNotMatch(ui.html,/example pass|raw error/)
  }
})

test('leaving IMAP and cancelling a pending login clear secrets without sending unrelated operations',async()=>{
  for(const exit of ['home','back','lock','destroy']){
    const ui=fixture(empty)
    ui.click('imap')
    const field=ui.node('password')
    field.value='unsubmitted'
    if(exit==='destroy')ui.panel.destroy()
    else if(exit==='lock')ui.panel.update({locked:true})
    else ui.click(exit)
    assert.equal(field.value,'')
    assert.equal(ui.returns,exit==='home'?1:0)
    assert.deepEqual(ui.calls,[])
  }
  const deferred=Promise.withResolvers()
  const ui=fixture(empty,op=>op==='connect'?deferred.promise:{ok:true})
  ui.click('imap')
  const form=ui.submit('imap',{email:account.email,user:'',password:'test',imapHost:'imap.example.test',imapSecure:'tls',imapPort:993,smtp:false})
  ui.panel.destroy()
  assert.equal(form.password.value,'')
  assert.deepEqual(ui.calls.map(([op])=>op),['connect','cancel'])
  deferred.resolve({ok:true,view:state})
  await tick()
  assert.equal(ui.html,'')
})

test('one-recipient compose prevents double submits, preserves edits across updates and distinguishes acceptance from delivery',async()=>{
  const ui=fixture(state,()=>({ok:true,view:state}))
  ui.click('compose')
  assert.match(ui.html,/name="subject"[^>]+maxlength="200"/)
  assert.match(ui.html,/name="body"[^>]+maxlength="20000"/)
  const draft={to:'recipient@example.test',subject:'Hello',body:'Some text\n'}
  const form=ui.node('[data-mail-form="compose"]')
  form.elements=[{value:draft.body}]
  ui.panel.update({...state,items:[]})
  assert.equal(ui.node('[data-mail-form="compose"]'),form)
  ui.click('home')
  assert.equal(ui.returns,0)
  assert.equal(form.inert,true)
  ui.click('keep')
  assert.equal(form.inert,false)
  for(const invalid of [{to:'a@example.test,b@example.test'},{body:' '},{body:'a'.repeat(20001)},{subject:'x'.repeat(201)}])
    ui.submit('compose',{...draft,...invalid})
  assert.equal(ui.calls.length,0)
  ui.submit('compose',draft)
  ui.submit('compose',draft)
  assert.deepEqual(ui.calls,[['send',{accountId:'one',...draft}]])
  await tick()
  assert.match(ui.html,/data-mail-view="inbox"/)
  assert.equal(ui.node('.mail-live').textContent,t.sent)
  ui.panel.update(state)
  assert.equal(ui.node('.mail-live').textContent,t.sent)
})

test('a cancelled send keeps the draft, and account removal needs a separate confirmation for that account',async()=>{
  const ui=fixture(state,op=>op==='send'?{ok:false,error:'mail_cancelled'}:{ok:true,view:{...state,accounts:[account]}})
  ui.click('compose')
  const form=ui.node('[data-mail-form="compose"]')
  form.elements=[{value:'draft'}]
  ui.submit('compose',{to:'a@example.test',subject:'',body:'draft'})
  await tick()
  assert.equal(ui.node('[data-mail-form="compose"]'),form)
  assert.equal(ui.node('.mail-live').textContent,t.mail_cancelled)
  ui.click('back')
  ui.click('discard')
  ui.click('accounts')
  ui.click('remove',{mailAccount:'two'})
  assert.equal(ui.calls.length,1)
  assert.ok(ui.html.includes(other.email))
  ui.click('back')
  assert.equal(ui.calls.length,1)
  ui.click('remove',{mailAccount:'two'})
  ui.click('confirm')
  await tick()
  assert.deepEqual(ui.calls[1],['remove',{accountId:'two'}])
  assert.doesNotMatch(ui.html,/second@example.test/)
})

test('switching mailboxes scopes refresh, viewing and alert dismissal to the selected account',async()=>{
  const second=state.items[1]
  const target={accountId:'two',id:second.id}
  const ui=fixture(state,op=>op==='read'
    ?{ok:true,message:{...second,body:'Text'},view:{...state,alerts:[second]}}
    :{ok:true,view:state})
  ui.selectAccount('two')
  assert.match(ui.html,/Another inbox/)
  assert.doesNotMatch(ui.html,/Plan/)
  ui.click('refresh')
  await tick()
  ui.click('read',{mailId:second.id})
  await tick()
  ui.click('dismiss')
  await tick()
  assert.deepEqual(ui.calls,[['refresh',{accountId:'two'}],['read',target],['dismiss',target]])
  ui.click('back')
  ui.click('home')
  assert.equal(ui.returns,1)
})
