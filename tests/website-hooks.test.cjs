'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {EventEmitter} = require('node:events')
const {randomBytes, randomUUID} = require('node:crypto')
const path = require('node:path')
const fs = require('node:fs')
const {WebsiteHooks, urlFor} = require('../ui/app/website-hooks.cjs')
const {privateText, ClipboardSync} = require('../ui/app/clipboard-sync.cjs')
const {createSites} = require('../ui/app/island-studio/live-sites.cjs')
const relay = import('../server/hook/worker.mjs')
const hour = 3600000
const start = Date.UTC(2026, 10, 1, 10)
const notice = {title:'Import failed', message:'Timed out', level:'error', event:'', group:'import'}
const nextTick = () => new Promise(resolve => setImmediate(resolve))
const secret = () => randomBytes(32).toString('hex')
const input = (payload, headers, url = urlFor(secret())) => new Request(url, {
  method: 'POST', headers: {'content-type':'application/json', ...headers},
  body: typeof payload === 'string' ? payload : JSON.stringify(payload)
})

class Socket extends EventEmitter {
  constructor(url, options) {
    super()
    this.url = url
    this.options = options
    this.readyState = 0
    this.sent = []
    this.pings = 0
  }
  open() {this.readyState = 1; this.emit('open')}
  ping() {this.pings++; if (!this.dropPongs) this.emit('pong')}
  terminate() {
    if (this.readyState === 3) return
    this.readyState = 3
    this.emit('close')
  }
  send(data) {this.sent.push(data); this.ack?.(data)}
  frame(data = notice, id = randomUUID(), binary = false) {
    const before = this.sent.length
    this.emit('message', Buffer.from(JSON.stringify({id, notice:data})), binary)
    return this.sent.length > before && this.sent.at(-1) === id
  }
}

// Simulated safeStorage returns opaque handles kept only in process memory.
// Stub the actual atomic-write boundary, so no test ever touches a user profile.
function desktop(t) {
  t.mock.timers.enable({apis:['Date', 'setTimeout', 'setInterval'], now:start})
  const directory = path.resolve('mock-only', randomUUID())
  const file = path.join(directory, 'webhook-links.json')
  const s = {sockets:[], locked:false, clipboard:'', publishes:0, backend:'gnome_libsecret'}
  const vault = new Map()
  const originalExists = fs.existsSync, originalRead = fs.readFileSync
  t.mock.method(fs, 'existsSync', name => name === file ? s.disk !== undefined : originalExists(name))
  t.mock.method(fs, 'readFileSync', (name, ...args) => name === file ? s.disk : originalRead(name,...args))
  t.mock.method(fs, 'writeFileSync', (name, data, opts) => {
    assert.equal(name.startsWith(file + '.'), true)
    assert.equal(opts.mode, 0o600)
    assert.equal(opts.flag, 'wx')
    if (s.full) throw Error('full')
    s.pending = {name,data}
  })
  t.mock.method(fs, 'renameSync', (name, target) => {
    assert.equal(name, s.pending.name)
    assert.equal(target, file)
    s.disk = s.pending.data
    delete s.pending
  })
  const storage = {
    isEncryptionAvailable: () => !s.unavailable,
    getSelectedStorageBackend: () => s.backend,
    encryptString(value) {
      const handle = randomBytes(24)
      vault.set(handle.toString('hex'), value)
      return handle
    },
    decryptString(handle) {
      const value = vault.get(handle.toString('hex'))
      if (!value) throw Error('corrupt')
      return value
    }
  }
  s.reopen = () => {
    s.app?.close()
    s.app = new WebsiteHooks({
      directory, storage, locked: () => s.locked, now: () => Date.now(),
      changed() {s.publishes++}, language: () => s.language || 'zh-CN',
      clipboard: {writeText(value) {s.clipboard = value}},
      request: (...args) => s.request(...args),
      socket(url, options) {
        const ws = new Socket(url, options)
        s.sockets.push(ws)
        return ws
      }
    })
    s.app.start()
  }
  s.add = async (name = '采集站') => {
    const result = await s.app.act('create', {name})
    assert.equal(result.ok, true)
    const socket = s.sockets.at(-1)
    socket.open()
    assert.deepEqual(await s.app.act('copy', {id:result.id}), {ok:true})
    return {id:result.id, socket, url:s.clipboard, key:socket.options.headers.Authorization.slice(7)}
  }
  s.reopen()
  t.after(() => s.app.close())
  return s
}

