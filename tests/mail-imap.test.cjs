'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {EventEmitter, once} = require('node:events');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const tls = require('node:tls');
const {createImap} = require('../ui/app/mail-imap.cjs');
const requireMail = require('node:module').createRequire(path.resolve(__dirname,'../ui/eisland/package.json'));
function installed(...names) {
  try { for (const name of names) requireMail.resolve(name); return true; }
  catch { return false; }
}
const needsMail = {skip:!installed('imapflow','mailparser','nodemailer') && 'eIsland mail dependencies are not installed'};

const account = {email:'test@example.org', imapHost:'imap.example.org', smtpHost:'smtp.example.org',
  password:'synthetic-only'};
const draft = {to:'other@example.org', subject:'测试', body:'第一行\n第二行'};
const is = message => error => error?.message === message && !error.cause;
const text = {type:'text/plain', encoding:'8bit', parameters:{charset:'utf-8'}};
const metadata = (uid, structure = text) => ({uid, flags:new Set(), bodyStructure:structure,
  envelope:{subject:'Topic ' + uid, from:[{name:'Sender', address:'test@example.org'}],
    date:new Date(Date.UTC(2026,11,20,10,uid))}});
const content = (uid, key, body) => ({uid, bodyParts:new Map([[key, Buffer.from(body)]])});

function fake(overrides = {}) {
  const calls = [];
  class Client extends EventEmitter {
    constructor(options) {
      super();
      this.log = {options, closed:0, logout:0, fetch:[]};
      calls.push(this.log);
      Object.assign(this, overrides);
    }
    async connect() {}
    async *fetch(...args) { yield* await this.fetchAll(...args); }
    async mailboxOpen(name, options) {
      this.log.open = {name, options};
      return {exists:100, uidValidity:45n};
    }
    async logout() { this.log.logout++; }
    close() { this.log.closed++; }
  }
  return {calls, ImapFlow:Client};
}
test('IMAP uses UIDVALIDITY, Seen and explicit MOVE only to the special Trash mailbox', async () => {
  const calls = [];
  const changes = {
    async messageFlagsAdd(...args){calls.push(args);return true;},
    async messageMove(...args){calls.push(args);return true;},
    async list(){return [{path:'Unsafe'}, {path:'Deleted',specialUse:'\\Trash'}];}
  };
  const server=fake({...changes,capabilities:new Map([['MOVE',true]])});
  const mail=createImap(server);
  await assert.rejects(mail.markRead(account,'46:7'),is('mail_missing'));
  await mail.markRead(account,'45:7');
  await mail.trash(account,'45:7');
  assert.deepEqual(calls,[[7,['\\Seen'],{uid:true}],[7,'Deleted',{uid:true}]]);
  assert.ok(server.calls.every(entry=>entry.open.options.readOnly===false));
  await assert.rejects(createImap(fake(changes)).trash(account,'45:7'),is('mail_trash'));
  assert.equal(calls.length,2);
});
test('normalize permits only account fields, strict ports and a single sender; SMTP is optional', async () => {
  const mail = createImap();
  const input = {...account, smtpHost:'', sender:'injected', auth:{}, tls:{}, logger:true, file:'/etc/example'};
  assert.deepEqual(mail.normalize(input), {provider:'imap', ...account, user:account.email, imapSecure:true, imapPort:993,
    smtpHost:'', smtpPort:465, smtpSecure:true});
  const custom = mail.normalize({...account, imapPort:'143', smtpPort:'587', user:'login', password:' a b '});
  assert.equal(custom.imapSecure, false);
  assert.equal(custom.smtpSecure, false);
  assert.equal(custom.password, ' a b ');
  assert.equal(custom.user, 'login');
  for (const patch of [{email:'a@b.com,d@e.com'}, {email:'x@ example.org'}, {email:'Name <a@b.co>'},
    {email:'x\r\nBcc:y@example.org'}, {user:'a\npass'}, {password:''}, {password:'\x00'},
    {imapHost:'https://imap.example.org'}, {imapHost:'x:y@example.org'}, {smtpHost:'x/path'},
    {imapPort:0}, {smtpPort:65536}, {imapPort:'12.9'}, {imapSecure:'false'}, {smtpSecure:0}]) {
    assert.throws(() => mail.normalize({...account,...patch}), is('mail_invalid'));
  }
  await assert.rejects(mail.send(input, draft), is('mail_invalid'));
});

