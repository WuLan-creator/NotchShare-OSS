'use strict';

// Attachment identifiers, bytes and local paths belong to the main process only.
const fs = require('node:fs/promises');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const MAX_BYTES = 32 * 1024 * 1024;
const MAX_FILES = 100;
const fail = code => { throw Error(code); };
const types = new Map([
  ['application/pdf','pdf'], ['application/zip','zip'], ['text/plain','txt'], ['text/calendar','ics'],
  ['image/jpeg','jpg'], ['image/png','png'], ['image/gif','gif'], ['message/rfc822','eml'],
]);

function safeName(name, type, number) {
  // Never let a MIME filename supply directories, NTFS streams or bidi overrides.
  let leaf = typeof name === 'string' ? name.split(/[\\/]/).at(-1).normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, '').replace(/[<>:"|?*]/g, '_')
    .replace(/^[.\s]+|[.\s]+$/gu, '') : '';
  if (!leaf) leaf = 'attachment-' + number + '.' + (types.get(type) || 'bin');
  if (/^(?:con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)\s*(?:\.|$)/i.test(leaf)) leaf = '_' + leaf;
  if (Buffer.byteLength(leaf) > 210) {
    const suffix = leaf.match(/\.[a-z0-9]{1,16}$/i)?.[0] || '';
    let clipped = '';
    for (const ch of leaf) {
      if (Buffer.byteLength(clipped + ch) > 190) break;
      clipped += ch;
    }
    leaf = clipped + suffix;
  }
  // Shell shortcuts can make network requests even when just listing a folder.
  if (/\.(?:lnk|scf|url|website|library-ms|search-ms|searchconnector-ms|desktop|webloc)$/i.test(leaf) ||
      /^desktop\.ini$/i.test(leaf)) leaf += '.download';
  return leaf;
}

function describe(file, index) {
  const size = Number.isSafeInteger(file.size) && file.size >= 0 ? file.size : null;
  return {name:safeName(file.name, file.type, index + 1), size, approximate:!!file.approximate,
    ...(file.unavailable ? {error:'mail_file_unavailable'} :
      !file.approximate && size > MAX_BYTES ? {error:'mail_file_large'} : {})};
}

async function inspect(target) {
  try {
    const info = await fs.lstat(target);
    if (!info.isFile()) fail('mail_file_save');
    return [info.dev, info.ino, info.size, info.mtimeMs, info.ctimeMs].join('/');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    fail('mail_file_save');
  }
}

// Write to a fresh sibling, then publish only the complete, validated download.
// Only the native save dialog can supply target or approve replacing a file.
async function save(target, file, guard, transfer) {
  if (!target || typeof target !== 'string' || !path.isAbsolute(target)) fail('mail_file_save');
  const temp = path.join(path.dirname(target), '.notchshare-' + randomUUID() + '.part');
  const before = await inspect(target);
  let handle, pending = false, total = 0;
  try {
    guard();
    handle = await fs.open(temp, 'wx', 0o600);
    pending = true;
    await transfer(async chunk => {
      guard();
      if (!(chunk instanceof Uint8Array)) fail('mail_file_invalid');
      total += chunk.length;
      if (total > MAX_BYTES) fail('mail_file_large');
      try { await handle.writeFile(chunk); } catch { fail('mail_file_save'); }
    });
    guard();
    if (file.size !== null && !file.approximate && total !== file.size ||
        total === 0 && file.size !== 0) fail('mail_file_invalid');
    await handle.sync();
    await handle.close();
    handle = null;
    if (process.platform === 'win32') {
      // On NTFS keep the Internet-zone marker after renaming. Removable FAT
      // volumes may not support alternate streams.
      await fs.writeFile(temp + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n').catch(error => {
        if (!['EINVAL','ENOTSUP','ENOENT','ENOSYS'].includes(error.code)) throw error;
      });
    }
    if (await inspect(target) !== before) fail('mail_file_save');
    guard();
    await fs.rename(temp, target);
    pending = false;
    return total;
  } catch (error) {
    if (/^mail_[a-z_]+$/.test(error?.message)) throw error;
    fail('mail_file_save');
  } finally {
    if (handle) await handle.close().catch(() => {});
    if (pending) await fs.unlink(temp).catch(() => {});
  }
}

module.exports = {MAX_BYTES, MAX_FILES, describe, save};
