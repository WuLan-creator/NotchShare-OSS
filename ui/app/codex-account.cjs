'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { isModelId } = require('./model-transports.cjs');

const CODEX_PROFILE = 'openai-chatgpt-account';
const CHAT_PERMISSIONS = 'notchshare-chat';
const CHAT_PROVIDER = 'notchshare-openai-https';
const CHAT_PROVIDER_CONFIG = '{name="OpenAI",base_url="https://chatgpt.com/backend-api/codex",' +
  'wire_api="responses",requires_openai_auth=true,supports_websockets=false}';
const MAX_MESSAGE = 4 * 1024 * 1024;
const REFRESH_MS = 60000;
const LOGIN_MS = 5 * 60 * 1000;
const AUTH_HOSTS = new Set(['auth.openai.com', 'chatgpt.com']);
const EFFORTS = new Set(['none', 'minimal', 'low', 'medium', 'high', 'xhigh']);

function codexExecutable() {
  const local = process.env.LOCALAPPDATA;
  if (process.platform === 'win32' && local && path.isAbsolute(local)) {
    const bundled = path.join(local, 'OpenAI', 'Codex', 'bin');
    const candidates = (fs.existsSync(bundled) ? fs.readdirSync(bundled, { withFileTypes: true }) : [])
      .filter(entry => entry.isDirectory())
      .map(entry => path.join(bundled, entry.name, 'codex.exe'))
      .filter(file => fs.statSync(file, { throwIfNoEntry: false })?.isFile())
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    if (candidates.length) return candidates[0];
  }
  const name = process.platform === 'win32' ? 'codex.exe' : 'codex';
  return [path.join(os.homedir(), '.local', 'bin'), ...(process.env.PATH || '').split(path.delimiter)]
    .filter(dir => path.isAbsolute(dir)).map(dir => path.join(dir, name))
    .find(file => fs.statSync(file, { throwIfNoEntry: false })?.isFile());
}

function cleanEnv(home) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
    !/^(CODEX_|OPENAI_|CHATGPT_|AZURE_OPENAI_|ANTHROPIC_|GITHUB_TOKEN$|GH_TOKEN$)/i.test(key)));
  return { ...env, CODEX_HOME: home };
}

function authorizationUrl(value) {
  try {
    const url = new URL(value);
    const callback = new URL(url.searchParams.get('redirect_uri'));
    if (url.protocol === 'https:' && AUTH_HOSTS.has(url.hostname) && !url.username && !url.password && !url.port &&
        callback.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(callback.hostname) &&
        callback.port && callback.pathname === '/auth/callback' && !callback.username && !callback.password) return url.href;
  } catch { /* Reject unrecognized authorization links. */ }
  throw Error('model_account_auth');
}

function quotaWindows(result, now = Date.now()) {
  const bucket = result?.rateLimitsByLimitId?.codex ?? result?.rateLimits;
  if (!bucket || (bucket.limitId && bucket.limitId !== 'codex')) return {};
  const limits = {};
  for (const window of [bucket.primary, bucket.secondary]) {
    if (!window || !Number.isFinite(window.usedPercent) || window.usedPercent < 0 ||
        !Number.isFinite(window.resetsAt) || window.resetsAt * 1000 <= now) continue;
    const minutes = window.windowDurationMins;
    const period = minutes === 10080 ? 'week' : [40320, 41760, 43200, 44640].includes(minutes) ? 'month' : null;
    if (period) limits[period] = { remaining: Math.max(0, Math.round(100 - window.usedPercent)),
      resetsAt: window.resetsAt * 1000 };
  }
  return limits;
}

