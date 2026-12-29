'use strict';
const dns = require('node:dns');
const http = require('node:http');
const https = require('node:https');
const { BlockList, isIP } = require('node:net');

const excluded = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8],
  ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24],
  ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24],
  ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
]) excluded.addSubnet(network, prefix);
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
for (const [network, prefix] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) {
  excluded.addSubnet(network, prefix, 'ipv6');
}
function publicAddress(address) {
  if (isIP(address) === 4) return !excluded.check(address);
  return isIP(address) === 6 && globalV6.check(address, 'ipv6') && !excluded.check(address, 'ipv6');
}
function publicUrl(value) {
  if (typeof value !== 'string' || value.length > 1024 || !/^https?:\/\//i.test(value) ||
      /[\s\\?#\x00-\x1f\x7f]/.test(value) || /^https?:\/\/[^/]*@/i.test(value)) throw Error('public_sites_url');
  let url;
  try { url = new URL(value); } catch { throw Error('public_sites_url'); }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) ? !publicAddress(host) :
      !/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}$/i.test(host) ||
      /\.(?:local|localdomain|localhost|internal|lan|home|arpa|onion)$/i.test(host)) throw Error('public_sites_url');
  return url.href;
}
// Resolve and validate the entire answer set once per request. The socket consumes
// this exact result, while HTTP Host, TLS SNI and certificate checks use the original name.
function publicLookup(host, options, callback) {
  dns.lookup(host + '.', { all: true, verbatim: true }, (error, addresses) => {
    if (error) return callback(error);
    if (!addresses.length || addresses.some(item => !publicAddress(item.address))) return callback(Error('public_sites_private'));
    if (options.all) callback(null, addresses);
    else callback(null, addresses[0].address, addresses[0].family);
  });
}

