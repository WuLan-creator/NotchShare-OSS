'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const dns = require('node:dns');
const os = require('node:os');
const path = require('node:path');
const {once} = require('node:events');
const {publicUrl, publicLookup, redirectTarget, probeSite} = require('../ui/app/public-site-probe.cjs');
const {PublicSites} = require('../ui/app/public-sites.cjs');

async function fixture(t, handler) {
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({path:req.url, method:req.method, headers:req.headers});
    handler(req, res);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); return new Promise(done => server.close(done)); });
  // Only the test transport maps this synthetic public hostname onto the fixture.
  const lookup = (_host, options, reply) => options.all
    ? reply(null, [{address:'127.0.0.1',family:4}]) : reply(null, '127.0.0.1', 4);
  const origin = 'http://monitor.example:' + server.address().port;
  function read(route, mode = 'http', options = {}) {
    return probeSite({url:origin + route, mode}, new AbortController().signal, {lookup, ...options});
  }
  return {origin, requests, read, lookup, server};
}
function monitor(t, options) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'notch-public-sites-'));
  const alerts = [];
  const init = {directory, alert:event => alerts.push(event), changed:() => {}, ...options};
  const create = () => new PublicSites(init);
  const service = create();
  t.after(() => {
    service.close();
    fs.rmSync(directory, {recursive:true, force:true});
  });
  return {service, alerts, create};
}

