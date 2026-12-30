'use strict';

// Main process only. No provider, client or message can select an arbitrary URL.
const http = require('node:http');
const {randomBytes, createHash} = require('node:crypto');
const mail = require('./mail-provider.cjs');
const providers = {
  google: {
    authorize: 'https://accounts.google.com/o/oauth2/v2/auth',
    token: 'https://oauth2.googleapis.com/token',
    api: 'https://gmail.googleapis.com/gmail/v1/users/me',
    scopes: ['https://www.googleapis.com/auth/gmail.modify', 'https://www.googleapis.com/auth/contacts.readonly'],
    client: /^[a-zA-Z0-9_-]{1,180}\.apps\.googleusercontent\.com$/,
  },
  microsoft: {
    authorize: 'https://login.microsoftonline.com/common/oauth2/v2.0/authorize',
    token: 'https://login.microsoftonline.com/common/oauth2/v2.0/token',
    api: 'https://graph.microsoft.com/v1.0/me',
    scopes: ['User.Read', 'Mail.ReadWrite', 'Mail.Send', 'offline_access', 'Contacts.Read'],
    client: /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i,
  },
};
const fail = code => { throw Error(code); };
const codes = new Set(['mail_invalid', 'mail_oauth_config', 'mail_auth', 'mail_offline',
  'mail_missing', 'mail_send', 'mail_large', 'mail_cancelled', 'mail_file_large', 'mail_file_invalid',
  'mail_file_save', 'mail_locked']);
const guarded = (fn, fallback) => async (...args) => {
  try { return await fn(...args); }
  catch (error) { fail(codes.has(error?.message) ? error.message : fallback); }
};
const opaque = s => typeof s === 'string' && /^[\x21-\x7e]{1,16384}$/.test(s);
const cancelled = signal => { if (signal?.aborted) fail('mail_cancelled'); };
const nonce = () => randomBytes(32).toString('base64url');

function configuration(provider, config) {
  if (provider !== 'google' && provider !== 'microsoft') fail('mail_invalid');
  const details = providers[provider];
  if (typeof config?.clientId !== 'string' || !details.client.test(config.clientId) ||
      (config.clientSecret && (provider !== 'google' || !opaque(config.clientSecret)))) fail('mail_oauth_config');
  return details;
}

// The browser only sees the challenge. Accept a single code for this attempt,
// on this exact loopback host, port and path. Stray requests never consume it.
function browserCode(details, clientId, {openExternal, createServer, callbackTimeout, signal}) {
  const verifier = nonce(), state = nonce();
  const challenge = createHash('sha256').update(verifier).digest('base64url');
  return new Promise((resolve, reject) => {
    let server, timer, host, redirect, claimed = false, done = false;
    function finish(error, code) {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      server?.close();
      server?.closeAllConnections?.();
      if (error) reject(Error(error));
      else resolve({code, redirect_uri: redirect, code_verifier: verifier});
    }
    function abort() { finish('mail_cancelled'); }
    function receive(req, res) {
      const headers = {
        'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer', 'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
        'X-Content-Type-Options': 'nosniff', Connection: 'close',
      };
      const invalid = () => res.writeHead(400, headers).end('Invalid sign-in response.');
      if (claimed || done || !host || req.method !== 'GET' || req.headers.host !== host ||
          req.socket.remoteAddress !== '127.0.0.1' || !req.url.startsWith('/?') ||
          req.url.length > 16384 || req.url.includes('#')) return invalid();
      const query = new URLSearchParams(req.url.slice(2));
      if (query.getAll('state').length !== 1 || query.get('state') !== state) return invalid();
      const code = query.get('code');
      const denied = query.has('error');
      if (denied ? query.has('code') : query.getAll('code').length !== 1 || !opaque(code)) return invalid();
      claimed = true;
      const error = denied ? (query.get('error') === 'access_denied' ? 'mail_cancelled' : 'mail_auth') : null;
      // Flush the generic response before closing even idle or half-open sockets.
      res.writeHead(200, headers).end('Return to NotchShare to check sign-in. 请返回 NotchShare 查看登录结果。',
        () => finish(error, code));
    }
    try {
      server = createServer(receive);
      server.maxConnections = 8;
      server.headersTimeout = server.requestTimeout = 10000;
      server.once('error', () => finish('mail_offline'));
      signal?.addEventListener('abort', abort, {once: true});
      timer = setTimeout(abort, callbackTimeout);
      server.listen({host: '127.0.0.1', port: 0, exclusive: true}, () => {
        if (done) return server.close();
        host = '127.0.0.1:' + server.address().port;
        redirect = 'http://' + host + '/';
        const url = new URL(details.authorize);
        url.search = new URLSearchParams({
          client_id: clientId, redirect_uri: redirect, response_type: 'code', state,
          scope: details.scopes.join(' '), code_challenge: challenge, code_challenge_method: 'S256',
          ...(details === providers.google ? {access_type: 'offline', prompt: 'consent select_account'} :
            {response_mode: 'query', prompt: 'select_account'}),
        });
        Promise.resolve().then(() => !done && openExternal(url.href)).catch(() => finish('mail_offline'));
      });
    } catch { finish('mail_offline'); }
  });
}

