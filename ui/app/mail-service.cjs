'use strict'
// All network, mail credentials, OAuth tokens and raw messages stay in the main
// process. Only summaries and the opened message's safe layout go to the island.
const fs = require('node:fs')
const path = require('node:path')
const {randomUUID} = require('node:crypto')
const {atomic} = require('../updater/common.cjs')
const pageSize = 20, maxAccounts = 5, pollMs = 30000, idleMs = 120000
const providers = ['google','microsoft','imap']
const known = /^mail_(invalid|auth|offline|tls|missing|send|large|cancelled|oauth_config|storage|busy|locked|limit|trash|translate|quota|language|grant|account|file_(large|invalid|save|unavailable))$/
const fail = code => { throw Error(code) }
const denied = error => ({ok:false,error})
const safeError = error => known.test(error?.message) ? error.message : 'mail_offline'
const compact = (s,limit) => String(s ?? '').replace(/[\p{Cc}\p{Cf}\s]+/gu,' ').trim().slice(0,limit)
const identifier = id => typeof id==='string' && /^[\x21-\x7e]{1,1024}$/.test(id)
function summary(row,accountId) {
  if (!identifier(row?.id)) fail('mail_invalid')
  const snippet = compact(row.snippet,240).match(/^.*?(?:[。！？!?]|[.](?=\s|$)|$)/u)[0]
  return {accountId,id:row.id,subject:compact(row.subject,512),from:compact(row.from,460),
    date:Number.isSafeInteger(row.date)&&row.date>0&&row.date<8640000000000000?row.date:0,
    snippet,unread:row.unread===true,...(row.hasAttachments===true&&{hasAttachments:true})}
}
function secure(storage) {
  try {
    const backend=storage?.getSelectedStorageBackend?.()
    return !!storage?.isEncryptionAvailable() && !['basic_text','unknown'].includes(backend) &&
      (process.platform!=='linux'||['gnome_libsecret','kwallet','kwallet5','kwallet6'].includes(backend))
  } catch { return false }
}
const record = ({id,account,seen,alerts,localRead}) => ({id,account,seen,alerts,localRead})
const canManage = account => account.provider==='imap'||account.manage===true
const validList = (ids,n) => Array.isArray(ids)&&ids.length<=n&&ids.every(identifier)
const accountEnabled = account => account.provider!=='imap'||!!account.smtpHost
function restore(saved) {
  if (!Array.isArray(saved)||saved.length>maxAccounts) fail('mail_storage')
  const rows=new Map()
  for (const entry of saved) {
    const {id,account,seen,alerts}=entry
    if (typeof id!=='string'||!/^[0-9a-f-]{36}$/.test(id)||rows.has(id)||!providers.includes(account?.provider)||
        !account.email||compact(account.email,320)!==account.email||!validList(seen,100)||!validList(alerts,pageSize))
      fail('mail_storage')
    rows.set(id,{id,account,seen,alerts,localRead:validList(entry.localRead,100)?entry.localRead:[],items:[],next:0,misses:0})
  }
  return rows
}

