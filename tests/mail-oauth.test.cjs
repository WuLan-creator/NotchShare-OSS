'use strict';

// All network and browser operations are synthetic, including the callback listener.
const test = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter} = require('node:events');
const {createHash} = require('node:crypto');
const {createOAuth} = require('../ui/app/mail-oauth.cjs');

const google = 'https://gmail.googleapis.com/gmail/v1/users/me';
const graph = 'https://graph.microsoft.com/v1.0/me';
const googleToken = 'https://oauth2.googleapis.com/token';
const microsoftToken = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
const googleScopes = 'https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/contacts.readonly';
const googleApp = {clientId: '1234-test.apps.googleusercontent.com', clientSecret: 'local-example-only'};
const microsoftApp = {clientId: '12345678-1234-4234-8234-123456789abc'};
const now = Date.UTC(2026, 1, 5, 10);
const email = 'tester@example.org';
const account = (provider = 'google') => ({
  provider, email, ...(provider === 'google' ? googleApp : microsoftApp),
  refreshToken: 'refresh-test', accessToken: 'access-test', expiresAt: now + 3600000,
});
const reply = (json, status = 200) => Response.json(json, {status});
const grant = fields => reply({
  access_token: 'access-test', refresh_token: 'refresh-test', expires_in: 3600, token_type: 'Bearer', ...fields,
});
const mock = (fetch, rest) => createOAuth({fetch, now: () => now, ...rest});

function browser(fetch, options = {}) {
  const server = new EventEmitter();
  const opened = Promise.withResolvers();
  let receive;
  Object.assign(server, {
    listen(settings, callback) { this.settings = settings; queueMicrotask(callback); },
    close() { this.closed = true; },
    closeAllConnections() { this.released = true; },
    address: () => ({port: 54021}),
  });
  const client = mock(fetch, {
    openExternal: value => opened.resolve(new URL(value)),
    createServer(fn) { receive = fn; return server; },
    ...options,
  });
  function callback(query, override = {}) {
    const response = {
      writeHead(status, headers) { Object.assign(this, {status, headers}); return this; },
      end(body, finish) { this.body = body; finish?.(); },
    };
    receive({method: 'GET', socket: {remoteAddress: '127.0.0.1'}, url: '/?' + query,
      headers: {host: '127.0.0.1:54021'}, ...override}, response);
    return response;
  }
  return {client, server, opened: opened.promise, callback};
}

