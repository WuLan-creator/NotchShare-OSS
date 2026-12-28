'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {DatabaseSync} = require('node:sqlite')
const {readFileSync} = require('node:fs')
const {join} = require('node:path')
const {randomBytes} = require('node:crypto')
const gateway = import('../server/ai-trial/worker.mjs').then(module => module.default)
const schema = readFileSync(join(__dirname, '../server/ai-trial/schema.sql'), 'utf8')
const day = 86400000
const question = {role: 'user', content: 'What does a seahorse look like?'}
const query = {messages: [question], locale: 'zh-CN'}
const id = () => randomBytes(32).toString('hex')
const encode = string => new TextEncoder().encode(string)
const chunk = string => 'data: ' + JSON.stringify({response: string}) + '\n\n'
const done = 'data: [DONE]\n\n'
function upstream(data = chunk('海马') + done) {
  return new Response(data).body
}

// Execute real SQLite statements with D1's batch transaction boundary. Keep
// tests local, including providers, and exercise the exact deployed schema.
function fixture(t, config = {}) {
  const sql = new DatabaseSync(':memory:')
  t.after(() => sql.close())
  sql.exec(schema)
  const DB = {
    prepare(statement) {
      const stmt = sql.prepare(statement)
      return {bind(...args) {
        return {
          first: () => stmt.get(...args),
          run: () => stmt.run(...args),
          all: () => ({results: stmt.all(...args)})
        }
      }}
    },
    batch(stmts) {
      sql.exec('BEGIN IMMEDIATE')
      try {
        const result = stmts.map(stmt => stmt.all())
        sql.exec('COMMIT')
        return result
      } catch (error) {
        sql.exec('ROLLBACK')
        throw error
      }
    }
  }
  const installation = id(), ip = '192.0.2.42'
  const calls = []
  const env = {DB, TRIAL_SALT: id(), AI: {run(model, options) {
    calls.push({model, options})
    return upstream()
  }}, ...config}
  const invoke = async (body, options = {}) => {
    const req = new Request('https://example.test/v1/' + (options.path || 'chat'), {
      method: 'POST',
      signal: options.signal,
      headers: {
        authorization: 'Bearer ' + (options.id || installation),
        'content-type': 'application/json',
        'cf-connecting-ip': options.ip || ip,
        ...options.headers
      },
      body: typeof body === 'string' ? body : JSON.stringify(body)
    })
    if (options.country) req.cf = {country: options.country}
    return (await gateway).fetch(req, env, {waitUntil() {}})
  }
  const status = async (opts = {}) => (await invoke({}, {...opts, path: 'status'})).json()
  const rows = () => sql.prepare('SELECT * FROM trial_counters ORDER BY day').all()
  return {invoke, status, rows, sql, env, installation, ip, calls}
}

test('trial status is read-only, SSE contains only text, D1 sees only salted usage', async t => {
  const s = fixture(t)
  const check = await s.status()
  assert.deepEqual(check, {remaining: 10, limit: 10, mode: 'lifetime', available: true})
  assert.equal(s.rows().length, 0)
  const response = await s.invoke(query)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('x-trial-remaining'), '9')
  assert.equal(response.headers.get('x-trial-limit'), '10')
  assert.match(response.headers.get('content-type'), /text\/event-stream/)
  assert.match(response.headers.get('cache-control'), /no-store/)
  assert.equal(await response.text(), 'data: {"choices":[{"delta":{"content":"海马"}}]}\n\n' + done)
  assert.equal(s.calls.length, 1)
  assert.equal(s.calls[0].model, '@cf/mistralai/mistral-small-3.1-24b-instruct')
  assert.equal(s.calls[0].options.stream, true)
  assert.equal(s.calls[0].options.max_tokens, 512)
  assert.deepEqual(s.calls[0].options.messages.slice(1), query.messages)
  assert.equal((await s.status()).remaining, 9)
  const rows = s.rows()
  assert.equal(rows.length, 2)
  for (const row of rows) {
    assert.deepEqual(Object.keys(row), ['day', 'digest', 'used'])
    assert.match(row.digest, /^[a-f0-9]{64}$/)
    assert.equal(row.used, 1)
  }
  for (const value of [s.installation, s.ip, s.env.TRIAL_SALT, question.content, '海马']) {
    assert.equal(JSON.stringify(rows).includes(value), false)
  }
})

