// Independent, stateless chat relay. Only anonymous usage counters go to D1.
// Do not enable observability or log request bodies, headers or upstream errors.
const CF_MODEL = '@cf/mistralai/mistral-small-3.1-24b-instruct'
const OFFICIAL_HOST = 'ai.tendercctegiec.top'
const MAX_BODY = 40 * 1024
const MAX_TOKENS = 512
const TIMEOUT = 60_000
const encoder = new TextEncoder()
const headers = {'cache-control': 'no-store, no-transform', 'x-content-type-options': 'nosniff'}
const json = (body, status = 200) => Response.json(body, {status, headers})
const unavailable = () => json({error: 'unavailable'}, 503)
const invalid = () => json({error: 'invalid_request'}, 400)

function setting(value, fallback) {
  if (value === undefined) return fallback
  if (!/^[1-9]\d{0,4}$/.test(String(value))) throw Error()
  return Number(value)
}

async function readBody(request, statusOnly) {
  if (!request.body && statusOnly) return {}
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '') ||
      request.headers.has('content-encoding') || Number(request.headers.get('content-length')) > MAX_BODY) throw Error()
  const reader = request.body.getReader()
  const decoder = new TextDecoder('utf-8', {fatal: true})
  let raw = '', size = 0
  for (;;) {
    const {done, value} = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > MAX_BODY) {
      await reader.cancel()
      throw Error()
    }
    raw += decoder.decode(value, {stream: true})
  }
  const body = JSON.parse(raw + decoder.decode())
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => key !== 'locale' && (key !== 'messages' || statusOnly))) throw Error()
  if (body.locale !== undefined && (typeof body.locale !== 'string' || !/^[a-zA-Z][\w-]{0,31}$/.test(body.locale))) throw Error()
  if (statusOnly) return body
  const turns = body.messages
  if (!Array.isArray(turns) || turns.length % 2 !== 1 || turns.length > 7) throw Error()
  let total = 0
  for (const [index, item] of turns.entries()) {
    const role = index % 2 ? 'assistant' : 'user'
    if (item?.role !== role || typeof item.content !== 'string' || !item.content.trim() ||
        Object.keys(item).length !== 2) throw Error()
    const count = Array.from(item.content).length
    if ((total += count) > 6000 || (role === 'user' && count > 2000)) throw Error()
  }
  return body
}

// Cloudflare supplies CF-Connecting-IP. Never trust an address in the JSON or
// X-Forwarded-For. Separate domains and rotate the address digest every UTC day.
async function counters(env, request, installation, statusOnly) {
  const mode = env.TRIAL_MODE ?? 'lifetime'
  if (!['daily', 'lifetime'].includes(mode) || typeof env.TRIAL_SALT !== 'string' || env.TRIAL_SALT.length < 32) throw Error()
  const day = Math.floor(Date.now() / 86400000)
  const bucket = mode === 'daily' ? day : 0
  const key = await crypto.subtle.importKey('raw', encoder.encode(env.TRIAL_SALT),
    {name: 'HMAC', hash: 'SHA-256'}, false, ['sign'])
  async function digest(domain) {
    const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(domain)))
    return Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('')
  }
  const address = request.headers.get('cf-connecting-ip')
  if (!statusOnly && (!address || !/^[a-fA-F0-9:.]{2,45}$/.test(address))) throw Error()
  const [device, network] = await Promise.all([
    digest('device/' + bucket + '/' + installation.toLowerCase()),
    statusOnly ? null : digest('network/' + day + '/' + address.toLowerCase())
  ])
  return {day, bucket, device, network, mode, limit: setting(env.TRIAL_LIMIT, 10), ipLimit: setting(env.IP_DAILY_LIMIT, 60)}
}

async function remaining(db, q) {
  const row = await db.prepare('SELECT used FROM trial_counters WHERE day=? AND digest=?')
    .bind(q.bucket, q.device).first()
  return Math.max(0, q.limit - (row?.used ?? 0))
}

