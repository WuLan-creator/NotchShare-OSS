/*
 * eIsland - https://github.com/JNTMTMTM/eIsland
 * Copyright (C) 2026-present JNTMTMTM and pyisland.com.
 * Original author: JNTMTMTM https://github.com/JNTMTMTM
 * NotchShare integration. GPL-3.0-or-later; author attributions retained.
 */
/** @file NotchShareSettings.tsx @description Collaboration preferences inside the original Settings application. @author 鸡哥 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MonitorLink } from '../../../../focused/MonitorLink';
import { RemotePanel } from '@notchshare/remote-panel';
import {Settings as ServerSettings} from '@notchshare/../../modules/server-ops/ui/Settings';
import { errorText, updateStates } from '@notchshare/candidate-text';
import { SettingsPageNavigation, SettingsPageNavigationToggle } from '../setting/components/SettingsPageNavigation';
import { useNotchShare, useNotchInputFocus } from './useNotchShare';
import { NotchCard, NotchToggle, SharingControls } from './NotchShareControls';
import './notchShare.css';

export const NOTCH_SETTINGS_PAGES = ['sharing', 'remote', 'modules', 'startup', 'updates'] as const;
type Page = typeof NOTCH_SETTINGS_PAGES[number];
let requestedPage: Page = 'sharing';
/** Retain a search destination until the native settings section has mounted. */
export function requestNotchSettingsPage(value: string) {
  if (NOTCH_SETTINGS_PAGES.includes(value as Page)) requestedPage = value as Page;
  window.dispatchEvent(new CustomEvent('notchshare:settings-page', { detail: requestedPage }));
}
/** Keep the one-time private repository credential local to the updates view. */
function UpdateSettings({ state, act }: Pick<ReturnType<typeof useNotchShare>, 'state' | 'act'>) {
  const { t } = useTranslation();
  const [token, setToken] = useState('');
  const [saving, setSaving] = useState(false);
  const update = state?.updates;
  const busy = saving || update?.state === 'checking' || update?.state === 'downloading';
  const canAuthorize = !!update && update.state !== 'development' && !busy;
  const updateError = update?.error || update?.github_error;

  async function saveToken(value: string) {
    setSaving(true);
    try {
      const saved = await act('update_github_token', { token: value });
      if (saved) setToken('');
    } finally { setSaving(false); }
  }

  return <div className="settings-cards">
    <NotchCard title={t('notchShare.updates')} hint={t('notchShare.updatesHint')}>
      <p aria-live="polite">{t('notchShare.version', { version: update?.version || '—' })} · {updateStates[update?.state || 'development']}</p>
      {update?.state === 'staged' && <p>{t('notchShare.updateReady', { version: update.available_version })}</p>}
      {updateError && <p role="alert">{t(`notchShare.updateErrors.${updateError}`, { defaultValue: errorText(updateError) })}</p>}
      <div className="notchshare-actions">
        <button disabled={!state || busy} onClick={() => { void act('update_check'); }}>{t('notchShare.checkUpdate')}</button>
        {state && update?.state === 'staged' && <button
          disabled={!!state.kvm?.active || state.pairs.length > 0 || state.transfers.some(v => !['completed', 'failed', 'cancelled', 'declined', 'expired', 'paused'].includes(v.state))}
          onClick={() => { void act('update_apply'); }}>{t('notchShare.applyUpdate')}</button>}
      </div>
    </NotchCard>
    <NotchCard title={t('notchShare.githubUpdate')} hint={t('notchShare.githubUpdateHint')}>
      {update?.github_configured && <p>{t('notchShare.githubUpdateSaved')}</p>}
      <form onSubmit={event => { event.preventDefault(); if (canAuthorize && token.trim()) void saveToken(token); }}>
        <div className="notchshare-actions">
          <input className="settings-input" type="password" autoComplete="off" spellCheck={false} maxLength={255}
            aria-label={t('notchShare.githubToken')} placeholder={t('notchShare.githubToken')}
            disabled={!canAuthorize} value={token} onChange={event => setToken(event.target.value)} />
          <button type="submit" disabled={!canAuthorize || !token.trim()}>{t('notchShare.githubTokenSave')}</button>
          {update?.github_configured && <button type="button" disabled={!canAuthorize} onClick={() => { void saveToken(''); }}>{t('notchShare.githubTokenRemove')}</button>}
        </div>
      </form>
    </NotchCard>
  </div>;
}
/** Use the same sidebar/card/page navigation and live preferences as upstream settings. */
export function NotchShareSettings({ initialPage, fixedPage, hideUpdates }: {
  initialPage?: Page; fixedPage?: Page; hideUpdates?: boolean;
} = {}) {
  const { t } = useTranslation(), { state, error, act, report } = useNotchShare();
  const [selectedPage, setPage] = useState<Page>(initialPage || requestedPage), [navigation, setNavigation] = useState(false);
  const page = fixedPage || (hideUpdates && selectedPage === 'updates' ? 'sharing' : selectedPage);
  const pages = hideUpdates ? NOTCH_SETTINGS_PAGES.filter(item => item !== 'updates') : NOTCH_SETTINGS_PAGES;
  const focus = useNotchInputFocus();
  useEffect(() => {
    const onPage = (e: Event) => setPage((e as CustomEvent<Page>).detail);
    window.addEventListener('notchshare:settings-page', onPage);
    return () => window.removeEventListener('notchshare:settings-page', onPage);
  }, []);
  const summary = (state?.modules?.nativeItems??state?.modules?.items)?.find(v => v.id === 'server-ops');
  const merged = state?.modules?.views['server-ops'];
  const view = merged&&{...merged,servers:merged.servers.filter(s=>!s.id.startsWith('feed-'))};
  const labels = Object.fromEntries(NOTCH_SETTINGS_PAGES.map(key => [key, t(`notchShare.${key}`)])) as Record<Page, string>;
  return <section className="max-expand-settings-section notchshare-native" data-notch-settings-page={page} onFocusCapture={focus} onBlurCapture={() => queueMicrotask(focus)}>
    <div className="max-expand-settings-title settings-app-title-line">
      {fixedPage ? <span>{labels[page]}</span> : <><span>{t('settings.labels.notchShare')}</span><span className="settings-app-title-sub">- {labels[page]}</span><SettingsPageNavigationToggle expanded={navigation} label={t(navigation ? 'settings.navigation.collapse' : 'settings.navigation.expand')} onToggle={() => setNavigation(!navigation)} /></>}
    </div>
    <p className="max-expand-settings-desc">{t(`notchShare.${page}Desc`)}</p>
    {error && <p role="alert">{error}</p>}
    <div className="settings-app-pages-layout"><div className="settings-app-page-main">
      {page === 'sharing' && <SharingControls state={state} act={act} />}
      {page === 'remote' && <div className="settings-cards"><NotchCard title={t('notchShare.remote')} hint={t('notchShare.remoteHint')}><RemotePanel state={state} report={report} /></NotchCard></div>}
      {page === 'modules' && <div className="settings-cards"><NotchCard title={t('notchShare.modules')} hint={t('notchShare.modulesHint')}>
        <NotchToggle title={t('notchShare.modules')} checked={summary?.enabled === true} disabled={!summary} change={enabled => { void act('module_config', { module: 'server-ops', enabled }); }} />
        {summary?.error && <p role="alert">{errorText(summary.error)}</p>}
      </NotchCard>{!fixedPage&&<MonitorLink/>}
        {summary?.enabled && <details className="settings-card" data-site-authorization open={view?.pairs.length ? true : undefined}>
          <summary>{t('wiSite.authorization')}</summary>
          <ServerSettings summary={summary} view={view} sdk={window.notchCandidate} standalone
            focusRequest={state?.modules?.focusRequest || 0} report={s=>report({ok:!s,result:true,error:s})}/>
        </details>}
      </div>}
      {page === 'startup' && <div className="settings-cards"><NotchCard title={t('notchShare.startup')} hint={t('notchShare.startupHint')}>
        <NotchToggle title={t('notchShare.startup')} checked={state?.startup?.enabled === true} disabled={!state?.startup?.available} change={enabled => { void act('startup_set', { enabled }); }} />
        {state?.startup?.error && <p role="alert">{errorText(state.startup.error)}</p>}
      </NotchCard></div>}
      {page === 'updates' && <UpdateSettings state={state} act={act}/>}
    </div>{!fixedPage && <SettingsPageNavigation activePage={page} expanded={navigation} pages={pages} pageLabels={labels} navigationLabel={t('settings.labels.notchShare')} onSelectPage={setPage} />}</div>
  </section>;
}
