'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomBytes } = require('node:crypto');

// A local installation ID, not a hardware identifier, account or provider credential.
// It stays in main. Only quota metadata and plain-text deltas may leave this module.
const TRIAL = 'notch-free';
const LOCAL = 'notch-local';
const ORIGIN = 'https://ai.tendercctegiec.top';
const MAX_QUESTION = 2000;
const MAX_CONTEXT = 6000;
const validCount = n => Number.isSafeInteger(n) && n >= 0;

function installationId(directory) {
  const file = path.join(directory, 'ai-trial-id');
  try {
    fs.writeFileSync(file, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw Error('model_trial_storage');
  }
  try {
    const info = fs.lstatSync(file);
    if (!info.isFile() || info.size !== 64 || info.nlink !== 1) throw Error();
    if (process.platform !== 'win32' && (info.mode & 0o077)) fs.chmodSync(file, 0o600);
    const value = fs.readFileSync(file, 'utf8');
    if (/^[a-f0-9]{64}$/.test(value)) return value;
  } catch { /* Do not replace a missing or unreadable identity with a new one. */ }
  throw Error('model_trial_storage');
}

// Never send system prompts, file attachments or tool results to the public trial.
// Include at most three complete prior turns, without cutting a message in half.
function trialMessages(messages) {
  const last = messages.at(-1);
  if (last?.role !== 'user' || !last.content?.trim()) throw Error('model_context');
  const eligible = m => m.content.trim() && !/<attachment[\s>]/i.test(m.content);
  let used = Array.from(last.content).length;
  if (!eligible(last) || used > MAX_QUESTION) throw Error('model_trial_length');
  const picked = [{role:'user', content:last.content}];
  for (let i = messages.length - 3; i >= 0 && picked.length < 7; i -= 2) {
    const question = messages[i], reply = messages[i+1];
    if (question.role !== 'user' || reply.role !== 'assistant' || !eligible(question) || !eligible(reply)) break;
    const count = Array.from(question.content).length;
    used += count + Array.from(reply.content).length;
    if (count > MAX_QUESTION || used > MAX_CONTEXT) break;
    picked.unshift({role:'user',content:question.content}, {role:'assistant',content:reply.content});
  }
  return picked;
}

const trialError = code => Error(({
  quota_exhausted: 'model_trial_quota',
  rate_limited: 'model_trial_rate',
  invalid_request: 'model_trial_length',
})[code] || 'model_trial_unavailable');

async function metadata(response) {
  const reader = response.body?.getReader();
  if (!reader) throw Error('model_trial_unavailable');
  const decoder = new TextDecoder();
  let json = '', size = 0;
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) return JSON.parse(json + decoder.decode());
      size += value.byteLength;
      if (size > 8192) throw Error('model_trial_unavailable');
      json += decoder.decode(value, {stream:true});
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

async function readEventStream(response, emit, signal) {
  if (!response.body || !/^text\/event-stream(?:;|$)/i.test(response.headers.get('content-type') || '')) {
    await response.body?.cancel().catch(() => {});
    throw Error('model_trial_unavailable');
  }
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let buffer = '', total = 0, length = 0;
  const accept = line => {
    if (!line.startsWith('data:')) return false;
    const data = line.slice(5).trim();
    if (!data) return false;
    if (data === '[DONE]') {
      if (!length) throw Error('model_trial_unavailable');
      return true;
    }
    const event = JSON.parse(data);
    if (event.error) throw trialError(event.error);
    const text = event.choices?.[0]?.delta?.content;
    if (typeof text === 'string' && text) {
      length += text.length;
      if (length > 65536) throw Error('model_context');
      emit(text);
    }
    return false;
  };
  try {
    while (true) {
      const {done, value} = await reader.read();
      signal.throwIfAborted();
      if (done) {
        if (accept(buffer + decoder.decode())) return;
        throw Error('model_trial_unavailable');
      }
      total += value.byteLength;
      if (total > 1024 * 1024) throw Error('model_context');
      buffer += decoder.decode(value, {stream:true});
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) if (accept(line)) return;
    }
  } finally {
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}

class AiTrial {
  constructor({directory, locale, fetch = globalThis.fetch, now = Date.now}) {
    Object.assign(this, {directory, locale, fetch, now});
    this.quota = {available:fetch ? null : false, remaining:null, limit:null, mode:'lifetime'};
    this.changed = () => {};
    this.revision = 0;
    this.refreshAt = 0;
    this.manualAt = 0;
  }

  view() { return {...this.quota}; }

  update(source) {
    const next = {...this.quota};
    if (typeof source.available === 'boolean') next.available = source.available;
    if (source.mode === 'daily' || source.mode === 'lifetime') next.mode = source.mode;
    if (validCount(source.limit)) next.limit = source.limit;
    if (validCount(source.remaining) && (next.limit === null || source.remaining <= next.limit)) next.remaining = source.remaining;
    this.refreshAt = this.now() + (next.available ? 60000 : 15000);
    if (JSON.stringify(next) !== JSON.stringify(this.quota)) {
      this.quota = next;
      this.changed();
    }
  }

  request(route, body, signal) {
    if (!this.fetch) throw Error('model_trial_unavailable');
    this.id ??= installationId(this.directory);
    return this.fetch(ORIGIN + '/v1/' + route, {
      method:'POST', redirect:'error', credentials:'omit', cache:'no-store', signal,
      headers:{'Content-Type':'application/json', Authorization:'Bearer ' + this.id,
        Accept:route === 'chat' ? 'text/event-stream' : 'application/json'},
      body:JSON.stringify(body)
    });
  }

  // Lazy and coalesced across island and desktop. No background quota polling.
  async refresh(manual = false) {
    if (this.closed || this.busy || !this.fetch) return;
    if (this.reading) return this.reading;
    if (this.now() < (manual ? this.manualAt : this.refreshAt)) return;
    if (manual) this.manualAt = this.now() + 3000;
    const revision = this.revision;
    this.reader = new AbortController();
    const signal = AbortSignal.any([this.reader.signal, AbortSignal.timeout(8000)]);
    this.reading = Promise.resolve().then(async () => {
      const response = await this.request('status', {}, signal);
      const data = await metadata(response);
      if (!response.ok || typeof data.available !== 'boolean' || !['daily','lifetime'].includes(data.mode)) throw Error();
      if (!validCount(data.limit) || !validCount(data.remaining) || data.remaining > data.limit) throw Error();
      if (!this.closed && revision === this.revision) this.update(data);
    }).catch(() => {
      if (!this.closed && revision === this.revision) this.update({available:false});
    }).finally(() => { this.reading = null; this.reader = null; });
    return this.reading;
  }

  async chat(messages, signal, emit) {
    if (this.closed || signal.aborted) throw Error('model_timeout');
    const context = trialMessages(messages);
    if (this.busy) throw Error('model_busy');
    this.busy = true;
    ++this.revision;
    try {
      const response = await this.request('chat', {messages:context, locale:this.locale()}, signal);
      if (!response.ok) {
        const data = await metadata(response).catch(() => ({}));
        if (data.error === 'quota_exhausted') this.update({...data, available:true, remaining:0});
        if (data.error === 'rate_limited') this.update({limit:data.limit, remaining:data.remaining, available:true});
        throw trialError(data.error);
      }
      const count = name => {
        const value = response.headers.get('X-Trial-' + name);
        return /^\d{1,9}$/.test(value || '') ? Number(value) : null;
      };
      this.update({available:true, remaining:count('Remaining'), limit:count('Limit')});
      await readEventStream(response, emit, signal);
    } catch (error) {
      if (signal.aborted) throw Error('model_timeout');
      if (['model_trial_rate', 'model_trial_quota', 'model_trial_length', 'model_trial_storage', 'model_context'].includes(error.message)) throw error;
      this.update({available:false});
      throw Error('model_trial_unavailable');
    } finally {
      this.busy = false;
    }
  }

  close() {
    this.closed = true;
    this.reader?.abort();
  }
}

module.exports = {AiTrial, TRIAL, LOCAL, trialMessages};