for (const provider of ['google', 'microsoft']) {
  test(provider + ' sign-in binds identity, state, loopback and PKCE to one attempt', async () => {
    const calls = [], gmail = provider === 'google';
    const {client, server, opened, callback} = browser(async (url, options) => {
      calls.push({url, options});
      return calls.length === 1 ? grant({scope: gmail ? googleScopes : 'Mail.ReadWrite Mail.Send User.Read Contacts.Read'}) :
        reply(gmail ? {emailAddress: email} : {mail: null, userPrincipalName: email});
    });
    const config = gmail ? googleApp : microsoftApp;
    const result = client.authorize(provider, {...config, redirect_uri: 'https://untrusted.invalid', email: 'wrong@example.org'});
    const url = await opened;
    assert.deepEqual(server.settings, {host: '127.0.0.1', port: 0, exclusive: true});
    assert.equal(url.origin + url.pathname, gmail ? 'https://accounts.google.com/o/oauth2/v2/auth' :
      'https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
    const q = url.searchParams, state = q.get('state');
    assert.match(state, /^[\w-]{43}$/);
    assert.equal(q.get('client_id'), config.clientId);
    assert.equal(q.get('code_challenge_method'), 'S256');
    assert.equal(q.get('scope'), gmail ? googleScopes : 'User.Read Mail.ReadWrite Mail.Send offline_access Contacts.Read');
    assert.equal(q.get('redirect_uri'), 'http://127.0.0.1:54021/');
    assert.equal(q.get('response_type'), 'code');
    if (gmail) assert.equal(q.get('access_type'), 'offline');
    assert.doesNotMatch(url.href, /local-example-only|untrusted|code_verifier|wrong/);
    const params = 'code=temporary-code&state=' + state;
    for (const extra of [{headers: {host: 'example.org'}}, {method: 'POST'}, {url: '/other?' + params},
      {socket: {remoteAddress: '192.0.2.1'}}, {url: '/?' + params + '&code=extra'},
      {url: '/?' + params + '&state=extra'}, {url: '/?code=other&state=wrong'}])
      assert.equal(callback(params, extra).status, 400);
    assert.equal(calls.length, 0);
    const response = callback(params);
    assert.equal(response.status, 200);
    assert.equal(response.headers['Cache-Control'], 'no-store');
    assert.doesNotMatch(response.body, /temporary-code|access-test|refresh-test/);
    assert.deepEqual(await result, {...account(provider),manage:true,contacts:true});
    assert.equal(callback(params).status, 400);
    assert.ok(server.closed && server.released);
    assert.equal(calls.length, 2);
    const [exchange, profile] = calls;
    assert.equal(exchange.url, gmail ? googleToken : microsoftToken);
    assert.equal(exchange.options.method, 'POST');
    const body = new URLSearchParams(exchange.options.body);
    assert.equal(body.get('client_id'), config.clientId);
    assert.equal(body.get('client_secret'), config.clientSecret ?? null);
    assert.equal(body.get('grant_type'), 'authorization_code');
    assert.equal(body.get('code'), 'temporary-code');
    assert.equal(body.get('redirect_uri'), q.get('redirect_uri'));
    const verifier = body.get('code_verifier');
    assert.notEqual(verifier, state);
    assert.equal(createHash('sha256').update(verifier).digest('base64url'), q.get('code_challenge'));
    assert.equal(profile.url, gmail ? google + '/profile' : graph + '?$select=mail,userPrincipalName');
    assert.equal(profile.options.headers.Authorization, 'Bearer access-test');
    for (const {options} of calls) {
      assert.equal(options.redirect, 'error');
      assert.equal(options.credentials, 'omit');
    }
  });
}

test('No unconfigured browser, partial scope, absent refresh token or untrusted provider', async () => {
  const {client, server} = browser(assert.fail);
  await assert.rejects(client.authorize('other', {}), /^Error: mail_invalid$/);
  await assert.rejects(client.authorize('google', {}), /^Error: mail_oauth_config$/);
  await assert.rejects(client.authorize('microsoft', googleApp), /^Error: mail_oauth_config$/);
  await assert.rejects(client.authorize('microsoft', {...microsoftApp, clientSecret: 'forbidden'}), /mail_oauth_config/);
  assert.equal(server.settings, undefined);
  for (const response of [grant({refresh_token: undefined}), grant({scope: googleScopes.split(' ')[1]}),
    grant({access_token: 'unsafe\r\nheader'}), grant({token_type: 'unknown'})]) {
    const b = browser(() => response);
    const result = b.client.authorize('google', googleApp);
    const state = (await b.opened).searchParams.get('state');
    b.callback('code=invalid&state=' + state);
    await assert.rejects(result, /^Error: mail_auth$/);
  }
});

test('Cancel, denial, timeout, browser failure and bind failure all release the listener', async () => {
  for (const mode of ['abort', 'denied', 'timeout', 'browser', 'listen']) {
    const controller = new AbortController();
    const {client, server, opened, callback} = browser(assert.fail, {
      ...(mode === 'timeout' && {callbackTimeout: 10}),
      ...(mode === 'browser' && {openExternal: async () => { throw Error('private error'); }}),
    });
    const result = client.authorize('microsoft', microsoftApp, {signal: controller.signal});
    if (mode === 'listen') server.emit('error', Error('private listener error'));
    if (mode === 'abort') { await opened; controller.abort(); }
    if (mode === 'denied') callback('error=access_denied&state=' + (await opened).searchParams.get('state'));
    await assert.rejects(result, ['browser', 'listen'].includes(mode) ? /^Error: mail_offline$/ : /^Error: mail_cancelled$/);
    assert.ok(server.closed && server.released);
  }
});

test('A stale access token refreshes once across simultaneous reads and rotates the saved grant', async () => {
  const active = account('microsoft');
  let attempts = 0;
  const api = mock(async (url, opts) => {
    if (url === microsoftToken) {
      ++attempts;
      const fields = new URLSearchParams(opts.body);
      assert.equal(fields.get('grant_type'), 'refresh_token');
      assert.equal(fields.get('refresh_token'), 'refresh-test');
      assert.equal(fields.has('client_secret'), false);
      return grant({access_token: 'new-access', refresh_token: 'new-refresh'});
    }
    if (opts.headers.Authorization === 'Bearer access-test') return reply({}, 401);
    return reply({value: []});
  });
  const rows = await Promise.all([api.list(active), api.list(active)]);
  assert.deepEqual(rows, [[], []]);
  assert.equal(attempts, 1);
  assert.equal(active.refreshToken, 'new-refresh');
  assert.equal(active.accessToken, 'new-access');
});

test('Expired and revoked grants surface only stable error codes', async () => {
  for (const [reason, code] of [['invalid_grant', 'mail_auth'], ['invalid_client', 'mail_oauth_config'],
    ['temporarily_unavailable', 'mail_offline']]) {
    const api = mock(() => reply({error: reason, error_description: 'sensitive'}, 400));
    await assert.rejects(api.list({...account(), expiresAt: 0}), {message: code});
  }
  const expired = {...account(), expiresAt: 0};
  const refreshed = mock(url => url === googleToken ? grant({refresh_token: undefined}) : reply({}));
  assert.deepEqual(await refreshed.list(expired), []);
  assert.equal(expired.refreshToken, 'refresh-test');
  await assert.rejects(mock(assert.fail).list({...expired, accessToken: null, refreshToken: ''}), /mail_auth/);
  await assert.rejects(mock(() => { throw Error('contains private data'); }).list(expired), {message: 'mail_offline'});
  await assert.rejects(mock(assert.fail).list(expired, {signal: AbortSignal.abort()}), /mail_cancelled/);
});

const encoded = value => Buffer.from(value).toString('base64url');
const gmailMessage = (id, fields = {}) => ({
  id, internalDate: String(now), labelIds: ['INBOX', 'UNREAD'], snippet: '研发 &amp; 生产。第二句。',
  payload: {headers: [{name: 'Subject', value: '=?UTF-8?B?' + Buffer.from('进展').toString('base64') + '?='},
    {name: 'From', value: 'Sender <sender@example.org>'}]}, ...fields,
});
const outlookMessage = (id, fields = {}) => ({
  id, receivedDateTime: new Date(now).toISOString(), subject: 'Request', isRead: false,
  bodyPreview: 'Первое предложение. Второе.', from: {emailAddress: {name: 'Sender', address: 'sender@example.org'}},
  ...fields,
});

test('Gmail polls inbox and unread IDs and retrieves metadata only for uncached IDs', async () => {
  const calls = [];
  const api = mock(url => {
    calls.push(url);
    if (url.includes('labelIds=UNREAD')) return reply({messages: [{id: 'new'}]});
    if (url.includes('labelIds=INBOX')) return reply({messages: [{id: 'old'}, {id: 'new'}, {id: 'gone'}]});
    if (url.includes('/gone?')) return reply({}, 404);
    const data=gmailMessage('new');
    data.payload.parts=[{parts:[{filename:'invoice.pdf'}]}];
    return reply(data);
  });
  const previous = [{id: 'old', subject: 'Earlier', from: 'A', date: now - 800, snippet: 'Hello.',
    unread: true, body: 'No cached body here', extra: 'secret'}];
  const messages = await api.list(account(), {previous});
  assert.equal(calls.length, 4);
  assert.equal(calls[0], google + '/messages?labelIds=INBOX&maxResults=20&fields=messages(id)');
  assert.equal(calls[1], google + '/messages?labelIds=INBOX&labelIds=UNREAD&maxResults=20&fields=messages(id)');
  assert.ok(calls.slice(2).every(url => /^\/gmail\/v1\/users\/me\/messages\/(new|gone)$/.test(new URL(url).pathname) &&
    new URL(url).searchParams.get('fields').includes('payload(headers,filename,parts(filename') && !url.includes('body')));
  assert.deepEqual(messages, [
    {id: 'new', date: now, subject: '进展', from: 'Sender <sender@example.org>', snippet: '研发 & 生产。', unread: true,hasAttachments:true},
    {id: 'old', date: now - 800, subject: 'Earlier', from: 'A', snippet: 'Hello.', unread: false},
  ]);
});

test('Graph first page and later polls keep only newest summaries and ignore arbitrary nextLink', async () => {
  const active = account('microsoft'), urls = [];
  const api = mock(url => {
    urls.push(url);
    if (urls.length === 1) return reply({value: [
      outlookMessage('AA==', {receivedDateTime: new Date(now - 100).toISOString()}), outlookMessage('BB==')],
      '@odata.nextLink': 'https://untrusted.invalid'});
    if (urls.length === 2) return reply({value: [{id: 'CC=='}, {id: 'BB==', isRead: true}]});
    return reply(outlookMessage('CC==', {receivedDateTime: new Date(now + 1000).toISOString()}));
  });
  const previous = await api.list(active, {limit: 2});
  assert.equal(urls[0], graph + '/mailFolders/inbox/messages?$orderby=receivedDateTime%20desc&$top=2&$select=id,subject,from,receivedDateTime,bodyPreview,isRead,hasAttachments');
  assert.deepEqual(previous.map(row => row.id), ['BB==', 'AA==']);
  assert.equal(previous[0].snippet, 'Первое предложение.');
  const result = await api.list(active, {previous});
  assert.equal(urls.length, 3);
  assert.ok(urls[1].endsWith('&$select=id,isRead'));
  assert.ok(urls[2].startsWith(graph + '/messages/CC%3D%3D?'));
  assert.deepEqual(result.map(row => [row.id, row.unread]), [['CC==', true], ['BB==', false]]);
});

test('Gmail prefers inline plain text, decodes charsets, skips attachments and strips active HTML', async () => {
  const html = '<html><head><title>hide</title></head><body><p>你好 &amp; Hi!</p><img src="https://untrusted.invalid">' +
    '<a href="https://untrusted.invalid">Link</a><script>hidden()</script><style>css</style></body></html>';
  const alternative = {mimeType: 'multipart/alternative', parts: [
    {mimeType: 'text/html', body: {data: encoded(html)}},
    {mimeType: 'text/plain', headers: [{name: 'Content-Type', value: 'text/plain; charset=windows-1251'}],
      body: {data: Buffer.from([207, 240, 232, 226, 229, 242]).toString('base64url')}},
  ]};
  const payload = {mimeType: 'multipart/mixed', parts: [
    {mimeType: 'text/plain', filename: 'secret.txt', body: {data: encoded('secret')}},
    {mimeType: 'text/plain', headers: [{name: 'Content-Disposition', value: 'attachment'}], body: {data: encoded('secret')}},
    {mimeType: 'text/plain', body: {attachmentId: 'attachment'}}, alternative,
  ]};
  const calls = [], api = mock(url => { calls.push(url); return reply(gmailMessage('id', {payload})); });
  assert.equal((await api.read(account(), 'id')).body, 'Привет');
  alternative.parts.pop();
  assert.equal((await api.read(account(), 'id')).body, '你好 & Hi!\n\nLink');
  assert.equal(calls.length, 2);
  assert.ok(calls.every(url => url.startsWith(google + '/messages/id?format=full&')));
});

test('Gmail nested mixed parts expose both embedded and remote files without fetching them in the reader',async()=>{
  const binary=Buffer.from([0,1,0,254,255,22,33]), small=Buffer.from('跨语言\r\n'), active=account(), calls=[];
  const payload={mimeType:'multipart/mixed',parts:[
    {mimeType:'multipart/related',parts:[
      {mimeType:'text/plain',body:{data:encoded('Letter')}},
      {mimeType:'image/jpeg',headers:[{name:'Content-ID',value:'<sig>'},
        {name:'Content-Disposition',value:'inline'}],body:{attachmentId:'not-needed'}},
      {mimeType:'application/zip',filename:'资料.zip',body:{size:binary.length,attachmentId:'a_09-xyz'}},
    ]},
    {mimeType:'text/plain',headers:[{name:'Content-Disposition',value:'attachment; filename="data.txt"'}],
      body:{size:small.length,data:encoded(small)}},
    {mimeType:'application/pdf',filename:'empty.pdf',body:{size:0,data:''}},
  ]};
  const api=mock((url,opts)=>{
    calls.push({url,opts});
    return calls.length===1?reply(gmailMessage('abc',{payload})):reply({size:binary.length,data:encoded(binary)});
  });
  const msg=await api.read(active,'abc');
  assert.equal(msg.body,'Letter');
  assert.deepEqual(msg.attachments.map(a=>a.name),['资料.zip','data.txt','empty.pdf']);
  assert.equal(calls.length,1);
  const received=[];
  for(const file of msg.attachments)await api.download(active,msg.id,file,{write:chunk=>received.push(chunk)});
  assert.deepEqual(received,[binary,small,Buffer.alloc(0)]);
  assert.equal(calls.length,2);
  assert.equal(calls[1].url,google+'/messages/abc/attachments/a_09-xyz');
  assert.equal(calls[1].opts.redirect,'error');
  assert.equal(calls[1].opts.method,'GET');
  assert.equal(calls[1].opts.credentials,'omit');
  for(const data of ['*', 'abcde', 'a==', 'AAAA=','ABCD']){
    await assert.rejects(api.download(active,'abc',{data,size:10},{write:assert.fail}),{message:'mail_file_invalid'});
  }
  for(const key of ['..','../b','?url=file:','https://invalid.test/x']){
    await assert.rejects(api.download(active,'abc',{key},{write:assert.fail}),{message:'mail_invalid'});
  }
  assert.equal(calls.length,2);
});

test('a long conversation does not hide Gmail files in a body-only or whole-message overflow',async()=>{
  const active=account(), document={filename:'budget.xlsx',mimeType:'application/octet-stream',body:{size:3,attachmentId:'a1'}};
  for(const huge of [true,false]){
    const calls=[];
    const api=mock(url=>{
      calls.push(url);
      if(calls.length===1&&huge)return new Response('{}',{headers:{'content-length':'3500000'}});
      if(url.endsWith('/attachments/a1'))return reply({size:3,data:encoded('abc')});
      return reply(gmailMessage('m1',{payload:{mimeType:'multipart/mixed',parts:[
        {mimeType:'text/html',body:huge?{}:{data:encoded('x'.repeat(262145))}},document]}}));
    });
    const msg=await api.read(active,'m1');
    assert.equal(msg.bodyTooLarge,true);
    assert.equal(msg.body,'');
    assert.equal(msg.attachments[0].name,'budget.xlsx');
    assert.equal(calls.length,huge?2:1);
    if(huge)assert.match(calls[1],/body\(size,attachmentId\)/);
    const downloaded=[];
    await api.download(active,'m1',msg.attachments[0],{write:data=>downloaded.push(data)});
    assert.equal(Buffer.concat(downloaded).toString(),'abc');
  }
});

test('Graph pages file metadata and streams only the requested attachment from the original account',async()=>{
  const calls=[], active=account('microsoft'), route=graph+'/messages/m/attachments', binary=Buffer.from([0,255,173]);
  const msg=outlookMessage('m',{body:{contentType:'text',content:'safe'},hasAttachments:true});
  const api=mock((url,options)=>{
    calls.push({url,options});
    if(!url.startsWith(route))return reply(msg);
    if(url===route+'/af%2B%3D/$value')return new Response(binary);
    if(url.includes('$skip=1'))return reply({value:[{id:'ref',name:'Drive item','@odata.type':'#microsoft.graph.referenceAttachment'}]});
    return reply({value:[{name:'icon',isInline:true},{id:'af+=',name:'a.zip',size:binary.length}],
      '@odata.nextLink':route+'?$skip=1'});
  });
  const opened=await api.read(active,'m');
  assert.deepEqual(opened.attachments.map(a=>a.name),['a.zip','Drive item']);
  assert.ok(!calls[1].url.includes('contentBytes'));
  assert.equal(calls.length,3);
  assert.equal(opened.attachments[1].unavailable,true);
  const data=[];
  await api.download(active,'m',opened.attachments[0],{write:chunk=>data.push(chunk)});
  assert.equal(calls[3].url,route+'/af%2B%3D/$value');
  assert.deepEqual(Buffer.concat(data),binary);
  assert.equal(calls[3].options.headers.Accept,'*/*');
  const broken=mock(url=>url.startsWith(route)?reply({value:[],'@odata.nextLink':'https://example.invalid/other'}):reply(msg));
  const partial=await broken.read(active,'m');
  assert.equal(partial.body,'safe');
  assert.equal(partial.fileListError,true);
});

test('Graph requests original content, parses HTML locally and leaves read flags to the explicit operation', async () => {
  const calls = [];
  const api = mock((url, opts) => {
    calls.push({url, opts});
    const body = calls.length === 1 ? {contentType: 'text', content: 'A\r\nB\u0000'} :
      {contentType: 'HTML', content: '<p>Plain only</p><img src="https://untrusted.invalid/x">'};
    return reply(outlookMessage('id', {body}));
  });
  const active = account('microsoft');
  assert.equal((await api.read(active, 'id')).body, 'A\nB');
  assert.equal((await api.read(active, 'id')).body, 'Plain only');
  assert.equal(calls.length, 2);
  for (const {url, opts} of calls) {
    assert.ok(url.startsWith(graph + '/messages/id?'));
    assert.equal(opts.method, 'GET');
    assert.equal(opts.headers.Prefer, undefined);
  }
});

test('Malformed IDs, oversized content, missing mail, redirects and quota errors fail closed', async () => {
  const active = account();
  for (const id of ['..', 'https://untrusted.invalid', '%2FsendMail', '/sendMail', 'id?extra', 'id\r\n', ''])
    await assert.rejects(mock(assert.fail).read(active, id), {message: 'mail_invalid'});
  for (const [response, expected] of [
    [reply({}, 404), 'mail_missing'], [reply({}, 429), 'mail_offline'], [reply({}, 307), 'mail_offline'],
    [reply({error: {errors: [{reason: 'userRateLimitExceeded'}]}}, 403), 'mail_offline'],
    [reply({id: 'different'}), 'mail_missing'], [new Response('secret', {headers: {'Content-Length': '9000000'}}), 'mail_large'],
    [new Response('x'.repeat(2 * 1024 * 1024 + 1)), 'mail_large'],
    [reply(gmailMessage('id', {payload: {mimeType: 'text/plain', body: {data: encoded('x'.repeat(262145))}}})), 'mail_large'],
  ]) await assert.rejects(mock(() => response).read(active, 'id'), {message: expected});
});

const message = {to: 'one+test@example.org', subject: '交付 Письмо', body: 'Hello\n你好\nПривет'};
test('Gmail sends exactly one RFC 2047 subject and one UTF-8 body, Graph sends only Text', async () => {
  const sent = [];
  const api = mock((url, opts) => {
    sent.push({url, opts});
    return url === graph + '/sendMail' ? new Response(null, {status: 202}) : reply({id: 'submitted'});
  });
  assert.equal(await api.send(account(), message), true);
  assert.equal(sent[0].url, google + '/messages/send');
  const mail = Buffer.from(JSON.parse(sent[0].opts.body).raw, 'base64url').toString();
  const [headers, data] = mail.split('\r\n\r\n');
  assert.match(headers, /^From: tester@example.org\r\nTo: one\+test@example.org\r\nSubject: =\?UTF-8\?B\?/);
  assert.equal(Buffer.from(headers.match(/\?B\?([^?]+)\?=/)[1], 'base64').toString(), message.subject);
  assert.equal(Buffer.from(data, 'base64').toString(), message.body.replaceAll('\n', '\r\n'));
  assert.equal(await api.send(account('microsoft'), message), true);
  assert.deepEqual(JSON.parse(sent[1].opts.body), {message: {
    subject: message.subject, body: {contentType: 'Text', content: message.body},
    toRecipients: [{emailAddress: {address: message.to}}],
  }});
  assert.equal(sent.length, 2);
  assert.ok(sent.every(s => s.opts.method === 'POST' && s.opts.headers['Content-Type'] === 'application/json'));
});

test('mail changes are scoped to an exact message and explicit trash, never a permanent delete', async () => {
  const calls=[];
  const api=mock((url,opts)=>{
    calls.push([url,opts.method,JSON.parse(opts.body)]);
    return reply({id:'id'},url.endsWith('/move')?201:200);
  });
  await assert.rejects(api.markRead(account(),'id'),/mail_auth/);
  await assert.rejects(api.trash(account(),'id'),/mail_auth/);
  for(const provider of ['google','microsoft']){
    const current={...account(provider),manage:true};
    await api.markRead(current,'id');
    await api.trash(current,'id');
    await assert.rejects(api.trash(current,'../other'),/mail_invalid/);
  }
  assert.deepEqual(calls,[
    [google+'/messages/id/modify','POST',{removeLabelIds:['UNREAD']}],
    [google+'/messages/id/trash','POST',{}],
    [graph+'/messages/id?$select=id,isRead','PATCH',{isRead:true}],
    [graph+'/messages/id/move','POST',{destinationId:'deleteditems'}],
  ]);
});
test('contact sync is optional, paginated and never takes a provider token off origin',async()=>{
  const calls=[];
  const api=mock((url,options)=>{
    calls.push(url);
    assert.equal(options.method,'GET');
    assert.equal(options.redirect,'error');
    if(url.startsWith(graph))return reply({value:[{displayName:'Alex',emailAddresses:[{address:'alex@example.org'}]}]});
    assert.equal(new URL(url).origin,'https://people.googleapis.com');
    if(calls.length===1)return reply({connections:[{names:[{displayName:'Ada'}],emailAddresses:[{value:'ada@example.org'},{value:'\r\nunsafe'}]}],
      nextPageToken:'abc&fields=malformed'});
    assert.equal(new URL(url).searchParams.get('pageToken'),'abc&fields=malformed');
    return reply({connections:[{emailAddresses:[{value:'other@example.org'}]}]});
  });
  await assert.rejects(api.contacts(account()),/mail_auth/);
  assert.deepEqual((await api.contacts({...account(),contacts:true})).entries,[
    {name:'Ada',email:'ada@example.org'},{name:'',email:'other@example.org'}]);
  const outlook={...account('microsoft'),contacts:true};
  assert.deepEqual((await api.contacts(outlook)).entries,[{name:'Alex',email:'alex@example.org'}]);
  let attempts=0;
  const untrusted=mock(()=>{attempts++;return reply({value:[],'@odata.nextLink':'https://example.org/v1.0/me/contacts?$skip=1'});});
  await assert.rejects(untrusted.contacts(outlook),/mail_invalid/);
  assert.equal(attempts,1);
});
test('old Gmail credentials remain readable after token renewal without gaining write or contact access',async()=>{
  const active={...account(),expiresAt:0};
  const api=mock(url=>url===googleToken?
    grant({scope:'https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send'}):reply({messages:[]}));
  assert.deepEqual(await api.list(active),[]);
  assert.equal(active.manage,false);
  assert.equal(active.contacts,false);
});
test('Gmail message keeps its original layout, Reply-To and thread without copying credentials or attachments',async()=>{
  const html='<h2>News</h2><p>Details</p><a href="https://example.org/meet">Agenda</a>';
  const source=gmailMessage('mid',{threadId:'t1',payload:{mimeType:'multipart/alternative',
    headers:[{name:'Reply-To',value:'Team <team@example.org>'},{name:'Message-ID',value:'<m.1@example.org>'}],
    parts:[{mimeType:'text/plain',body:{data:encoded('Details')}},{mimeType:'text/html',body:{data:encoded(html)}}]}});
  const calls=[];
  const api=mock((url,options)=>{
    if(options.method==='GET')return reply(source);
    calls.push(JSON.parse(options.body));
    return reply({id:'sent'});
  });
  const active=account(),opened=await api.read(active,'mid');
  assert.equal(opened.body,'Details');
  assert.equal(opened.replyTo,'team@example.org');
  assert.equal(opened.rich[0].tag,'h2');
  assert.deepEqual(opened.links,['https://example.org/meet']);
  assert.ok(!JSON.stringify(opened.rich).includes('https://'));
  await api.send(active,{to:opened.replyTo,subject:'Re: News',body:'Ok'},{reply:opened});
  assert.equal(calls[0].threadId,'t1');
  assert.match(Buffer.from(calls[0].raw,'base64url').toString(),/In-Reply-To: <m\.1@example.org>\r\nReferences: <m\.1@example.org>/);
});
test('Reject header injection, multiple recipients, attachments, long messages and uncertain sends without retry', async () => {
  for (const provider of ['google', 'microsoft']) {
    const active = account(provider);
    for (const fields of [
      {to: 'first@example.org,other@example.org'}, {to: 'person <a@example.org>'}, {to: 'a@example.org\nBcc:b@example.org'},
      {subject: 'Title\r\nBCC: second@example.org'}, {body: ''}, {attachments: []}, {cc: 'extra@example.org'},
    ]) await assert.rejects(mock(assert.fail).send(active, {...message, ...fields}), {message: 'mail_invalid'});
    for (const fields of [{subject: 'a'.repeat(201)}, {body: '中'.repeat(20001)}])
      await assert.rejects(mock(assert.fail).send(active, {...message, ...fields}), {message: 'mail_large'});
    for (const status of [provider === 'microsoft' ? 200 : 202, 503, 429, 401]) {
      let count = 0;
      const api = mock(() => { count++; return reply({details: 'sensitive'}, status); });
      await assert.rejects(api.send(active, message), {message: status === 401 ? 'mail_auth' : 'mail_send'});
      assert.equal(count, 1);
    }
  }
});
