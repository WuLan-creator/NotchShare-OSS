'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { atomic, verify, verifyFile } = require('../updater/common.cjs');

const {releaseTag, matches} = require('./product-version.cjs');
const API = 'https://api.github.com/repos/WuLan-creator/NotchShare-OSS';
const ASSET_HOSTS = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com', 'github-releases.githubusercontent.com']);
const MANIFEST_LIMIT = 64 * 1024;
const RELEASE_LIMIT = 256 * 1024;

async function readJson(response, limit) {
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > limit) throw Error('update_invalid_manifest');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Error('update_invalid_manifest'); }
}

class GitHubUpdateSource {
  constructor(directory, storage, request = fetch, publicChannel = require('./public-channel.cjs').isPublic()) {
    this.publicChannel = publicChannel;
    this.channel = publicChannel ? 'desktop' : 'candidate';
    this.api = publicChannel ? 'https://api.github.com/repos/WuLan-creator/NotchShare-OSS' : API;
    this.directory = directory;
    this.storage = storage;
    this.request = request;
    this.authority = path.join(directory, 'github-update-access.json');
    this.cache = path.join(directory, 'github-update');
    this.archive = path.join(this.cache, 'application.tar.gz');
    this.marker = path.join(this.cache, 'manifest.json');
  }

  get configured() {
    if (this.publicChannel) return true;
    try { return typeof JSON.parse(fs.readFileSync(this.authority, 'utf8')).secret === 'string'; }
    catch { return false; }
  }

  get secureStorage() {
    if (!this.storage?.isEncryptionAvailable()) return false;
    if (process.platform !== 'linux') return true;
    const backend = this.storage.getSelectedStorageBackend?.();
    return !!backend && backend !== 'basic_text' && backend !== 'unknown';
  }

  headers(Accept, token) {
    return this.publicChannel ? {Accept} : {Accept, Authorization: 'Bearer ' + token};
  }

  token() {
    if (this.publicChannel) return '';
    if (!this.configured) return '';
    if (!this.secureStorage) throw Error('update_github_key_store');
    try {
      const stored = JSON.parse(fs.readFileSync(this.authority, 'utf8')).secret;
      return this.storage.decryptString(Buffer.from(stored, 'base64'));
    } catch { throw Error('update_github_key_store'); }
  }

  saveToken(value) {
    if (this.publicChannel) throw Error('update_github_invalid_token');
    if (typeof value !== 'string') throw Error('update_github_invalid_token');
    const token = value.trim();
    if (!token) {
      if (fs.existsSync(this.authority)) fs.rmSync(this.authority);
      return;
    }
    if (!/^github_pat_[a-zA-Z0-9_]{30,240}$/.test(token)) throw Error('update_github_invalid_token');
    if (!this.secureStorage) throw Error('update_github_key_store');
    atomic(this.authority, {secret: this.storage.encryptString(token).toString('base64')});
  }

  async asset(id, token, timeoutMs) {
    if (!Number.isSafeInteger(id) || id < 1) throw Error('update_invalid_manifest');
    const signal = AbortSignal.timeout(timeoutMs);
    const response = await this.request(this.api + '/releases/assets/' + id, {
      headers: this.headers('application/octet-stream', token),
      redirect: 'manual', signal,
    });
    if (response.status === 200) return response;
    if (response.status !== 302) {
      await response.body?.cancel();
      if (!this.publicChannel && [401, 403, 404].includes(response.status)) throw Error('update_github_unauthorized');
      throw Error('update_download_failed');
    }
    await response.body?.cancel();
    const location = response.headers.get('location');
    if (!location) throw Error('update_github_redirect');
    let url;
    try { url = new URL(location); } catch { throw Error('update_github_redirect'); }
    if (url.protocol !== 'https:' || url.port || url.username || url.password || !ASSET_HOSTS.has(url.host)) {
      throw Error('update_github_redirect');
    }
    const download = await this.request(url.href, {redirect: 'error', signal});
    if (download.status === 200) return download;
    await download.body?.cancel();
    throw Error('update_download_failed');
  }

  restore(publicKey, target, keepPrior = false) {
    if (!fs.existsSync(this.marker)) return null;
    try {
      if (fs.statSync(this.marker).size > MANIFEST_LIMIT) throw Error('update_invalid_manifest');
      const envelope = JSON.parse(fs.readFileSync(this.marker, 'utf8'));
      const {manifest, asset} = verify(envelope, publicKey, target);
      if (manifest.channel !== this.channel) throw Error('update_invalid_manifest');
      if (fs.statSync(this.archive).size !== asset.size) throw Error('update_hash_mismatch');
      verifyFile(this.archive, asset);
      return {envelope, archive: this.archive, version: manifest.version, product: manifest.product_version, source: 'github'};
    } catch (error) {
      if (keepPrior && error.message === 'update_old_version') return null;
      fs.rmSync(this.marker, {force: true});
      fs.rmSync(this.archive, {force: true});
      return null;
    }
  }