test('hooks keep the receive secret encrypted and never expose either credential through views or help', async t => {
  const s = desktop(t)
  assert.equal(s.sockets.length, 0)
  const {id, url, key, socket} = await s.add('  站点一  ')
  assert.equal(socket.url, 'wss://hook.tendercctegiec.top/v1/listen')
  assert.equal(socket.options.followRedirects, false)
  assert.equal(socket.options.perMessageDeflate, false)
  assert.equal(socket.options.maxPayload, 8192)
  assert.match(url, /^https:\/\/hook\.tendercctegiec\.top\/v1\/push\/[0-9a-f]{64}$/)
  assert.equal(url, urlFor(key))
  assert.equal(url.includes(key), false)
  assert.deepEqual(s.app.view().links, [{id, name:'站点一', online:true}])
  for (s.language of ['en-US','zh-CN','zh-TW','ja-JP']) {
    assert.equal((await s.app.act('guide', {id})).ok, true)
    assert.match(s.clipboard, /NOTCHSHARE_WEBHOOK_URL/)
    for (const v of [key,url.split('/').at(-1)]) {
      assert.equal(s.clipboard.includes(v), false)
      assert.equal(JSON.stringify(s.app.view()).includes(v), false)
      assert.equal(s.disk.includes(v), false)
    }
  }
  socket.frame()
  s.reopen()
  assert.equal(s.sockets.length, 2)
  assert.equal(s.sockets[1].options.headers.Authorization, 'Bearer ' + key)
  assert.deepEqual(s.app.view().alerts, [])
  s.sockets[1].open()
  assert.equal((await s.app.act('copy', {id})).ok, true)
  assert.equal(s.clipboard, url)
  assert.equal(s.sockets[1].frame(), true)
  assert.equal(s.app.view().alerts.length, 1)
})

test('unsafe keyring, invalid credentials, storage errors and locked desktop never discard a saved link', async t => {
  const s = desktop(t)
  const {id, socket} = await s.add()
  const saved = s.disk
  s.full = true
  assert.deepEqual(await s.app.act('reset', {id}), {ok:false,error:'storage'})
  assert.equal(socket.readyState, 1)
  assert.equal(s.disk, saved)
  s.locked = true
  assert.equal(socket.frame(), false)
  assert.deepEqual(s.app.view().links, [])
  assert.deepEqual(s.app.view().alerts, [])
  assert.equal((await s.app.act('copy', {id})).ok, false)
  s.locked = false
  s.full = false
  for (const backend of ['basic_text','unknown',null]) {
    s.backend = backend
    s.unavailable = !backend
    s.reopen()
    assert.equal(s.app.view().secure, false)
    assert.equal((await s.app.act('create', {name:'B'})).error, 'storage')
    assert.equal(s.disk, saved)
  }
  s.unavailable = false
  s.backend = 'gnome_libsecret'
  for (const damaged of ['{', JSON.stringify({v:2,links:[]}), JSON.stringify({v:1,links:[{id,name:'A',cipher:'abc'}]})]) {
    s.disk = damaged
    s.reopen()
    assert.equal(s.app.view().secure, false)
    assert.equal((await s.app.act('create', {name:'B'})).error, 'storage')
    assert.equal(s.disk, damaged)
  }
  s.disk = saved
  s.reopen()
  assert.equal(s.app.view().links[0].id, id)
})

