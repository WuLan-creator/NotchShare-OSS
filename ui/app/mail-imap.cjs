'use strict';

const {createRequire} = require('node:module');
const net = require('node:net');
const path = require('node:path');
const {domainToASCII} = require('node:url');
const {bodyText, summary, reference, address: validAddress} = require('./mail-provider.cjs');
const {layout} = require('./mail-rich.cjs');
const {MAX_FILES, MAX_BYTES} = require('./mail-attachments.cjs');

// Keep the mail stack out of the startup path when no mailbox has been added.
const mailRequire = createRequire(path.resolve(__dirname, '../eisland/package.json'));
const MAX_ITEMS = 50;
const PREVIEW_BYTES = 4096;
const MAX_PART = 1024 * 1024;
const control = /[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/;
const fields = {uid:true, flags:true, envelope:true, internalDate:true, bodyStructure:true};

function invalid() { throw Error('mail_invalid'); }
function line(value, max) {
  if (typeof value !== 'string' || value.length > max || control.test(value)) invalid();
  return value.trim();
}
function host(value) {
  const raw = line(value, 253);
  if (net.isIP(raw)) return raw;
  if (!raw || /[\s:/\\@?#%\[\]]/.test(raw)) invalid();
  const name = domainToASCII(raw);
  if (!name || name.length > 253 || !name.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))) invalid();
  return name;
}
function address(value) {
  const [local, domain, ...rest] = line(value, 254).split('@');
  if (!domain || rest.length || local.length > 64 || !/^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*$/i.test(local)) invalid();
  if (/\s/.test(domain)) invalid();
  const name = host(domain);
  if (!name.includes('.') || net.isIP(name) || local.length + name.length > 253) invalid();
  return local + '@' + name;
}
function port(value, fallback) {
  if (value == null || value === '') return fallback;
  if (typeof value === 'string' && /^\d{1,5}$/.test(value)) value = Number(value);
  if (!Number.isInteger(value) || value < 1 || value > 65535) invalid();
  return value;
}
function normalize(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) invalid();
  const email = address(input.email);
  const user = line(input.user ?? '', 320) || email;
  const password = input.password;
  if (!line(password, 4096)) invalid();
  const imapSecure = input.imapSecure ?? (Number(input.imapPort) !== 143);
  const smtpSecure = input.smtpSecure ?? (Number(input.smtpPort) !== 587);
  if (typeof imapSecure !== 'boolean' || typeof smtpSecure !== 'boolean') invalid();
  const smtpHost = line(input.smtpHost ?? '', 253);
  return {provider:'imap', email, user, password, imapHost:host(input.imapHost),
    imapPort:port(input.imapPort, imapSecure ? 993 : 143), imapSecure,
    smtpHost:smtpHost ? host(smtpHost) : '', smtpPort:port(input.smtpPort, smtpSecure ? 465 : 587), smtpSecure};
}

// Do not forward server text, MIME content, connection options or login details.
function failure(error, fallback) {
  const code = String(error?.code || '');
  if (/^mail_(invalid|auth|offline|tls|missing|send|large|cancelled|trash|locked|file_(large|invalid|save))$/.test(error?.message)) return Error(error.message);
  if (error?.tlsFailed || /TLS|CERT|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|ISSUER/.test(code) ||
      /certificate|starttls|tls handshake/i.test(error?.message)) return Error('mail_tls');
  if (error?.authenticationFailed || code === 'EAUTH' || [534,535].includes(error?.responseCode)) return Error('mail_auth');
  if (/TooLarge|TooMany|MAX_IMAP|DownloadOverflow/.test(code)) return Error('mail_large');
  if (/^(E(CONN|NET|HOST|TIMED?OUT|PIPE|AI_AGAIN|NOTFOUND|SOCKET)|.*_TIMEOUT)/.test(code)) return Error('mail_offline');
  if (code === 'NotFound') return Error('mail_missing');
  return Error(fallback);
}
function uid(value) {
  return /^[1-9]\d{0,9}$/.test(String(value)) && Number(value) <= 0xffffffff;
}
function metadata(message, validity) {
  const envelope = message.envelope || {};
  const sender = envelope.from?.[0];
  const email = sender?.address || '';
  const name = sender?.name || '';
  const date = new Date(envelope.date ?? message.internalDate).getTime();
  return {id:validity + ':' + message.uid, subject:envelope.subject,
    from:name && email && name !== email ? name + ' <' + email + '>' : email || name,
    date:Number.isFinite(date) ? date : new Date(message.internalDate).getTime() || 0,
    snippet:'', unread:!message.flags?.has('\\Seen')};
}

