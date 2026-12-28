'use strict'

const {createHash} = require('node:crypto')
const {activeSiteView, siteCondition} = require('../site-ops.cjs')

const issueWindow = 60 * 60_000
const recoveryWindow = 5 * 60_000
const publicFreshness = 75_000 // PublicSites checks every minute with 15 seconds of grace.
const rows = value => Array.isArray(value) ? value : []
const alertId = key => createHash('sha256').update(key).digest('hex').slice(0, 24)

// Only a short display label may cross the bridge. Never forward producer text,
// request contents, feed IDs, endpoints or arbitrary reason labels.
function privateName(value) {
  if (typeof value !== 'string' || !/^[\p{L}\p{N}\p{M} .·&（）()_-]{1,56}$/u.test(value)
    || /\b(?:bearer|token|password|secret|api[_-]?key)\b|[a-z0-9_-]{32}|\d{7}/i.test(value)) return '监测站点'
  return value.trim() || '监测站点'
}

function publicName(value) {
  try {
    const url = new URL(value)
    if (['https:', 'http:'].includes(url.protocol)) return url.hostname.slice(0, 64)
  } catch { /* An invalid URL must not leak its path into the island. */ }
  return '公开网站'
}

function describe(kind, status, code, reason) {
  if (kind === 'healthy') return '检查通过，网站已恢复'
  if (kind === 'login') return '需要重新登录'
  if (status === 'waiting_verification') return '需要人工验证'
  if (reason === 'source_rate_limit' || code === 429) return '访问频率受限'
  if (status === 'timeout' || code === 408 || code === 504) return '网站响应超时'
  if (status === 'offline') return '暂时无法连接网站'
  if (status === 'reported_down') return '网站报告服务中断'
  if (Number.isInteger(code) && code >= 400 && code <= 599) return '网站返回 HTTP ' + code
  return status === 'degraded' ? '服务状态不稳定' : '网站检查异常'
}