test('creation preserves existing connections, bounds names and caps the number of links', async t => {
  const s = desktop(t)
  for (const name of ['', '   ', '\u202eX', 'a\nb', 'x'.repeat(41)]) {
    assert.equal((await s.app.act('create', {name})).ok, false)
  }
  const {socket, id} = await s.add()
  socket.frame()
  await s.app.act('create', {name:'Second', id})
  assert.equal(socket.readyState, 1)
  assert.equal(s.app.view().alerts.length, 1)
  for (let i = s.app.view().links.length; i < 8; ++i) await s.add('link' + i)
  assert.equal((await s.app.act('create', {name:'Ninth'})).error, 'limit')
  assert.equal(s.sockets.length, 8)
})

test('reset disconnects an old link and ignores late frames, reconnect and removal stay isolated', async t => {
  const s = desktop(t)
  const a = await s.add('A'), b = await s.add('B')
  a.socket.frame({...notice,event:'incident-01'})
  b.socket.frame({...notice,event:'incident-01'})
  assert.equal(s.app.view().alerts.length, 2)
  assert.equal((await s.app.act('reset', {id:a.id})).ok, true)
  assert.equal(a.socket.readyState, 3)
  assert.equal(b.socket.readyState, 1)
  const next = s.sockets.at(-1)
  next.open()
  assert.equal((await s.app.act('copy', {id:a.id})).ok, true)
  assert.notEqual(s.clipboard, a.url)
  assert.equal(a.socket.frame(), false)
  a.socket.emit('close')
  assert.equal(next.frame({...notice,event:'incident-01'}), true)
  assert.equal(s.app.view().alerts.length, 2)
  assert.equal((await s.app.act('remove', {id:a.id})).ok, true)
  assert.equal(next.readyState, 3)
  assert.deepEqual(s.app.view().alerts.map(item=>item.name), ['B'])
  s.reopen()
  assert.deepEqual(s.app.view().links.map(item=>item.id), [b.id])
})

test('heartbeat failure retries once, sleep terminates all sockets and wake reconnects only while unlocked', async t => {
  const s = desktop(t)
  const {socket} = await s.add()
  socket.dropPongs = true
  t.mock.timers.tick(90000)
  assert.equal(socket.pings, 1)
  socket.emit('pong')
  t.mock.timers.tick(90000)
  assert.equal(socket.pings, 2)
  t.mock.timers.tick(90000)
  assert.equal(socket.readyState, 3)
  assert.equal(s.app.view().online, false)
  t.mock.timers.tick(2700)
  assert.equal(s.sockets.length, 2)
  s.sockets[1].open()
  s.sockets[1].emit('error', Error('offline'))
  s.app.pause()
  t.mock.timers.tick(240000)
  assert.equal(s.sockets.length, 2)
  s.locked = true
  s.app.start()
  assert.equal(s.sockets.length, 2)
  s.locked = false
  s.app.start()
  s.app.start()
  assert.equal(s.sockets.length, 3)
  s.sockets.at(-1).open()
  assert.equal(s.app.view().online, true)
  s.app.close()
  t.mock.timers.tick(240000)
  assert.equal(s.sockets.length, 3)
})

test('malformed, binary and stale socket events get no acknowledgement, pasted credentials are redacted', async t => {
  const s = desktop(t)
  const {socket, url} = await s.add()
  for (const bad of [null, {...notice,level:'exec'}, {...notice,title:' \n'}, {...notice,title:'\u202e'},
    {...notice,message:'a'.repeat(481)}, {...notice,event:42}, {...notice,group:{}}]) {
    assert.equal(socket.frame(bad), false)
  }
  assert.equal(socket.frame(notice,'invalid'), false)
  assert.equal(socket.frame(notice,randomUUID(),true), false)
  socket.emit('message', Buffer.from('{'),false)
  assert.equal(socket.sent.length, 0)
  const marker = secret()
  assert.equal(socket.frame({...notice, title:'Authorization Bearer ' + marker,
    message:url + ' password=' + marker + ' api_key=' + marker}), true)
  const view = JSON.stringify(s.app.view())
  assert.equal(view.includes(marker), false)
  assert.equal(view.includes(url.split('/').at(-1)), false)
  assert.equal(socket.sent.length, 1)
  assert.equal(socket.frame({...notice,title:url.slice(0,96),
    message:url.slice(8) + ' ' + JSON.stringify({token:marker,password:marker})}), true)
  const projected = JSON.stringify(createSites().snapshot({webhook:s.app.view()}))
  assert.equal(projected.includes(marker), false)
  assert.equal(projected.includes(url.split('/').at(-1).slice(0,20)), false)
})