// Both quotas must have room in the same SQLite statement. Materialize the
// decision before incrementing either counter. Concurrent workers never do
// a read-then-write in JavaScript. D1 batch also prunes stale daily counters.
const RESERVE = `
  WITH wanted(day,digest,cap) AS (VALUES (?,?,?),(?,?,?)),
       denied AS MATERIALIZED (
         SELECT 1 FROM wanted w JOIN trial_counters t
         ON t.day=w.day AND t.digest=w.digest WHERE t.used>=w.cap
       )
  INSERT INTO trial_counters(day,digest,used)
  SELECT day,digest,1 FROM wanted WHERE NOT EXISTS (SELECT 1 FROM denied)
  ON CONFLICT(day,digest) DO UPDATE SET used=used+1
  RETURNING digest,used`
const PRUNE = `
  DELETE FROM trial_counters WHERE (day,digest) IN (
    SELECT day,digest FROM trial_counters WHERE day > 0 AND day < ? LIMIT 16
  )`

async function reserve(db, q) {
  const [result] = await db.batch([
    db.prepare(RESERVE).bind(q.bucket, q.device, q.limit, q.day, q.network, q.ipLimit),
    db.prepare(PRUNE).bind(q.day)
  ])
  const usage = result.results.find(row => row.digest === q.device)
  if (usage) return {remaining: q.limit - usage.used}
  const left = await remaining(db, q)
  return {remaining: left, error: left === 0 ? 'quota_exhausted' : 'rate_limited'}
}

async function refund(db, q) {
  // A failed provider must not consume a user's free turn. Keep the network
  // attempt charged so repeated timeouts cannot cause unlimited calls.
  await db.prepare('UPDATE trial_counters SET used=used-1 WHERE day=? AND digest=? AND used>0')
    .bind(q.bucket, q.device).run()
}

function provider(env, request, locale = '') {
  // External providers are opt-in for private deployments only. Never retry
  // a user's prompt with a second provider or accept an endpoint/model in JSON.
  if (new URL(request.url).hostname.replace(/\.$/, '') === OFFICIAL_HOST) {
    if (!env.AI?.run) throw Error()
    return {model: CF_MODEL}
  }
  if (env.ENABLE_GLM === '1' && env.GLM_API_KEY && /^zh(?:[-_]|$)/i.test(locale)) {
    return {url: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', model: 'glm-4-flash', key: env.GLM_API_KEY}
  }
  if (env.ENABLE_GEMINI === '1' && env.GEMINI_API_KEY && /^en(?:[-_]|$)/i.test(locale) &&
      request.cf?.country && (env.GEMINI_COUNTRIES || '').split(',').includes(request.cf.country)) {
    return {url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
      model: 'gemini-3.1-flash-lite', key: env.GEMINI_API_KEY}
  }
  if (env.AI?.run) return {model: CF_MODEL}
  throw Error()
}

async function upstream(env, target, messages, signal) {
  const input = {messages: [{role: 'system', content: 'Give a concise, helpful answer in the language of the question.'},
    ...messages], stream: true, max_tokens: MAX_TOKENS}
  if (!target.url) {
    const stream = await env.AI.run(target.model, input)
    if (!signal.aborted) return stream
    await stream?.cancel?.()
    throw Error()
  }
  const response = await fetch(target.url, {
    method: 'POST', signal, redirect: 'error', cache: 'no-store',
    headers: {'content-type': 'application/json', 'authorization': 'Bearer ' + target.key},
    body: JSON.stringify({...input, model: target.model})
  })
  if (!response.ok || !response.headers.get('content-type')?.startsWith('text/event-stream')) {
    await response.body?.cancel()
    throw Error()
  }
  return response.body
}

// Normalize Workers AI native events and OpenAI-compatible chunks. Only send
// text deltas. Never forward metadata, internal reasoning, errors or raw events.
async function* deltas(stream, signal) {
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  const stop = () => { reader.cancel().catch(() => {}) }
  signal.addEventListener('abort', stop, {once: true})
  let buffer = '', finished = false
  try {
    while (!signal.aborted) {
      const {value, done} = await reader.read()
      if (signal.aborted) throw Error()
      buffer += done ? decoder.decode() + '\n' : decoder.decode(value, {stream: true})
      let newline
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).trimEnd()
        buffer = buffer.slice(newline + 1)
        if (!line.startsWith('data:')) continue
        const content = line.slice(5).trim()
        if (!content) continue
        if (content === '[DONE]') return
        const event = JSON.parse(content)
        if (event.error || event.success === false) throw Error()
        const choice = event.choices?.[0]
        if (choice?.finish_reason) finished = true
        const part = choice?.delta?.content ?? event.response
        if (typeof part === 'string' && part.length) yield part
      }
      if (buffer.length > 65536) throw Error()
      if (done && finished) return
      if (done) throw Error()
    }
    throw Error()
  } finally {
    signal.removeEventListener('abort', stop)
    stop()
  }
}

