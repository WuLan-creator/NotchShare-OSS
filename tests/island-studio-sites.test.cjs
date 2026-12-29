'use strict'

const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const {createSites} = require('../ui/app/island-studio/live-sites.cjs')
const start = Date.UTC(2026, 11, 16)
const source = 'feed-private'
const site = (status, offset = 0, patch = {}) => ({
  site_id:'example', name:'采购平台', enabled:true, status,
  observed_at:new Date(start + offset).toISOString(), stale_after_seconds:600, ...patch
})
const server = (sites, id = source) => ({
  id, allowed:true, online:true, site_ops:{status:'ok', sites}
})
const state = (...servers) => ({modules:{views:{'server-ops':{enabled:true, state:'running', servers}}}})
const sample = (status, offset, patch) => state(server([site(status, offset, patch)]))
const publicSite = (status, offset = 0, patch = {}) => ({publicSites:{sites:[{
  id:'public-1', url:'https://status.example.org/private?token=secret', checked:start + offset,
  status, alerted:status !== 'healthy', ...patch
}]}})

test('only current allowed observations become alerts; muted sources and deferred work stay out', () => {
  const {snapshot} = createSites()
  const input = state(server([
    site('failed', 0, {http_status:503}),
    site('degraded', 0, {site_id:'muted'}),
    site('failed', 0, {site_id:'stale', stale:true}),
    site('failed', 0, {site_id:'queued', reason_code:'queue_deferred'}),
    site('failed', -600000, {site_id:'expired'}),
    site('failed', 0, {site_id:'paused', display_status:'paused'}),
    site('failed', 0, {site_id:'off', enabled:false}),
    site('backoff', 0, {site_id:'throttled', reason_code:'source_rate_limit'})
  ]), {...server([site('failed')], 'other'), allowed:false})
  const result = snapshot(input, (id, key) => id === source && key === 'muted', start)
  assert.equal(result.total, 5)
  assert.equal(result.online, true)
  assert.deepEqual(result.alerts.map(a => a.detail), ['网站返回 HTTP 503', '访问频率受限'])
  assert.deepEqual(snapshot({}, undefined, start), {online:false, total:0, unconfirmed:0, alerts:[]})
})

test('private alerts use short safe labels, never arbitrary reasons, IDs, credentials or URLs', () => {
  const {snapshot} = createSites()
  const input = state(server([
    site('waiting_verification', 0, {name:'https://user:secret@example.org', reason_code:'source_login_required',
      reason_text:'private', endpoint:'secret'}),
    site('waiting_verification', 0, {site_id:'another', name:'Bearer secret'}),
    site('degraded', 0, {site_id:'other', name:'私有\nsecret'})
  ]))
  input.websiteManualTasks = [{source, site:'other', kind:'login', name:'secret'}]
  const {alerts} = snapshot(input, undefined, start)
  assert.deepEqual(alerts.map(row => row.kind), ['login', 'issue', 'login'])
  assert.equal(alerts[1].detail, '需要人工验证')
  assert.doesNotMatch(JSON.stringify(alerts), /example|secret|private|https|Bearer|another|other/)
  assert.equal(new Set(alerts.map(row => row.id)).size, 3)
  assert.deepEqual(Object.keys(alerts[0]).sort(), ['detail','id','kind','name','since'])
})

test('recovery requires a newer positive observation; gaps, disconnects and expiry never count', () => {
  const {snapshot} = createSites()
  const read = (input, offset) => snapshot(input, undefined, start + offset).alerts
  assert.deepEqual(read(sample('healthy'), 0), [])
  const [failure] = read(sample('failed', 1000), 1000)
  const [login] = read(sample('login_required', 2000), 2000)
  assert.equal(login.id, failure.id)
  assert.equal(login.since, start + 1000)
  assert.deepEqual(read({}, 3000), [])
  assert.deepEqual(read(state({...server([site('healthy', 4000)]), online:false}), 4000), [])
  assert.deepEqual(read({...sample('healthy', 5000), websiteVerification:{[source]:{online:false}}}, 5000), [])
  assert.deepEqual(read(sample('healthy', 6000, {stale:true}), 6000), [])
  assert.deepEqual(read(sample('healthy', 0), 7000), [])
  assert.deepEqual(read(sample('healthy', 2000), 8000), [])
  const [recovery] = read(sample('healthy', 9000), 9000)
  assert.equal(recovery.id, failure.id)
  assert.equal(recovery.kind, 'recovered')
  assert.equal(recovery.since, start + 9000)
  assert.deepEqual(read(sample('healthy', 308000), 308999), [recovery])
  assert.deepEqual(read(sample('healthy', 309000), 309000), [])
  const [next] = read(sample('failed', 310000), 310000)
  assert.equal(next.id, failure.id)
  assert.equal(next.since, start + 310000)
})