test('same-site bursts merge, repeats count once, recovery and a new incident have separate starts', async t => {
  const s = desktop(t), sites = createSites()
  const {socket} = await s.add()
  const snapshot = () => sites.snapshot({webhook:s.app.view()})
  const before = s.publishes
  for (let i = 0; i < 30; ++i) {
    assert.equal(socket.frame({...notice, event:'id.' + i, group:'group.' + i, title:'Job ' + i}), true)
  }
  assert.equal(s.publishes, before + 1)
  t.mock.timers.tick(251)
  assert.equal(s.publishes, before + 2)
  assert.equal(socket.frame({...notice, event:'id.29'}), true)
  assert.equal(s.app.view().alerts[0].count, 30)
  const v = snapshot()
  assert.equal(v.online, true)
  assert.equal(v.total, 1)
  assert.equal(v.alerts.length, 1)
  assert.match(v.alerts[0].detail, /Job 29 × 30/)
  t.mock.timers.tick(61000)
  socket.frame({...notice,group:'group.28'})
  assert.equal(snapshot().alerts[0].since, start)
  assert.equal(s.app.view().alerts[0].count, 31)
  socket.frame({...notice,level:'recovered'})
  assert.equal(snapshot().alerts[0].kind, 'recovered')
  t.mock.timers.tick(300001)
  assert.equal(snapshot().alerts.length, 0)
  socket.frame()
  assert.equal(snapshot().alerts[0].kind, 'issue')
  assert.ok(snapshot().alerts[0].since > start)
  const disconnected = sites.snapshot({webhook:{links:[], alerts:s.app.view().alerts}})
  assert.equal(disconnected.alerts.length, 0)
})

test('an ongoing fault archives after an hour without waking up on every repeated report', async t => {
  const s = desktop(t)
  const {socket} = await s.add('A'), b = await s.add('B')
  socket.frame()
  for (let i = 0; i < 61; i++) {
    t.mock.timers.tick(60000)
    assert.equal(socket.frame(), true)
    assert.equal(b.socket.frame(), true)
  }
  assert.equal(s.app.view().alerts.length, 0)
  socket.frame({...notice,level:'recovered'})
  socket.frame()
  assert.equal(s.app.view().alerts.some(entry => entry.kind === 'issue' && entry.since > start), true)
  t.mock.timers.tick(hour+1)
  b.socket.frame()
  assert.deepEqual(s.app.view().alerts.map(item => item.name), ['B'])
})

test('webhook links are excluded from clipboard history and peer sync even inside long commands', async t => {
  const url = urlFor(secret())
  assert.equal(privateText('ordinary website: https://example.com/'), false)
  for (const item of [url, 'NOTCHSHARE_WEBHOOK_URL=' + url, 'x'.repeat(9200) + url,
    Buffer.from('curl -X POST ' + url), url.toUpperCase()]) {
    assert.equal(privateText(item), true)
  }
  const writes = []
  const clip = new ClipboardSync({
    clipboard: {availableFormats: () => ['text/plain'], readText: () => url},
    history: {add:row => writes.push(row)}, core: {call:name => writes.push(name)}
  })
  t.after(() => clip.close())
  clip.local = true
  clip.state.enabled = true
  clip.state.peers = ['peer']
  clip.state.peer = 'peer'
  await clip.capture('editor')
  assert.equal(clip.state.ignored, 1)
  assert.deepEqual(writes, [])
  const bytes = Buffer.from('curl -X POST ' + url)
  const item = {id:'file', peer:'peer', mime:'text/plain', size:bytes.length}
  clip.state.legacyBridge = true
  clip.core.call = async (cmd, params) => {
    if (cmd === 'clip_peek') return {item}
    if (cmd === 'clip_read') return {data:bytes}
    writes.push({cmd,params})
  }
  clip.clipboard.writeText = text => writes.push(text)
  await clip.receive()
  assert.equal(clip.state.ignored, 2)
  assert.deepEqual(writes, [{cmd:'clip_ack',params:{id:'file'}}])
  // Explicit restoration of an old history row stays on this machine.
  clip.history.read = () => ({mime:'text/plain',data:bytes})
  assert.equal(await clip.restore('old'), true)
  await clip.tail
  assert.deepEqual(writes.slice(1), [bytes.toString()])
})

