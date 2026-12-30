'use strict';

const path = require('node:path');
const {createRequire} = require('node:module');
const {layout} = require('./mail-rich.cjs');
const {MAX_FILES, MAX_BYTES} = require('./mail-attachments.cjs');
const BODY_BYTES = 256 * 1024;
const controls = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu;
const fail = code => { throw Error(code); };
const isText = value => typeof value === 'string';
const oneLine = (s, n) => isText(s) ? s.replace(controls, '').replace(/\s+/gu, ' ').trim().slice(0, n) : '';
const text = s => isText(s) ? s.replace(controls, '').replace(/\r\n?/g, '\n').trim() : '';
const validId = id => isText(id) && /^[a-zA-Z0-9_+-]{1,1024}={0,2}$/.test(id);
const header = (part, name) => {
  const entry = Array.isArray(part?.headers) && part.headers.find(h => h?.name?.toLowerCase?.() === name);
  return isText(entry?.value) ? entry.value.slice(0, 4096) : '';
};
function address(value) {
  if (!isText(value) || value.length > 254 || /\s/.test(value)) return false;
  const pieces = value.split('@');
  if (pieces.length !== 2 || pieces[0].length > 64 || !/^[A-Za-z0-9!#$%&'*+/=?^_{}|~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_{}|~-]+)*$/.test(pieces[0]))
    return false;
  const labels = pieces[1].split('.');
  return labels.length > 1 && labels.every(s => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(s));
}

// Reuse the bundled mail parser's pinned, offline-only codecs. Never create
// a DOM, a browser window, a remote image request or a URL from message HTML.
let codecs;
function parser() {
  if (!codecs) {
    const app = createRequire(path.resolve(__dirname, '../eisland/package.json'));
    const load = createRequire(app.resolve('mailparser'));
    const skip = ['head', 'title', 'script', 'style', 'iframe', 'img', 'object', 'svg', 'audio', 'video', 'form'];
    const html = load('html-to-text').compile({
      wordwrap: false, limits: {maxInputLength: BODY_BYTES, maxDepth: 64, maxChildNodes: 10000},
      selectors: [...skip.map(selector => ({selector, format: 'skip'})), {selector: 'a', options: {ignoreHref: true}}],
    });
    codecs = {html, mime: load('libmime'), decode: load('he').decode, addresses: load('nodemailer/lib/addressparser')};
  }
  return codecs;
}

function summary(row, unread = row.unread) {
  const snippet = oneLine(row.snippet, 160);
  return {
    id: row.id, from: oneLine(row.from, 320), subject: oneLine(row.subject, 512),
    date: Number.isSafeInteger(row.date) && row.date >= 0 && row.date <= 8640000000000000 ? row.date : 0,
    snippet: snippet.match(/^.*?(?:[。！？!?]|[.](?=\s|$))/u)?.[0] || snippet,
    ...(row.hasAttachments === true && {hasAttachments:true}),
    unread: unread === true,
  };
}

function namedPart(part, depth = 0) {
  return !!part?.filename || (depth < 4 && Array.isArray(part?.parts) && part.parts.some(p => namedPart(p, depth + 1)));
}

function metadata(provider, data) {
  if (!validId(data?.id)) fail('mail_missing');
  if (provider === 'google') {
    const {mime, decode} = parser();
    const words = name => mime.decodeWords(header(data.payload, name));
    return summary({
      id: data.id, subject: words('subject'), from: words('from'), hasAttachments:namedPart(data.payload),
      date: Number(data.internalDate) || Date.parse(header(data.payload, 'date')),
      snippet: decode(oneLine(data.snippet, 1024)), unread: data.labelIds?.includes('UNREAD'),
    });
  }
  const sender = data.from?.emailAddress;
  const name = oneLine(sender?.name, 160), email = oneLine(sender?.address, 254);
  return summary({
    id: data.id, subject: data.subject, hasAttachments:data.hasAttachments,
    from: name && email && name !== email ? name + ' <' + email + '>' : email || name,
    date: Date.parse(data.receivedDateTime), snippet: data.bodyPreview, unread: data.isRead === false,
  });
}

async function profile(provider, api) {
  const google = provider === 'google';
  const user = await api(google ? '/profile' : '?$select=mail,userPrincipalName');
  const email = google ? user.emailAddress : user.mail || user.userPrincipalName;
  if (!address(email)) fail('mail_auth');
  return email;
}

const graphFields = 'id,subject,from,receivedDateTime,bodyPreview,isRead,hasAttachments';
// Same single metadata request for new mail. A paperclip needs a filename,
// never a raw part, attachment ID or decoded body in the background.
const gmailFields = 'id,labelIds,internalDate,snippet,payload(headers,filename,parts(filename,parts(filename,parts(filename,parts(filename)))))';
// A long HTML thread or many embedded images can exceed the reader budget.
// In that case ask for part metadata alone, without expanding the byte limit.
const partFields = 'mimeType,filename,body(size,attachmentId)';
const fileFields = Array.from({length:6}).reduce(child => partFields + ',parts(' + child + ')', partFields);
const messagePath = id => '/messages/' + encodeURIComponent(id);
const gmailList = (limit, unread = false) => '/messages?labelIds=INBOX' + (unread ? '&labelIds=UNREAD' : '') +
  '&maxResults=' + limit + '&fields=messages(id)';

async function list(provider, api, limit, previous) {
  if (!Number.isInteger(limit) || limit < 1 || !Array.isArray(previous)) fail('mail_invalid');
  limit = Math.min(limit, 50);
  const cache = new Map(previous.slice(0, 50).filter(r => validId(r?.id)).map(r => [r.id, r]));
  const google = provider === 'google';
  const query = google ? gmailList(limit) :
    '/mailFolders/inbox/messages?$orderby=receivedDateTime%20desc&$top=' + limit +
    '&$select=' + (cache.size ? 'id,isRead' : graphFields);
  const data = await api(query, {bytes: 512 * 1024});
  const rows = google ? data.messages ?? [] : data.value;
  if (!Array.isArray(rows) || rows.some(r => !validId(r?.id))) fail('mail_offline');
  const entries = [...new Map(rows.slice(0, limit).map(row => [row.id, row])).values()];
  // Gmail's list returns IDs only. Refresh the read flag in a single query
  // without re-downloading the cached subjects and senders at every poll.
  let unread;
  if (google && entries.some(row => cache.has(row.id))) {
    const status = await api(gmailList(limit, true));
    if (status.messages != null && !Array.isArray(status.messages)) fail('mail_offline');
    unread = new Set((status.messages || []).map(item => item.id));
  }
  const result = [];
  let current = 0;
  async function fetchSummaries() {
    while (current < entries.length) {
      const row = entries[current++], old = cache.get(row.id);
      if (old) result.push(summary(old, google ? unread.has(row.id) : row.isRead === false));
      else if (!google && !cache.size) result.push(metadata(provider, row));
      else {
        const select = google ? '?format=full&fields=' + gmailFields :
          '?$select=' + graphFields;
        try {
          const entry = await api(messagePath(row.id) + select, {bytes: 128 * 1024});
          if (entry.id === row.id) result.push(metadata(provider, entry));
        } catch (error) {
          // Mail can move between listing its ID and fetching its summary.
          if (error.message !== 'mail_missing') { current = entries.length; throw error; }
        }
      }
    }
  }
  await Promise.all(Array.from({length: Math.min(4, entries.length)}, fetchSummaries));
  return result.sort((a, b) => b.date - a.date);
}

function bodyText(value, html) {
  if (!isText(value)) return '';
  if (Buffer.byteLength(value) > BODY_BYTES) fail('mail_large');
  const result = text(html ? parser().html(value) : value);
  if (Buffer.byteLength(result) > BODY_BYTES) fail('mail_large');
  return result;
}

function gmailBody(payload, metadataOnly = false) {
  let plain, html, count = 0;
  const attachments = [];
  function visit(part, depth) {
    if (++count > 512 || depth > 32) fail('mail_large');
    if (!part) return;
    const disposition = header(part, 'content-disposition');
    const type = String(part.mimeType || '').toLowerCase();
    const explicit = /^\s*attachment\b/i.test(disposition);
    if (type.startsWith('multipart/') && Array.isArray(part.parts)) {
      for (const child of part.parts) visit(child, depth + 1);
    } else if (explicit || part.filename || part.body?.attachmentId ||
               (type && !['text/plain','text/html'].includes(type) && part.body?.data)) {
      if (!explicit && !part.filename && type.startsWith('image/') && header(part, 'content-id') &&
          /^\s*inline\b/i.test(disposition)) return;
      if (attachments.length > MAX_FILES) return;
      let name = part.filename;
      try {
        const {mime} = parser();
        name = mime.decodeWords(name || mime.parseHeaderValue(disposition).params.filename ||
          mime.parseHeaderValue(header(part, 'content-type')).params.name || '');
      } catch { /* A malformed name must not block other attachments. */ }
      const {attachmentId, size, data} = part.body || {};
      const remote = isFileId(attachmentId);
      attachments.push({name, type, size, ...(remote ? {key:attachmentId} : {data}),
        unavailable:!remote && !isText(data) && size !== 0});
    } else if (part.body?.data && !part.body.attachmentId) {
      if (type === 'text/plain') plain ??= part;
      if (type === 'text/html') html ??= part;
    }
  }
  visit(payload, 0);
  const files = {...(attachments.length && {attachments:attachments.slice(0, MAX_FILES)}),
    ...(attachments.length > MAX_FILES && {moreFiles:true})};
  try {
    if (metadataOnly) fail('mail_large');
    const body = decodePart(plain || html);
    let formatting = {};
    if (html) {
      try { formatting = layout(plain ? decodePart(html) : body); }
      catch { /* keep the plain text when the alternative is unavailable */ }
    }
    return {body:bodyText(body, !plain), ...formatting, ...files};
  } catch (error) {
    if (!attachments.length || error?.message !== 'mail_large') throw error;
    return {body:'', bodyTooLarge:true, ...files};
  }
}

function decodePart(part) {
  if (!part) return '';
  const raw = part.body.data;
  if (raw.length > 4 * Math.ceil(BODY_BYTES / 3)) fail('mail_large');
  if (!isText(raw) || !/^[A-Za-z0-9_-]+={0,2}$/.test(raw)) fail('mail_missing');
  const bytes = Buffer.from(raw, 'base64url');
  if (bytes.length > BODY_BYTES) fail('mail_large');
  const charset = header(part, 'content-type').match(/charset\s*=\s*["']?([a-zA-Z0-9_.-]{1,40})/i)?.[1];
  let content;
  try { content = new TextDecoder(charset || 'utf-8').decode(bytes); }
  catch { content = bytes.toString('utf8'); }
  return content;
}

function reference(value) {
  return typeof value === 'string' && /^<[^<>\s\p{Cc}]{1,250}@[^<>\s\p{Cc}]{1,250}>$/u.test(value) ? value : '';
}
function sender(value) {
  try {
    const list = parser().addresses(value, {flatten:true});
    if (list.length === 1 && address(list[0].address)) return list[0].address;
  } catch { /* no trustworthy reply address */ }
  return '';
}
async function read(provider, api, id) {
  if (!validId(id)) fail('mail_invalid');
  const google = provider === 'google';
  const select = google ? '?format=full&fields=id,threadId,labelIds,internalDate,snippet,payload' :
    '?$select=' + graphFields + ',body,replyTo,internetMessageId';
  const options = {bytes:2 * 1024 * 1024};
  let data, metadataOnly = false;
  try { data = await api(messagePath(id) + select, options); }
  catch (error) {
    if (error?.message !== 'mail_large') throw error;
    metadataOnly = true;
    const fallback = google ? '?format=full&fields=id,threadId,labelIds,internalDate,snippet,payload(headers,' + fileFields + ')' :
      '?$select=' + graphFields + ',replyTo,internetMessageId';
    try { data = await api(messagePath(id) + fallback, options); }
    catch (next) {
      if (['mail_cancelled','mail_auth'].includes(next?.message)) throw next;
      throw error;
    }
  }
  if (data.id !== id) fail('mail_missing');
  const meta = metadata(provider, data);
  if (google) return {...meta, ...gmailBody(data.payload, metadataOnly),
    replyTo: sender(header(data.payload, 'reply-to') || header(data.payload, 'from')),
    reference: reference(header(data.payload, 'message-id')), threadId: validId(data.threadId) ? data.threadId : ''};
  const html = data.body?.contentType?.toLowerCase() === 'html';
  const reply = data.replyTo?.[0]?.emailAddress?.address || data.from?.emailAddress?.address;
  let files;
  if (data.hasAttachments) {
    try { files = await graphFiles(api, id); }
    catch (error) {
      if (error?.message === 'mail_cancelled') throw error;
      files = {fileListError:true};
    }
  }
  let body = '';
  try {
    if (metadataOnly) fail('mail_large');
    body = bodyText(data.body?.content, html);
  } catch (error) {
    if (!data.hasAttachments || error?.message !== 'mail_large') throw error;
    metadataOnly = true;
  }
  return {...meta, ...files, body, ...(metadataOnly ? {bodyTooLarge:true} : html && layout(data.body?.content)),
    replyTo: address(reply) ? reply : '', multipleRecipients:data.replyTo?.length > 1, reference: reference(data.internetMessageId)};
}

const isFileId = id => isText(id) && /^[a-z0-9_+/-]{1,4096}={0,2}$/i.test(id);
async function graphFiles(api, id) {
  const route = messagePath(id) + '/attachments';
  let next = route + '?$select=id,name,size,contentType,isInline&$top=50';
  const attachments = [];
  for (let page = 0; next && page < 6 && attachments.length < MAX_FILES; page++) {
    const data = await api(next, {bytes:512 * 1024});
    if (!Array.isArray(data.value)) fail('mail_offline');
    for (const entry of data.value) {
      if (!entry || entry.isInline) continue;
      if (attachments.length >= MAX_FILES) return {attachments, moreFiles:true};
      const kind = entry['@odata.type'];
      const item = kind === '#microsoft.graph.itemAttachment';
      attachments.push({name:entry.name, type:entry.contentType, size:entry.size, key:entry.id,
        approximate:item, unavailable:!isFileId(entry.id) || !!kind && !item && kind !== '#microsoft.graph.fileAttachment'});
    }
    next = '';
    if (data['@odata.nextLink']) {
      const url = new URL(data['@odata.nextLink']);
      if (url.origin !== 'https://graph.microsoft.com' || decodeURIComponent(url.pathname) !== '/v1.0/me/messages/' + id + '/attachments' ||
          !opaquePage(url.search)) fail('mail_invalid');
      next = route + url.search;
    }
  }
  return {attachments, moreFiles:!!next};
}

async function download(provider, api, id, file, write) {
  if (!validId(id) || !file || file.unavailable || typeof write !== 'function') fail('mail_invalid');
  if (!file.approximate && file.size > MAX_BYTES) fail('mail_file_large');
  if (file.key !== undefined && !isFileId(file.key)) fail('mail_invalid');
  const route = messagePath(id) + '/attachments/' + encodeURIComponent(file.key);
  if (provider === 'microsoft') {
    if (!file.key) fail('mail_invalid');
    return api(route + '/$value', {bytes:MAX_BYTES, writeFile:write, attachment:true});
  }
  if (provider !== 'google') fail('mail_invalid');
  const result = file.key ? await api(route, {bytes:4 * Math.ceil(MAX_BYTES / 3) + 65536, attachment:true}) : file;
  const raw = result.data ?? (result.size === 0 ? '' : null);
  if (!isText(raw) || !/^[a-zA-Z0-9_-]*={0,2}$/.test(raw)) fail('mail_file_invalid');
  if (raw.length > 4 * Math.ceil(MAX_BYTES / 3)) fail('mail_file_large');
  const data = Buffer.from(raw, 'base64url');
  if (data.length > MAX_BYTES) fail('mail_file_large');
  if (raw.replace(/=+$/, '').length !== Math.ceil(data.length * 4 / 3) ||
      (raw.endsWith('=') && raw.length % 4) ||
      [result.size, file.size].some(size => size != null && size !== data.length)) fail('mail_file_invalid');
  await write(data);
}

async function markRead(provider, api, id) {
  if (!validId(id)) fail('mail_invalid');
  return provider === 'google' ? api(messagePath(id) + '/modify', {body: {removeLabelIds:['UNREAD']}}) :
    api(messagePath(id) + '?$select=id,isRead', {method:'PATCH', body:{isRead:true}});
}

async function trash(provider, api, id) {
  if (!validId(id)) fail('mail_invalid');
  return provider === 'google' ? api(messagePath(id) + '/trash', {body:{}}) :
    api(messagePath(id) + '/move', {expected:201, body:{destinationId:'deleteditems'}});
}

async function contacts(provider, api) {
  const google = provider === 'google';
  const result = new Map();
  let next = google ? '?personFields=names,emailAddresses&pageSize=500' : '/contacts?$select=displayName,emailAddresses&$top=500';
  for (let page = 0; next && page < 6 && result.size < 2000; page++) {
    const data = await api(next, {people:google, bytes: 2 * 1024 * 1024});
    const entries = google ? data.connections || [] : data.value;
    if (!Array.isArray(entries)) fail('mail_offline');
    for (const entry of entries) {
      if (!Array.isArray(entry?.emailAddresses)) continue;
      for (const item of entry.emailAddresses) {
        const email = google ? item?.value : item?.address;
        if (!address(email) || result.size >= 2000) continue;
        const name = oneLine(google ? entry.names?.[0]?.displayName : entry.displayName || item.name, 120);
        result.set(email.toLowerCase(), {email, name});
      }
    }
    if (google) {
      next = opaquePage(data.nextPageToken) ?
        '?personFields=names,emailAddresses&pageSize=500&pageToken=' + encodeURIComponent(data.nextPageToken) : '';
    } else {
      next = '';
      if (data['@odata.nextLink']) {
        const url = new URL(data['@odata.nextLink']);
        if (url.origin !== 'https://graph.microsoft.com' || url.pathname !== '/v1.0/me/contacts' || !opaquePage(url.search))
          fail('mail_invalid');
        next = '/contacts' + url.search;
      }
    }
  }
  return {entries:[...result.values()], truncated:!!next || result.size >= 2000};
}
const opaquePage = value => typeof value === 'string' && /^[\x21-\x7e]{1,4096}$/.test(value);

async function send(account, api, message, reply) {
  if (!message || Object.keys(message).some(k => !['to', 'subject', 'body'].includes(k))) fail('mail_invalid');
  const {to, subject = '', body} = message;
  if (!address(to) || !address(account.email) || !isText(subject) || !isText(body) || !body.trim() ||
      /[\r\n\t\u2028\u2029]/u.test(subject) || subject !== subject.replace(controls, '') ||
      body.includes('\0')) fail('mail_invalid');
  if (subject.length > 200 || body.length > 20000) fail('mail_large');
  if (account.provider === 'google') {
    const {mime} = parser();
    const subjectLine = 'Subject: ' + (subject ? mime.encodeWord(subject, 'B', 64) : '');
    const encoded = Buffer.from(body.replace(/\r\n?|\n/g, '\r\n')).toString('base64');
    const ref = reference(reply?.reference);
    const raw = ['From: ' + account.email, 'To: ' + to, mime.foldLines(subjectLine, 76),
      ...(ref ? ['In-Reply-To: ' + ref, 'References: ' + ref] : []),
      'Date: ' + new Date().toUTCString().replace('GMT', '+0000'), 'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '',
      encoded.match(/.{1,76}/g).join('\r\n'), ''].join('\r\n');
    const result = await api('/messages/send', {body: {raw: Buffer.from(raw).toString('base64url'),
      ...(ref && validId(reply?.threadId) && {threadId:reply.threadId})}});
    if (!validId(result.id)) fail('mail_send');
    return true;
  }
  if (validId(reply?.id) && reply.replyTo === to && !reply.multipleRecipients)
    return api(messagePath(reply.id) + '/reply', {expected:202, body:{comment:body}});
  return api('/sendMail', {expected: 202, body: {
    message: {subject, body: {contentType: 'Text', content: body}, toRecipients: [{emailAddress: {address: to}}]},
  }});
}

module.exports = {profile, list, read, download, send, markRead, trash, contacts, bodyText, summary, reference, sender, address};