test('mirrored portal feeds share one episode; unrelated feeds remain independent', () => {
  const {snapshot} = createSites()
  const data = state(server([site('failed')]), server([site('degraded', 1000)], 'second'))
  data.websiteVerification = {[source]:{portal:true}, second:{portal:true}}
  const result = snapshot(data, undefined, start + 1000)
  assert.equal(result.total, 1)
  assert.equal(result.alerts.length, 1)
  assert.equal(result.alerts[0].since, start + 1000)
  data.websiteVerification = {}
  assert.equal(snapshot(data, undefined, start + 1000).alerts.length, 2)
  data.modules.views['server-ops'].enabled = false
  assert.equal(snapshot(data, undefined, start + 1000).online, false)
})

test('public checks respect the producer threshold and expose just a hostname and recheck ID', () => {
  const {snapshot} = createSites()
  const read = (status, offset, patch) => snapshot(publicSite(status, offset, patch), undefined, start + offset).alerts
  const firstFailure = publicSite('abnormal', 0, {alerted:false})
  assert.deepEqual(snapshot(firstFailure, undefined, start), {online:true, total:1, unconfirmed:0, alerts:[]})
  assert.equal(snapshot(firstFailure, undefined, start + 76000).online, false)
  const [problem] = read('timeout', 60000, {event:{openedAt:start}})
  assert.equal(problem.kind, 'issue')
  assert.equal(problem.publicId, 'public-1')
  assert.equal(problem.since, start)
  assert.equal(problem.name, 'status.example.org')
  assert.doesNotMatch(JSON.stringify(problem), /secret|private|https/)
  for (const status of ['pending','interrupted','local_offline','stale','invalid']) {
    assert.deepEqual(read(status, 61000), [])
  }
  assert.deepEqual(read('healthy', 62000, {expires:start + 62000}), [])
  const [recovery] = read('healthy', 63000)
  assert.equal(recovery.kind, 'recovered')
  assert.equal(recovery.id, problem.id)
  assert.deepEqual(createSites().snapshot(publicSite('healthy'), undefined, start).alerts, [])
})

test('public HTTP restrictions do not turn an outage into a login task or a recovery', () => {
  const {snapshot} = createSites()
  const read = (status, code, offset, patch) => snapshot(publicSite(status, offset, {
    mode:'http', code, ...patch
  }), undefined, start + offset)
  const [problem] = read('abnormal', 503, 0).alerts
  assert.equal(problem.kind, 'issue')
  for (const code of [401,403,407]) {
    assert.deepEqual(read('auth', code, code), {online:true, total:1, unconfirmed:0, alerts:[]})
  }
  const [recovery] = read('healthy', 302, 1000, {loginRedirect:true}).alerts
  assert.equal(recovery.kind, 'recovered')
  assert.equal(recovery.id, problem.id)
  assert.deepEqual(read('auth', 403, 2000, {alerted:false}).alerts, [])
})

test('muting an active site suppresses subsequent recovery, without sharing state across sessions', () => {
  const one = createSites()
  assert.equal(one.snapshot(sample('failed'), undefined, start).alerts.length, 1)
  assert.deepEqual(createSites().snapshot(sample('healthy', 1000), undefined, start + 1000).alerts, [])
  assert.deepEqual(one.snapshot(sample('failed'), () => true, start).alerts, [])
  assert.deepEqual(one.snapshot(sample('healthy', 1000), undefined, start + 1000).alerts, [])
})

test('selected monitor items share the website view and recover only on fresh observations', () => {
  const {snapshot} = createSites()
  const data = publicSite('healthy')
  const metrics = {id:'feed',selected:['service'],snapshot:{
    observed_at:new Date(start).toISOString(),ttl_seconds:60,items:[
      {id:'service',label:'采集指标',state:'critical',detail:'private value'},
      {id:'excluded',label:'其他指标',state:'warning'}
    ]
  }}
  data.monitorSources = {sources:[metrics]}
  const active = snapshot(data, undefined, start)
  assert.equal(active.total, 2)
  assert.equal(active.alerts[0].name, '采集指标')
  assert.equal(active.alerts.length, 1)
  assert.doesNotMatch(JSON.stringify(active), /private value/)
  data.localNetworkOffline = true
  metrics.snapshot.items[0].state = 'ok'
  const offline = snapshot(data, undefined, start + 1000)
  assert.deepEqual(offline.alerts, [])
  assert.equal(offline.unconfirmed, 1)
  data.localNetworkOffline = false
  assert.deepEqual(snapshot(data, undefined, start + 1000).alerts, [])
  metrics.snapshot.observed_at = new Date(start + 2000).toISOString()
  const [recovery] = snapshot(data, undefined, start + 2000).alerts
  assert.equal(recovery.id, active.alerts[0].id)
  assert.equal(recovery.kind, 'recovered')
})