// Node's Response does not accept status 101. Implement only the handshake
// extension and in-memory socket pair; exercise the real Worker + Channel.
async function memoryRelay(t) {
  const {default:worker, Channel} = await relay
  const original = globalThis.Response
  const pair = Object.getOwnPropertyDescriptor(globalThis, 'WebSocketPair')
  t.after(() => {
    globalThis.Response = original
    if (pair) Object.defineProperty(globalThis, 'WebSocketPair',pair)
    else delete globalThis.WebSocketPair
  })
  globalThis.Response = class extends original {
    constructor(body, init) {
      if (init?.status !== 101) {super(body, init);return}
      super(null)
      Object.defineProperties(this, {status:{value:101}, webSocket:{value:init.webSocket}})
    }
  }
  globalThis.WebSocketPair = class {
    constructor() {
      const server = {readyState:1, sent:[], close() {this.readyState = 3},
        send(data) {this.sent.push(data);this.receive?.(data)}}
      return {0:{server}, 1:server}
    }
  }
  const routes = new Map()
  const s = {routes, allowed:true, requests:[], limited:[]}
  const env = {
    LIMITER: {limit({key}) {s.limited.push(key);return {success:s.allowed}}},
    CHANNELS: {
      idFromName(key) {return key},
      get(key) {
        if (!routes.has(key)) {
          const sockets = []
          const ctx = {
            getWebSockets: () => sockets.filter(socket => socket.readyState === 1),
            acceptWebSocket(socket) {sockets.push(socket)}
          }
          routes.set(key, {ctx, channel:new Channel(ctx)})
        }
        return {fetch(url, options) {
          const request = new Request(url, options)
          s.requests.push({url:request.url, headers:Object.fromEntries(request.headers),body:options.body})
          return routes.get(key).channel.fetch(request)
        }}
      }
    }
  }
  s.fetch = req => worker.fetch(req, env)
  s.listen = key => s.fetch(new Request('https://hook.tendercctegiec.top/v1/listen', {
    headers:{authorization:'Bearer ' + key, upgrade:'websocket', 'cf-connecting-ip':'192.0.2.7'}
  }))
  s.push = (url, payload = {title:'Alert'}) => s.fetch(input(payload,{'cf-connecting-ip':'192.0.2.8'},url))
  s.channel = url => routes.get(url.split('/').at(-1))
  s.hibernated = url => {
    const item = s.channel(url)
    item.channel = new Channel(item.ctx)
  }
  return s
}