function event(data) {
  return encoder.encode('data: ' + (data === '[DONE]' ? data : JSON.stringify(data)) + '\n\n')
}

async function chat(env, target, messages, q, left, client) {
  const abort = new AbortController()
  const timer = setTimeout(() => abort.abort(), TIMEOUT)
  const close = () => {
    client?.removeEventListener('abort', close)
    clearTimeout(timer)
    abort.abort()
  }
  client?.addEventListener('abort', close, {once:true})
  let parts
  try {
    if (client?.aborted) throw Error()
    const timeout = new Promise((_, reject) => {
      abort.signal.addEventListener('abort', () => reject(Error()), {once: true})
    })
    const stream = await Promise.race([upstream(env, target, messages, abort.signal), timeout])
    parts = deltas(stream, abort.signal)
    let chunk
    // Do not start an HTTP 200 or consume a device turn for a role-only frame,
    // a provider error, or an empty completion.
    do {
      chunk = await parts.next()
      if (chunk.done || abort.signal.aborted) throw Error()
    } while (!chunk.value.trim())

    let cancelled = false
    const body = new ReadableStream({
      async pull(controller) {
        try {
          const current = chunk || await parts.next()
          if (cancelled) return
          chunk = null
          if (!current.done) {
            controller.enqueue(event({choices: [{delta: {content: current.value}}]}))
            return
          }
          controller.enqueue(event('[DONE]'))
        } catch {
          if (cancelled) return
          controller.enqueue(event({error: 'unavailable'}))
        }
        close()
        controller.close()
      },
      cancel() { cancelled = true; close(); return parts.return() }
    })
    return new Response(body, {headers: {...headers, 'content-type': 'text/event-stream; charset=utf-8',
      'x-trial-remaining': String(left), 'x-trial-limit': String(q.limit)}})
  } catch {
    close()
    await refund(env.DB, q)
    return unavailable()
  }
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url)
    const statusOnly = url.pathname === '/v1/status'
    const auth = /^Bearer ([a-f0-9]{64})$/i.exec(request.headers.get('authorization') || '')
    if (!auth || request.method !== 'POST' || url.protocol !== 'https:' || url.search ||
        (!statusOnly && url.pathname !== '/v1/chat')) return invalid()
    let body
    try { body = await readBody(request, statusOnly) } catch { return invalid() }
    try {
      if (env.TRIAL_ENABLED === '0') return unavailable()
      const target = provider(env, request, body.locale)
      const q = await counters(env, request, auth[1], statusOnly)
      const info = {limit: q.limit, mode: q.mode}
      if (statusOnly) return json({...info, remaining: await remaining(env.DB, q), available: true})
      const result = await reserve(env.DB, q)
      if (result.error) return json({...info, ...result}, 429)
      const start = chat(env, target, body.messages, q, result.remaining, request.signal)
      // Give D1 rollback a chance if the client disconnects before output.
      ctx?.waitUntil?.(start.then(() => {}, () => {}))
      return await start
    } catch {
      return unavailable()
    }
  }
}
