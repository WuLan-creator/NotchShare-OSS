'use strict';

const path = require('node:path');
const {createRequire} = require('node:module');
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
    codecs = {html, mime: load('libmime'), decode: load('he').decode};
  }
  return codecs;
}

function summary(row, unread = row.unread) {
  const snippet = oneLine(row.snippet, 160);
  return {
    id: row.id, from: oneLine(row.from, 320), subject: oneLine(row.subject, 512),
    date: Number.isSafeInteger(row.date) && row.date >= 0 && row.date <= 8640000000000000 ? row.date : 0,
    snippet: snippet.match(/^.*?(?:[。！？!?]|[.](?=\s|$))/u)?.[0] || snippet,
    unread: unread === true,
  };
}

function metadata(provider, data) {
  if (!validId(data?.id)) fail('mail_missing');
  if (provider === 'google') {
    const {mime, decode} = parser();
    const words = name => mime.decodeWords(header(data.payload, name));
    return summary({
      id: data.id, subject: words('subject'), from: words('from'),
      date: Number(data.internalDate) || Date.parse(header(data.payload, 'date')),
      snippet: decode(oneLine(data.snippet, 1024)), unread: data.labelIds?.includes('UNREAD'),
    });
  }
  const sender = data.from?.emailAddress;
  const name = oneLine(sender?.name, 160), email = oneLine(sender?.address, 254);
  return summary({
    id: data.id, subject: data.subject, from: name && email && name !== email ? name + ' <' + email + '>' : email || name,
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

const graphFields = 'id,subject,from,receivedDateTime,bodyPreview,isRead';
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
        const select = google ? '?format=full&fields=id,labelIds,internalDate,snippet,payload(headers)' :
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

function gmailBody(payload) {
  let plain, html, count = 0;
  function visit(part, depth) {
    if (++count > 512 || depth > 32) fail('mail_large');
    if (!part || part.filename || /^\s*attachment/i.test(header(part, 'content-disposition'))) return;
    if (part.mimeType?.startsWith('multipart/') && Array.isArray(part.parts)) {
      for (const child of part.parts) visit(child, depth + 1);
    } else if (part.body?.data && !part.body.attachmentId) {
      if (part.mimeType === 'text/plain') plain ??= part;
      if (part.mimeType === 'text/html') html ??= part;
    }
  }
  visit(payload, 0);
  const part = plain || html;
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
  return bodyText(content, part === html);
}

async function read(provider, api, id) {
  if (!validId(id)) fail('mail_invalid');
  const google = provider === 'google';
  const select = google ? '?format=full&fields=id,labelIds,internalDate,snippet,payload' : '?$select=' + graphFields + ',body';
  const data = await api(messagePath(id) + select, {text: !google, bytes: 2 * 1024 * 1024});
  if (data.id !== id) fail('mail_missing');
  const body = google ? gmailBody(data.payload) : bodyText(data.body?.content, data.body?.contentType?.toLowerCase() !== 'text');
  return {...metadata(provider, data), body};
}

async function send(account, api, message) {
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
    const raw = ['From: ' + account.email, 'To: ' + to, mime.foldLines(subjectLine, 76),
      'Date: ' + new Date().toUTCString().replace('GMT', '+0000'), 'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8', 'Content-Transfer-Encoding: base64', '',
      encoded.match(/.{1,76}/g).join('\r\n'), ''].join('\r\n');
    const result = await api('/messages/send', {body: {raw: Buffer.from(raw).toString('base64url')}});
    if (!validId(result.id)) fail('mail_send');
    return true;
  }
  return api('/sendMail', {expected: 202, body: {
    message: {subject, body: {contentType: 'Text', content: body}, toRecipients: [{emailAddress: {address: to}}]},
  }});
}

module.exports = {profile, list, read, send, bodyText, summary};