test('the send URL cannot listen on its own channel, and reusing it as a bearer cannot evict the receiver', async t => {
  const r = await memoryRelay(t)
  const key = secret(), url = urlFor(key), send = url.split('/').at(-1)
  assert.equal((await r.listen('bad-key')).status, 403)
  const original = await r.listen(key)
  assert.equal(original.status, 101)
  const receiver = original.webSocket.server
  const other = await r.listen(send)
  assert.equal(other.status, 101)
  assert.equal(r.routes.size, 2)
  assert.equal(receiver.readyState, 1)
  assert.equal(r.channel(url).ctx.getWebSockets()[0], receiver)
  r.hibernated(url)
  const channel = r.channel(url).channel
  const push = r.push(url)
  await nextTick()
  assert.equal(receiver.sent.length, 1)
  assert.equal(other.webSocket.server.sent.length, 0)
  const {id} = JSON.parse(receiver.sent[0])
  channel.webSocketMessage(other.webSocket.server, id)
  channel.webSocketMessage(receiver, Buffer.from(id))
  channel.webSocketMessage(receiver, randomUUID())
  assert.equal(channel.pending.size, 1)
  channel.webSocketMessage(receiver, id)
  const ok = await push
  assert.equal(ok.status, 200)
  assert.deepEqual(await ok.json(), {delivered:true})
  assert.equal(channel.pending.size, 0)
  for (const value of [key, send, '192.0.2.7','192.0.2.8','Bearer']) {
    assert.equal(JSON.stringify(r.requests).includes(value), false)
  }
})

test('invalid or oversized payloads, unsafe requests and requests over budget never reach the object', async t => {
  const r = await memoryRelay(t)
  const url = urlFor(secret())
  for (const bad of ['{','null',{}, {title:123}, {title:'\n\t '}, {title:'a',level:'execute'},
    {title:'a',message:'中'.repeat(3000)}]) {
    assert.equal((await r.push(url,bad)).status, 400)
  }
  assert.equal((await r.fetch(input({title:'A'},{'content-type':'text/plain'},url))).status,400)
  assert.equal((await r.fetch(input({title:'A'},{'content-length':'8193'},url))).status,400)
  assert.equal((await r.fetch(input({title:'A'},{origin:'https://example.com'},url))).status,403)
  assert.equal((await r.push(url.replace('https:','http:'))).status, 403)
  assert.equal((await r.push(url+'?key=test')).status, 403)
  assert.equal((await r.push(url+'1')).status, 404)
  assert.equal((await r.fetch(new Request(url))).status, 404)
  r.allowed = false
  assert.equal((await r.push(url)).status, 429)
  assert.equal(r.limited.at(-1),'192.0.2.8')
  assert.equal((await r.listen(secret())).status, 429)
  assert.equal(r.requests.length, 0)
})

test('relay strips unexpected action fields, controls, extra headers and invalid grouping IDs', async t => {
  const r = await memoryRelay(t)
  const key = secret(), url = urlFor(key)
  const server = (await r.listen(key)).webSocket.server
  server.receive = frame => r.channel(url).channel.webSocketMessage(server, JSON.parse(frame).id)
  const response = await r.fetch(input({
    title:'  Alert\u202e ' + 't'.repeat(150), summary:'  a\nb  ', level:'warning',
    group_key:'abc/def', event_id:'run.1:upload-42', action_url:'https://example.invalid', details:'private'
  }, {cookie:'never_forward',authorization:'Bearer test-value'},url))
  assert.equal(response.status,200)
  assert.equal(response.headers.get('cache-control'),'no-store')
  assert.equal(response.headers.get('referrer-policy'),'no-referrer')
  const received = JSON.parse(server.sent[0]).notice
  assert.equal(received.title.length,96)
  assert.doesNotMatch(received.title,/\u202e/)
  assert.deepEqual(received, {title:received.title, message:'a b',level:'warning',group:'',event:'run.1:upload-42'})
  assert.doesNotMatch(JSON.stringify(r.requests),/cookie|never_forward|test-value|action_url|private|example.invalid/)
})

