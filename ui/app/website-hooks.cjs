'use strict'
const {randomBytes,randomUUID,createHash}=require('node:crypto')
const fs=require('node:fs')
const path=require('node:path')
const {atomic}=require('../updater/common.cjs')
const {handoff,defaultName}=require('./website-handoff.cjs')
function delivery(row){
  const result={}
  for(const field of ['receivedAt','verifiedAt']){
    if(Number.isSafeInteger(row[field])&&row[field]>0)result[field]=row[field]
  }
  return result
}
const pendingCheck=row=>typeof row.check==='string'&&/^ns-check-[0-9a-f]{32}$/.test(row.check)?{check:row.check}:{}

const host='hook.tendercctegiec.top'
const token=()=>randomBytes(32).toString('hex')
const urlFor=receive=>'https://'+host+'/v1/push/'+createHash('sha256').update('NotchShare/send/v1/'+receive).digest('hex')
const codes=['info','warning','error','recovered']
const hour=3600_000
const ok={ok:true}
const fail=error=>({ok:false,error})
const secure=s=>s?.isEncryptionAvailable?.() && !['basic_text','unknown'].includes(s.getSelectedStorageBackend?.()) &&
  (process.platform!=='linux'||['gnome_libsecret','kwallet','kwallet5','kwallet6'].includes(s.getSelectedStorageBackend?.()))