// Only inbox IDs (bounded for de-duplication), account metadata and credentials
// go into the encrypted envelope. No subjects, addresses of senders or bodies.
class MailService {
  constructor({directory,storage,locked,online=()=>true,changed=()=>{},notices=()=>true,
    now=Date.now,config={},chooseGoogle,confirmSend,confirmTrash,chooseAttachment,revealAttachment,openLink,openExternal,openWebmail,mailFetch,imap,oauth}) {
    Object.assign(this,{storage,locked,online,changed,notices,now,config,chooseGoogle,confirmSend,confirmTrash,
      chooseAttachment,revealAttachment,openLink,openExternal,openWebmail,mailFetch,imap,oauth})
    this.file=path.join(directory,'mail-accounts.json')
    this.rows=new Map()
    this.active=false
    this.epoch=0
  }
  available() {return this.active&&!this.closed&&!this.locked()}
  provider(name) {
    if (name==='imap') return this.imap??=require('./mail-imap.cjs').createImap()
    return this.oauth??=require('./mail-oauth.cjs').createOAuth({openExternal:this.openExternal,fetch:this.mailFetch})
  }
  persist(rows=this.rows) {
    try {
      if(!this.ready||!this.available()||!secure(this.storage)) fail('mail_storage')
      const value=JSON.stringify([...rows.values()].map(record))
      if (Buffer.byteLength(value)>2*1024*1024) fail('mail_limit')
      const cipher=this.storage.encryptString(value).toString('base64')
      atomic(this.file,{v:1,cipher})
    }catch{fail('mail_storage')}
  }
  start() {
    if(this.active||this.closed||this.locked()) return
    this.active=true
    this.ready=false
    this.rows.clear()
    if(!secure(this.storage)) return
    try {
      if(fs.existsSync(this.file)){
        if(fs.statSync(this.file).size>4*1024*1024)fail('mail_storage')
        const data=JSON.parse(fs.readFileSync(this.file,'utf8'))
        if(data.v!==1||typeof data.cipher!=='string')fail('mail_storage')
        const text=this.storage.decryptString(Buffer.from(data.cipher,'base64'))
        this.rows=restore(JSON.parse(text))
      }
      this.ready=true
      this.schedule()
    }catch{this.ready=false} // Never overwrite unreadable credentials.
  }
  pause() {
    this.active=false
    this.epoch++
    clearTimeout(this.timer)
    this.timer=null
    this.login?.abort()
    this.login=null
    this.opened=null
    for(const row of this.rows.values())row.operation?.abort()
    this.rows.clear()
    this.ready=false
  }
  close(){this.closed=true;this.pause()}
  // Turning off new-mail reminders clears pending local cards, not messages.
  // Muting all notifications temporarily is a separate preference.
  clearNotices() {
    if(!this.available()||!this.ready||this.notices())return
    const changed=[...this.rows.values()].filter(row=>row.alerts.length)
    if(!changed.length)return
    for(const row of changed)row.alerts=[]
    try{this.persist()}catch{for(const row of changed)row.error='mail_storage'}
  }
  schedule() {
    clearTimeout(this.timer)
    this.timer=null
    if(!this.available()||!this.ready)return
    const next=Math.min(...[...this.rows.values()].filter(r=>!r.operation).map(r=>r.next))
    if(!Number.isFinite(next))return
    this.timer=setTimeout(()=>{
      this.timer=null
      if(!this.available())return
      for(const row of this.rows.values()){
        if(!row.operation&&row.next<=this.now()){
          const done=this.act('refresh',{accountId:row.id})
          row.poll=done
          void done.finally(()=>{if(row.poll===done)row.poll=null})
        }
      }
      this.schedule()
    },Math.max(5,next-this.now()))
    this.timer.unref?.()
  }
  get busy(){return !!this.login||[...this.rows.values()].some(r=>r.userAction)}
  client(provider) {
    if(this.config[provider]?.clientId)return this.config[provider]
    // Reuse only the app registration from a previously authorised, encrypted account.
    // Account tokens, email and identity always come from a new browser consent.
    for(const {account} of this.rows.values()){
      if(account.provider===provider&&account.clientId){
        const {clientId,clientSecret}=account
        return {clientId,...(clientSecret&&{clientSecret})}
      }
    }
  }
  // A locked window receives a new empty object, including during abort.
  view() {
    const locked=!this.available()
    const rows=locked?[]:[...this.rows.values()]
    const accounts=rows.map(({id,account,error,operation})=>({id,provider:account.provider,email:account.email,
      canSend:accountEnabled(account),canManage:canManage(account),contacts:!!account.contacts,
      busy:!!operation,...(error&&{error})}))
    const items=rows.flatMap(r=>r.items).sort((a,b)=>b.date-a.date)
    const alerts=!locked&&this.notices()?items.filter(i=>this.rows.get(i.accountId).alerts.includes(i.id)):[]
    return {locked,secure:!locked&&!!this.ready,accounts,items,alerts,checkSeconds:(this.notices()?pollMs:idleMs)/1000,
      ...(!locked&&this.config.translator?.key&&require('./mail-translate.cjs').microsoftReady(this.config.translator)&&{microsoftTranslator:true}),
      configured:{google:!locked&&!!this.client('google'),microsoft:!locked&&!!this.client('microsoft')}}
  }
  reconcile(row,raw,baseline=false) {
    if(!Array.isArray(raw))fail('mail_invalid')
    const seen=new Set(row.seen)
    const items=[],ids=new Set()
    for(const source of raw.slice(0,pageSize)){
      const item=summary(source,row.id)
      if(ids.has(item.id))continue
      items.push(item)
      ids.add(item.id)
    }
    // The first successful sync is a baseline, even for an empty inbox.
    // An older message moving back into the last page is not a new arrival.
    const lastKnown=items.findLastIndex(i=>seen.has(i.id))
    const local=new Set(row.localRead)
    for(const i of items){
      if(!i.unread)local.delete(i.id)
      else if(local.has(i.id))i.unread=false
    }
    const alerts=new Set(row.alerts)
    if(!baseline&&this.notices()){
      // A delayed IMAP message can have an earlier sender date than the
      // previous row. Use its mailbox UID, not the displayed date, for arrival.
      const watermark=new Map()
      if(row.account.provider==='imap')for(const id of seen){
        const [validity,uid]=id.split(':')
        if(Number.isSafeInteger(+uid))watermark.set(validity,Math.max(+uid,watermark.get(validity)||0))
      }
      for(const [index,i] of items.entries()){
        if(!i.unread||seen.has(i.id))continue
        const [validity,uid]=i.id.split(':')
        // Concurrent header requests complete out of order, and a newly
        // delivered message may sort behind a known one. Only the old tail
        // newly uncovered by a deletion should stay silent.
        if(watermark.size?+uid>(watermark.get(validity)??Infinity):lastKnown<0||index<lastKnown||
            i.date>0&&i.date>=items[lastKnown].date)
          alerts.add(i.id)
      }
    }
    row.items=items
    // UIDVALIDITY changes invalidate the entire preceding IMAP ID set.
    const epoch=row.account.provider==='imap'&&items.length?items[0].id.split(':')[0]+':':''
    row.seen=[...new Set([...ids,...seen])].filter(id=>id.startsWith(epoch)).slice(0,100)
    row.localRead=row.seen.filter(id=>local.has(id))
    row.alerts=this.notices()?items.filter(i=>i.unread&&alerts.has(i.id)).map(i=>i.id):[]
    row.error=''
    row.misses=0
    row.next=this.now()+(this.notices()?pollMs:idleMs)
  }
  async add(op,fields,allowed) {
    if(this.login)fail('mail_busy')
    const login=this.login=new AbortController()
    const epoch=this.epoch
    const guard=()=>{
      if(epoch!==this.epoch||!this.available()||!allowed())fail('mail_locked')
      if(login.signal.aborted||this.login!==login)fail('mail_cancelled')
    }
    try{
      if(!this.online())fail('mail_offline')
      const {provider}=fields
      if(!providers.includes(provider)||(op==='connect')!==(provider==='imap'))fail('mail_invalid')
      const driver=this.provider(provider)
      let account
      if(provider==='imap')account=driver.normalize(fields)
      else {
        let config=this.client(provider)
        if(!config&&fields.custom===true)
          config=provider==='google'?await this.chooseGoogle?.():{clientId:fields.clientId}
        guard()
        if(!config?.clientId)fail('mail_oauth_config')
        account=await driver.authorize(provider,config,{signal:login.signal})
      }
      guard()
      if(!account?.email||account.provider!==provider||compact(account.email,320)!==account.email)fail('mail_invalid')
      const existing=[...this.rows.values()].find(r=>r.account.email.toLowerCase()===account.email.toLowerCase())
      if(fields.accountId&&(!existing||fields.accountId!==existing.id||provider!==existing.account.provider))fail('mail_account')
      if(existing?.poll){await existing.poll;guard()}
      if(existing?.operation)fail('mail_busy')
      if(!existing&&this.rows.size>=maxAccounts)fail('mail_limit')
      const row={id:existing?.id||randomUUID(),account,seen:[],alerts:[],localRead:[],items:[]}
      const items=await driver.list(account,{signal:login.signal,limit:pageSize})
      if(existing?.poll)await existing.poll
      guard()
      if(existing&&(this.rows.get(existing.id)!==existing||existing.operation))fail('mail_busy')
      const same=existing?.account.provider===provider
      if(same)Object.assign(row,{seen:existing.seen,alerts:existing.alerts,localRead:existing.localRead})
      this.reconcile(row,items,!same)
      const next=new Map(this.rows)
      next.set(row.id,row)
      this.persist(next)
      this.rows=next
      if(this.opened?.accountId===row.id)this.opened=null
      return {id:row.id}
    }finally{if(this.login===login)this.login=null}
  }
  async execute(op,fields,allowed) {
    if(!this.available()||!allowed())fail('mail_locked')
    if(!this.ready)fail('mail_storage')
    if(!fields||typeof fields!=='object'||Array.isArray(fields)||JSON.stringify(fields).length>60000)fail('mail_invalid')
    if(op==='cancel'){this.login?.abort();return {}}
    if(op==='forget'||op==='cancelDownload'){
      if(this.opened&&fields.viewId===this.opened.viewId){
        this.opened.cancelled=(this.opened.cancelled||0)+1
        this.opened.downloading?.abort()
        if(op==='forget')this.opened=null
      }
      return {}
    }
    if(op==='webmail'){
      if(!['google','microsoft','microsoftWork'].includes(fields.provider)||!this.openWebmail)fail('mail_invalid')
      await this.openWebmail(fields.provider)
      return {}
    }
    if(op==='connect'||op==='authorize')return this.add(op,fields,allowed)
    const row=this.rows.get(fields.accountId)
    if(!row)fail('mail_missing')
    if(op==='remove'){
      const next=new Map(this.rows)
      next.delete(row.id)
      this.persist(next)
      this.rows=next
      if(this.opened?.accountId===row.id)this.opened=null
      row.operation?.abort()
      return {}
    }
    if(op==='dismiss'){
      if(!row.alerts.includes(fields.id))fail('mail_missing')
      const before=row.alerts
      row.alerts=before.filter(id=>id!==fields.id)
      try{this.persist()}catch(e){row.alerts=before;throw e}
      return {}
    }
    if(!['refresh','read','send','trash','contacts','link','translate','download','showFile'].includes(op))fail('mail_invalid')
    // Opening a card during a background refresh should not lose the click.
    if(row.poll&&op!=='refresh'){
      const cancelled=this.opened?.cancelled
      await row.poll
      if(!this.available()||!allowed()||this.rows.get(row.id)!==row)fail('mail_locked')
      if(op==='download'&&this.opened?.cancelled!==cancelled)fail('mail_cancelled')
    }
    if(row.operation)fail('mail_busy')
    const controller=row.operation=new AbortController(), {signal}=controller
    const epoch=this.epoch
    const guard=()=>{
      if(!this.available()||epoch!==this.epoch||!allowed())fail('mail_locked')
      if(signal.aborted||this.rows.get(row.id)!==row)fail('mail_cancelled')
    }
    const account=row.account
    const before=JSON.stringify(record(row))
    row.userAction=op!=='refresh'
    try{
      if(!this.online()&&op!=='showFile')fail('mail_offline')
      const driver=this.provider(account.provider)
      if(op==='refresh'){
        const raw=await driver.list(account,{signal,limit:pageSize,previous:row.items})
        guard()
        this.reconcile(row,raw)
      }else if(op==='read'){
        if(!row.items.some(i=>i.id===fields.id))fail('mail_missing')
        const message=await driver.read(account,fields.id,{signal})
        guard()
        if(!message||message.id!==fields.id||typeof message.body!=='string')fail('mail_missing')
        if(Buffer.byteLength(message.body)>256*1024)fail('mail_large')
        const {sender,address}=require('./mail-provider.cjs')
        const replyTo=address(message.replyTo)?message.replyTo:sender(message.from)
        const item=row.items.find(i=>i.id===fields.id)
        let localOnly=false
        if(item.unread||message.unread){
          if(canManage(account)&&driver.markRead){
            try{await driver.markRead(account,fields.id,{signal})}catch{localOnly=true}
            guard()
          }else localOnly=true
          // Also cover the race with the provider's eventual read-index update.
          row.localRead=[...new Set([fields.id,...row.localRead])].slice(0,100)
        }
        item.unread=false
        row.alerts=row.alerts.filter(id=>id!==fields.id)
        const viewId=randomUUID()
        const {MAX_FILES,describe}=require('./mail-attachments.cjs')
        const files=Array.isArray(message.attachments)?message.attachments.slice(0,MAX_FILES):[]
        if(files.length)item.hasAttachments=true
        else if(!message.fileListError&&!message.moreFiles)delete item.hasAttachments
        this.opened?.downloading?.abort()
        this.opened={viewId,accountId:row.id,id:message.id,body:message.body,subject:message.subject,links:message.links,
          files,saved:new Map(),replyTo,threadId:message.threadId,reference:message.reference,multipleRecipients:message.multipleRecipients}
        return {message:{...summary(message,row.id),viewId,body:message.body,unread:false,localOnly,replyTo,
          ...(files.length&&{attachments:files.map(describe)}),...(message.moreFiles&&{moreFiles:true}),
          ...(message.fileListError&&{fileListError:true}),
          ...(message.bodyTooLarge&&{bodyTooLarge:true}),
          ...(message.rich&&{rich:message.rich})}}
      }else if(op==='download'||op==='showFile'){
        const message=this.opened,{index}=fields
        if(!message||message.viewId!==fields.viewId||message.accountId!==row.id||message.id!==fields.id)fail('mail_missing')
        if(!Number.isInteger(index)||!message.files[index]||
           Object.keys(fields).some(k=>!['accountId','id','viewId','index'].includes(k)))fail('mail_invalid')
        if(op==='showFile'){
          const target=message.saved.get(index)
          if(!target||!this.revealAttachment)fail('mail_missing')
          try{
            if(!(await fs.promises.lstat(target)).isFile())fail('mail_missing')
            guard()
            if(this.opened!==message)fail('mail_cancelled')
            await this.revealAttachment(target)
          }catch{fail('mail_file_save')}
          return {}
        }
        const {describe,save}=require('./mail-attachments.cjs')
        const file=message.files[index],info=describe(file,index)
        if(info.error)fail(info.error)
        if(!this.chooseAttachment||!driver.download)fail('mail_file_unavailable')
        const current=()=>{
          guard()
          if(this.opened!==message)fail('mail_cancelled')
        }
        message.downloading=controller
        try{
          let target
          try{target=await this.chooseAttachment(info.name)}
          catch{current();fail('mail_file_save')}
          current()
          if(!target)fail('mail_cancelled')
          const size=await save(target,info,current,write=>driver.download(account,message.id,file,{signal,write}))
          message.saved.set(index,target)
          return {size}
        }finally{delete message.downloading}
      }else if(op==='contacts'){
        const {sender}=require('./mail-provider.cjs')
        const list=new Map()
        let people,contactError
        if(account.contacts&&driver.contacts){
          try{people=await driver.contacts(account,{signal})}
          catch(error){contactError=safeError(error)}
        }
        guard()
        for(const entry of people?.entries||[])list.set(entry.email.toLowerCase(),entry)
        for(const item of row.items){
          const email=sender(item.from)
          if(email&&!list.has(email.toLowerCase()))list.set(email.toLowerCase(),{email,name:compact(item.from.split('<')[0],120),recent:true})
        }
        return {contacts:[...list.values()],synced:!!people,truncated:!!people?.truncated,contactError}
      }else if(op==='trash'||op==='link'||op==='translate'){
        const message=this.opened
        if(!message||message.accountId!==row.id||message.id!==fields.id)fail('mail_missing')
        if(op==='link'){
          const url=Number.isInteger(fields.index)&&message.links?.[fields.index]
          if(!url||!this.openLink)fail('mail_invalid')
          if(!await this.openLink(url))fail('mail_cancelled')
        }else if(op==='translate'){
          if(!message.body.trim())fail('mail_missing')
          const {translate}=require('./mail-translate.cjs')
          const result=await translate(message.body,fields,{fetch:this.mailFetch,signal,microsoft:this.config.translator})
          guard()
          return {translation:result}
        }else{
          if(!canManage(account))fail('mail_grant')
          if(!row.items.some(i=>i.id===message.id))fail('mail_missing')
          const confirmed=await this.confirmTrash?.({email:account.email,subject:compact(message.subject,200)})
          guard()
          if(!confirmed||this.opened!==message)fail('mail_cancelled')
          await driver.trash(account,message.id,{signal})
          guard()
          row.items=row.items.filter(i=>i.id!==message.id)
          row.alerts=row.alerts.filter(id=>id!==message.id)
          row.localRead=row.localRead.filter(id=>id!==message.id)
          this.opened=null
        }
      }else{
        if(!accountEnabled(account))fail('mail_invalid')
        const {to,subject,body}=fields
        if(typeof to!=='string'||to.length>320||!/^[^\s,;<>@\p{Cc}\p{Cf}]+@[^\s,;<>@\p{Cc}\p{Cf}]+$/u.test(to)||
          typeof subject!=='string'||/[\p{Cc}\p{Cf}]/u.test(subject)||typeof body!=='string'||!body.trim()||body.includes('\0'))
          fail('mail_invalid')
        if([...subject].length>200||[...body].length>20000)fail('mail_large')
        const confirmed=await this.confirmSend?.({from:account.email,to,subject,body})
        guard()
        if(!confirmed)fail('mail_cancelled')
        const reply=fields.replyId&&this.opened?.accountId===row.id&&this.opened.id===fields.replyId&&
          this.opened.replyTo===to?this.opened:undefined
        await driver.send(account,{to,subject,body},{signal,reply})
        guard()
      }
      return {}
    }catch(error){
      if(op==='refresh'){
        row.error=safeError(error)
        row.misses++
        row.next=this.now()+(['mail_tls','mail_auth'].includes(row.error)?1800000:Math.min(1800000,pollMs*2**row.misses))
      }
      throw error
    }finally{
      row.operation=null
      row.userAction=false
      // Refresh tokens can rotate even if the following API call fails.
      if(this.available()&&this.rows.get(row.id)===row&&before!==JSON.stringify(record(row))){
        try{this.persist()}catch{row.error='mail_storage'}
      }
    }
  }
  async act(op,fields={},allowed=()=>true) {
    let result
    try{result={ok:true,...await this.execute(op,fields,allowed)}}
    catch(e){result=denied(safeError(e))}
    if(op==='forget')return result
    this.schedule()
    if(this.available())this.changed()
    if(!this.available()||!allowed())return denied('mail_locked')
    return {...result,view:this.view()}
  }
}
module.exports={MailService}