test('offline events never queue; pending messages fail on timeout, reconnect, socket error or backpressure', async t => {
  const r = await memoryRelay(t)
  t.mock.timers.enable({apis:['setTimeout']})
  const key = secret(), url = urlFor(key)
  const offline = await r.push(url)
  assert.equal(offline.status, 503)
  assert.deepEqual(await offline.json(), {error:'offline'})
  const receiver = (await r.listen(key)).webSocket.server
  assert.deepEqual(receiver.sent, [])
  const channel = r.channel(url).channel
  const pending = r.push(url)
  await nextTick()
  t.mock.timers.tick(4001)
  assert.deepEqual(await (await pending).json(), {error:'unconfirmed'})
  assert.equal(channel.pending.size, 0)
  const pending2 = r.push(url)
  await nextTick()
  const next = (await r.listen(key)).webSocket.server
  assert.equal(receiver.readyState, 3)
  assert.equal((await pending2).status,503)
  assert.equal(channel.pending.size,0)
  const batch = Array.from({length:32}, () => r.push(url))
  await nextTick()
  assert.equal(channel.pending.size,32)
  assert.equal((await r.push(url)).status,429)
  channel.webSocketError(next)
  assert.ok((await Promise.all(batch)).every(reply => reply.status === 503))
  assert.equal(channel.pending.size,0)
  const pending3 = r.push(url)
  await nextTick()
  channel.webSocketClose(next)
  assert.equal((await pending3).status,503)
  assert.equal((await r.push(url)).status,503)
})

test('end-to-end test messages and informational notices never replace a live failure; a reset revokes old delivery', async t => {
  const r = await memoryRelay(t), s = desktop(t), sites = createSites()
  const a = await s.add()
  const {socket, key, url, id} = a
  const remote = (await r.listen(key)).webSocket.server
  const channel = r.channel(url).channel
  remote.receive = frame => socket.emit('message',Buffer.from(frame),false)
  socket.ack = ack => channel.webSocketMessage(remote,ack)
  socket.on('close',() => channel.webSocketClose(remote))
  s.request = (address,options) => {
    assert.equal(address,url)
    assert.equal(options.redirect,'error')
    return r.fetch(new Request(address,options))
  }
  assert.equal((await r.push(url,{title:'Live failure',event_id:'event-1'})).status,200)
  const testing = s.app.act('test',{id})
  assert.equal((await s.app.act('test',{id})).error,'rate_limited')
  assert.deepEqual(await testing,{ok:true})
  const snapshot = () => sites.snapshot({webhook:s.app.view()})
  assert.equal(snapshot().alerts.length,2)
  assert.ok(snapshot().alerts.some(item => item.detail.includes('Live failure')))
  assert.ok(snapshot().alerts.some(item => item.kind === 'info' && item.detail.includes('测试消息')))
  assert.equal((await r.push(url,{title:'FYI',level:'info'})).status,200)
  assert.ok(snapshot().alerts.some(item => item.detail.includes('FYI')))
  assert.ok(snapshot().alerts.some(item => item.detail.includes('Live failure')))
  assert.equal(snapshot().total,1)
  assert.equal((await s.app.act('reset',{id})).ok,true)
  assert.equal((await r.push(url)).status,503)
  assert.equal(snapshot().alerts.length,0)
  const waiting = s.app.act('test',{id})
  t.mock.timers.tick(8001)
  assert.equal((await waiting).error,'offline')
})

test('first test message waits for a new socket but cannot use a reset or closed connection', async t => {
  const s = desktop(t)
  const {id} = await s.app.act('create', {name:'Site'})
  let requests = 0
  s.request = async () => { requests++; return Response.json({delivered:true}) }
  const testing = s.app.act('test',{id})
  assert.equal(requests,0)
  s.sockets.at(-1).open()
  assert.deepEqual(await testing,{ok:true})
  await s.app.act('reset',{id})
  const stale = s.app.act('test',{id})
  await s.app.act('reset',{id})
  s.sockets.at(-1).open()
  assert.equal((await stale).error,'offline')
  assert.equal(requests,1)
})