test('IMAP polls a bounded read-only page and requests only newly arrived text snippets by UID', async () => {
  const root = {type:'multipart/mixed', childNodes:[
    {...text, part:'1', disposition:'attachment'}, {type:'message/rfc822', childNodes:[{...text, part:'2.1'}]},
    {type:'multipart/alternative', childNodes:[{type:'text/html', part:'3.1'}, {...text, part:'3.2'}]},
  ]};
  const server = fake({async fetchAll(range, query, options) {
    this.log.fetch.push({range, query, options});
    if (query.bodyParts) {
      const {key, maxLength} = query.bodyParts[0];
      assert(maxLength <= 4096);
      return range.map(id => content(id, key, '预览' + id + '。下一句。'));
    }
    if (query.envelope) return options?.uid ? [metadata(3)] : [metadata(1, root), metadata(2, root)];
    return [{uid:2, flags:new Set(['\\Seen'])}, {uid:3, flags:new Set()}];
  }});
  const mail = createImap({...server, simpleParser:async bytes => ({text:bytes.toString().split('\r\n\r\n')[1]})});
  const first = await mail.list({...account, imapSecure:false}, {limit:300});
  const log = server.calls[0];
  assert.equal(log.options.doSTARTTLS, true);
  assert.equal(log.options.tls.rejectUnauthorized, true);
  assert.equal(log.options.logger, false);
  assert.equal(log.options.disableBinary, true);
  assert.equal(log.options.port, 143);
  assert.deepEqual(log.open, {name:'INBOX', options:{readOnly:true}});
  assert.equal(log.fetch[0].range, '51:100');
  assert.equal(log.fetch[1].query.bodyParts[0].key, '3.2');
  assert.deepEqual(log.fetch[1].range, [1,2]);
  assert.equal(log.fetch.length, 2);
  assert.equal(log.closed, 1);
  assert.equal(log.logout, 1);
  assert.deepEqual(first.map(m => m.id), ['45:2','45:1']);
  assert.deepEqual(first[0], {id:'45:2', subject:'Topic 2', from:'Sender <test@example.org>',hasAttachments:true,
    date:Date.UTC(2026,11,20,10,2), snippet:'预览2。', unread:true});
  const next = await mail.list(account, {previous:first});
  assert.deepEqual(next.map(m => [m.id, m.snippet, m.unread]), [['45:3','预览3。',true], ['45:2','预览2。',false]]);
  const current = server.calls[1];
  assert.equal(current.options.secure, true);
  assert.equal(current.options.doSTARTTLS, undefined);
  assert.deepEqual(current.fetch[0], {range:'81:100', query:{uid:true, flags:true}, options:undefined});
  assert.deepEqual(current.fetch.slice(1).map(row => row.range), [[3],[3]]);
  await mail.list(account, {previous:next});
  assert.equal(server.calls[2].fetch.length, 1);
  for (const session of server.calls) for (const {query} of session.fetch) assert(!query.source);
});