test('public site URLs exclude credentials, private destinations and non-HTTP inputs', async t => {
  for (const url of ['file:///foo', 'ftp://public.example', 'http://localhost', 'https://foo.local',
    'http://127.0.0.1/', 'http://2130706433', 'https://[::ffff:127.0.0.1]', 'http://[fc00::1]',
    'https://user:password@public.example', 'https://public.example/?token=secret', 'https://public.example/#fragment']) {
    assert.throws(() => publicUrl(url), /public_sites_url/);
  }
  assert.equal(publicUrl('HTTPS://PUBLIC.example/health'), 'https://public.example/health');
  const answers = [{address:'93.184.216.34', family:4}];
  t.mock.method(dns, 'lookup', (host, options, callback) => {
    assert.equal(host, 'public.example.');
    assert.equal(options.all, true);
    callback(null, answers);
  });
  const resolve = () => new Promise((yes, no) => publicLookup('public.example', {}, (e, address) => e ? no(e) : yes(address)));
  assert.equal(await resolve(), answers[0].address);
  answers.push({address:'10.0.0.1', family:4});
  await assert.rejects(resolve(), /public_sites_private/);
});
test('anonymous GET classifies headers, stops external redirects, times out and handles disconnect', async t => {
  const routes = {'/ok':204, '/denied':403, '/needs-auth':401, '/bad':500};
  const f = await fixture(t, (req, res) => {
    if (req.url === '/hang') return;
    if (req.url === '/drop') return req.socket.destroy();
    if (req.url === '/moved' || req.url === '/gate') {
      const dest = req.url === '/gate' ? 'https://id.example/login' : 'https://elsewhere.example/news';
      res.writeHead(302, {Location:dest, 'Set-Cookie':'PRIVATE=1'}).end();
    } else res.writeHead(routes[req.url] || 404).end('PRIVATE');
  });
  for (const [route, status] of Object.entries({'/ok':'healthy', '/denied':'auth','/needs-auth':'auth',
    '/bad':'abnormal','/moved':'cross_host','/gate':'healthy','/drop':'offline','/hang':'timeout'})) {
    const r = await f.read(route, 'http', {timeout:route === '/hang' ? 45 : 1500});
    assert.equal(r.status, status, route);
    if (r.code) assert(Number.isInteger(r.responseMs) && r.responseMs >= 0);
    else assert.equal(r.responseMs, null);
    assert(!JSON.stringify(r).includes('PRIVATE'));
  }
  assert.equal(f.requests.length, 8);
  for (const req of f.requests) {
    assert.equal(req.method, 'GET');
    assert.deepEqual(Object.keys(req.headers).sort(), ['accept','connection','host']);
  }
});
test('HTTP login and SSO redirects retain only the measured response, without requesting the destination', async t => {
  const routes = new Map([
    ['/app', [301, '/Account/Login.aspx?ReturnUrl=%2Fapp&state=PRIVATE']],
    ['/', [302, '/login?next=%2F#PRIVATE']],
    ['/sign', [303, 'users/sign_in/']],
    ['/portal', [307, 'https://id.example/sign-in?state=PRIVATE']],
    ['/sso', [308, 'https://other.example/realms/abc/protocol/openid-connect/auth?state=PRIVATE']],
    ['/office', [302, 'https://login.example/common/oauth2/v2.0/authorize?client_id=PRIVATE']],
    ['/auth', [302, 'https://other.example/cas/login?service=PRIVATE']],
  ]);
  const f = await fixture(t, (req, res) => {
    const [code, location] = routes.get(req.url) || [500, '/'];
    res.writeHead(code, {Location:location, 'Set-Cookie':'PRIVATE=1'}).end();
  });
  let lookups = 0;
  const lookup = (...args) => {
    assert.equal(args[0], 'monitor.example');
    lookups++;
    f.lookup(...args);
  };
  for (const [route, [code]] of routes) {
    const result = await f.read(route, 'http', {lookup});
    assert.deepEqual(result, {code, responseMs:result.responseMs, status:'healthy', loginRedirect:true}, route);
    assert(Number.isSafeInteger(result.responseMs) && result.responseMs >= 0);
  }
  const json = await f.read('/', 'json', {lookup});
  assert.deepEqual(json, {code:302, responseMs:json.responseMs, status:'auth'});
  assert.equal(lookups, routes.size + 1);
  assert.deepEqual(f.requests.map(r => r.path), [...routes.keys(), '/']);
});
test('login-looking redirects cannot bypass host, protocol, credentials or loop safeguards', async t => {
  const start = new URL('https://public.example/');
  for (const target of ['http://public.example/login', 'http://id.example/login', 'https://public.example:8443/login',
    'https://id.example:8443/login', 'https://elsewhere.example/login', 'https://other.example/?next=/login',
    'https://127.0.0.1/sso', 'https://[::1]/sso', 'https://sso.local/login', 'https://id.internal/login',
    'https://169.254.169.254/oauth/authorize', 'https://user:secret@public.example/login', '//user@id.example/login',
    'https://@public.example/login', 'https:///login', 'https:/login', '///id.example/login',
    'file:///login', 'javascript:/login', '/login?bad= space', '/?return=/login', '/#login', '/bad%2Flogin', '/%00/login',
    'https://id.example/login/assets.js', 'https://id.example/login/error', 'https://id.example/login.png']) {
    assert(['redirect','cross_host'].includes(redirectTarget(start, target).status), target);
  }
  for (const loop of ['/login?return=/', '/login/', '/%6Cogin']) {
    assert.equal(redirectTarget(new URL('https://public.example/login'), loop).status, 'redirect');
  }
  const routes = {'/login':'/app', '/app':'/login?next=%2Fapp', '/a':'/b', '/b':'/c', '/c':'/app'};
  const f = await fixture(t, (req, res) => res.writeHead(302, {Location:routes[req.url]}).end());
  assert.equal((await f.read('/login')).status, 'redirect');
  assert.equal((await f.read('/a')).status, 'redirect');
  assert.deepEqual(f.requests.map(r => r.path), ['/login','/app','/a','/b','/c','/app']);
});
test('same-host redirects revalidate every hop, preserve no response credentials and stop at three hops', async t => {
  const next = {'/one':'/two','/two':'/three','/three':'/four','/loop':'/loop','/secret':'/?id=private','/extra':'/one'};
  const f = await fixture(t, (req, res) => {
    if (next[req.url]) res.writeHead(302, {Location:next[req.url], 'Set-Cookie':'CANARY=secret'}).end();
    else res.writeHead(204).end();
  });
  let lookups = 0;
  const lookup = (...args) => { lookups++; f.lookup(...args); };
  assert.equal((await f.read('/one','http',{lookup})).status, 'healthy');
  assert.equal(lookups, 4);
  assert.equal((await f.read('/extra')).status,'redirect');
  assert.deepEqual(f.requests.slice(4).map(r => r.path), ['/extra','/one','/two','/three']);
  assert.equal((await f.read('/loop')).status,'redirect');
  assert.equal((await f.read('/secret')).status,'redirect');
  for (const r of f.requests) {
    assert(!r.path.includes('?'));
    assert(!r.headers.cookie && !r.headers.authorization && !r.headers.referer);
  }
  const start = new URL('http://public.example/path');
  assert.deepEqual(redirectTarget(start, 'https://public.example/next'), {next:'https://public.example/next'});
  assert.equal(redirectTarget(new URL('https://public.example'), start.href).status,'redirect');
  assert.equal(redirectTarget(start, '//public.example:1234/').status,'redirect');
  let hops = 0;
  const stopped = await f.read('/one', 'http', {lookup:(h, opts, cb) => {
    if (++hops === 2) return cb(Error('public_sites_private'));
    f.lookup(h, opts, cb);
  }});
  assert.equal(stopped.status,'blocked');
  assert.equal(f.requests.at(-1).path,'/one');
});
test('health JSON enforces format, size and observation validity without retaining arbitrary fields', async t => {
  const now = Date.parse('2026-01-01T00:00:30Z');
  const sample = {version:1,status:'ok',observed_at:'2026-01-01T00:00:00Z',ttl_seconds:31, private:'CANARY'};
  let body, type = 'application/json';
  const f = await fixture(t, (_req, res) => res.writeHead(200, {'Content-Type':type}).end(body));
  for (const [change, expected] of [[{},'healthy'], [{status:'degraded'},'abnormal'], [{status:'down'},'reported_down'],
    [{ttl_seconds:30},'stale'], [{observed_at:'2026-01-01T00:00:31Z'},'invalid'], [{ttl_seconds:0},'invalid'],
    [{version:2},'invalid'], [{status:'other'},'invalid'], [{observed_at:'2025-02-30T00:00:00Z'},'invalid']]) {
    body = JSON.stringify({...sample, ...change});
    const result = await f.read('/health', 'json', {now:() => now});
    assert.equal(result.status, expected);
    assert(!JSON.stringify(result).includes('CANARY'));
  }
  for (body of ['{', ' '.repeat(8193)]) assert.equal((await f.read('/health','json')).status,'invalid');
  type = 'text/html'; body = JSON.stringify(sample);
  assert.equal((await f.read('/health','json')).status, 'invalid');
});
test('settings survive restart, coalesce in-flight checks, and persist only configuration and alert transitions', async t => {
  let code = 503;
  const f = await fixture(t, (_req, res) => res.writeHead(code).end('PRIVATE'));
  const {service, alerts, create} = monitor(t, {probe:(site, signal) => probeSite(site, signal, {lookup:f.lookup})});
  const url = f.origin + '/check';
  service.add(url, 'http');
  const {id} = service.view().sites[0];
  const before = fs.statSync(service.file, {bigint:true}).mtimeNs;
  const task = service.check(id);
  assert.equal(service.check(id), task);
  await task;
  await service.check(id);
  assert.equal(fs.statSync(service.file, {bigint:true}).mtimeNs, before);
  assert.throws(() => service.add(url,'http'), /duplicate/);
  await service.check(id);
  await service.check(id);
  assert.equal(f.requests.length, 4);
  assert.deepEqual(alerts, ['failure']);
  const event = service.view().sites[0].event;
  assert.equal(event.kind, 'failure');
  assert.deepEqual(JSON.parse(fs.readFileSync(service.file)).sites, [{id,url,mode:'http',alerted:true,event}]);
  service.close();
  const restored = create();
  try {
    restored.start(); await restored.check(id);
    assert.deepEqual(alerts, ['failure']);
    code = 200;
    await restored.check(id); await restored.check(id);
    assert.deepEqual(alerts, ['failure','recovered']);
    assert.equal(restored.view().sites[0].failures, 0);
    restored.remove(id);
    assert.throws(() => restored.check(id), /missing/);
    assert.deepEqual(JSON.parse(fs.readFileSync(restored.file)).sites, []);
  } finally { restored.close(); }
});
test('access restrictions never open or resolve HTTP incidents and a login redirect is a measured recovery', async t => {
  let code = 401;
  const f = await fixture(t, (_req, res) => res.writeHead(code,
    code === 302 ? {Location:'https://id.example/login?state=PRIVATE'} : {}).end());
  const {service, alerts, create} = monitor(t, {probe:(site, signal) => probeSite(site, signal, {lookup:f.lookup})});
  service.add(f.origin + '/', 'http');
  const view = () => service.view().sites[0];
  const {id} = view();
  const check = () => service.check(id);
  for (code of [401,403,407]) {
    await check(); await check(); await check();
    const current = view();
    assert.equal(current.status, 'auth');
    assert.equal(current.code, code);
    assert(Number.isSafeInteger(current.responseMs));
    assert.equal(current.responseMs, current.lastValid.responseMs);
    assert.equal(current.failures, 0);
    assert.equal(current.alerted, false);
  }
  assert.deepEqual(alerts, []);
  code = 503;
  await check(); await check();
  code = 403; await check();
  code = 503; await check();
  assert.equal(view().failures, 1);
  await check(); await check();
  const episode = view().event;
  for (code of [401,403,407]) {
    await check();
    assert.equal(view().alerted, true);
    assert.deepEqual(view().event, episode);
  }
  assert.deepEqual(alerts, ['failure']);
  code = 302; await check(); await check();
  assert.deepEqual(alerts, ['failure','recovered']);
  const row = view();
  assert.equal(row.event.id, episode.id);
  assert.equal(row.status, 'healthy');
  assert.equal(row.code, 302);
  assert.equal(row.loginRedirect, true);
  assert.equal(row.lastValid.loginRedirect, true);
  assert.equal(row.lastValid.responseMs, row.responseMs);
  service.close();
  for (const file of [service.samplesFile, service.file]) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /PRIVATE|id\.example|login\?/);
  }
  const restored = create();
  try {
    assert.deepEqual(restored.view().sites[0].lastValid, row.lastValid);
    code = 200; await restored.check(id);
    const healthy = restored.view().sites[0];
    assert.equal(healthy.loginRedirect, undefined);
    assert.equal(healthy.lastValid.loginRedirect, undefined);
    assert.deepEqual(alerts, ['failure','recovered']);
  } finally { restored.close(); }
});
test('upgrading a legacy login redirect alert keeps the cached measurement without a false recovery', async t => {
  const {service, alerts, create} = monitor(t, {now:() => 1000,
    probe:async () => ({code:302, status:'healthy', loginRedirect:true, responseMs:20})});
  service.add('https://public.example/', 'http');
  const {id} = service.view().sites[0];
  await service.check(id);
  service.close();
  const stored = JSON.parse(fs.readFileSync(service.file));
  const sample = JSON.parse(fs.readFileSync(service.samplesFile));
  stored.sites[0].alerted = true;
  stored.sites[0].event = {id, kind:'failure', at:900, openedAt:900};
  sample.rows[0].status = 'auth';
  delete sample.rows[0].loginRedirect;
  fs.writeFileSync(service.file, JSON.stringify(stored));
  fs.writeFileSync(service.samplesFile, JSON.stringify(sample));
  const restored = create();
  try {
    assert.equal(restored.view().sites[0].lastValid.status, 'auth');
    await restored.check(id);
    assert.equal(restored.view().sites[0].loginRedirect, true);
    assert.equal(restored.view().sites[0].alerted, false);
    assert.equal(JSON.parse(fs.readFileSync(service.file)).sites[0].alerted, false);
    assert.deepEqual(alerts, []);
  } finally { restored.close(); }
});
test('a login redirect does not replace a JSON observation or recover a failed publisher', async t => {
  const now = Date.parse('2026-01-01T00:00:30Z');
  let restricted = false;
  const f = await fixture(t, (_req, res) => {
    if (restricted) return res.writeHead(302, {Location:'/login?state=PRIVATE'}).end();
    res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify({
      version:1, status:'ok', observed_at:new Date(now).toISOString(), ttl_seconds:60,
    }));
  });
  const {service, alerts} = monitor(t, {now:() => now,
    probe:(site, signal) => probeSite(site, signal, {lookup:f.lookup, now:() => now})});
  service.add(f.origin + '/health', 'json');
  const {id} = service.view().sites[0];
  await service.check(id);
  const sample = service.view().sites[0].lastValid;
  restricted = true;
  for (let i = 0; i < 4; i++) await service.check(id);
  const row = service.view().sites[0];
  assert.equal(row.status, 'auth');
  assert.equal(row.loginRedirect, undefined);
  assert.deepEqual(row.lastValid, sample);
  assert.deepEqual(alerts, ['failure']);
});
test('scheduled probes, expiry between checks and removal during a request', {timeout:4000}, async t => {
  let now = Date.parse('2026-01-01T00:00:00Z');
  const next = Promise.withResolvers();
  const f = await fixture(t, (req, res) => {
    if (f.requests.length === 2) { next.resolve(); return; }
    res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify({
      version:1,status:'ok',observed_at:new Date(now).toISOString(),ttl_seconds:1,
    }));
  });
  const {service, alerts} = monitor(t, {interval:40, now:() => now,
    probe:(site, signal) => probeSite(site, signal, {lookup:f.lookup, now:() => now})});
  service.add(f.origin + '/health','json');
  const {id} = service.view().sites[0];
  await service.check(id);
  assert.equal(service.view().sites[0].status,'healthy');
  now += 1000;
  assert.equal(service.view().sites[0].status,'stale');
  await next.promise;
  const pending = service.check(id);
  service.remove(id);
  assert.equal(await pending, false);
  assert.deepEqual(alerts, []);
  assert.deepEqual(service.view().sites, []);
});
test('last valid JSON sample survives offline checks, expired input, shutdown and offline restart', async t => {
  let now = Date.parse('2026-01-01T00:00:00Z'), online = true;
  const observed = now;
  const f = await fixture(t, (_req, res) => res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify({
    version:1, status:'ok', observed_at:new Date(observed).toISOString(), ttl_seconds:2, extra:'PRIVATE',
  })));
  const {service, create} = monitor(t, {isOnline:() => online, now:() => now,
    probe:(site, signal) => probeSite(site, signal, {lookup:f.lookup, now:() => now})});
  assert.equal(service.interval, 60000);
  service.add(f.origin + '/health','json');
  const {id} = service.view().sites[0];
  await service.check(id);
  const sample = service.view().sites[0].lastValid;
  assert.equal(sample.observed, observed);
  assert.equal(sample.checked, observed);
  assert.equal(sample.code, 200);
  assert(Number.isInteger(sample.responseMs));
  now += 2500;
  await service.check(id);
  assert.equal(service.view().sites[0].status, 'stale');
  assert.equal(service.view().sites[0].failures, 0);
  assert.deepEqual(service.view().sites[0].lastValid, sample);
  service.close();
  const disk = fs.readFileSync(service.samplesFile, 'utf8');
  assert(!disk.includes('PRIVATE') && !disk.includes('http'));
  online = false;
  const restored = create();
  try {
    assert.equal(restored.view().sites[0].status, 'local_offline');
    assert.equal(restored.view().sites[0].checked, null);
    restored.start(); await restored.check(id);
    const site = restored.view().sites[0];
    assert.deepEqual(site.lastValid, sample);
    assert.equal(site.checked, now);
    assert.equal(site.responseMs, null);
    assert.equal(f.requests.length, 2);
    restored.remove(id);
    assert.deepEqual(JSON.parse(fs.readFileSync(restored.samplesFile)).rows, []);
  } finally { restored.close(); }
});

