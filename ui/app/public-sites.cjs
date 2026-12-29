'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {atomic} = require('../updater/common.cjs');
const {publicUrl, probeSite} = require('./public-site-probe.cjs');

const LIMIT = 24;
const FAILURE_THRESHOLD = 3;
const negativeResponses = new Set(['abnormal', 'reported_down']);
const httpSamples = new Set(['healthy', 'auth', 'abnormal', 'redirect', 'cross_host']);
const jsonSamples = new Set(['healthy', 'abnormal', 'reported_down']);

// A sample contains allowlisted scalars only. HTTP errors are valid HTTP measurements.
// In JSON mode a response must contain a valid, unexpired publisher observation.
function sampleOf(result, checked, mode) {
  if (!result || !Number.isSafeInteger(checked) || checked < 0 ||
      !Number.isInteger(result.code) || result.code < 100 || result.code > 599 ||
      !Number.isSafeInteger(result.responseMs) || result.responseMs < 0) return null;
  let observed = null, expires = null;
  if (mode === 'json') {
    if (!jsonSamples.has(result.status) || !Number.isSafeInteger(result.observed) ||
        !Number.isSafeInteger(result.expires) || result.observed > checked || result.expires <= checked) return null;
    observed = result.observed;
    expires = result.expires;
  } else if (!httpSamples.has(result.status)) return null;
  const sample = {status:result.status, code:result.code, responseMs:result.responseMs, checked, observed, expires};
  if (mode === 'http' && result.status === 'healthy' && result.loginRedirect === true &&
      [301,302,303,307,308].includes(result.code)) sample.loginRedirect = true;
  return sample;
}
function entry(url, mode, id = randomUUID(), alerted = false) {
  if (!['http', 'json'].includes(mode)) throw Error('public_sites_mode');
  return {id, url:publicUrl(url), mode, alerted, failures:0, checked:null, result:{status:'pending'},
    streakKind:null, event:null, lastValid:null, timer:null, task:null, controller:null};
}