async function fetchPage(client, range, query, limit, options) {
  const items = [];
  for await (const row of client.fetch(range, query, options)) {
    if (items.length >= limit) throw Error('mail_large');
    items.push(row);
  }
  return items;
}

// Fetch a single inline text section with BODY.PEEK. Never fetch an attachment,
// the raw message, or a forwarded message's body as the inbox preview.
function textPart(node, depth = 0, prefer = 'text/plain') {
  if (!node || depth > 20 || node.disposition?.toLowerCase() === 'attachment' ||
      node.parameters?.name || node.dispositionParameters?.filename) return null;
  if (node.type === 'text/plain' || node.type === 'text/html') {
    const key = node.part || (depth === 0 && 'text');
    if (key !== 'text' && !/^[1-9]\d{0,5}(?:\.[1-9]\d{0,5}){0,19}$/.test(key)) return null;
    return {key, node};
  }
  if (!node.type?.startsWith('multipart/')) return null;
  let fallback = null;
  for (const child of node.childNodes || []) {
    const part = textPart(child, depth + 1, prefer);
    if (part?.node.type === prefer && (prefer !== 'text/html' || !(part.node.size > MAX_PART))) return part;
    if (part) fallback ??= part;
  }
  return fallback;
}

const section = key => typeof key === 'string' && /^[1-9]\d{0,5}(?:\.[1-9]\d{0,5}){0,19}$/.test(key);
function collectFiles(root) {
  const attachments = [];
  let moreFiles = false, parts = 0;
  function visit(node, depth) {
    if (!node || moreFiles) return;
    if (++parts > 512 || depth > 20) { moreFiles = true; return; }
    const type = node.type?.toLowerCase() || '';
    if (type.startsWith('multipart/')) {
      for (const child of node.childNodes || []) visit(child, depth + 1);
      return;
    }
    const name = node.dispositionParameters?.filename || node.parameters?.name;
    const disposition = node.disposition?.toLowerCase();
    if (disposition !== 'attachment' && (!name && (!type || ['text/plain','text/html'].includes(type)) ||
        !name && disposition === 'inline' && node.id && type.startsWith('image/'))) return;
    if (attachments.length === MAX_FILES) { moreFiles = true; return; }
    const key = node.part || (depth === 0 ? '1' : '');
    const encoding = node.encoding?.toLowerCase();
    // BODYSTRUCTURE reports transfer-encoded bytes, not the size on disk.
    const wire = Number.isSafeInteger(node.size) && node.size >= 0 ? node.size : null;
    const size = wire !== null && encoding === 'base64' ? Math.floor(wire * 3 / 4) : wire;
    attachments.push({key, name, type, size, encoding, unavailable:!section(key),
      approximate:encoding === 'quoted-printable' || encoding === 'base64'});
  }
  visit(root, 0);
  return attachments.length || moreFiles ? {attachments, moreFiles} : {};
}