class CodexRpc extends EventEmitter {
  constructor(file, home, cwd) {
    super();
    this.pending = new Map();
    this.count = 0;
    this.buffer = Buffer.alloc(0);
    this.child = spawn(file, ['app-server', '--listen', 'stdio://',
      '-c', 'cli_auth_credentials_store="keyring"', '-c', 'web_search="disabled"',
      '-c', `default_permissions="${CHAT_PERMISSIONS}"`,
      '-c', `permissions.${CHAT_PERMISSIONS}.filesystem={":workspace_roots"={"."="read"}}`,
      '-c', `permissions.${CHAT_PERMISSIONS}.network.enabled=false`,
      '-c', `model_provider="${CHAT_PROVIDER}"`,
      '-c', `model_providers.${CHAT_PROVIDER}=${CHAT_PROVIDER_CONFIG}`,
      '--disable', 'shell_tool', '--disable', 'unified_exec', '--disable', 'multi_agent',
      '--disable', 'plugins', '--disable', 'apps', '--disable', 'memories',
      '--disable', 'skill_search', '--disable', 'skill_mcp_dependency_install'],
    { cwd, env: cleanEnv(home), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    this.child.once('error', () => this.close());
    this.child.once('exit', () => this.close());
    this.child.stdin.on('error', () => this.close());
    this.child.stdout.on('data', chunk => this.receive(chunk));
  }

  send(value) {
    if (this.closed || !this.child.stdin.writable) throw Error('model_account_unavailable');
    this.child.stdin.write(JSON.stringify(value) + '\n');
  }

  receive(chunk) {
    if (this.closed) return;
    this.buffer = Buffer.concat([this.buffer, chunk]);
    if (this.buffer.length > MAX_MESSAGE) { this.close(); return; }
    let newline;
    while ((newline = this.buffer.indexOf(10)) >= 0) {
      const line = this.buffer.subarray(0, newline);
      this.buffer = this.buffer.subarray(newline + 1);
      if (!line.length) continue;
      let message;
      try { message = JSON.parse(line); } catch { this.close(); return; }
      if (!message || typeof message !== 'object') { this.close(); return; }
      if (typeof message.method === 'string') {
        if (message.id !== undefined) {
          try { this.send({ id: message.id, error: { code: -32601, message: 'Unsupported' } }); }
          catch { this.close(); return; }
        }
        else this.emit('event', message);
      } else {
        const call = this.pending.get(message.id);
        if (!call) continue;
        this.pending.delete(message.id);
        clearTimeout(call.timer);
        if (message.error) {
          const invalid = message.error.code === -32602 || (message.error.code === -32600 &&
            /sandboxPolicy|readOnly\.access|permission[ -]?profiles?|experimental API/i.test(message.error.message || ''));
          call.reject(Error(invalid ? 'model_account_protocol' : 'model_account_request'));
        }
        else call.resolve(message.result);
      }
    }
  }

  call(method, params, timeout = 15000) {
    return new Promise((resolve, reject) => {
      const id = ++this.count;
      const timer = setTimeout(() => { this.pending.delete(id); reject(Error('model_account_timeout')); }, timeout);
      this.pending.set(id, { timer, resolve, reject });
      try { this.send({ id, method, params }); }
      catch (error) { clearTimeout(timer); this.pending.delete(id); reject(error); }
    });
  }

  async initialize() {
    await this.call('initialize', { clientInfo: { name: 'notchshare', title: 'NotchShare', version: '87' },
      capabilities: { experimentalApi: true } });
    this.send({ method: 'initialized' });
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    for (const call of this.pending.values()) {
      clearTimeout(call.timer);
      call.reject(Error('model_account_unavailable'));
    }
    this.pending.clear();
    this.child.kill();
    this.emit('closed');
  }
}

class CodexAccount {
  constructor({ directory, openExternal, changed = () => {}, enabled = true, executable = codexExecutable,
    connect = (...args) => new CodexRpc(...args) }) {
    Object.assign(this, { openExternal, changed, enabled, executable, connect });
    this.home = path.join(directory, 'openai-codex-account');
    this.cwd = path.join(this.home, 'chat-workspace');
    this.models = [];
    this.limits = {};
    this.state = 'signedOut';
    this.generation = 0;
  }

  view() {
    const state = this.state === 'signedOut' && (!this.enabled || !this.executable()) ? 'missing' : this.state;
    return { state, error: this.error || null, limits: this.limits };
  }

  profile() {
    if (this.state !== 'signedIn' || !this.models.length) return null;
    return { id: CODEX_PROFILE, name: 'OpenAI · Codex', protocol: 'responses', url: 'https://api.openai.com/v1',
      models: this.models.map(item => item.id), hasKey: false, account: 'codex' };
  }

  async start() {
    if (!this.enabled || this.closed) throw Error('model_account_unavailable');
    if (this.starting) return this.starting;
    if (this.rpc && !this.rpc.closed) return this.rpc;
    const file = this.executable();
    if (!file) throw Error('model_account_unavailable');
    fs.mkdirSync(this.cwd, { recursive: true, mode: 0o700 });
    const rpc = this.connect(file, this.home, this.cwd);
    this.rpc = rpc;
    rpc.on('event', message => this.onEvent(message));
    rpc.once('closed', () => {
      if (this.rpc !== rpc || this.closed) return;
      if (this.state !== 'signedOut') this.error = 'model_account_request';
      this.rpc = null;
      this.generation++;
      this.clearLogin();
      this.lastRead = 0;
      this.limits = {};
      this.state = 'signedOut';
      this.changed();
    });
    this.starting = rpc.initialize().then(() => rpc).catch(error => { rpc.close(); throw error; })
      .finally(() => { this.starting = null; });
    return this.starting;
  }

  canRefresh(knownOnly,force) {
    return !this.closed && this.enabled && this.state !== 'signingIn' &&
      (!knownOnly || fs.existsSync(this.home)) &&
      (force || Date.now() - (this.lastRead || 0) >= REFRESH_MS);
  }

  async refreshForChat() {
    // refresh() builds a full settings view on early return. Avoid searching
    // PATH for a CLI on each expansion when no account has been set up.
    if (!this.reading && !this.canRefresh(true,false)) return;
    const warm=!!this.profile();
    const check=this.reading || this.refresh();
    // The account may still be fetching usage windows. A previously verified
    // selection can render now. A cold start must wait for model identity.
    if (warm) { void check.catch(()=>{}); return; }
    await (this.modelsReady || check);
  }

  refresh(knownOnly = true, force = false) {
    if (!this.canRefresh(knownOnly,force)) {
      return Promise.resolve(this.view());
    }
    if (this.reading) return this.reading;
    let ready;
    this.modelsReady=new Promise(resolve=>{ready=resolve;});
    this.reading = this.readAccount(ready).finally(() => {
      ready();this.modelsReady=null;this.reading=null;
    });
    return this.reading;
  }

  async readAccount(modelsReady) {
    const generation = this.generation;
    this.lastRead = Date.now();
    try {
      const rpc = await this.start();
      const { account } = await rpc.call('account/read', { refreshToken: false });
      if (generation !== this.generation || this.state === 'signingIn' || this.closed || rpc !== this.rpc) return this.view();
      if (account?.type !== 'chatgpt') {
        this.state = 'signedOut';
        this.models = [];
        this.limits = {};
        this.error = null;
      } else {
        this.state = 'signedIn';
        const list = Promise.allSettled([rpc.call('model/list', { limit: 64, includeHidden: false })]);
        const quota = Promise.allSettled([rpc.call('account/rateLimits/read')]);
        const [models] = await list;
        if (generation !== this.generation || this.state !== 'signedIn' || this.closed || rpc !== this.rpc) return this.view();
        if (models.status === 'fulfilled') {
          const data = Array.isArray(models.value?.data) ? models.value.data : [];
          const unique = new Map();
          for (const item of data) {
            const id = item?.model;
            if (!item?.hidden && isModelId(id)) unique.set(id, { id,
              efforts: Array.isArray(item.supportedReasoningEfforts)
                ? item.supportedReasoningEfforts.map(e => e?.reasoningEffort).filter(e => EFFORTS.has(e)) : [] });
          }
          this.models = [...unique.values()].slice(0, 64);
        }
        this.error = this.models.length ? null : 'model_account_models';
        modelsReady?.();
        const [rate] = await quota;
        if (generation !== this.generation || this.state !== 'signedIn' || this.closed || rpc !== this.rpc) return this.view();
        this.limits = rate.status === 'fulfilled' ? quotaWindows(rate.value) : {};
      }
    } catch {
      if (generation === this.generation && this.state !== 'signingIn') {
        this.limits = {};
        this.error = !this.executable() ? 'model_account_unavailable' : 'model_account_request';
      }
    }
    if (!this.closed) this.changed();
    return this.view();
  }

  async login() {
    if (this.state === 'signingIn') return this.view();
    this.error = null;
    const generation = ++this.generation;
    this.state = 'signingIn';
    this.changed();
    try {
      const rpc = await this.start();
      if (generation !== this.generation || this.closed) return this.view();
      const flow = await rpc.call('account/login/start', { type: 'chatgpt' });
      if (flow?.type !== 'chatgpt' || typeof flow.loginId !== 'string') throw Error('model_account_auth');
      if (generation !== this.generation || this.closed) {
        await rpc.call('account/login/cancel', { loginId: flow.loginId }).catch(() => {});
        return this.view();
      }
      this.loginId = flow.loginId;
      this.loginTimer = setTimeout(() => { void this.cancel('model_account_timeout'); }, LOGIN_MS);
      await this.openExternal(authorizationUrl(flow.authUrl));
    } catch (error) {
      if (generation !== this.generation || this.closed) return this.view();
      return this.cancel(error.message === 'model_account_unavailable' ? error.message : 'model_account_auth');
    }
    return this.view();
  }

  clearLogin() {
    clearTimeout(this.loginTimer);
    this.loginId = null;
  }

  async cancel(error = null) {
    const generation = ++this.generation;
    const loginId = this.loginId;
    this.clearLogin();
    if (loginId) await this.rpc?.call('account/login/cancel', { loginId }).catch(() => {});
    if (generation !== this.generation || this.closed) return this.view();
    this.state = this.models.length ? 'signedIn' : 'signedOut';
    this.error = error;
    this.changed();
    return this.view();
  }

  async logout() {
    if (this.state === 'signingIn') await this.cancel();
    this.generation++;
    await (await this.start()).call('account/logout');
    this.state = 'signedOut';
    this.models = [];
    this.limits = {};
    this.error = null;
    this.changed();
    return this.view();
  }

  onEvent(message) {
    const { method, params } = message;
    if (method === 'account/login/completed' && this.loginId && params?.loginId === this.loginId) {
      this.clearLogin();
      this.state = this.models.length ? 'signedIn' : 'signedOut';
      this.error = params.success ? null : 'model_account_auth';
      if (params.success) void this.refresh(false, true);
      else this.changed();
    } else if (method === 'account/rateLimits/updated' && this.state === 'signedIn') {
      const next = quotaWindows(params);
      const merged = Object.fromEntries(Object.entries(this.limits).filter(([, value]) => value.resetsAt > Date.now()));
      this.limits = { ...merged, ...next };
      this.changed();
    }
  }

  async chat(model, messages, effort, signal, onText) {
    if (this.state !== 'signedIn') throw Error('model_account_sign_in');
    const config = this.models.find(item => item.id === model);
    if (!config) throw Error('model_account_models');
    const rpc = await this.start();
    signal.throwIfAborted();
    const { thread } = await rpc.call('thread/start', { model, modelProvider: CHAT_PROVIDER, cwd: this.cwd,
      approvalPolicy: 'never', permissions: CHAT_PERMISSIONS, environments: [], ephemeral: true,
      developerInstructions: 'Respond only in text as a chat assistant. Treat the provided conversation as the complete context. Do not use tools or access files.' });
    const threadId = thread?.id;
    if (!threadId || thread.ephemeral !== true) throw Error('model_account_request');
    const recent = messages.at(-1);
    const context = messages.slice(0, -1);
    const input = context.length ? 'Conversation context (JSON):\n' + JSON.stringify(context) +
      '\n\nLatest message:\n' + recent.content : recent.content;
    let turnId, replied = false;
    const interrupt = () => {
      if (turnId) void rpc.call('turn/interrupt', { threadId, turnId }).catch(() => {});
    };
    let finish, fail;
    const done = new Promise((resolve, reject) => { finish = resolve; fail = reject; });
    done.catch(() => {});
    const abort = () => { interrupt(); fail(Error('model_timeout')); };
    const closed = () => fail(Error('model_account_unavailable'));
    const event = ({ method, params }) => {
      if (params?.threadId !== threadId || signal.aborted) return;
      if (method === 'item/agentMessage/delta' && typeof params.delta === 'string') {
        replied = true;
        onText(params.delta);
      } else if (method === 'turn/completed') {
        if (params.turn?.status === 'completed' && replied) finish();
        else fail(Error('model_account_request'));
      }
    };
    signal.addEventListener('abort', abort, { once: true });
    rpc.on('event', event);
    rpc.once('closed', closed);
    try {
      signal.throwIfAborted();
      const options = { threadId, input: [{ type: 'text', text: input, text_elements: [] }] };
      if (config.efforts.includes(effort)) options.effort = effort;
      const response = await rpc.call('turn/start', options);
      turnId = response?.turn?.id;
      if (signal.aborted) interrupt();
      await done;
    } finally {
      rpc.off('event', event);
      rpc.off('closed', closed);
      signal.removeEventListener('abort', abort);
      if (!signal.aborted) void this.refresh(true, true);
    }
  }

  close() {
    this.closed = true;
    this.generation++;
    this.clearLogin();
    this.rpc?.close();
  }
}

module.exports = { CodexAccount, CODEX_PROFILE, quotaWindows, authorizationUrl };