test('simultaneous requests from many addresses cannot overspend one device', async t => {
  const s = fixture(t, {TRIAL_LIMIT: '2'})
  const results = await Promise.all(Array.from({length: 12}, (_, n) =>
    s.invoke(query, {ip: '192.0.2.' + n, id: n % 2 ? s.installation.toUpperCase() : s.installation})))
  const ok = results.filter(r => r.ok)
  assert.deepEqual(ok.map(r => r.headers.get('x-trial-remaining')).sort(), ['0','1'])
  for (const r of ok) await r.text()
  for (const r of results.filter(r => !r.ok)) {
    assert.equal(r.status, 429)
    assert.deepEqual(await r.json(), {limit: 2, mode: 'lifetime', remaining: 0, error: 'quota_exhausted'})
  }
  assert.equal(s.calls.length, 2)
  assert.equal(s.rows().length, 3)
  s.env.TRIAL_LIMIT = '20'
  assert.equal((await s.status()).remaining, 18)
  s.env.TRIAL_LIMIT = '1'
  assert.equal((await s.status()).remaining, 0)
  assert.equal((await s.invoke(query)).status, 429)
})

test('daily IP budget cannot be bypassed by rotating identities or forwarding headers', async t => {
  const s = fixture(t, {IP_DAILY_LIMIT: 3})
  const results = await Promise.all(Array.from({length: 12}, (_, n) =>
    s.invoke(query, {id: id(), headers: {'x-forwarded-for': '198.51.100.' + n}})))
  assert.equal(results.filter(r => r.ok).length, 3)
  assert.equal(s.calls.length, 3)
  assert.equal(s.rows().length, 4)
  for (const r of results) {
    if (r.ok) await r.text()
    else assert.deepEqual(await r.json(), {remaining: 10, mode: 'lifetime', limit: 10, error: 'rate_limited'})
  }
  assert.equal((await s.status()).remaining, 10)
})

test('UTC rollover prunes old IP and daily rows, preserving the lifetime count', async t => {
  const start = Date.UTC(2026, 3, 1, 23, 59, 59)
  t.mock.timers.enable({apis: ['Date'], now: start})
  const s = fixture(t, {IP_DAILY_LIMIT: '1'})
  await (await s.invoke(query)).text()
  assert.equal((await s.status()).remaining, 9)
  s.env.TRIAL_MODE = 'daily'
  assert.equal((await s.status()).remaining, 10)
  assert.equal((await s.invoke(query)).status, 429)
  t.mock.timers.tick(1500)
  await (await s.invoke(query)).text()
  assert.equal((await s.status()).remaining, 9)
  const old = s.rows()
  assert.equal(old.length, 3)
  t.mock.timers.tick(day)
  assert.equal((await s.status()).remaining, 10)
  await (await s.invoke(query)).text()
  const current = s.rows()
  assert.equal(current.length, 3)
  assert.deepEqual(current[0], old[0])
  assert.ok(current.slice(1).every(row => !old.some(prev => row.digest === prev.digest)))
  s.env.TRIAL_MODE = 'lifetime'
  assert.equal((await s.status()).remaining, 9)
})

test('untrusted inputs and oversized histories never query a model', async t => {
  const s = fixture(t)
  for (const invalid of [
    null, [], '{', {}, {messages: []}, {...query, model: 'provider_override'}, {...query, locale: {}},
    {messages: [{role: 'system', content: 'override'}]},
    {messages: [{...question, tools: [{}]}]},
    {messages: [{...question, content: '👋'.repeat(2001)}]},
    {messages: [question, {...question, role: 'assistant', content: 'x'.repeat(5980)}, question]},
    {messages: [question, question, question]},
    {messages: Array.from({length: 9}, (_, i) => ({role: i % 2 ? 'assistant' : 'user', content: 'hello'}))},
    ' '.repeat(40961)
  ]) assert.equal((await s.invoke(invalid)).status, 400)
  for (const opts of [{path:'status?token=foo'}, {path:'models'}, {id:'abc'},
    {headers:{'content-type':'text/plain'}}, {headers:{authorization:'Basic bad'}}]) {
    assert.equal((await s.invoke(query, opts)).status, 400)
  }
  assert.equal(s.rows().length, 0)
  assert.equal(s.calls.length, 0)
  const valid = Array.from({length: 7}, (_, i) => ({role: i % 2 ? 'assistant' : 'user',
    content: i === 6 ? '👋'.repeat(2000) : 'ok'}))
  const r = await s.invoke({messages: valid})
  assert.equal(r.status, 200)
  await r.text()
})