function createSites() {
  // Episode metadata only, scoped to this runtime. Missing rows cannot recover a site.
  const episodes = new Map()

  function snapshot(state, isMuted = () => false, now = Date.now()) {
    const sources = activeSiteView(state?.modules)
    const manual = new Set(rows(state?.websiteManualTasks).filter(t => t?.kind === 'login')
      .map(t => t.source + '/' + t.site))
    const monitored = new Set()
    const live = new Map()
    for (const server of rows(sources?.servers)) {
      if (!server?.allowed || !server.id) continue
      const verification = state.websiteVerification?.[server.id]
      const ops = server.site_ops
      for (const site of rows(ops?.sites)) {
        if (!site?.enabled || !site.site_id || site.status === 'paused' || site.display_status === 'paused') continue
        // A portal can be visible both through a native server and an imported feed.
        const key = (verification?.portal ? 'portal' : 'source/' + server.id) + '/' + site.site_id
        if (isMuted(server.id, site.site_id)) {
          episodes.delete(key)
          continue
        }
        monitored.add(key)
        if (!server.online || verification?.online === false || ops.status !== 'ok') continue
        let kind = siteCondition(site, now)
        if (!kind) continue
        if (kind === 'issue' && manual.has(server.id + '/' + site.site_id)) kind = 'login'
        const at = Date.parse(site.observed_at)
        const previous = live.get(key)
        if (previous && (previous.at > at || (previous.at === at && previous.kind === 'healthy'))) continue
        live.set(key, {kind, at, name:privateName(site.name),
          detail:describe(kind, site.display_status ?? site.status, site.http_status, site.reason_code)})
      }
    }

    let online = live.size > 0
    let unconfirmed = 0
    for (const site of rows(state?.publicSites?.sites)) {
      if (typeof site?.id !== 'string' || !/^[a-z0-9_-]{1,96}$/i.test(site.id)) continue
      const key = 'public/' + site.id
      monitored.add(key)
      const {checked:at, status} = site
      if (!Number.isSafeInteger(at) || at > now || now - at > publicFreshness ||
          (site.expires != null && site.expires <= now)) {
        unconfirmed++
        continue
      }
      // PublicSites owns the consecutive-failure threshold. A local outage, expired
      // publisher observation or pending check is neither a failure nor a recovery.
      const healthy = status === 'healthy' && !site.alerted
      if (!healthy && !['auth', 'abnormal', 'offline', 'timeout', 'reported_down'].includes(status)) {
        unconfirmed++
        continue
      }
      online = true
      // An HTTP access restriction must not turn a pending outage into a login
      // task or a recovery. Only a later healthy check can close that episode.
      if (site.mode === 'http' && status === 'auth') continue
      if (!healthy && !site.alerted) continue
      const kind = healthy ? 'healthy' : status === 'auth' ? 'login' : 'issue'
      const opened = site.event?.openedAt
      live.set(key, {kind, at, publicId:site.id, name:publicName(site.url),
        since:Number.isSafeInteger(opened) && opened > 0 && opened <= at ? opened : at,
        detail:describe(kind, status, site.code)})
    }

    for (const source of rows(state?.monitorSources?.sources)) {
      if (typeof source?.id !== 'string' || !/^[a-z0-9_-]{1,96}$/i.test(source.id)) continue
      const selected = new Set(rows(source.selected))
      const at = Date.parse(source.snapshot?.observed_at)
      const current = !source.stale && !source.error && !state?.localNetworkOffline &&
        Number.isFinite(at) && at + source.snapshot.ttl_seconds * 1000 > now
      const items = rows(source.snapshot?.items).filter(item => selected.has(item.id))
      if (!source.snapshot || (items.length && (!current || items.every(item => item.state === 'unknown')))) unconfirmed++
      for (const item of items) {
        const key = 'metric/' + source.id + '/' + item.id
        monitored.add(key)
        if (!current || item.state === 'unknown') continue
        online = true
        const healthy = item.state === 'ok'
        live.set(key, {kind:healthy ? 'healthy' : 'issue', at, name:privateName(item.label),
          detail:healthy ? '指标已恢复' : item.state === 'critical' ? '监控指标报告故障' : '监控指标报告警告'})
      }
    }

    const alerts = []
    for (const [key, sample] of live) {
      const previous = episodes.get(key)
      const {at, name, detail, publicId} = sample
      let {kind, since = Math.min(now, at)} = sample
      if (previous && at < previous.at) continue
      if (kind === 'healthy') {
        if (!previous || (previous.kind !== 'recovered' && at === previous.at)) continue
        kind = 'recovered'
        since = previous.kind === 'recovered' ? previous.since : Math.min(now, at)
        if ((previous.kind !== 'recovered' && now - previous.since >= issueWindow) || now - since >= recoveryWindow) {
          episodes.delete(key)
          continue
        }
      } else if (previous && previous.kind !== 'recovered') {
        // An actionable login can supersede an archived transport problem.
        since = kind === 'login' && previous.kind !== 'login' && now - previous.since >= issueWindow
          ? Math.min(now, at) : previous.since
      }
      const id = previous?.id || alertId(key)
      episodes.set(key, {id, at, kind, since, lastSeen:now})
      // Keep long-running incidents in desktop diagnostics. Access prompts stay actionable.
      if (kind !== 'recovered' && now - since >= issueWindow) continue
      alerts.push({id, kind, name, detail, since, ...(publicId ? {publicId} : {})})
    }
    for (const [key, previous] of episodes) {
      if (!monitored.has(key) && now - previous.lastSeen >= recoveryWindow) episodes.delete(key)
    }
    // Webhook events are plain text, never active content or v2 actions.
    const hookIds = new Set()
    for (const link of rows(state?.webhook?.links)) {
      hookIds.add(link.id)
      monitored.add('hook/' + link.id)
      if (link.online) online = true
      else unconfirmed++
    }
    for (const hook of rows(state?.webhook?.alerts)) {
      if (!hookIds.has(hook.id.replace(/-(?:test|info)$/, ''))) continue
      alerts.push({id:alertId('hook/' + hook.id),kind:['info','recovered'].includes(hook.kind)?hook.kind:'issue',
        name:hook.name,since:hook.since,hook:true,detail:[hook.title + (hook.count>1?' × '+hook.count:''),hook.detail].filter(Boolean).join(' · ')})
    }
    alerts.sort((a, b) => Number(a.kind === 'recovered') - Number(b.kind === 'recovered') || b.since - a.since)
    return {online, total:monitored.size, unconfirmed, alerts}
  }
  return {snapshot}
}

module.exports = {createSites}