test('read binds ID to UIDVALIDITY, fetches only a selected MIME section and returns plain text', needsMail, async () => {
  const html = '<html><p>Привет!</p><img src="https://example.invalid/image"><script>alert(7)</script></html>';
  const server = fake({async fetchOne(number, query, options) {
    this.log.fetch.push({number,query,options});
    if (number === 1) return false;
    if (number === 2) return metadata(number, {...text, size:2 * 1024 * 1024});
    if (number === 3) return metadata(number, {...text, parameters:{name:'file.txt'}});
    if (number === 4) return metadata(number, {...text, part:'1]\r\nA SEARCH ALL'});
    if (number === 5) return query.bodyParts ? content(number, 'text', 'a'.repeat(262145)) : metadata(number);
    if (number === 6) return query.bodyParts ? content(10, 'text', 'wrong UID') : metadata(number);
    if (number === 7) return query.bodyParts ? content(number, 'text', '=E4=B8=AD=E6=96=87') :
      metadata(number, {...text, encoding:'quoted-printable'});
    return query.bodyParts ? content(number, 'text', Buffer.from(html).toString('base64')) :
      metadata(number, {...text, type:'text/html', encoding:'base64'});
  }});
  const mail = createImap(server);
  for (const id of ['1','45:*','45:3,4','0:3','4:4294967296','1:4\r\nA STORE']) {
    await assert.rejects(mail.read(account, id), is('mail_missing'));
  }
  assert.equal(server.calls.length, 0);
  await assert.rejects(mail.read(account, '99:1'), is('mail_missing'));
  assert.equal(server.calls[0].fetch.length, 0);
  for (const id of ['45:1','45:6']) await assert.rejects(mail.read(account, id), is('mail_missing'));
  for (const id of ['45:2','45:5']) await assert.rejects(mail.read(account, id), is('mail_large'));
  for (const id of ['45:3','45:4']) {
    assert.equal((await mail.read(account,id)).body, '');
    assert.equal(server.calls.at(-1).fetch.length, 1);
  }
  assert.equal((await mail.read(account,'45:7')).body, '中文');
  const row = await mail.read(account,'45:8');
  assert.match(row.body, /Привет!/);
  assert.doesNotMatch(row.body, /<|alert\(7\)|base64|example.invalid/);
  assert.equal(row.snippet, 'Привет!');
  assert(!row.html && !row.attachments);
  for (const session of server.calls) {
    assert.equal(session.closed, 1);
    for (const {options,query} of session.fetch) {
      assert.equal(options.uid, true);
      assert(!query.source);
      if (query.bodyParts) assert(query.bodyParts[0].maxLength <= 1024 * 1024 + 1);
    }
  }
});

test('SMTP sends a single plain text envelope over required TLS and disallows injected recipients, attachments or headers', async () => {
  let options, message, closed = 0;
  const mail = createImap({createTransport:config => {
    options = config;
    return {async sendMail(input) { message = input; return {accepted:[input.to], rejected:[]}; }, close() { closed++; }};
  }});
  for (const patch of [{to:'x@example.org\r\nBcc:y@z.org'}, {to:['x@example.org']}, {to:{path:'/x'}},
    {to:'one@example.org,two@example.org'}, {to:'X <x@example.org>'}, {subject:'x\r\nCc:x'},
    {subject:'a\u202eb'}, {body:{href:'file:///x'}}, {attachments:[{path:'file'}]}, {html:'<img>'},
    {headers:{cc:'x'}}, {bcc:'x'}, {body:''}]) {
    await assert.rejects(mail.send(account, {...draft,...patch}), is('mail_invalid'));
  }
  await assert.rejects(mail.send(account, {...draft,body:'字'.repeat(20001)}), is('mail_large'));
  await assert.rejects(mail.send(account, {...draft,subject:'字'.repeat(201)}), is('mail_large'));
  assert.equal(options, undefined);
  assert.equal(await mail.send({...account, smtpSecure:false}, draft), true);
  assert.equal(options.requireTLS, true);
  assert.equal(options.tls.rejectUnauthorized, true);
  assert.equal(options.port, 587);
  assert.equal(options.forceAuth, true);
  assert(options.disableUrlAccess && options.disableFileAccess);
  assert.deepEqual(message, {from:account.email, to:draft.to, subject:draft.subject, text:draft.body,
    envelope:{from:account.email, to:[draft.to]}, disableFileAccess:true, disableUrlAccess:true});
  assert.equal(closed, 1);
  await mail.send(account, {...draft, subject:'📩'.repeat(200), body:'📩'.repeat(20000)});
  assert(options.secure);
  assert.equal(options.port, 465);
  assert.equal(closed, 2);
});