class PublicSites {
  constructor({directory, changed, alert, isOnline = () => true, probe = probeSite, now = Date.now, interval = 60000}) {
    this.file = path.join(directory, 'public-sites.json');
    this.samplesFile = path.join(directory, 'public-site-observations.json');
    Object.assign(this, {changed, alert, isOnline, probe, now, interval});
    this.sites = new Map();
    this.storageError = false;
    this.closed = false;
    try {
      const stored = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (stored.version !== 1 || !Array.isArray(stored.sites) || stored.sites.length > LIMIT) throw Error();
      for (const item of stored.sites) {
        if (!/^[a-f\d-]{36}$/.test(item.id) || typeof item.alerted !== 'boolean' || this.sites.has(item.id)) throw Error();
        const site = entry(item.url, item.mode, item.id, item.alerted);
        const event = item.event;
        if (event && /^[a-f\d-]{36}$/.test(event.id) && Number.isSafeInteger(event.at) &&
            (event.openedAt === null || Number.isSafeInteger(event.openedAt)) &&
            (site.alerted ? ['failure','unreachable','mixed'].includes(event.kind) : event.kind === 'recovered')) {
          site.event = {id:event.id, kind:event.kind, at:event.at, openedAt:event.openedAt};
        }
        this.sites.set(site.id, site);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') {
        this.sites.clear();
        this.unreadable = this.storageError = true;
      }
    }
    try {
      const cache = JSON.parse(fs.readFileSync(this.samplesFile, 'utf8'));
      if (cache.version !== 1 || !Array.isArray(cache.rows) || cache.rows.length > LIMIT) throw Error();
      let retired = false;
      for (const row of cache.rows) {
        const site = this.sites.get(row.id);
        if (!site) continue;
        site.lastValid = sampleOf(row, row.checked, site.mode);
        // Older versions classified login redirects as failures. Retire only
        // alerts backed by that legacy sample, without announcing a recovery.
        if (site.mode === 'http' && site.event?.kind === 'failure' && site.lastValid?.status === 'auth' &&
            [301,302,303,307,308].includes(site.lastValid.code) && site.lastValid.checked >= site.event.at) {
          site.alerted = false;
          site.event = null;
          retired = true;
        }
      }
      if (retired) this.save(this.sites.values());
    } catch (error) { this.sampleError = error.code !== 'ENOENT'; }
  }
  flushSamples() {
    clearTimeout(this.sampleTimer);
    this.sampleTimer = null;
    if (!this.samplesDirty) return;
    const rows = [];
    for (const site of this.sites.values()) {
      if (site.lastValid) rows.push({id:site.id, ...site.lastValid});
    }
    try {
      atomic(this.samplesFile, {version:1, rows});
      this.sampleError = this.samplesDirty = false;
    } catch { this.sampleError = true; }
  }
  save(sites) {
    if (this.unreadable) throw Error('public_sites_storage');
    try {
      atomic(this.file, {version:1, sites:Array.from(sites, ({id, url, mode, alerted, event}) => ({id, url, mode, alerted, event}))});
      this.storageError = false;
    } catch {
      this.storageError = true;
      throw Error('public_sites_storage');
    }
  }
  view() {
    const now = this.now();
    const localOffline = this.sites.size > 0 && !this.isOnline();
    return {storageError:!!(this.storageError || this.sampleError), sites:Array.from(this.sites.values(), site => {
      const {status, code = null, responseMs = null, observed = null, expires = null} = site.result;
      let current = expires !== null && now >= expires ? 'stale' : status;
      if (this.overdue(site, now)) current = 'interrupted';
      if (localOffline) current = 'local_offline';
      return {id:site.id, url:site.url, mode:site.mode, checked:site.checked, code, responseMs, observed, expires,
        status:current, ...(current === 'healthy' && site.result.loginRedirect === true && {loginRedirect:true}),
        lastValid:site.lastValid,
        checking:!!site.task, failures:site.failures, alerted:site.alerted, event:site.event};
    })};
  }
  overdue(site, now) {
    return site.checked !== null && now - site.checked > this.interval + 15000;
  }
  start() {
    for (const site of this.sites.values()) this.check(site.id);
  }
  updateAlert(site) {
    const {status, code} = site.result;
    let kind = null;
    // Anonymous HTTP checks cannot infer an outage or recovery from an access
    // restriction. JSON monitors still require their configured publisher feed.
    if (code && (negativeResponses.has(status) || (site.mode === 'json' && status === 'auth'))) kind = 'failure';
    if (status === 'timeout' || status === 'offline') kind = 'unreachable';
    if (!site.failures || !kind) site.streakKind = kind;
    else if (kind !== site.streakKind) site.streakKind = 'mixed';
    site.failures = kind ? site.failures + 1 : 0;

    if (!site.alerted && site.failures >= FAILURE_THRESHOLD) {
      site.alerted = true;
      site.event = {kind:site.streakKind, id:randomUUID(), at:site.checked, openedAt:site.checked};
    } else if (site.alerted && status === 'healthy') {
      site.alerted = false;
      site.event = {kind:'recovered', id:site.event?.id ?? randomUUID(), at:site.checked, openedAt:site.event?.openedAt ?? null};
    } else return;
    try { this.save(this.sites.values()); } catch { /* view exposes storageError */ }
    this.alert(site.event.kind);
  }
  add(url, mode) {
    const site = entry(url, mode);
    if (this.sites.size >= LIMIT) throw Error('public_sites_limit');
    if ([...this.sites.values()].some(s => s.url === site.url && s.mode === mode)) throw Error('public_sites_duplicate');
    this.save([...this.sites.values(), site]);
    this.sites.set(site.id, site);
    this.check(site.id);
    return true;
  }
  remove(id) {
    const site = this.sites.get(id);
    if (!site) throw Error('public_sites_missing');
    this.save([...this.sites.values()].filter(s => s !== site));
    this.sites.delete(id);
    if (site.lastValid) { this.samplesDirty = true; this.flushSamples(); }
    clearTimeout(site.timer);
    site.controller?.abort();
    this.changed();
    return true;
  }
  check(id) {
    const site = this.sites.get(id);
    if (!site || this.closed) throw Error('public_sites_missing');
    if (site.task) return site.task;
    clearTimeout(site.timer);
    site.controller = new AbortController();
    const started = performance.now();
    site.task = Promise.resolve().then(() => this.isOnline()
      ? this.probe(site, site.controller.signal) : {status:'local_offline'})
      .catch(() => ({status:'interrupted'}))
      .then(result => {
        if (this.closed || !this.sites.has(id)) return false;
        const checked = this.now();
        if (this.overdue(site, checked)) site.failures = 0;
        if (!this.isOnline()) result = {status:'local_offline'};
        if (site.mode === 'json' && result.observed < (site.lastValid?.observed ?? -Infinity)) {
          result = {code:result.code, responseMs:result.responseMs, status:'invalid'};
        }
        site.checked = checked;
        site.result = result;
        const sample = sampleOf(result, checked, site.mode);
        if (sample) {
          site.lastValid = sample;
          this.samplesDirty = true;
          if (!this.sampleTimer) {
            this.sampleTimer = setTimeout(() => this.flushSamples(), 1000);
            this.sampleTimer.unref();
          }
        }
        this.updateAlert(site);
        return true;
      }).finally(() => {
        site.task = site.controller = null;
        if (!this.closed && this.sites.has(id)) {
          const remaining = Math.max(0, this.interval - (performance.now() - started));
          site.timer = setTimeout(() => this.check(id), remaining);
          site.timer.unref();
          this.changed();
        }
      });
    this.changed();
    return site.task;
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.flushSamples();
    for (const site of this.sites.values()) {
      clearTimeout(site.timer);
      site.controller?.abort();
    }
  }
}
module.exports = {PublicSites};