test('test feedback distinguishes offline, rate limiting, timeout, missing receipt and reset in flight', async t => {
  const s = desktop(t)
  const {id} = await s.add()
  for (const [status,error] of [[503,'offline'],[429,'rate_limited'],[200,'unavailable'],[202,'unavailable']]) {
    s.request = async () => Response.json({delivered:false}, {status})
    assert.deepEqual(await s.app.act('test',{id}), {ok:false,error})
  }
  s.request = async () => {throw new DOMException('', 'TimeoutError')}
  assert.deepEqual(await s.app.act('test',{id}), {ok:false,error:'timeout'})
  const deferred = Promise.withResolvers()
  s.request = () => deferred.promise
  const pending = s.app.act('test',{id})
  await s.app.act('reset',{id})
  deferred.resolve(Response.json({delivered:true}))
  assert.equal((await pending).ok,false)
  assert.equal(s.app.view().alerts.length,0)
})

test('one click reuses a send-only channel, records only real delivery and never grants approvals',async t=>{
  const s=desktop(t)
  const [a,b]=await Promise.all([s.app.act('connect',{}),s.app.act('connect',{})])
  assert.equal(a.ok,true)
  assert.deepEqual(b,a)
  assert.equal(s.sockets.length,1)
  const ws=s.sockets[0],key=ws.options.headers.Authorization.slice(7)
  ws.open()
  const url=urlFor(key)
  const text=s.clipboard
  const event=text.match(/ns-check-[0-9a-f]{32}/)[0]
  assert.equal(text.split(url).length,2)
  assert.ok(privateText(text))
  assert.ok(!text.includes(key))
  for(const part of ['NOTCHSHARE_WEBHOOK_URL','/notchshare/v2/','delivered','管理员','同意','拒绝','回执'])
    assert.ok(text.includes(part))
  assert.deepEqual(s.app.view().links,[{id:a.id,name:'我的网站',online:true}])
  const id=a.id
  s.request=async(_url,options)=>{
    ws.frame({...notice,level:'info',event:JSON.parse(options.body).event_id})
    return Response.json({delivered:true})
  }
  assert.equal((await s.app.act('test',{id})).ok,true)
  ws.frame({...notice,level:'info',event:'ns-check-'+'0'.repeat(32)})
  assert.equal(s.app.view().links[0].receivedAt,undefined)
  ws.frame({...notice,event:'incident-a'})
  assert.equal(s.app.view().links[0].receivedAt,start)
  assert.equal(s.app.view().links[0].verifiedAt,undefined)
  s.reopen()
  const socket=s.sockets.at(-1)
  socket.open()
  t.mock.timers.tick(2000)
  assert.ok(socket.frame({...notice,event,level:'info',title:'已接入'}))
  assert.equal(s.app.view().links[0].verifiedAt,start+2000)
  s.reopen()
  assert.equal(s.app.view().links[0].verifiedAt,start+2000)
  for(const value of [url,key,'已接入'])assert.equal((s.disk+JSON.stringify(s.app.view())).includes(value),false)
  await s.app.act('reset',{id})
  assert.equal(s.app.view().links[0].verifiedAt,undefined)
  assert.equal(s.app.view().links[0].receivedAt,undefined)
  assert.ok(!s.disk.includes(event))
  assert.equal((await s.app.act('connect',{id:'not-a-channel'})).error,'invalid')
})
test('one click does not leak secrets via local history, user labels or false success on copy failure',async t=>{
  const s=desktop(t)
  const {id}=await s.add('NEVER_PASTE_THIS')
  for(const language of ['zh-CN','zh-TW','en-US','ja-JP']){
    s.language=language
    assert.equal((await s.app.act('connect',{id})).ok,true)
    assert.ok(!s.clipboard.includes('NEVER_PASTE_THIS'))
    assert.ok(privateText(Buffer.from(s.clipboard)))
    assert.match(s.clipboard,/\.notchshare/)
  }
  s.app.clipboard.readText=()=>'not copied'
  assert.equal((await s.app.act('connect',{id})).error,'clipboard')
  s.app.clipboard.writeText=()=>{throw Error('busy')}
  assert.equal((await s.app.act('connect',{id})).error,'clipboard')
  s.locked=true
  assert.equal((await s.app.act('connect',{id})).error,'unavailable')
  assert.equal(s.app.view().links.length,0)
})