function healthSample(bytes, now) {
  const sample = JSON.parse(bytes);
  if (sample?.version !== 1 || !['ok', 'degraded', 'down'].includes(sample.status) ||
      !Number.isInteger(sample.ttl_seconds) || sample.ttl_seconds < 1 || sample.ttl_seconds > 86400 ||
      typeof sample.observed_at !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(sample.observed_at)) throw Error();
  const observed = Date.parse(sample.observed_at);
  const canonical = sample.observed_at.includes('.') ? sample.observed_at : sample.observed_at.slice(0, -1) + '.000Z';
  if (!Number.isFinite(observed) || new Date(observed).toISOString() !== canonical || observed > now) throw Error();
  const expires = observed + sample.ttl_seconds * 1000;
  const status = expires <= now ? 'stale' : {ok:'healthy', degraded:'abnormal', down:'reported_down'}[sample.status];
  return {status, observed, expires};
}
// Match an endpoint, never a keyword in a query, a return URL or a generic
// /login/... resource. A different host needs an explicit identity-service hint.
const loginPage = /\/(?:log[-_]?in|sign[-_]?in)(?:\.(?:aspx?|html?|jsp|php))?\/?$/i;
const ssoPage = /\/(?:sso|(?:sso|cas)\/login|oauth2?\/(?:v2\.0\/)?authorize|connect\/authorize|protocol\/openid-connect\/auth|adfs\/ls)\/?$/i;
const identityHost = /^(?:accounts?|auth|cas|id|idp|identity|login|oauth2?|signin|sso)\./i;
function redirectTarget(current, location, mode = 'http', seen = new Set([current.href])) {
  try {
    if (!location || /[\s\\\x00-\x1f\x7f]/.test(location) ||
        /^(?:https?:)?\/\/(?:\/|[^/?#]*@)|^https?:(?!\/\/)/i.test(location)) return {status:'redirect'};
    const next = new URL(location, current);
    if (!['http:', 'https:'].includes(next.protocol) || next.username || next.password ||
        (current.protocol === 'https:' && next.protocol === 'http:')) return {status:'redirect'};
    const external = next.hostname !== current.hostname;
    if (!external && next.port !== current.port) return {status:'redirect'};
    const path = decodeURIComponent(next.pathname);
    if (/[\x00-\x1f\x7f\\]/.test(path) || /%2f/i.test(next.pathname)) return {status:'redirect'};
    const login = ssoPage.test(path) || (loginPage.test(path) && (!external || identityHost.test(next.hostname)));
    if (external && (!login || next.protocol !== 'https:' || next.port || isIP(next.hostname.replace(/^\[|\]$/g, '')))) {
      return {status:'cross_host'};
    }
    // Login redirects are terminal evidence about the responding server only.
    // Discard all SSO state before validating the endpoint; never request it.
    if (login) {
      next.search = next.hash = '';
      const endpoint = path.replace(/\/$/, '');
      for (const visited of seen) {
        const prior = new URL(visited);
        if (prior.origin === next.origin && decodeURIComponent(prior.pathname).replace(/\/$/, '') === endpoint) {
          return {status:'redirect'};
        }
      }
    }
    const target = publicUrl(next.href);
    if (seen.size >= 4 || seen.has(target)) return {status:'redirect'};
    if (login) return mode === 'http' ? {status:'healthy', loginRedirect:true} : {status:'auth'};
    return {next:target};
  } catch { return {status:'redirect'}; }
}

// Node's HTTP clients have no browser session or redirect handler. Only JSON mode
// accepts a body, bounded in memory and projected onto known fields before it leaves here.
async function requestOnce(url, mode, {lookup, now, cancel, deadline, started, seen}) {
  const transport = url.protocol === 'https:' ? https : http;
  let responseMs = null;
  let code = null;
  try {
    return await new Promise((resolve, reject) => {
      const request = transport.get(url, {
        agent:false, lookup, autoSelectFamily:true, signal:cancel, maxHeaderSize:16384, rejectUnauthorized:true,
        headers:{Accept:mode === 'json' ? 'application/json' : '*/*'},
      }, response => {
        code = response.statusCode;
        responseMs = Math.round(performance.now() - started);
        const finish = result => { resolve({code, responseMs, ...result}); response.destroy(); };
        if ([301,302,303,307,308].includes(code)) return finish(redirectTarget(url, response.headers.location, mode, seen));
        if ([401,403,407].includes(code)) return finish({status:'auth'});
        if (code < 200 || code >= 300) return finish({status:'abnormal'});
        if (mode === 'http') return finish({status:'healthy'});
        if (!/^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/i.test(response.headers['content-type'] || '')) return finish({status:'invalid'});
        let size = 0;
        const chunks = [];
        response.on('error', reject);
        response.on('aborted', () => reject(Error('interrupted')));
        response.on('data', chunk => {
          size += chunk.length;
          if (size > 8192) return finish({status:'invalid'});
          chunks.push(chunk);
        });
        response.on('end', () => {
          try { finish(healthSample(Buffer.concat(chunks).toString('utf8'), now())); }
          catch { finish({status:'invalid'}); }
        });
      });
      request.on('error', reject);
    });
  } catch (error) {
    if (error.message === 'public_sites_private') return {status:'blocked', code, responseMs};
    const timedOut = deadline.aborted || error.code === 'ETIMEDOUT';
    return {status:timedOut ? 'timeout' : 'offline', code, responseMs};
  }
}
async function probeSite(site, signal, {lookup = publicLookup, timeout = 8000, now = Date.now} = {}) {
  const deadline = AbortSignal.timeout(timeout);
  const options = {lookup, now, cancel:AbortSignal.any([signal, deadline]), deadline, started:performance.now(), seen:new Set()};
  let next = publicUrl(site.url);
  while (true) {
    options.seen.add(next);
    const result = await requestOnce(new URL(next), site.mode, options);
    if (!result.next) return result;
    next = result.next;
  }
}
module.exports = {publicAddress, publicUrl, publicLookup, redirectTarget, probeSite};