test('abort, timeout, transport errors and authentication failures release resources and expose only known errors', async () => {
  for (const [error, expected] of [[{code:'ETIMEDOUT'},'mail_offline'], [{code:'LiteralTooLarge'},'mail_large'],
    [{authenticationFailed:true},'mail_auth'], [{code:'ERR_TLS_CERT_ALTNAME_INVALID'},'mail_tls'], [{tlsFailed:true},'mail_tls']]) {
    const server = fake({async connect() { throw Object.assign(Error('private server detail'), error); }});
    await assert.rejects(createImap(server).list(account), is(expected));
    assert.equal(server.calls[0].closed, 1);
  }
  const waiting = fake({async connect() { return new Promise(() => {}); }});
  const abort = new AbortController();
  const mail = createImap({...waiting, timeout:50});
  const job = mail.list(account,{signal:abort.signal});
  abort.abort();
  await assert.rejects(job, is('mail_cancelled'));
  await assert.rejects(mail.list(account,{signal:abort.signal}), is('mail_cancelled'));
  assert.equal(waiting.calls.length, 1);
  await assert.rejects(mail.list(account), is('mail_offline'));
  assert(waiting.calls.every(row => row.closed === 1));
  for (const [code, expected] of [['EAUTH','mail_auth'],['ETLS','mail_tls'],['EENVELOPE','mail_send']]) {
    let closed = false;
    const smtp = createImap({createTransport:() => ({
      async sendMail() { throw Object.assign(Error('sensitive response'), {code}); }, close() { closed = true; },
    })});
    await assert.rejects(smtp.send(account,draft), is(expected));
    assert(closed);
  }
});