  // Mirror only the signed Mac distribution, in an isolated directory. The
  // credential and the desktop's own staged update never enter this directory.
  async mirrorMac(publicKey) {
    if (this.publicChannel || !this.configured) return null;
    const directory = path.join(this.directory, 'published', 'darwin-x64');
    const marker = path.join(directory, 'manifest.json');
    const target = {platform:'darwin', arch:'x64', runtime:'45.2.1', current:0};
    let previous;
    if (fs.existsSync(marker)) {
      try {
        if (fs.statSync(marker).size > MANIFEST_LIMIT) throw Error('update_invalid_manifest');
        const old = JSON.parse(fs.readFileSync(marker, 'utf8'));
        const {manifest, asset} = verify(old, publicKey, target);
        const file = path.join(directory, asset.sha256 + '.tar.gz');
        const stat = fs.lstatSync(file);
        if (!stat.isFile() || stat.size !== asset.size) throw Error('update_hash_mismatch');
        const stamp = asset.sha256 + ':' + stat.mtimeMs;
        if (stamp !== this.mirrorStamp) verifyFile(file, asset);
        this.mirrorStamp = stamp;
        previous = file;
        target.current = manifest.version;
      } catch { /* Corrupt or incomplete mirrors are replaced only after verifying the new payload. */ }
    }
    const result = await this.check(publicKey, target, ()=>{}, {directory, marker});
    if (previous && result && previous !== result.archive) {
      try { fs.unlinkSync(previous); } catch { /* A client might still have the old package open. */ }
    }
    return result?.version ?? target.current;
  }

  async check(publicKey, target, downloading, mirror = null, keepPrior = false) {
    const cached = mirror ? null : this.restore(publicKey, target, keepPrior);
    if (cached) return cached;
    const token = this.token();
    if (!this.publicChannel && !token) return null;
    const response = await this.request(this.api + '/releases/latest', {
      headers: this.headers('application/vnd.github+json', token),
      redirect: 'error', signal: AbortSignal.timeout(12000),
    });
    if (response.status !== 200) {
      await response.body?.cancel();
      if (!this.publicChannel && response.status === 404) {
        const repository = await this.request(this.api, {
          headers: this.headers('application/vnd.github+json', token),
          redirect: 'error', signal: AbortSignal.timeout(12000),
        });
        await repository.body?.cancel();
        if (repository.status === 200) return null;
      }
      if (!this.publicChannel && [401, 403, 404].includes(response.status)) throw Error('update_github_unauthorized');
      throw Error('update_download_failed');
    }
    const release = await readJson(response, RELEASE_LIMIT);
    const tag = releaseTag(release?.tag_name);
    if (!tag || release.draft || release.prerelease) {
      if (this.publicChannel) throw Error('update_invalid_manifest');
      return null;
    }
    if (tag.product && !this.publicChannel) return null;
    // Only a verified manifest can identify the build behind a semantic tag.
    if (tag.build !== undefined && tag.build <= target.current) return null;
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const signed = assets.find(value => value?.state === 'uploaded' && value.name === 'manifest.json');
    if (!signed || signed.size < 1 || signed.size > MANIFEST_LIMIT) throw Error('update_invalid_manifest');
    const envelope = await readJson(await this.asset(signed.id, token, 15000), MANIFEST_LIMIT);
    let checked;
    try { checked = verify(envelope, publicKey, target); }
    catch (error) {
      if (error.message === 'update_old_version' || (!this.publicChannel && error.message === 'update_wrong_target')) return null;
      throw error;
    }
    const {manifest, asset} = checked;
    if (manifest.channel !== this.channel || !matches(tag, manifest)) throw Error('update_invalid_manifest');
    const packageAsset = assets.find(value => value?.state === 'uploaded' && value.name === asset.sha256 + '.tar.gz');
    if (!packageAsset || packageAsset.size !== asset.size) throw Error('update_invalid_manifest');
    downloading();
    const directory = mirror?.directory || this.cache;
    const archive = mirror ? path.join(directory, asset.sha256+'.tar.gz') : this.archive;
    fs.mkdirSync(directory, {recursive: true, mode: 0o700});
    const partial = path.join(directory, 'download.part');
    fs.rmSync(partial, {force: true});
    const hash = crypto.createHash('sha256');
    let size = 0;
    try {
      const download = await this.asset(packageAsset.id, token, 600000);
      await pipeline(download.body, new Transform({
        transform(chunk, _encoding, callback) {
          size += chunk.length;
          if (size > asset.size) return callback(Error('update_hash_mismatch'));
          hash.update(chunk);
          callback(null, chunk);
        },
      }), fs.createWriteStream(partial, {flags: 'wx', mode: 0o600}));
      if (size !== asset.size || hash.digest('hex') !== asset.sha256) throw Error('update_hash_mismatch');
      fs.renameSync(partial, archive);
      atomic(mirror?.marker || this.marker, envelope);
      return {envelope, archive, version: manifest.version, product: manifest.product_version, source: 'github'};
    } finally { fs.rmSync(partial, {force: true}); }
  }
}

module.exports = { GitHubUpdateSource };
