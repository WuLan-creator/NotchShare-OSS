'use strict'
// Runs inside the existing sandboxed module QA. No login, DNS, system
// clipboard, actual sender or mail server is involved.
const fs=require('node:fs')
const path=require('node:path')
const assert=require('node:assert/strict')
module.exports=async function exercise({wc,state,event,wait,waitFor,get,run,click,tab,fresh,has,delay}){
  const snap=async name=>{
    if(!process.env.NOTCH_SHOTS)return
    await wc.capturePage(undefined,{stayHidden:true,stayAwake:true})
    await delay(480)
    await wc.capturePage(undefined,{stayHidden:true,stayAwake:true})
    await delay(140)
    fs.mkdirSync(process.env.NOTCH_SHOTS,{recursive:true})
    const image=await wc.capturePage(undefined,{stayHidden:true,stayAwake:true})
    fs.writeFileSync(path.join(process.env.NOTCH_SHOTS,'mail-'+name+'.png'),image.toPNG())
  }
  const row={accountId:'user-1',id:'4:9',subject:'明日产品讨论会',from:'陈雨桐',snippet:'会议改到下午三点。',date:Date.now(),unread:true}
  const second={...row,id:'4:8',subject:'Quarterly review',from:'Alex Morgan',snippet:'I added the final notes.',date:Date.now()-86400000}
  const account={provider:'imap',email:'demo@example.invalid',id:row.accountId,canSend:true}
  const mail={secure:true,accounts:[],items:[],alerts:[],configured:{google:false,microsoft:false}}
  const toolGrid=[{id:'mail',x:0,y:0},{id:'mail2',x:2,y:0},{id:'mail4',x:0,y:2}]
  const {language,theme,pages}=state.workspace
  event({pages:['todo','alerts','clip','files','ai','site','ssh','tools'],language:'zh-CN',theme:'night',
    mailNotices:true,locked:false,quiet:false,muteUntil:0,mail,toolGrid,toolData:{}})
  await waitFor('.nav [data-act=tools]')
  await tab('tools')
  await waitFor('[data-tool-open=mail]')
  await click('.tg-shortcut[data-tool-open=mail]')
  await waitFor('[data-mail=imap]')
  await wait(()=>run("Array.from(document.querySelectorAll('.mail-mark img')).filter(x=>x.complete&&x.naturalWidth>0).length===2"),'Gmail and Outlook offline marks')
  assert.doesNotMatch(await run("document.querySelector('.mail-panel').innerText"),/JSON|OAuth|应用程序 ID/)
  await click('[data-mail=setup]')
  await waitFor('.mail-help')
  assert.equal(await run("document.querySelector('.mail-advanced').open"),false)
  await click('[data-mail=back]')
  await waitFor('[data-mail=imap]')
  await snap('connect')
  mail.configured.google=true
  event({mail})
  await wait(()=>run("document.querySelector('[data-mail=google]')?.innerText.includes('登录并同步')"),'Gmail login')
  assert.match(await run("document.querySelector('[data-mail=microsoft]').innerText"),/打开网页版/)
  await snap('google')
  // Slow handoff from a tray click: an initial blur must not close Mail before a user reaches it.
  await click('[data-mail=home]')
  await waitFor('.tg-shortcut[data-tool-open=mail]')
  await run("window.dispatchEvent(new Event('blur'))")
  wc.send('studio:peek',{page:'mail'})
  await waitFor('[data-mail=google]')
  await run("window.dispatchEvent(new Event('blur'))")
  await delay(950)
  assert.ok(await has('[data-mail=google]'))
  await click('[data-mail=imap]')
  await waitFor('[data-mail-view=imap] input[type=password]')
  await snap('imap')
  await click('[data-mail=home]')
  mail.accounts=[account]
  mail.items=[second]
  event()
  await waitFor('[data-mail-index="0"]')
  await click('[data-act=small]')
  await waitFor('.small .strip')
  mail.items.unshift(row)
  mail.alerts=[row]
  event()
  await waitFor('.peek-body:not([hidden])')
  assert.ok((await run(get('.peek-body')+'.textContent')).includes(row.subject))
  await snap('peek')
  await click('.peek-body')
  await fresh('.letter-alert',row.subject)
  const card=await run(get('.letter-alert')+'.textContent')
  assert.ok(card.includes(row.from)&&card.includes(row.snippet))
  await snap('alert')
  await click('.letter-open')
  await waitFor('.mail-text')
  assert.equal(await has('.mail-text img'),false)
  assert.ok((await run(get('.mail-text')+'.textContent')).includes('私密正文'))
  assert.equal(mail.alerts.length,0)
  await snap('read')
  await click('[data-mail=back]')
  await waitFor('[data-mail-view=inbox]')
  await snap('inbox')
  await click('[data-mail=home]')
  await waitFor('[data-mail-index="0"]')
  await snap('widgets')
  await click('[data-mail-index="0"]')
  await waitFor('.mail-text')
  event({locked:true,mail:undefined})
  await wait(()=>run("!document.querySelector('.mail-text')"),'clear body on lock')
  await waitFor('.small .strip')
  assert.equal(await run("!!document.querySelector('.letter-alert')"),false)
  assert.equal(await run(get('.peek-body')+'.textContent.trim()'),'')
  assert.ok(!await run("document.body.innerText.includes('私密正文')"))
  mail.alerts=[second]
  event({locked:false,mail,mailNotices:false})
  await delay(180)
  assert.equal(await has('.peek-body'),false)
  await click('.strip')
  await tab('alerts')
  assert.equal(await has('.letter-alert'),false)
  event({mailNotices:true,theme:'light'})
  await waitFor('.letter-alert')
  await snap('light')
  await click('.letter-dismiss')
  await wait(()=>run("!document.querySelector('.letter-alert')"),'dismiss without deleting mail')
  assert.equal(mail.items.length,2)
  event({language,theme,pages,mail:undefined,toolGrid:undefined,toolData:undefined})
  console.log('ok mail panel, direct alert with focus halo, click through, snooze, dismiss, lock and widget')
}