test('local disconnection, blocked checks and a monitoring gap cannot open or resolve site alerts', async t => {
  let online = true, now = 10000, result = {code:503, status:'abnormal'}, attempts = 0;
  const {service, alerts} = monitor(t, {isOnline:() => online, now:() => now,
    probe:async () => { attempts++; return result; }});
  service.add('https://public.example/', 'http');
  const id = service.view().sites[0].id;
  const check = () => service.check(id);
  await check(); await check();
  online = false;
  assert.equal(service.view().sites[0].status, 'local_offline');
  await check(); await check(); await check();
  assert.equal(attempts, 2);
  online = true;
  await check(); await check();
  now += 600000;
  assert.equal(service.view().sites[0].status, 'interrupted');
  await check();
  assert.equal(service.view().sites[0].failures, 1);
  for (const status of ['interrupted','blocked','stale']) {
    result = {status};
    await check(); await check(); await check();
    assert.equal(service.view().sites[0].failures, 0);
  }
  assert.deepEqual(alerts, []);
  result = {code:200, status:'reported_down'};
  await check(); await check(); await check();
  online = false; await check();
  assert.deepEqual(alerts, ['failure']);
  online = true; result = {code:200, status:'healthy'};
  await check();
  assert.deepEqual(alerts, ['failure','recovered']);
});