async function cappedJSON(response, bytes, fallback) {
  if (Number(response.headers.get('content-length')) > bytes) {
    await response.body?.cancel();
    fail('mail_large');
  }
  if (!response.body) fail(fallback);
  const chunks = [];
  let length = 0;
  for await (const chunk of response.body) {
    length += chunk.length;
    if (length > bytes) fail('mail_large');
    chunks.push(chunk);
  }
  try {
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (data && typeof data === 'object' && !Array.isArray(data)) return data;
  } catch { /* Do not expose malformed or sensitive provider data. */ }
  fail(fallback);
}

function createOAuth({openExternal, fetch: request = globalThis.fetch, createServer = http.createServer,
  callbackTimeout = 300000, requestTimeout = 15000, now = Date.now} = {}) {
  const refreshing = new WeakMap();

  async function exchange(url, options, {signal, token = false, renew = false, sending = false, bytes = 65536,
    expected = 200, attachment = false, writeFile}) {
    cancelled(signal);
    const fallback = sending ? 'mail_send' : 'mail_offline';
    const deadline = AbortSignal.timeout(attachment ? Math.max(requestTimeout, 120000) : requestTimeout);
    const stop = signal ? AbortSignal.any([deadline, signal]) : deadline;
    try {
      const response = await request(url, {
        ...options, redirect: 'error', cache: 'no-store', credentials: 'omit', signal: stop,
      });
      cancelled(signal);
      if (response.redirected || (response.url && response.url !== url)) fail(fallback);
      const status = response.status;
      if (status === expected) {
        if (writeFile) {
          if (Number(response.headers.get('content-length')) > bytes) {
            await response.body?.cancel();
            fail('mail_file_large');
          }
          if (!response.body) fail('mail_file_invalid');
          let total = 0;
          for await (const block of response.body) {
            cancelled(signal);
            if ((total += block.length) > bytes) fail('mail_file_large');
            await writeFile(block);
          }
          return true;
        }
        if (expected === 202) {
          await response.body?.cancel();
          return true;
        }
        return await cappedJSON(response, bytes, fallback);
      }
      if (status === 403 || (token && status === 400)) {
        const result = await cappedJSON(response, 65536, 'mail_auth');
        const reason = result.error?.errors?.[0]?.reason || result.error?.code || result.error;
        if (['invalid_client', 'unauthorized_client', 'invalid_scope'].includes(reason)) fail('mail_oauth_config');
        if (['rateLimitExceeded', 'userRateLimitExceeded', 'quotaExceeded', 'dailyLimitExceeded',
          'temporarily_unavailable', 'server_error'].includes(reason)) fail(fallback);
        fail('mail_auth');
      }
      await response.body?.cancel();
      if (status === 401 && renew) return null;
      if (status === 401) fail('mail_auth');
      if (status === 404 && !token && !sending) fail('mail_missing');
      if (status === 413) fail('mail_large');
      fail(fallback);
    } catch (error) {
      cancelled(signal);
      if (attachment && error?.message === 'mail_large') fail('mail_file_large');
      if (codes.has(error?.message)) throw error;
      fail(fallback);
    }
  }

  async function grant(account, fields, signal) {
    const details = configuration(account.provider, account);
    const body = new URLSearchParams({client_id: account.clientId, ...fields});
    if (account.clientSecret) body.set('client_secret', account.clientSecret);
    // A refresh must not silently request scopes the user never granted.
    if (details === providers.microsoft && fields.grant_type === 'authorization_code')
      body.set('scope', details.scopes.join(' '));
    const data = await exchange(details.token, {
      method: 'POST', headers: {'Content-Type': 'application/x-www-form-urlencoded'}, body: body.toString(),
    }, {token: true, signal});
    if (!opaque(data.access_token) || !opaque(data.refresh_token ?? account.refreshToken) ||
        !Number.isFinite(data.expires_in) || data.expires_in <= 0 ||
        (data.token_type && !/^bearer$/i.test(data.token_type))) fail('mail_auth');
    if (typeof data.scope === 'string') {
      const granted = data.scope.split(' ').map(s => s.replace(/^https:\/\/graph\.microsoft\.com\//i, '').toLowerCase());
      const google = details === providers.google;
      const has = name => granted.includes((google ? 'https://www.googleapis.com/auth/' : '') + name);
      const modify = has(google ? 'gmail.modify' : 'mail.readwrite');
      if (google ? !modify && !(has('gmail.readonly') && has('gmail.send')) :
        !has('user.read') || !has('mail.send') || !(modify || has('mail.read'))) fail('mail_auth');
      account.manage = modify;
      account.contacts = has(google ? 'contacts.readonly' : 'contacts.read');
    } else if (fields.grant_type === 'authorization_code') {
      // OAuth permits scope omission when all requested scopes were granted.
      account.manage = account.contacts = true;
    }
    account.accessToken = data.access_token;
    account.expiresAt = now() + Math.min(data.expires_in, 86400) * 1000;
    account.refreshToken = data.refresh_token ?? account.refreshToken;
  }

  async function access(account, signal) {
    cancelled(signal);
    if (opaque(account.accessToken) && Number.isFinite(account.expiresAt) && account.expiresAt > now() + 60000)
      return account.accessToken;
    if (!opaque(account.refreshToken)) fail('mail_auth');
    if (!refreshing.has(account)) {
      const fields = {grant_type: 'refresh_token', refresh_token: account.refreshToken};
      refreshing.set(account, grant(account, fields, signal).finally(() => refreshing.delete(account)));
    }
    await refreshing.get(account);
    cancelled(signal);
    return account.accessToken;
  }

  function api(account, signal) {
    const details = configuration(account?.provider, account);
    return async (path, {body, method, bytes, expected, people = false, attachment, writeFile} = {}) => {
      const write = body !== undefined;
      const sending = write && /\/(?:sendMail|send|reply)$/.test(path);
      if (people && (details !== providers.google || write || !path.startsWith('?'))) fail('mail_invalid');
      const url = (people ? 'https://people.googleapis.com/v1/people/me/connections' : details.api) + path;
      const call = async (token, renew = false) => exchange(url, {
        method: write ? (method === 'PATCH' ? 'PATCH' : 'POST') : 'GET',
        headers: {Authorization: 'Bearer ' + token, Accept: writeFile ? '*/*' : 'application/json',
          ...(write && {'Content-Type': 'application/json'})},
        ...(write && {body: JSON.stringify(body)}),
      }, {signal, sending, bytes, expected, renew, attachment, writeFile});
      const token = await access(account, signal);
      const result = await call(token, !write);
      if (result !== null) return result;
      // Only a 401 on a read can renew and retry. Never replay a send or 403.
      if (account.accessToken === token) account.expiresAt = 0;
      return call(await access(account, signal));
    };
  }

  async function authorize(provider, config, {signal} = {}) {
    cancelled(signal);
    const details = configuration(provider, config);
    if (typeof openExternal !== 'function') fail('mail_oauth_config');
    const account = {provider, clientId: config.clientId, ...(config.clientSecret && {clientSecret: config.clientSecret})};
    const fields = await browserCode(details, account.clientId, {openExternal, createServer, callbackTimeout, signal});
    await grant(account, {grant_type: 'authorization_code', ...fields}, signal);
    account.email = await mail.profile(provider, api(account, signal));
    return account;
  }
  async function list(account, {signal, limit = 20, previous = []} = {}) {
    return mail.list(account?.provider, api(account, signal), limit, previous);
  }
  async function read(account, id, {signal} = {}) {
    return mail.read(account?.provider, api(account, signal), id);
  }
  async function send(account, message, {signal, reply} = {}) {
    return mail.send(account, api(account, signal), message, reply);
  }
  const modify = fn => guarded(async (account,id,{signal}={})=>{
    if (!account.manage) fail('mail_auth');
    return fn(account.provider,api(account,signal),id);
  },'mail_offline');
  return {authorize: guarded(authorize, 'mail_auth'), list: guarded(list, 'mail_offline'),
    download: guarded(async (account, id, file, {signal, write}) =>
      mail.download(account.provider, api(account, signal), id, file, write), 'mail_offline'),
    markRead: modify(mail.markRead), trash: modify(mail.trash),
    contacts: guarded(async (account,{signal}={})=>{
      if (!account.contacts) fail('mail_auth');
      return mail.contacts(account.provider,api(account,signal));
    },'mail_offline'),
    read: guarded(read, 'mail_missing'), send: guarded(send, 'mail_send')};
}

module.exports = {createOAuth};