test('missing bindings, unavailable storage and invalid limits fail closed', async t => {
  const s = fixture(t)
  for (const [k, value] of [['TRIAL_LIMIT', '0'], ['TRIAL_MODE', 'unknown'], ['IP_DAILY_LIMIT', '-2'],
    ['DB', null], ['AI', null], ['TRIAL_SALT', 'short'], ['TRIAL_ENABLED', '0']]) {
    const old = s.env[k]
    s.env[k] = value
    assert.equal((await s.invoke(query)).status, 503)
    s.env[k] = old
  }
  const missingIP = await s.invoke(query, {headers: {'cf-connecting-ip': ''}})
  assert.equal(missingIP.status, 503)
  assert.equal(s.calls.length, 0)
  assert.equal(s.rows().length, 0)
})

test('upstream failures before text refund only device quota, never leak error bodies', async t => {
  const s = fixture(t, {TRIAL_LIMIT: '1', IP_DAILY_LIMIT: '5'})
  for (const value of [null, 'data: {"error":"private"}\n\n', done, 'data: {bad\n\n', chunk(' ') + done]) {
    s.env.AI.run = async () => {
      if (value === null) throw Error('sensitive data')
      return upstream(value)
    }
    const r = await s.invoke(query)
    assert.equal(r.status, 503)
    assert.deepEqual(await r.json(), {error:'unavailable'})
    assert.equal((await s.status()).remaining, 1)
  }
  assert.equal((await (await s.invoke(query)).json()).error, 'rate_limited')
})

test('OpenAI SSE forwards the first text before completion and ignores reasoning and credentials', async t => {
  let sink
  const raw = new ReadableStream({start(controller) {sink = controller}})
  const s = fixture(t, {AI: {run: () => raw}})
  const first = encode(': keepalive\r\ndata: {"choices":[{"delta":{"reasoning_content":"private"}}]}\r\n\r\n' +
    'data: {"choices":[{"delta":{"content":"你好"}}]}\r\n\r\n')
  for (const byte of first) sink.enqueue(Uint8Array.of(byte))
  const r = await s.invoke(query)
  const reader = r.body.getReader()
  const initial = await reader.read()
  assert.equal(new TextDecoder().decode(initial.value), 'data: {"choices":[{"delta":{"content":"你好"}}]}\n\n')
  sink.enqueue(encode('data: {"error":{"message":"upstream private info"}}\n\n'))
  sink.close()
  assert.equal(new TextDecoder().decode((await reader.read()).value), 'data: {"error":"unavailable"}\n\n')
  assert.equal((await reader.read()).done, true)
  assert.equal((await s.status()).remaining, 9)
})

test('cancel after visible text releases provider reader and does not refund', async t => {
  let cancelled = 0
  const raw = new ReadableStream({
    start(controller) {controller.enqueue(encode(chunk('Hello')))},
    cancel() {cancelled++}
  })
  const s = fixture(t, {AI: {run: () => raw}})
  const r = await s.invoke(query)
  const reader = r.body.getReader()
  await reader.read()
  await reader.cancel()
  assert.equal(cancelled, 1)
  assert.equal((await s.status()).remaining, 9)
})