test('online refusal and DNS timeout share one local reachability incident through offline time and restart', async t => {
  const f = await fixture(t, (_req, res) => res.writeHead(204).end());
  const other = await fixture(t, (_req, res) => res.writeHead(200).end());
  const port = f.server.address().port;
  await new Promise(resolve => f.server.close(resolve));
  let online = true, dnsTimeout = false, now = 10000;
  const {service, create, alerts} = monitor(t, {isOnline:() => online, now:() => now,
    probe:(site, signal) => probeSite(site, signal, {lookup:(...args) => {
      if (dnsTimeout && site.url.startsWith(f.origin + '/')) {
        return args[2](Object.assign(Error('test resolver timed out'), {code:'ETIMEDOUT'}));
      }
      f.lookup(...args);
    }})});
  service.add(f.origin + '/check', 'http');
  const id = service.view().sites[0].id;
  await service.check(id);
  assert.equal(service.view().sites[0].status, 'offline');
  assert.equal(service.view().sites[0].code, null);
  await service.check(id);
  assert.deepEqual(alerts, []);
  dnsTimeout = true;
  await service.check(id);
  const opened = service.view().sites[0].event;
  assert.equal(service.view().sites[0].status, 'timeout');
  assert.equal(opened.kind, 'unreachable');
  assert.deepEqual(alerts, ['unreachable']);
  await service.check(id);
  service.add(other.origin + '/check','http');
  await service.check(service.view().sites[1].id);
  online = false;
  await service.check(id);
  assert.deepEqual(alerts, ['unreachable']);
  service.close();

  const restored = create();
  try {
    await restored.check(id);
    assert.deepEqual(restored.view().sites[0].event, opened);
    online = true;
    await restored.check(id); await restored.check(id); await restored.check(id);
    assert.deepEqual(alerts, ['unreachable']);
    dnsTimeout = false;
    f.server.listen(port, '127.0.0.1');
    await once(f.server, 'listening');
    now += 1000;
    await restored.check(id); await restored.check(id);
    assert.deepEqual(alerts, ['unreachable','recovered']);
    assert.deepEqual(restored.view().sites[0].event, {kind:'recovered',id:opened.id,at:now,openedAt:opened.at});
  } finally { restored.close(); }
});

test('losing the local network before a probe finishes resets the counter and mixed evidence uses neutral wording', async t => {
  let online = true, disconnect = false, result = {status:'timeout'};
  const {service, alerts} = monitor(t, {isOnline:() => online, probe:async () => {
    if (disconnect) online = false;
    return result;
  }});
  service.add('https://public.example/', 'http');
  const id = service.view().sites[0].id;
  await service.check(id); await service.check(id);
  disconnect = true; result = {status:'abnormal',code:503};
  await service.check(id);
  assert.equal(service.view().sites[0].status, 'local_offline');
  assert.equal(service.view().sites[0].failures, 0);
  assert.deepEqual(alerts, []);
  online = true; disconnect = false;
  await service.check(id);
  result = {status:'offline'};
  await service.check(id); await service.check(id);
  assert.deepEqual(alerts, ['mixed']);
  result = {status:'healthy', code:200};
  await service.check(id);
  assert.deepEqual(alerts, ['mixed','recovered']);
});