// A short-lived trust anchor scoped to this fixture only. The application has
// no per-account override for certificate checks or custom trust anchors.
function certificate(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'notch-mail-tls-'));
  t.after(() => {
    assert.equal(path.dirname(path.resolve(directory)), path.resolve(os.tmpdir()));
    assert.match(path.basename(directory), /^notch-mail-tls-[a-zA-Z0-9]+$/);
    fs.rmSync(directory, {recursive:true, force:true});
  });
  const ssl = process.platform === 'win32' && process.env.PATH.split(path.delimiter)
    .map(p => path.resolve(p,'../usr/bin/openssl.exe')).find(p => fs.existsSync(p));
  execFileSync(ssl || 'openssl', ['req','-x509','-newkey','ec','-pkeyopt','ec_paramgen_curve:P-256','-nodes',
    '-days','1','-subj','/CN=localhost','-addext','subjectAltName=IP:127.0.0.1','-keyout','key.pem','-out','cert.pem'],
    {cwd:directory, windowsHide:true, stdio:'pipe'});
  return {key:fs.readFileSync(path.join(directory,'key.pem')), cert:fs.readFileSync(path.join(directory,'cert.pem'))};
}
async function loopback(t, options, handler) {
  const sockets = new Set();
  const server = options ? tls.createServer(options, handler) : net.createServer(handler);
  server.on('connection', socket => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    for (const socket of sockets) socket.destroy();
    return new Promise(resolve => server.close(resolve));
  });
  return server.address().port;
}
function lines(socket, handle) {
  let buffer = '';
  socket.on('error', () => {});
  socket.on('data', chunk => {
    buffer += chunk.toString();
    let i;
    while ((i = buffer.indexOf('\r\n')) !== -1) {
      const line = buffer.slice(0, i);
      buffer = buffer.slice(i + 2);
      handle(line);
    }
  });
}
test('real IMAP and SMTP clients verify a loopback certificate, use EXAMINE and PEEK, then send plain text', needsMail, async t => {
  const options = certificate(t);
  const seen = [];
  const imapPort = await loopback(t, options, socket => {
    socket.write('* OK [CAPABILITY IMAP4rev1] loopback\r\n');
    lines(socket, line => {
      const [tag, cmd, sub] = line.split(' ');
      seen.push(cmd);
      if (cmd === 'LOGOUT') return socket.end('* BYE done\r\n' + tag + ' OK done\r\n');
      if (cmd === 'CAPABILITY') socket.write('* CAPABILITY IMAP4rev1\r\n');
      if (cmd === 'LIST') socket.write('* LIST () "/" "INBOX"\r\n');
      if (cmd === 'EXAMINE') socket.write('* FLAGS (\\Seen)\r\n* 1 EXISTS\r\n* OK [UIDVALIDITY 91] valid\r\n* OK [UIDNEXT 12] next\r\n');
      if (cmd === 'FETCH' || (cmd === 'UID' && sub === 'FETCH')) {
        if (line.includes('BODY.PEEK[TEXT]')) {
          seen.push('PEEK');
          socket.write('* 1 FETCH (UID 11 BODY[TEXT]<0> {12}\r\nHello world!)\r\n');
        } else {
          socket.write('* 1 FETCH (UID 11 FLAGS () INTERNALDATE "21-Dec-2026 11:00:00 +0000" ' +
            'ENVELOPE ("Mon, 21 Dec 2026 11:00:00 +0000" "Test" (("Sender" NIL "test" "example.org")) NIL NIL NIL NIL NIL NIL NIL) ' +
            'BODYSTRUCTURE ("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "7BIT" 12 1))\r\n');
        }
      }
      socket.write(tag + ' OK ' + (cmd === 'EXAMINE' ? '[READ-ONLY] ' : '') + 'done\r\n');
    });
  });
  let plain = false, delivered = false;
  const smtpPort = await loopback(t, options, socket => {
    let data = false;
    socket.write('220 localhost\r\n');
    lines(socket, line => {
      if (data && line !== '.') {
        if (/^content-type: text\/plain/i.test(line)) plain = true;
        return;
      }
      if (line === '.') { data = false; delivered = true; }
      if (line.startsWith('EHLO')) return socket.write('250-localhost\r\n250 AUTH PLAIN\r\n');
      if (line.startsWith('AUTH')) return socket.write('235 2.7.0 OK\r\n');
      if (line === 'DATA') { data = true; return socket.write('354 enter message\r\n'); }
      if (line === 'QUIT') return socket.end('221 Bye\r\n');
      socket.write('250 OK\r\n');
    });
  });
  const local = {...account, imapHost:'127.0.0.1', smtpHost:'127.0.0.1', imapPort, smtpPort};
  const untrusted = createImap({timeout:12000});
  await assert.rejects(untrusted.list(local), is('mail_tls'));
  await assert.rejects(untrusted.send(local, draft), is('mail_tls'));
  assert.deepEqual(seen, []);
  assert(!delivered);
  const mail = createImap({timeout:4000, ca:options.cert});
  const [row] = await mail.list(local);
  assert.equal(row.id, '91:11');
  assert.equal(row.snippet, 'Hello world!');
  assert.equal(row.unread, true);
  assert.equal((await mail.read(local,row.id)).body, 'Hello world!');
  assert.equal(seen.filter(x => x === 'EXAMINE').length, 2);
  assert.equal(seen.filter(x => x === 'PEEK').length, 2);
  assert(!seen.includes('SELECT') && !seen.includes('STORE'));
  assert.equal(await mail.send(local, draft), true);
  assert(plain && delivered);
});
test('IMAP downloads the selected section over TLS in chunks and preserves non-UTF8 bytes', needsMail, async t => {
  const options = certificate(t);
  const raw = Buffer.alloc(236571, Buffer.from([0,255,128,65,13,10,190]));
  const coded = raw.toString('base64').match(/.{1,76}/g).join('\r\n');
  const mime = 'Content-Type: application/octet-stream\r\nContent-Transfer-Encoding: base64\r\n' +
    'Content-Disposition: attachment; filename="project.dat"\r\n\r\n';
  const ranges = [];
  const imapPort = await loopback(t,options,socket=>{
    socket.write('* OK [CAPABILITY IMAP4rev1] loopback\r\n');
    lines(socket,line=>{
      const [tag,cmd,sub] = line.split(' ');
      if (cmd === 'LOGOUT') return socket.end('* BYE done\r\n' + tag + ' OK done\r\n');
      if (cmd === 'CAPABILITY') socket.write('* CAPABILITY IMAP4rev1\r\n');
      if (cmd === 'LIST') socket.write('* LIST () "/" "INBOX"\r\n');
      if (cmd === 'EXAMINE') socket.write('* FLAGS (\\Seen)\r\n* 1 EXISTS\r\n* OK [UIDVALIDITY 91] valid\r\n* OK [UIDNEXT 12] next\r\n');
      if (cmd === 'UID' && sub === 'FETCH') {
        const range = /BODY\.PEEK\[2\]<(\d+)\.(\d+)>/.exec(line);
        if (range) {
          const start = Number(range[1]), part = coded.slice(start,start+Number(range[2]));
          ranges.push(start);
          socket.write('* 1 FETCH (UID 11 RFC822.SIZE '+(coded.length+500)+' '+
            (line.includes('BODY.PEEK[2.MIME]')?'BODY[2.MIME] {'+mime.length+'}\r\n'+mime+' ':'')+
            'BODY[2]<'+start+'> {'+part.length+'}\r\n'+part+')\r\n');
        } else if (line.includes('BODY.PEEK[1]')) {
          socket.write('* 1 FETCH (UID 11 BODY[1]<0> {5}\r\nhello)\r\n');
        } else {
          socket.write('* 1 FETCH (UID 11 FLAGS () BODYSTRUCTURE (("TEXT" "PLAIN" NIL NIL NIL "7BIT" 5 1)'+
            '("APPLICATION" "OCTET-STREAM" NIL NIL NIL "BASE64" '+coded.length+
            ' NIL ("attachment" ("filename" "project.dat"))) "MIXED"))\r\n');
        }
      }
      socket.write(tag+' OK '+(cmd==='EXAMINE'?'[READ-ONLY] ':'')+'done\r\n');
    });
  });
  const local={...account,imapHost:'127.0.0.1',imapPort};
  const imap=createImap({timeout:5000,ca:options.cert});
  const msg=await imap.read(local,'91:11');
  assert.equal(msg.body,'hello');
  assert.equal(msg.attachments[0].name,'project.dat');
  assert.deepEqual(ranges,[]);
  const chunks=[];
  await assert.rejects(imap.download(local,'99:11',msg.attachments[0],{write:assert.fail}),is('mail_missing'));
  await assert.rejects(imap.download(local,'91:11',{key:'2]\r\nA SEARCH ALL'},{write:assert.fail}),is('mail_invalid'));
  await imap.download(local,msg.id,msg.attachments[0],{write:chunk=>chunks.push(chunk)});
  assert.deepEqual(ranges,[0,262144]);
  assert.ok(raw.equals(Buffer.concat(chunks)));
});