function createImap({ImapFlow, simpleParser, createTransport, timeout = 25000, ca} = {}) {
  const tls = {rejectUnauthorized:true, minVersion:'TLSv1.2', ...(ca && {ca})};
  const timeouts = {connectionTimeout:Math.min(timeout, 12000), greetingTimeout:Math.min(timeout, 10000), socketTimeout:timeout};

  // Also bound the whole operation, including DNS and servers that keep a
  // socket busy indefinitely. Closing the transport interrupts pending I/O.
  async function run(signal, fallback, task, deadline = timeout) {
    if (signal?.aborted) throw Error('mail_cancelled');
    const stop = Promise.withResolvers();
    const cancel = () => stop.reject(Error('mail_cancelled'));
    const timer = setTimeout(() => stop.reject(Error('mail_offline')), deadline);
    const scope = {fail:stop.reject, closed:false};
    signal?.addEventListener('abort', cancel, {once:true});
    try {
      return await Promise.race([stop.promise, task(scope)]);
    } catch (error) {
      throw failure(error, fallback);
    } finally {
      scope.closed = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      try { scope.close?.(); } catch { /* never expose a transport error */ }
    }
  }
  async function inbox(account, signal, task, writable = false, deadline) {
    const config = normalize(account);
    return run(signal, 'mail_offline', async scope => {
      const Client = ImapFlow || mailRequire('imapflow').ImapFlow;
      const client = new Client({host:config.imapHost, port:config.imapPort, secure:config.imapSecure,
        auth:{user:config.user, pass:config.password}, ...(!config.imapSecure && {doSTARTTLS:true}),
        tls:{...tls}, ...timeouts, logger:false, disableAutoIdle:true, disableCompression:true, disableBinary:true,
        maxLiteralSize:MAX_PART + 1, maxLineLength:128 * 1024, maxResponseSize:MAX_PART + 128 * 1024, maxResponseTokens:20000});
      scope.close = () => client.close();
      client.on('error', scope.fail);
      await client.connect();
      const box = await client.mailboxOpen('INBOX', {readOnly:!writable});
      if (writable && box.readOnly) throw Error('mail_auth');
      if (!uid(box.uidValidity)) throw Error('mail_missing');
      const result = await task(client, String(box.uidValidity), box.exists);
      await client.logout().catch(() => {});
      return result;
    }, deadline);
  }
  async function decode(data, node, short, format) {
    if (!Buffer.isBuffer(data)) return '';
    if (data.length > (short ? PREVIEW_BYTES : MAX_PART)) throw Error('mail_large');
    const charset = /^[a-z0-9._-]{1,50}$/i.test(node.parameters?.charset || '') ? node.parameters.charset : 'utf-8';
    const encoding = /^(?:base64|quoted-printable|7bit|8bit|binary)$/i.test(node.encoding || '') ? node.encoding : '8bit';
    const headers = Buffer.from('Content-Type: ' + node.type + '; charset=' + charset + '\r\nContent-Transfer-Encoding: ' + encoding + '\r\n\r\n');
    const parse = simpleParser || mailRequire('mailparser').simpleParser;
    const parsed = await parse(Buffer.concat([headers, data]), {skipImageLinks:true, keepCidLinks:true, skipHtmlToText:true,
      skipTextToHtml:true, skipTextLinks:true, ignoreEmbedded:true, checksumAlgo:false,
      maxChildNodes:1, maxHtmlLengthToParse:MAX_PART});
    if (format && node.type === 'text/html') Object.assign(format,layout(parsed.html));
    return node.type === 'text/html' ? bodyText(parsed.html, true) : bodyText(parsed.text, false);
  }
  async function list(account, {signal, limit = 20, previous = []} = {}) {
    if (!Number.isInteger(limit) || limit < 1) invalid();
    limit = Math.min(MAX_ITEMS, limit);
    return inbox(account, signal, async (client, validity, count) => {
      if (!Number.isSafeInteger(count) || count < 0) throw Error('mail_offline');
      if (!count) return [];
      const cache = new Map((Array.isArray(previous) ? previous : []).slice(0, MAX_ITEMS).map(row => [row?.id, row]));
      const range = Math.max(1, count - limit + 1) + ':' + count;
      const items = new Map(), parts = new Map(), missing = [];
      // The common polling path touches only UID and FLAGS for the last page.
      const page = await fetchPage(client, range, cache.size ? {uid:true, flags:true} : fields, limit);
      for (const msg of page) {
        if (!uid(msg.uid)) continue;
        const id = validity + ':' + msg.uid;
        const prior = cache.get(id);
        if (!prior) { missing.push(msg.uid); continue; }
        items.set(msg.uid, summary(prior, !msg.flags?.has('\\Seen')));
      }
      let fresh = page;
      if (cache.size) fresh = missing.length ? await fetchPage(client, missing, fields, missing.length, {uid:true}) : [];
      for (const msg of fresh) {
        if (!missing.includes(msg.uid)) continue;
        items.set(msg.uid, {...metadata(msg, validity),hasAttachments:!!collectFiles(msg.bodyStructure).attachments?.length});
        const part = textPart(msg.bodyStructure);
        if (!part) continue;
        if (!parts.has(part.key)) parts.set(part.key, new Map());
        parts.get(part.key).set(msg.uid, part.node);
      }
      // Group matching section numbers so a typical page needs one preview FETCH.
      for (const [key, nodes] of parts) {
        const rows = await fetchPage(client, [...nodes.keys()], {uid:true, bodyParts:[{key, start:0, maxLength:PREVIEW_BYTES}]}, nodes.size, {uid:true});
        for (const msg of rows) {
          if (!nodes.has(msg.uid)) continue;
          const body = await decode(msg.bodyParts?.get(key), nodes.get(msg.uid), true);
          items.get(msg.uid).snippet = body;
        }
      }
      return [...items.values()].map(row => summary(row)).sort((a,b) => b.date - a.date || Number(b.id.split(':')[1]) - Number(a.id.split(':')[1]));
    });
  }
  async function read(account, id, {signal} = {}) {
    const match = typeof id === 'string' && /^(\d+):(\d+)$/.exec(id);
    if (!match || !uid(match[1]) || !uid(match[2])) throw Error('mail_missing');
    return inbox(account, signal, async (client, validity) => {
      if (validity !== match[1]) throw Error('mail_missing');
      const number = Number(match[2]);
      const msg = await client.fetchOne(number, fields, {uid:true});
      if (msg?.uid !== number) throw Error('mail_missing');
      const part = textPart(msg.bodyStructure, 0, 'text/html');
      const formatting = {};
      const files = collectFiles(msg.bodyStructure);
      let body = '';
      if (part) {
        try {
          if (part.node.size > MAX_PART) throw Error('mail_large');
          const result = await client.fetchOne(number, {uid:true, bodyParts:[{key:part.key, start:0, maxLength:MAX_PART + 1}]}, {uid:true});
          const data = result?.bodyParts?.get(part.key);
          if (result?.uid !== number || !data) throw Error('mail_missing');
          body = await decode(data, part.node, false, formatting);
        } catch (error) {
          if (!files.attachments?.length || error?.message !== 'mail_large') throw error;
          formatting.bodyTooLarge = true;
        }
      }
      const reply = msg.envelope?.replyTo?.[0]?.address || msg.envelope?.from?.[0]?.address;
      return {...summary({...metadata(msg, validity), snippet:body}), body, ...formatting, ...files,
        replyTo:validAddress(reply) ? reply : '', reference:reference(msg.envelope?.messageId)};
    });
  }
  async function download(account, id, file, {signal, write} = {}) {
    const match = typeof id === 'string' && /^(\d+):(\d+)$/.exec(id);
    if (!match || !uid(match[1]) || !uid(match[2])) throw Error('mail_missing');
    if (!section(file?.key) || typeof write !== 'function') invalid();
    if (!file.approximate && file.size > MAX_BYTES) throw Error('mail_file_large');
    return inbox(account, signal, async (client, validity) => {
      if (validity !== match[1]) throw Error('mail_missing');
      // Keep the original bytes, including non-UTF8 text files. The library
      // removes MIME transfer encoding only. A sentinel byte detects overflow.
      const {content, meta} = await client.download(Number(match[2]), file.key, {
        uid:true, decodeText:false, chunkSize:256 * 1024, maxBytes:MAX_BYTES + 1,
      }) || {};
      if (!content) throw Error('mail_missing');
      if (file.approximate && file.encoding !== meta?.encoding?.toLowerCase()) {
        content.destroy?.();
        throw Error('mail_file_invalid');
      }
      let total = 0;
      for await (const chunk of content) {
        if (signal?.aborted) throw Error('mail_cancelled');
        if ((total += chunk.length) > MAX_BYTES) throw Error('mail_file_large');
        await write(chunk);
      }
      if (file.size > 0 && !total) throw Error('mail_file_invalid');
    }, false, Math.max(timeout, 120000));
  }
  async function change(account, id, signal, move) {
    const match = typeof id === 'string' && /^(\d+):(\d+)$/.exec(id);
    if (!match || !uid(match[1]) || !uid(match[2])) throw Error('mail_missing');
    return inbox(account, signal, async (client, validity) => {
      if (validity !== match[1]) throw Error('mail_missing');
      const number = Number(match[2]);
      if (!move) {
        if (!await client.messageFlagsAdd(number, ['\\Seen'], {uid:true})) throw Error('mail_offline');
        return true;
      }
      // Avoid the copy + delete + expunge fallback on servers without MOVE.
      if (!client.capabilities?.has('MOVE')) throw Error('mail_trash');
      const box = (await client.list()).find(item => item.specialUse === '\\Trash');
      if (!box?.path || /^inbox$/i.test(box.path)) throw Error('mail_trash');
      if (signal?.aborted) throw Error('mail_cancelled');
      if (!await client.messageMove(number,box.path,{uid:true})) throw Error('mail_trash');
      return true;
    }, true);
  }
  async function send(account, message, {signal,reply} = {}) {
    const config = normalize(account);
    if (!config.smtpHost || !message || typeof message !== 'object' ||
        Object.keys(message).some(key => !['to','subject','body'].includes(key))) invalid();
    const to = address(message.to);
    const subject = message.subject;
    const body = message.body;
    if (typeof subject !== 'string' || control.test(subject) || typeof body !== 'string' || body.includes('\x00') || !body.trim()) invalid();
    if (subject.length > 400 || body.length > 40000 || [...subject].length > 200 || [...body].length > 20000) throw Error('mail_large');
    return run(signal, 'mail_send', async scope => {
      let socket;
      const transport = (createTransport || mailRequire('nodemailer').createTransport)({
        host:config.smtpHost, port:config.smtpPort, secure:config.smtpSecure, requireTLS:!config.smtpSecure,
        auth:{user:config.user, pass:config.password}, forceAuth:true, tls:{...tls}, ...timeouts,
        disableFileAccess:true, disableUrlAccess:true, logger:false, debug:false,
        // Non-pooled Nodemailer close() does not interrupt an in-flight send.
        // Keep the TCP handle; Nodemailer performs the TLS handshake on it.
        getSocket(_options, done) {
          if (scope.closed) return done(Error('mail_cancelled'));
          socket = net.createConnection({host:config.smtpHost, port:config.smtpPort});
          socket.once('error', done);
          socket.once('connect', () => {
            socket.removeListener('error', done);
            done(null, {connection:socket});
          });
        },
      });
      scope.close = () => { socket?.destroy(); transport.close(); };
      transport.on?.('error', scope.fail);
      const ref = reference(reply?.reference);
      const result = await transport.sendMail({from:config.email, to, subject, text:body,
        ...(ref && {inReplyTo:ref,references:[ref]}),
        envelope:{from:config.email, to:[to]}, disableFileAccess:true, disableUrlAccess:true});
      if (!result?.accepted?.length || result.rejected?.length) throw Error('mail_send');
      return true;
    });
  }
  return {normalize, list, read, download, send,
    markRead:(account,id,{signal}={})=>change(account,id,signal,false),
    trash:(account,id,{signal}={})=>change(account,id,signal,true)};
}

module.exports = {createImap};