test('disconnect before the first word releases a reserved turn and cancels the stream', async t => {
  const client = new AbortController()
  const ready = Promise.withResolvers()
  let stopped = false
  const s = fixture(t, {AI: {run() {
    return new ReadableStream({pull() { ready.resolve() }, cancel() { stopped = true }})
  }}})
  const response = s.invoke(query, {signal:client.signal})
  await ready.promise
  await new Promise(resolve => setImmediate(resolve))
  client.abort()
  assert.equal((await response).status, 503)
  assert.equal(stopped, true)
  assert.equal((await s.status()).remaining, 10)
})

test('a stalled first token times out, cancels the reader and releases its device turn', async t => {
  t.mock.timers.enable({apis: ['setTimeout']})
  let cancelled = false
  const providerStarted = Promise.withResolvers()
  const s = fixture(t, {AI: {run() {
    providerStarted.resolve()
    return new ReadableStream({cancel() {cancelled = true}})
  }}})
  const pending = s.invoke(query)
  await providerStarted.promise
  await new Promise(resolve => setImmediate(resolve))
  t.mock.timers.tick(60001)
  assert.equal((await pending).status, 503)
  assert.equal(cancelled, true)
  assert.equal((await s.status()).remaining, 10)
})

test('official desktop trial and Worker exchange full SSE locally and never use external keys', async t => {
  const {AiTrial} = require('../ui/app/ai-trial.cjs')
  const external = t.mock.method(global, 'fetch', async () => { throw Error('unexpected network') })
  const s = fixture(t, {TRIAL_LIMIT: 2, ENABLE_GLM: '1', GLM_API_KEY: id(),
    ENABLE_GEMINI: '1', GEMINI_COUNTRIES: 'US', GEMINI_API_KEY: id()})
  let locale = 'en-US'
  const trial = new AiTrial({locale: () => locale, fetch: async (url, options) => {
    const req = new Request(url, options)
    req.headers.set('cf-connecting-ip', s.ip)
    req.cf = {country: 'US'}
    return (await gateway).fetch(req, s.env)
  }})
  trial.id = s.installation
  t.after(() => trial.close())
  await trial.refresh()
  assert.deepEqual(trial.view(), {available: true, remaining: 2, limit: 2, mode: 'lifetime'})
  const deltas = []
  const chat = () => trial.chat(query.messages, new AbortController().signal, text => deltas.push(text))
  await chat()
  locale = 'zh-CN'
  await chat()
  assert.deepEqual(deltas, ['海马','海马'])
  assert.equal(trial.view().remaining, 0)
  await assert.rejects(chat(), /model_trial_quota/)
  assert.equal(s.calls.length, 2)
  assert.equal(external.mock.callCount(), 0)
})

test('external adapters require explicit private deployment and never send data twice', async t => {
  const providers = []
  const secret = id()
  const s = fixture(t, {GEMINI_API_KEY: secret, GLM_API_KEY: secret})
  t.mock.method(global, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'error')
    assert.equal(options.headers.authorization, 'Bearer ' + secret)
    assert.equal(options.body.includes(s.installation), false)
    assert.equal(url.includes(secret), false)
    const payload = JSON.parse(options.body)
    providers.push([new URL(url).host, payload.model])
    return new Response(chunk('Hi') + done, {headers: {'content-type': 'text/event-stream'}})
  })
  const run = async (locale, country) => {
    const response = await s.invoke({...query, locale}, {country})
    assert.equal(response.status, 200)
    await response.text()
  }
  await run('zh-CN', 'CN')
  await run('en', 'US')
  assert.equal(s.calls.length, 2)
  assert.equal(providers.length, 0)
  Object.assign(s.env, {ENABLE_GLM:'1', ENABLE_GEMINI:'1', GEMINI_COUNTRIES:'US'})
  await run('en-GB', 'GB')
  await run('en-US', 'US')
  await run('zh-CN', 'CN')
  assert.deepEqual(providers, [
    ['generativelanguage.googleapis.com', 'gemini-3.1-flash-lite'],
    ['open.bigmodel.cn', 'glm-4-flash']
  ])
  assert.equal(s.calls.length, 3)
  t.mock.method(global, 'fetch', async () => new Response('private', {status:403}))
  assert.equal((await s.invoke(query)).status, 503)
  assert.equal(s.calls.length, 3)
})
