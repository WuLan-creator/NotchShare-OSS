'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const {isUtf8} = require('node:buffer')

const AGE = 3 * 24 * 60 * 60 * 1000
const MiB = 1024 * 1024
// Bound index growth independently of payload storage. The renderer requests one page.
const LIMIT = 1024
const PREVIEW = 96
const blobName = /^[a-f0-9]{32}\.blob$/
const identifier = value => typeof value === 'string' && /^[a-zA-Z0-9_:.+=-]{1,192}$/.test(value)
const digest = (mime, data) => crypto.createHash('sha256').update(mime).update(data).digest('hex')
const randomName = () => crypto.randomBytes(16).toString('hex')
const visible = ({id, source, at, mime, preview, bytes}) => ({id, source, at, mime, preview, bytes})

function secure(storage) {
  try {
    if (!storage?.isEncryptionAvailable() || typeof storage.encryptString !== 'function' ||
        typeof storage.decryptString !== 'function') return false
    const backend = storage.getSelectedStorageBackend?.()
    return !['basic_text', 'unknown'].includes(backend) && (process.platform !== 'linux' || !!backend)
  } catch { return false }
}

// Callers apply ClipboardSync's owner and format filters before reading the clipboard.
// Repeat its content check here for data received from a peer.
function accepted(mime, data) {
  if (!Buffer.isBuffer(data) || !data.length || data.length > 20 * MiB) return false
  if (mime === 'image/png') return data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
  return mime === 'text/plain' && isUtf8(data) &&
    !require('./clipboard-sync.cjs').privateText(data)
}

function previewOf(mime, data) {
  if (mime === 'image/png') return 'PNG'
  const text = data.subarray(0, 512).toString('utf8').replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').trim()
  if (text.length <= PREVIEW && data.length <= 512) return text
  return text.slice(0, PREVIEW - 1).replace(/[\uD800-\uDBFF]$/, '') + '…'
}

// The small safeStorage-encrypted index contains all metadata and a different
// random key for each blob. Opening the history never loads a body into memory.
async function storeBody(root, data) {
  const file = randomName() + '.blob'
  const key = crypto.randomBytes(32)
  const iv = crypto.randomBytes(12)
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv)
  const encrypted = cipher.update(data)
  cipher.final()
  const handle = await fs.promises.open(path.join(root, file), 'wx', 0o600)
  try {
    try { await handle.writeFile([iv, cipher.getAuthTag(), encrypted]) }
    finally { await handle.close() }
  } catch (error) {
    await fs.promises.unlink(path.join(root, file)).catch(() => {})
    throw error
  }
  return {file, key:key.toString('base64')}
}

async function loadBody(root, row) {
  if (row.data) return Buffer.from(row.data)
  const file = path.join(root, row.file)
  const stat = await fs.promises.lstat(file)
  if (!stat.isFile() || stat.size !== row.bytes + 28) return null
  const body = await fs.promises.readFile(file)
  const cipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(row.key, 'base64'), body.subarray(0, 12))
  cipher.setAuthTag(body.subarray(12, 28))
  const data = cipher.update(body.subarray(28))
  cipher.final()
  return digest(row.mime, data) === row.hash ? data : null
}

function valid(row) {
  return row && identifier(row.id) && identifier(row.source) && Number.isSafeInteger(row.at) &&
    ['text/plain','image/png'].includes(row.mime) && typeof row.preview === 'string' && row.preview.length <= PREVIEW &&
    Number.isSafeInteger(row.bytes) && row.bytes > 0 && row.bytes <= 20 * MiB &&
    typeof row.file === 'string' && blobName.test(row.file) && typeof row.key === 'string' &&
    Buffer.from(row.key, 'base64').length === 32 && typeof row.hash === 'string' && /^[a-f0-9]{64}$/.test(row.hash)
}