test('a loopback server without STARTTLS receives neither credentials nor mail', needsMail, async t => {
  let attempted = false;
  const imapPort = await loopback(t, null, socket => {
    socket.write('* OK [CAPABILITY IMAP4rev1] ready\r\n');
    lines(socket, line => {
      if (/\b(LOGIN|AUTHENTICATE)\b/i.test(line)) attempted = true;
      socket.write('* CAPABILITY IMAP4rev1\r\n' + line.split(' ')[0] + ' OK done\r\n');
    });
  });
  const smtpPort = await loopback(t, null, socket => {
    socket.write('220 loopback\r\n');
    lines(socket, line => {
      if (/^(AUTH|MAIL|DATA)/.test(line)) attempted = true;
      socket.write(line.startsWith('EHLO') ? '250 AUTH PLAIN\r\n' : '502 unsupported\r\n');
    });
  });
  const local = {...account, imapHost:'127.0.0.1', imapPort, imapSecure:false,
    smtpHost:'127.0.0.1', smtpPort, smtpSecure:false};
  const mail = createImap({timeout:4000});
  await assert.rejects(mail.list(local), is('mail_tls'));
  await assert.rejects(mail.send(local, draft), is('mail_tls'));
  assert.equal(attempted, false);
});
test('cancelling an active SMTP handshake closes the underlying socket', {...needsMail, timeout:10000}, async t => {
  const ready = Promise.withResolvers();
  const port = await loopback(t, null, socket => {
    socket.on('error', () => {});
    socket.resume();
    ready.resolve(socket);
  });
  const controller = new AbortController();
  const sending = createImap().send({...account, smtpHost:'127.0.0.1', smtpPort:port}, draft, {signal:controller.signal});
  const socket = await ready.promise;
  const closed = new Promise(resolve => socket.once('close', resolve));
  controller.abort();
  await assert.rejects(sending, is('mail_cancelled'));
  await closed;
});
