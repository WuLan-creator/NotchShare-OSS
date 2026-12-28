import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ModelConnection, ModelProfile, ModelProtocol } from '@notchshare/../sdk/candidate';
import { NotchKimiSettings } from './NotchKimiSettings';
import { useNotchModels } from './useNotchModels';
import { NotchProviderPicker, type AccountProvider } from './NotchProviderPicker';
import { TrialStatus } from './TrialStatus';
import './notchModels.css';

const protocols: ModelProtocol[] = ['chat', 'responses', 'anthropic', 'anthropic-bearer', 'gemini'];
const blank = { name: '', protocol: 'chat' as ModelProtocol, url: '', key: '' };
const split = (raw: string) => [...new Set(raw.split(/[,\n]/).map(value => value.trim()).filter(Boolean))];
const localEndpoint = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/;

export function NotchModelSettings() {
  const { t } = useTranslation();
  const label = (key: string) => t('notchModels.' + key);
  const { api, status, error: loadError, setStatus } = useNotchModels();
  const [draft, setDraft] = useState<ModelConnection & { name: string }>(blank);
  const [editing, setEditing] = useState(false);
  const [legacy, setLegacy] = useState(false);
  const [externalAccount, setExternalAccount] = useState<Exclude<AccountProvider, 'codex'>>();
  const [accountBusy, setAccountBusy] = useState(false);
  const [checkingTrial, setCheckingTrial] = useState(false);
  const [available, setAvailable] = useState<string[]>([]);
  const [modelSearch, setModelSearch] = useState('');
  const [modelInput, setModelInput] = useState('');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const discovery = useRef(0);
  const lastKey = useRef('');
  const saved = status?.profiles.filter(item => !item.account && !['notch-free','notch-local'].includes(item.id)) ?? [];
  const trial = status?.profiles.find(item => item.id === 'notch-free');
  const local = status?.profiles.find(item => item.id === 'notch-local');
  const usingTrial = status?.selected?.profileId === 'notch-free';
  const usingLocal = status?.selected?.profileId === 'notch-local';
  const loginCard = useRef<HTMLElement>(null);
  const active = status?.profiles.find(profile => profile.id === draft.id);
  const choices = split(modelInput);

  useEffect(() => () => { discovery.current++; lastKey.current = ''; }, []);
  const invalidate = () => {
    discovery.current++;
    lastKey.current = '';
    setAvailable([]); setDiscovering(false); setModelSearch('');
  };
  const reset = (profile?: ModelProfile) => {
    invalidate();
    setExternalAccount(undefined); setError(''); setMessage('');
    setLegacy(Boolean(profile?.legacy));
    setEditing(true);
    const next = profile ? { id: profile.id, name: profile.name, protocol: profile.protocol, url: profile.url, key: '' } : blank;
    setDraft(next);
    setModelInput(profile?.models.join('\n') || '');
    if (profile && !profile.legacy && (profile.hasKey || localEndpoint.test(profile.url))) void discover(next);
  };
  const discover = async (input: ModelConnection) => {
    if (!api || !input.url) return;
    const generation = ++discovery.current;
    lastKey.current = input.key;
    setDiscovering(true); setError(''); setMessage('');
    try {
      const result = await api.discover(input);
      if (generation !== discovery.current) return;
      if (result.ok) {
        setAvailable(result.result.models);
      } else {
        setError(result.error ?? 'model_network');
      }
    } catch { if (generation === discovery.current) setError('model_network'); }
    finally { if (generation === discovery.current) setDiscovering(false); }
  };
  const choosePreset = (chosen?: { name: string; protocol: ModelProtocol; url: string; group: string }) => {
    invalidate(); setError(''); setMessage(''); setModelInput('');
    setExternalAccount(undefined);
    setLegacy(false);
    setEditing(true);
    const next = chosen ? { ...blank, name: chosen.name, protocol: chosen.protocol, url: chosen.url } : blank;
    setDraft(next);
    if (chosen?.group === 'local') void discover(next);
  };
  const openAccount = (provider: AccountProvider) => {
    if (provider === 'codex') {
      loginCard.current?.scrollIntoView({block:'nearest'});
      loginCard.current?.querySelector<HTMLElement>('button, select')?.focus();
    }
    else { setExternalAccount(provider); setEditing(true); setError(''); setMessage(''); }
  };
  const checkTrial = async () => {
    if (!api || checkingTrial) return;
    setCheckingTrial(true); setError('');
    try {
      const result = await api.status(true);
      if (result.ok) setStatus(result.result);
      else setError(result.error ?? 'model_trial_unavailable');
    } catch { setError('model_trial_unavailable'); }
    finally { setCheckingTrial(false); }
  };
  const accountAction = async (action: 'login' | 'cancelLogin' | 'logout') => {
    if (!api || accountBusy) return;
    setAccountBusy(true); setError('');
    try {
      const result = await api[action]();
      if (result.ok) setStatus(result.result);
      else setError(result.error ?? 'model_account_request');
    } catch { setError('model_account_request'); }
    finally { setAccountBusy(false); }
  };
  const mutate = async (action: 'save' | 'remove' | 'select', profile?: ModelProfile, model?: string) => {
    if (!api || busy) return;
    setBusy(true); setError(''); setMessage('');
    try {
      const result = action === 'save' ? await api.save({ ...draft, models: choices })
        : action === 'remove' ? await api.remove(draft.id!)
        : await api.select({ profileId: profile!.id, model: model ?? profile!.models[0] });
      if (!result.ok) { setError(result.error ?? 'model_storage'); return; }
      setStatus(result.result);
      if (action !== 'select') {
        reset(); setEditing(false);
      }
      setMessage(label(action + 'Done'));
    } catch { setError('model_storage'); }
    finally { setBusy(false); }
  };
  const sameConnection = active?.url === draft.url && active.protocol === draft.protocol;
  const catalogModels = [...new Set([...choices, ...(sameConnection ? active.models : []), ...available])];
  const matchingModels = catalogModels.filter(model => model.toLowerCase().includes(modelSearch.trim().toLowerCase()));
  const canDiscover = Boolean(draft.url && (draft.key.trim() || (sameConnection && active.hasKey) ||
    localEndpoint.test(draft.url)));
  const account = status?.account;
  const connected = status?.profiles.find(profile => profile.account === 'codex');
  const failure = error || loadError;
  const accountPanel = <div className="notch-account-panel" data-model-account-state={account?.state}>
    {account?.state === 'signedIn' ? <>
      <span>{label('accountConnected')}</span>
      {connected && <label className="settings-field notch-account-models">
        <span className="settings-field-label">{label('accountModels')}</span>
        <select className="settings-field-input" data-model-account-selection disabled={busy}
          value={status?.selected?.profileId === connected.id ? status.selected.model : ''}
          onChange={event => void mutate('select', connected, event.target.value)}>
          <option value="" disabled>{label('chooseModel')}</option>
          {connected.models.map(model => <option key={model} value={model}>{model}</option>)}
        </select>
      </label>}
      <button className="settings-button" type="button" disabled={accountBusy} onClick={() => void accountAction('logout')}>{label('accountLogout')}</button>
    </> : account?.state === 'signingIn' ? <>
      <span role="status">{label('accountWaiting')}</span>
      <button className="settings-button" type="button" disabled={accountBusy} onClick={() => void accountAction('cancelLogin')}>{label('accountCancel')}</button>
    </> : account?.state === 'missing' ? <>
      <button className="settings-button" type="button" data-model-account-install onClick={() => {
        void api?.openAccountSite('codex').then(result => {
          if (!result.ok) setError('model_account_request');
        }).catch(() => setError('model_account_request'));
      }}>{label('accountInstall')}</button>
      <small>{label('accountMissing')}</small>
    </> : <>
      <button className="settings-button" data-model-account-login type="button" disabled={accountBusy || !api || !account}
        onClick={() => void accountAction('login')}>{label('accountLogin')}</button>
      <small>{label('accountLoginHint')}</small>
    </>}
    {account?.error && <small role="status">{label('errors.' + account.error)}</small>}
  </div>;

  return <div className="settings-cards notch-model-settings" data-notch-model-settings>
    {trial && <section className="settings-card notch-trial-settings" data-model-trial>
      <div className="notch-model-heading">
        <h3 className="settings-card-title">{label('trial')}</h3>
        {(usingTrial || status?.trial?.available != null) && <TrialStatus trial={status?.trial}/>}
      </div>
      <p>{label('trialPrivacy')}</p>
      {status?.trial?.remaining === 0 && <p>{label(status.trial.mode === 'daily' ? 'trialTomorrow' : 'trialContinue')}</p>}
      <div className="notch-model-actions">
        <button type="button" className="settings-button" data-model-trial-use aria-pressed={usingTrial}
          disabled={busy || usingTrial} onClick={() => void mutate('select', trial)}>
          {label(usingTrial ? 'active' : 'trialUse')}
        </button>
        {local && <button type="button" className="settings-button" data-model-local-use aria-pressed={usingLocal}
          disabled={busy || usingLocal} onClick={() => void mutate('select', local)}>
          {label(usingLocal ? 'trialLocalActive' : 'trialLocal')}
        </button>}
        <button type="button" className="settings-button" data-model-trial-check
          disabled={busy || checkingTrial} onClick={() => void checkTrial()}>
          {label(checkingTrial ? 'trialPending' : 'trialCheck')}
        </button>
      </div>
      {usingLocal && <p>{status?.local?.profileId === 'loopback-ollama' ? 'Ollama · ' + status.local.model : label('trialLocalHint')}</p>}
    </section>}
    <section className="settings-card notch-linked-account" ref={loginCard}>
      <h3 className="settings-card-title">{label('trialAccount')}</h3>
      {accountPanel}
    </section>
    <details className="settings-card notch-developer-settings" data-model-developer>
      <summary>{label('trialDeveloper')}</summary>
      <div className="notch-model-advanced">
    {!editing && saved.length > 0 && <details className="settings-card notch-saved-profiles">
      <summary>{label('profiles')} <small>{saved.length}</small></summary>
      {saved.map(profile => <div className="notch-model-profile" key={profile.id}>
        <div><strong>{profile.name}</strong><small>{profile.models.join(' · ')}</small></div>
        {status?.selected?.profileId === profile.id ? <span>{label('active')}</span> :
          <button type="button" className="settings-button" onClick={() => void mutate('select', profile)} disabled={busy}>{label('use')}</button>}
        <button type="button" className="settings-button" onClick={() => reset(profile)} disabled={busy}>{label('edit')}</button>
      </div>)}
    </details>}
    {!editing && <NotchProviderPicker choose={choosePreset} openAccount={openAccount}/>}
    {editing && <button type="button" className="settings-button notch-provider-back" onClick={() => {
      invalidate(); setEditing(false); setExternalAccount(undefined); setError('');
    }}>{label('back')}</button>}
    {editing && externalAccount && <section className="settings-card">
      <h3>{label(({claude:'accountClaude',copilot:'accountCopilot',grok:'accountGrok'} as const)[externalAccount])}</h3>
      <p>{label('externalAccountHint')}</p>
      <button type="button" className="settings-button" onClick={() => {
        void api?.openAccountSite(externalAccount).then(result => {
          if (!result.ok) setError('model_account_request');
        }).catch(() => setError('model_account_request'));
      }}>{label('openOfficialLogin')}</button>
    </section>}
    {editing && !externalAccount && (legacy ? <NotchKimiSettings /> : <form className="settings-card settings-field-group"
      onSubmit={event => { event.preventDefault(); void mutate('save'); }}>
      <div className="notch-model-connection-fields">
        <label className="settings-field"><span className="settings-field-label">{label('name')}</span>
          <input className="settings-field-input" value={draft.name} maxLength={80} required
            onChange={event => setDraft({ ...draft, name: event.target.value })} /></label>
        <label className="settings-field"><span className="settings-field-label">{label('protocol')}</span>
          <select className="settings-field-input" value={draft.protocol} onChange={event => {
            invalidate(); setDraft({ ...draft, key: '', protocol: event.target.value as ModelProtocol });
          }}>{protocols.map(protocol => <option key={protocol} value={protocol}>{label(protocol)}</option>)}</select></label>
      </div>
      <label className="settings-field"><span className="settings-field-label">{label('endpoint')}</span>
        <input className="settings-field-input" type="url" required value={draft.url} spellCheck={false}
          onChange={event => { invalidate(); setDraft({ ...draft, key: '', url: event.target.value }); }} /></label>
      <div className="notch-model-credential-fields">
        <div>
          <label className="settings-field"><span className="settings-field-label">API Key</span>
            <input className="settings-field-input" data-model-key type="password" autoComplete="off" spellCheck={false} value={draft.key}
              placeholder={active?.hasKey ? label('keySaved') : undefined}
              onChange={event => { invalidate(); setDraft({ ...draft, key: event.target.value }); }}
              onBlur={() => { if (draft.key.trim() && lastKey.current !== draft.key) void discover(draft); }} /></label>
        </div>
        <section data-api-models className="notch-model-catalog" aria-labelledby="notch-api-models-title" aria-busy={discovering}>
          <div className="notch-model-heading">
            <span className="settings-field-label" id="notch-api-models-title">{label('apiModels')}</span>
            <button type="button" className="settings-button" disabled={!canDiscover || busy || discovering}
              onClick={() => void discover(draft)}>{label(discovering ? 'fetching' : 'discover')}</button>
          </div>
          {!!catalogModels.length && <div className="notch-model-options">
            {catalogModels.length > 10 && <input className="settings-field-input" type="search" aria-label={label('searchModel')}
              placeholder={label('searchModel')} value={modelSearch} onChange={event => setModelSearch(event.target.value)} />}
            <div className="notch-model-options-list">
              {matchingModels.map(model => <label key={model}>
                <input type="checkbox" value={model} checked={choices.includes(model)} disabled={choices.length >= 64 && !choices.includes(model)}
                  onChange={event => setModelInput((event.target.checked ? [...choices, model] : choices.filter(id => id !== model)).join('\n'))} />
                <span>{model}</span>
              </label>)}
            </div>
          </div>}
          <textarea id="notch-model-ids" className="settings-field-input" rows={Math.min(4, Math.max(1, choices.length))}
            value={modelInput} aria-label={label('manualModels')} spellCheck={false} placeholder={label('manualModels')}
            onChange={event => setModelInput(event.target.value)} />
        </section>
      </div>
      {status && !status.secure && <small>{label('errors.model_key_store')}</small>}
      <div className="notch-model-actions">
        <button type="submit" className="settings-ai-workspace-add-btn" disabled={!status || busy || !choices.length || choices.length > 64}>
          {label(draft.id ? 'save' : usingTrial || !status?.selected ? 'saveAndUse' : 'saveOnly')}
        </button>
        {active && <button type="button" className="settings-button" disabled={busy} onClick={() => {
          if (window.confirm(label('confirmRemove'))) void mutate('remove');
        }}>{label('remove')}</button>}
      </div>
    </form>)}
      </div>
    </details>
    {(failure || message) && <p role="status" className="notch-model-status">
      {failure ? t('notchModels.errors.' + failure, { defaultValue: label('errors.model_provider') }) : message}
    </p>}
  </div>;
}