function createHistory({directory, storage, now = Date.now, changed = () => {}}) {
  const root = path.join(directory, 'clipboard-history-v1')
  const index = path.join(root, 'index.enc')
  // This preference is independent of both pairing and the encrypted index.
  // It must survive a locked keyring or a memory-only session.
  const preference = path.join(directory, 'clipboard-history-settings.json')
  let enabled
  try { enabled = JSON.parse(fs.readFileSync(preference, 'utf8'))?.enabled === true }
  catch (error) { enabled = error.code === 'ENOENT' }
  let persistent = secure(storage)
  let rows = [], closed = false, timer, queue = Promise.resolve()
  const fresh = (row, time) => row.at > time - AGE && row.at <= time + 300000
  function bounded(items) {
    const time = now()
    const next = items.filter(row => fresh(row, time)).sort((a, b) => b.at - a.at).slice(0, persistent ? LIMIT : 128)
    let budget = (persistent ? 64 : 24) * MiB
    const stored = new Set()
    for (const [i, row] of next.entries()) {
      if (stored.has(row.hash)) continue
      stored.add(row.hash)
      budget -= row.bytes
      if (budget < 0) return next.slice(0, i)
    }
    return next
  }
  function enqueue(fn) {
    if (closed) return Promise.resolve(null)
    const result = queue.then(fn)
    queue = result.catch(() => {})
    return result
  }
  function schedule() {
    clearTimeout(timer)
    if (!closed && rows.length) {
      timer = setTimeout(() => enqueue(expire), Math.max(1, rows.at(-1).at + AGE - now()))
      timer.unref()
    }
  }
  function writeIndex(next) {
    if (!secure(storage)) throw Error('clipboard_history_locked')
    const serialized = JSON.stringify({version:1, rows:next})
    const ciphertext = storage.encryptString(serialized)
    if (!Buffer.isBuffer(ciphertext) || !ciphertext.length || ciphertext.equals(Buffer.from(serialized))) {
      throw Error('clipboard_history_locked')
    }
    const temp = path.join(root, randomName() + '.tmp')
    try {
      fs.writeFileSync(temp, ciphertext, {flag:'wx', mode:0o600})
      fs.renameSync(temp, index)
    } catch (error) {
      if (error.code !== 'EEXIST') fs.rmSync(temp, {force:true})
      throw error
    }
  }
  function commit(next, notify = true) {
    if (persistent) {
      writeIndex(next)
      const retained = new Set(next.map(row => row.file))
      for (const row of rows) if (!retained.has(row.file)) {
        // Once the index is replaced, retired blobs have no usable key.
        try { fs.unlinkSync(path.join(root, row.file)) } catch { /* Sweep at next open. */ }
      }
    }
    rows = next
    schedule()
    if (notify && !closed) {
      try { changed() } catch { /* A UI error cannot roll back a committed entry. */ }
    }
  }
  function expire() {
    const next = bounded(rows)
    if (next.length !== rows.length) commit(next)
    else schedule()
  }
  if (persistent) {
    try {
      fs.mkdirSync(root, {recursive:true, mode:0o700})
      if (!fs.lstatSync(root).isDirectory()) throw Error('clipboard_history_directory')
      const info = fs.lstatSync(index, {throwIfNoEntry:false})
      if (info) {
        if (!info.isFile() || info.size > 4 * MiB) throw Error('clipboard_history_invalid')
        const saved = JSON.parse(storage.decryptString(fs.readFileSync(index)))
        if (saved?.version !== 1 || !Array.isArray(saved.rows) || saved.rows.length > LIMIT ||
            !saved.rows.every(valid)) throw Error('clipboard_history_invalid')
        rows = saved.rows.map(row => ({...visible(row), hash:row.hash, file:row.file, key:row.key}))
        const next = bounded(rows)
        if (next.length !== rows.length) commit(next, false)
      }
      const retained = new Set(rows.map(row => row.file))
      for (const name of fs.readdirSync(root)) {
        if ((blobName.test(name) && !retained.has(name)) || /^[a-f0-9]{32}\.tmp$/.test(name)) {
          try { fs.unlinkSync(path.join(root, name)) } catch { /* Only remove owned orphan files. */ }
        }
      }
      schedule()
    } catch {
      // A locked keyring or damaged index must never result in overwriting old data.
      clearTimeout(timer)
      persistent = false
      rows = []
    }
  }

  return {
    get persistent() { return persistent },
    get enabled() { return enabled },
    setEnabled(value) {
      if (typeof value !== 'boolean' || closed) throw Error('invalid_request')
      fs.mkdirSync(directory, {recursive:true, mode:0o700})
      require('../updater/common.cjs').atomic(preference, {enabled:value})
      enabled = value
    },
    list(offset = 0, count = LIMIT) {
      const time = now()
      const live = rows.filter(row => fresh(row, time))
      if (!closed && live.length < rows.length) enqueue(expire)
      return live.slice(offset,offset+count).map(visible)
    },
    page(page = 0) {
      if (!Number.isSafeInteger(page) || page < 0) throw Error('invalid_request')
      const count = 24
      const time = now()
      const total = rows.reduce((n,item) => n + Number(fresh(item,time)), 0)
      const pages = Math.max(1, Math.ceil(total/count))
      const current = Math.min(page,pages-1)
      return {page:current,pages,total,rows:this.list(current*count,count)}
    },
    add({mime, data, source, at = now(), id} = {}) {
      if (!enabled || !identifier(source) || (id != null && !identifier(id)) || !Number.isSafeInteger(at) ||
          !fresh({at}, now()) || !accepted(mime, data)) return Promise.resolve(null)
      const copy = Buffer.from(data)
      return enqueue(async () => {
        if (!fresh({at}, now())) return null
        const hash = digest(mime, copy)
        const old = rows.find(row => row.hash === hash)
        // Separate deliberate copies retain their own source/time, even with identical
        // content. A redelivered network event is idempotent. Only the payload is shared.
        const replay = id && rows.find(row => row.id === id)
        if (replay) return replay.hash === hash && replay.source === source ? replay.id : null
        const record = {id:id ?? crypto.randomUUID(), source, at, mime, bytes:copy.length,
          preview:previewOf(mime, copy), hash}
        const next = bounded([record, ...rows])
        if (!next.includes(record)) return null
        try {
          if (old) Object.assign(record, old.data ? {data:old.data} : {file:old.file, key:old.key})
          else if (persistent) Object.assign(record, await storeBody(root, copy))
          else record.data = copy
          commit(next)
        } catch {
          if (!old && record.file) await fs.promises.unlink(path.join(root, record.file)).catch(() => {})
          // A backend may advertise encryption but fail to unlock on first use.
          // Never replace an existing encrypted history with a volatile session.
          if (rows.length) throw Error('clipboard_history_storage')
          persistent = false
          commit([{...visible(record), hash, data:copy}])
        }
        return record.id
      })
    },
    read(id) {
      return enqueue(async () => {
        const row = rows.find(item => item.id === id)
        if (!row || !fresh(row, now())) { expire(); return null }
        try {
          const data = await loadBody(root, row)
          return data && fresh(row, now()) ? {id, mime:row.mime, source:row.source, at:row.at, data} : null
        } catch { return null }
      })
    },
    remove(id) {
      return enqueue(() => {
        const next = rows.filter(row => row.id !== id)
        if (next.length === rows.length) return false
        commit(next)
        return true
      })
    },
    clear() { return enqueue(() => { commit([]); return true }) },
    async close() {
      closed = true
      clearTimeout(timer)
      await queue
      try { expire() } finally { rows = [] }
    }
  }
}

module.exports = {createHistory}