const safe=(value,n)=>typeof value==='string' && value.length<=n && !/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u.test(value)
const validName=s=>safe(s,40)&&s.trim().length>0
const redact=s=>s.replace(/(?:https:\/\/)?hook\.tendercctegiec\.top\/v1\/push\/[a-f0-9]{1,64}/gi,'[Webhook]')
  .replace(/\bBearer\s+\S+/gi,'Bearer ***')
  .replace(/\b(password|api[_-]?key|access_token|secret|token)(["']?\s*[:=]\s*)(?:"[^"]*"?|'[^']*'?|[^,\s&]+)/gi,'$1$2***')
const guidance={
  'zh-CN':['测试消息','你的消息已送到灵动岛。','请在服务端发生异常时向环境变量 NOTCHSHARE_WEBHOOK_URL 里的专属链接发 HTTPS POST。请求体是 JSON，包含 title（标题）和 message（不含敏感信息的摘要）。恢复时加 level: "recovered"。只有 HTTP 200 表示客户端已收到。不要把链接放进网页或源码。'],
  'zh-TW':['測試訊息','訊息已送達靈動島。','請在伺服器發生異常時向環境變數 NOTCHSHARE_WEBHOOK_URL 的專屬連結發 HTTPS POST。JSON 包含 title（標題）和 message（不含敏感資訊的摘要）。恢復時加 level: "recovered"。只有 HTTP 200 表示已收到。不要將連結放進網頁或原始碼。'],
  'en-US':['Test message','Your message reached the island.','On an error, POST JSON from the server to the HTTPS URL in NOTCHSHARE_WEBHOOK_URL. Set title and message to a short, non-sensitive summary. Send level "recovered" on recovery. Only HTTP 200 confirms receipt. Keep the link out of source code and web pages.'],
  'ja-JP':['テスト通知','アイランドに届きました。','サーバーのエラー発生時は環境変数 NOTCHSHARE_WEBHOOK_URL の URL に HTTPS POST してください。JSON の title と message は機密を含まない短い要約。復旧時は level に "recovered" を指定。HTTP 200 のみ受信済み。リンクはコードや Web ページに書かないでください。']
}

class WebsiteHooks {
  constructor({directory,storage,changed,locked,clipboard,language,now=Date.now,
    request=fetch,socket=(url,options)=>new (require('ws'))(url,options)}) {
    this.file=path.join(directory,'webhook-links.json')
    Object.assign(this,{storage,changed,locked,clipboard,language,now,request,socket})
    this.rows=new Map()
    this.alerts=new Map()
    this.seen=new Map()
    this.available=false
    this.active=false
    this.closed=false
    this.load()
  }
  load() {
    try {
      if(!secure(this.storage))return
      const saved=fs.existsSync(this.file)?JSON.parse(fs.readFileSync(this.file,'utf8')):{v:1,links:[]}
      if(saved.v!==1||!Array.isArray(saved.links)||saved.links.length>8)return
      const next=new Map()
      for(const item of saved.links) {
        if(!/^[0-9a-f-]{36}$/.test(item?.id)||next.has(item.id)||!validName(item.name))return
        const key=this.storage.decryptString(Buffer.from(item.cipher,'base64'))
        if(!/^[a-f0-9]{64}$/.test(key))return
        next.set(item.id,{id:item.id,name:item.name,key,...delivery(item),...pendingCheck(item)})
      }
      this.rows=next
      this.available=true
    }catch{/* Never replace a locked/corrupt store with a new empty one. */}
  }
  persist(rows) {
    if(!this.available||!secure(this.storage))throw Error('storage')
    atomic(this.file,{v:1,links:[...rows.values()].map(row=>({id:row.id,name:row.name,...delivery(row),
      ...pendingCheck(row),cipher:this.storage.encryptString(row.key).toString('base64')}))})
  }
  start() {
    if(this.closed||this.active||this.locked())return
    if(!this.available)this.load()
    this.active=true
    for(const row of this.rows.values())this.connect(row)
  }
  stop(row) {
    clearTimeout(row.retry)
    clearInterval(row.ping)
    const old=row.ws
    row.ws=null
    old?.terminate()
  }
  pause() {
    this.active=false
    for(const row of this.rows.values())this.stop(row)
  }
  close() {
    this.closed=true
    this.pause()
    this.alerts.clear()
    this.seen.clear()
    clearTimeout(this.timer)
    clearTimeout(this.publishTimer)
  }
  connect(row) {
    if(!this.active||this.closed||this.locked()||this.rows.get(row.id)!==row||row.ws)return
    const retry=()=>{
      if(!this.active||this.closed||this.rows.get(row.id)!==row)return
      const ms=Math.min(120000,1500*2**Math.min(row.errors||0,7))
      row.errors=(row.errors||0)+1
      clearTimeout(row.retry)
      row.retry=setTimeout(()=>this.connect(row),ms+Math.random()*1200)
      row.retry.unref?.()
    }
    let ws
    try {
      ws=this.socket('wss://'+host+'/v1/listen',{headers:{Authorization:'Bearer '+row.key},
        maxPayload:8192,perMessageDeflate:false,followRedirects:false,handshakeTimeout:10000})
    }catch{return retry()}
    row.ws=ws
    ws.on('error',()=>{if(row.ws===ws)ws.terminate()})
    ws.on('close',()=>{
      if(row.ws!==ws)return
      row.ws=null
      clearInterval(row.ping)
      this.changed()
      retry()
    })
    ws.on('open',()=>{
      if(row.ws!==ws)return
      row.errors=0
      let alive=true
      ws.on('pong',()=>{alive=true})
      row.ping=setInterval(()=>{
        if(!alive||ws.readyState!==1)return ws.terminate()
        alive=false
        try{ws.ping()}catch{ws.terminate()}
      },90000)
      row.ping.unref?.()
      this.changed()
    })
    ws.on('message',(raw,binary)=>{
      if(binary||row.ws!==ws||!this.active||this.locked()||ws.readyState!==1)return
      try {
        const {id,notice}=JSON.parse(raw.toString())
        if(/^[0-9a-f-]{36}$/.test(id)&&this.receive(row,notice))ws.send(id)
      }catch{/* A malformed or stale frame must never be acknowledged. */}
    })
  }
  receive(row,n) {
    if(!n||!codes.includes(n.level)||!safe(n.title,96)||!n.title.trim()||!safe(n.message,480)||
      !safe(n.group,80)||!safe(n.event,80))return false
    const at=this.now(),id=row.id
    if(n.event){
      const key=id+'/'+n.event
      if((this.seen.get(key)??0)>at)return true
      if(this.seen.size>=512)this.seen.delete(this.seen.keys().next().value)
      this.seen.set(key,at+hour)
    }
    const test=!!row.test && n.event===row.test
    // A socket handshake, clipboard copy or local test is never proof that a
    // website sent a message. Only a matching external check verifies setup.
    const check=n.event.startsWith('ns-check-')
    const verified=!test&&check&&n.level==='info'&&n.event===row.check
    if(!test&&(verified||(!check&&!row.receivedAt))){
      row.receivedAt=at
      if(verified){row.verifiedAt=at;delete row.check}
      try{this.persist(this.rows)}catch{/* Receipt remains valid for this session. */}
    }
    const slot=test?id+'-test':n.level==='info'?id+'-info':id
    const prev=this.alerts.get(slot)
    const kind=n.level==='recovered'?'recovered':n.level==='info'?'info':'issue'
    const title=redact(n.title),detail=redact(n.message)
    // Group bursts per site; later repeated reports of the same incident
    // do not take focus again. Only a recovery or a new episode may wake it.
    const group=n.group||title
    const same=!test&&!verified&&prev&&!prev.test&&prev.kind===kind&&at-prev.at<hour&&
      (!prev.archived&&at-prev.at<60000||prev.groups.has(group))
    const groups=same?prev.groups:new Set()
    if(groups.size<64)groups.add(group)
    const entry={id:slot,name:row.name,title,detail,kind,since:same?prev.since:at,at,count:same?prev.count+1:1}
    this.alerts.set(slot,{...entry,groups,test,archived:!!(same&&prev.archived)})
    this.expire()
    if(!same)this.changed()
    else if(!this.publishTimer){
      this.publishTimer=setTimeout(()=>{this.publishTimer=null;this.changed()},250)
      this.publishTimer.unref?.()
    }
    return true
  }
  expire() {
    clearTimeout(this.timer)
    const now=this.now()
    let next=Infinity
    for(const [id,row] of this.alerts){
      if(now>=row.since+hour && row.kind==='issue' && now<row.at+hour)row.archived=true
      const end=row.archived?row.at+hour:row.kind==='recovered'||row.test?row.at+300000:row.since+hour
      if(now>=end)this.alerts.delete(id)
      else next=Math.min(next,end)
    }
    if(Number.isFinite(next)){
      this.timer=setTimeout(()=>{this.expire();this.changed()},next-now+1)
      this.timer.unref?.()
    }
  }
  view() {
    const links=[],alerts=[]
    if(!this.locked()&&!this.closed){
      for(const row of this.rows.values())links.push({id:row.id,name:row.name,online:row.ws?.readyState===1,...delivery(row)})
      for(const {groups,test,archived,...alert} of this.alerts.values())if(!archived)alerts.push(alert)
    }
    return {secure:this.available,online:links.some(row=>row.online),links,alerts:alerts.sort((a,b)=>b.at-a.at)}
  }
  async act(op,fields={}) {
    if(!this.active||this.closed||this.locked())return fail('unavailable')
    if(!this.available)return fail('storage')
    if(!fields||typeof fields!=='object'||Array.isArray(fields))return fail('invalid')
    if(op==='connect'){
      if(Object.keys(fields).some(k=>k!=='id'))return fail('invalid')
      const language=this.language?.()
      let channel=fields.id===undefined?this.rows.values().next().value:this.rows.get(fields.id)
      if(!channel){
        if(fields.id!==undefined)return fail('invalid')
        const created=await this.act('create',{name:defaultName(language)})
        if(!created.ok)return created
        channel=this.rows.get(created.id)
      }
      if(!this.active||this.closed||this.locked()||!channel)return fail('unavailable')
      // Repeat clicks should not invalidate the prompt the user just pasted.
      if(!channel.check){
        channel.check='ns-check-'+randomBytes(16).toString('hex')
        try{this.persist(this.rows)}catch{delete channel.check;return fail('storage')}
      }
      const text=handoff(language,urlFor(channel.key),channel.check)
      try{
        this.clipboard.writeText(text)
        if(this.clipboard.readText&&this.clipboard.readText().replace(/\r\n/g,'\n')!==text)return fail('clipboard')
      }catch{return fail('clipboard')}
      return {...ok,id:channel.id}
    }
    const row=op==='create'?null:this.rows.get(fields.id)
    if(op!=='create'&&!row)return fail('invalid')
    const labels=guidance[this.language?.()]||guidance['en-US']
    if(op==='copy'||op==='guide'){
      try {this.clipboard.writeText(op==='copy'?urlFor(row.key):labels[2]);return ok}
      catch{return fail('clipboard')}
    }
    if(op==='test'){
      // The first click often lands before the initial TLS handshake. Wait
      // for this socket only, never send via a replaced or reset channel.
      const ws=row.ws
      if(ws?.readyState===0)await new Promise(resolve=>{
        const finish=()=>{clearTimeout(timer);ws.off('open',finish);ws.off('close',finish);resolve()}
        const timer=setTimeout(finish,8000)
        ws.once('open',finish)
        ws.once('close',finish)
      })
      if(!this.active||this.locked()||row.ws!==ws||ws?.readyState!==1)return fail('offline')
      if(row.test)return fail('rate_limited')
      row.test=randomUUID()
      try {
        const reply=await this.request(urlFor(row.key),{method:'POST',headers:{'Content-Type':'application/json'},
          redirect:'error',signal:AbortSignal.timeout(11000),
          body:JSON.stringify({title:labels[0],message:labels[1],level:'info',event_id:row.test})})
        if(reply.status===200&&(await reply.json()).delivered===true && this.rows.get(row.id)===row && !this.locked())return ok
        return fail(reply.status===429?'rate_limited':reply.status===503?'offline':'unavailable')
      } catch(err){return fail(err.name==='TimeoutError'?'timeout':'unavailable')}
      finally {row.test=null}
    }
    const next=new Map(this.rows)
    let added
    if(op==='create'){
      if(next.size>=8)return fail('limit')
      if(!validName(fields.name))return fail('invalid')
      added={id:randomUUID(),name:fields.name.trim(),key:token()}
    }else if(op==='reset')added={id:row.id,name:row.name,key:token()}
    else if(op==='remove')next.delete(row.id)
    else return fail('invalid')
    if(added)next.set(added.id,added)
    try{this.persist(next)}catch{return fail('storage')}
    this.rows=next
    if(row){
      this.stop(row)
      this.alerts.delete(row.id)
      this.alerts.delete(row.id+'-test')
      this.alerts.delete(row.id+'-info')
      for(const k of this.seen.keys())if(k.startsWith(row.id+'/'))this.seen.delete(k)
    }
    if(added)this.connect(added)
    this.changed()
    return added?{...ok,id:added.id}:ok
  }
}
module.exports={WebsiteHooks,urlFor}