test('snoozing one island incident still allows the next outage and approval to open reminders', () => {
  const renderer = fs.readFileSync(require.resolve('../ui/app/island-studio/live-ui.js'),'utf8')
  const context = {window:{},setTimeout:()=>{},clearTimeout:()=>{}}
  const alerts = vm.runInNewContext(renderer+"\ncreateSiteV2({})",context)
  const now = Date.now()
  const first = {id:'a',name:'Page A',kind:'incident',at:now}
  const second = {id:'b',name:'Page B',kind:'incident',at:now}
  const source = {id:'site',availability:'online',canAct:true,tasks:[],notices:[]}
  const view = (notices,tasks=[])=>({locked:false,sources:[{...source,notices,tasks}]})

  assert.equal(alerts.ingest(view([]),true),false)
  assert.equal(alerts.ingest(view([first]),true),true)
  const snoozed = {...first,mutedUntil:now+900000}
  assert.equal(alerts.ingest(view([snoozed]),true),false)
  assert.equal(alerts.count(),0)
  assert.equal(alerts.ingest(view([snoozed,second]),true),true)
  assert.equal(alerts.count(),1)
  const approval = {id:'approval',kind:'approval',revision:1,expires_at:new Date(now+60_000).toISOString()}
  assert.equal(alerts.ingest(view([snoozed,second],[approval]),true),true)
  assert.equal(alerts.count(),2)
})

test('already pending website interactions wake the island once even at startup', () => {
  const renderer = fs.readFileSync(require.resolve('../ui/app/island-studio/live-ui.js'),'utf8')
  const alerts = vm.runInNewContext(renderer+"\ncreateSiteV2({})",{window:{},setTimeout:()=>{},clearTimeout:()=>{}})
  const captcha = {id:'refresh-cap',kind:'captcha',revision:9,needs_image:true,expires_at:new Date(Date.now()+60_000).toISOString()}
  const source = {id:'site',availability:'online',canAct:true,tasks:[captcha],notices:[]}
  const state = {locked:false,sources:[source]}
  assert.equal(alerts.ingest(state,true,false),true)
  assert.equal(alerts.taskWake,true)
  assert.equal(alerts.ingest(state,true),false)
  assert.equal(alerts.ingest({locked:true,sources:[]},true),false)
  assert.equal(alerts.ingest(state,true),false)
  const code = {...captcha,id:'cap',revision:10,needs_image:false}
  assert.equal(alerts.ingest({locked:false,sources:[{...source,tasks:[code]}]},true),true)
})


test('old incidents leave the island without losing later authentication or fresh faults', () => {
  const {snapshot} = createSites()
  const read = (status, ms) => snapshot(publicSite(status, ms, {event:{openedAt:start}}), undefined, start+ms).alerts
  assert.equal(read('timeout',0).length,1)
  assert.deepEqual(read('timeout',3600000),[])
  assert.deepEqual(read('timeout',3660000),[])
  assert.equal(read('auth',3720000)[0].kind,'login')
  assert.equal(read('healthy',3780000)[0].kind,'recovered')
  assert.equal(snapshot(publicSite('timeout',3840000), undefined, start+3840000).alerts[0].kind,'issue')
})

test('legacy site observations cannot wake again on reconnect or a fifteen minute tick', async () => {
  const renderer=fs.readFileSync(require.resolve('../ui/app/island-studio/live-ui.js'),'utf8')
  const context={window:{},setTimeout:()=>{},clearTimeout:()=>{}}
  vm.runInNewContext(renderer,context)
  const view=alerts=>({peers:[],transfers:[],sites:{alerts},siteNotices:true,siteV2:{locked:false,sources:[]}})
  const wakes=[]
  let push
  const ui=context.window.createLinkedUI({bridge:{sites:{},subscribe:cb=>{push=cb},read:async()=>({result:view([])})},
    change:kind=>{if(kind)wakes.push(kind)},t:{}})
  await ui.start()
  const a={id:'aa',since:1,kind:'issue'}
  push(view([a]))
  assert.equal(ui.count(),1)
  await ui.perform('live-ack','aa')
  assert.equal(ui.count(),0)
  push(view([]))
  push(view([a]))
  assert.deepEqual(wakes,['alerts'])
  assert.equal(ui.count(),0)
  push(view([{...a,since:2}]))
  assert.equal(ui.count(),1)
  push(view([{...a,since:2,kind:'login'}]))
  assert.deepEqual(wakes,['alerts','alerts','alerts'])
})

test('a legacy sign-in card also retires without manufacturing a recovery',()=>{
  const {snapshot}=createSites()
  const read=(ms,status='auth')=>snapshot(publicSite(status,ms,{event:{openedAt:start}}),undefined,start+ms).alerts
  assert.equal(read(0)[0].kind,'login')
  assert.deepEqual(read(3600000),[])
  assert.deepEqual(read(3660000,'healthy'),[])
})
