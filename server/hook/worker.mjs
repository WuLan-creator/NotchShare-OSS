// No message storage. Only the receiver can derive its send URL. A sender
// cannot use a leaked send URL to listen, manage a device or read old events.
const encoder = new TextEncoder()
const hex = /^[a-f0-9]{64}$/
const json = (status, error) => Response.json(error ? {error} : {delivered:true}, {
  status, headers:{'Cache-Control':'no-store','Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff'}
})
const digest = async key => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  encoder.encode('NotchShare/send/v1/' + key))), b => b.toString(16).padStart(2,'0')).join('')
const clean = (s,n) => typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu,' ').trim().slice(0,n) : ''
export async function noticeFrom(req) {
  if(!/^application\/json(?:\s*;|$)/i.test(req.headers.get('content-type')||'') ||
    Number(req.headers.get('content-length'))>8192 || !req.body) throw Error()
  const stream=req.body.getReader(), decoder=new TextDecoder('utf-8',{fatal:true})
  let size=0,raw=''
  for(;;) {
    const {done,value}=await stream.read()
    if(done) break
    if((size+=value.byteLength)>8192) {void stream.cancel().catch(()=>{});throw Error()}
    raw+=decoder.decode(value,{stream:true})
  }
  const o=JSON.parse(raw+decoder.decode())
  const title=clean(o?.title,96), message=clean(o?.message??o?.summary,480)
  const level=o?.level??'error'
  if(!title || !['info','warning','error','recovered'].includes(level)) throw Error()
  const tag=s=>typeof s==='string' && /^[a-zA-Z0-9._:-]{1,80}$/.test(s)?s:''
  return {title,message,level,event:tag(o.event_id),group:tag(o.group_key)}
}
export default {
  async fetch(req,env) {
    try {
      const url=new URL(req.url)
      if(url.protocol!=='https:'||url.search||req.headers.has('origin'))return json(403,'forbidden')
      const listen=url.pathname==='/v1/listen' && req.method==='GET' &&
        req.headers.get('upgrade')?.toLowerCase()==='websocket'
      const match=req.method==='POST' && /^\/v1\/push\/([a-f0-9]{64})$/.exec(url.pathname)
      if(!listen && !match) return json(404,'not_found')
      const key=listen ? /^Bearer ([a-f0-9]{64})$/.exec(req.headers.get('authorization')||'')?.[1] : match[1]
      if(!key || !hex.test(key))return json(403,'forbidden')
      const ip=req.headers.get('cf-connecting-ip')||'unknown'
      if(!env.LIMITER || !(await env.LIMITER.limit({key:ip})).success)return json(429,'rate_limited')
      const send=listen ? await digest(key) : key
      // Never forward the original URL, cookies, IP or Authorization to the object.
      const obj=env.CHANNELS.get(env.CHANNELS.idFromName(send))
      if(listen) return await obj.fetch('https://channel/listen',{headers:{Upgrade:'websocket'}})
      let notice
      try {notice=await noticeFrom(req)}catch{return json(400,'invalid_message')}
      return await obj.fetch('https://channel/push',{method:'POST',body:JSON.stringify(notice)})
    } catch {return json(503,'unavailable')}
  }
}
export class Channel {
  constructor(ctx) {
    this.ctx=ctx
    this.pending=new Map()
  }
  async fetch(req) {
    if(req.headers.get('Upgrade')?.toLowerCase()==='websocket'){
      const [client,socket]=Object.values(new WebSocketPair())
      for(const old of this.ctx.getWebSockets()) {
        this.rejectFor(old)
        try {old.close(1000,'reconnected')} catch {}
      }
      this.ctx.acceptWebSocket(socket)
      return new Response(null,{status:101,webSocket:client})
    }
    const notice=await req.json()
    const socket=this.ctx.getWebSockets().find(s=>s.readyState===1)
    if(!socket)return json(503,'offline')
    if(this.pending.size>=32)return json(429,'rate_limited')
    const id=crypto.randomUUID()
    return new Promise(resolve=>{
      const finish=ok=>{
        clearTimeout(timer)
        this.pending.delete(id)
        resolve(ok ? json(200) : json(503,'unconfirmed'))
      }
      const timer=setTimeout(()=>finish(false),4000)
      this.pending.set(id,{socket,finish})
      try {socket.send(JSON.stringify({id,notice}))} catch {finish(false)}
    })
  }
  webSocketMessage(socket,data) {
    if(typeof data!=='string'||data.length!==36)return
    const entry=this.pending.get(data)
    if(entry?.socket===socket)entry.finish(true)
  }
  rejectFor(socket) {
    for(const p of this.pending.values())if(p.socket===socket)p.finish(false)
  }
  webSocketClose(socket) { this.rejectFor(socket);try {socket.close(1000)}catch{} }
  webSocketError(socket) { this.rejectFor(socket) }
}
