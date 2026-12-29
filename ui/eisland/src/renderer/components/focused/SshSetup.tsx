/* eIsland · GPL-3.0-or-later. */
import {useEffect,useLayoutEffect,useRef} from 'react';
import {useTranslation} from 'react-i18next';
import {parseSshAddressInput,validSshHost} from './sshAddressInput';
import {canInspect,hasEntries,useSshSession,type SshSetupSession} from './sshSetupSession';
import {SshProfileFields} from './SshProfileFields';

export function SshSetup({session}:{session:SshSetupSession}){
  const {t}=useTranslation();
  const {draft}=useSshSession(session);
  useEffect(()=>session.checkExpiry(),[session]);
  const {host,port,user,key,review,pending,error}=draft;
  const passwordLogin=draft.method==='password';
  const password=useRef<HTMLInputElement>(null),remember=useRef<HTMLInputElement>(null);
  useEffect(()=>{
    if(typeof window==='undefined'||typeof document==='undefined')return;
    const clear=()=>{if(password.current)password.current.value='';};
    const hidden=()=>{if(document.hidden)clear();};
    window.addEventListener('blur',clear);
    document.addEventListener('visibilitychange',hidden);
    return ()=>{clear();window.removeEventListener('blur',clear);document.removeEventListener('visibilitychange',hidden);};
  },[]);
  const connect=()=>{
    if(!review)return;
    const input=password.current;
    if(passwordLogin&&(!input||!input.reportValidity()))return;
    void session.connect(review,input?.value,!!remember.current?.checked);
    if(input)input.value='';
  };
  const dirty=hasEntries(draft)||!!pending;
  const dialog=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{
    const node=dialog.current;
    if(node&&!node.open){
      node.showModal();
      node.querySelector<HTMLElement>('[data-ssh-host]:enabled')?.focus({preventScroll:true});
    }
  },[]);
  function acceptHostInput(raw:string){
    const parsed=parseSshAddressInput(raw);
    if(parsed)session.edit(parsed);
    else session.edit({host:''},raw.trim()?'ssh_address':'');
  }
  return <dialog ref={dialog} role="dialog" aria-modal="true" aria-labelledby="ssh-setup-title"
    className="ssh-dialog" data-ssh-dialog onCancel={e=>{e.preventDefault();session.close();}}
    onKeyDown={e=>{
      if(e.key!=='Tab')return;
      const controls=e.currentTarget.querySelectorAll<HTMLElement>('button:enabled,input:enabled,select:enabled,summary');
      const next=e.shiftKey?controls[controls.length-1]:controls[0],end=e.shiftKey?controls[0]:controls[controls.length-1];
      if(document.activeElement===end&&next){e.preventDefault();next.focus();}
    }}>
    <div data-ssh-setup data-ssh-pending={pending??undefined} className="ssh-setup">
    <header className="ssh-dialog-heading"><h2 id="ssh-setup-title">{t(draft.replaceId?'sshStatus.board.changeLogin':'sshStatus.setup')}</h2>
      <button type="button" data-ssh-close-setup disabled={!!draft.replaceId&&pending==='connect'} onClick={()=>session.close()}>{t('sshStatus.cancel')}</button></header>
    <p id="ssh-address-hint" data-ssh-address-hint className="ssh-intro">{t('sshStatus.formHint')}</p>
    <fieldset disabled={!!pending} className="ssh-fields">
      {draft.replaceId?<p className="sb-recheck">{t('sshStatus.board.newLogin')}</p>:
        <SshProfileFields compact profile={draft.profile} change={profile=>session.edit({profile})}/>}
      <label className="ssh-host-field">{t('sshStatus.host')}<input data-ssh-host value={host} placeholder="ssh://user@example.org" maxLength={512} aria-describedby="ssh-address-hint" autoComplete="off" spellCheck={false}
        onPaste={e=>{
          const raw=e.clipboardData.getData('text/plain');if(!raw)return;
          e.preventDefault();
          // A full destination replaces the fields. Plain host fragments follow normal caret/selection editing.
          const el=e.currentTarget;
          if(validSshHost(raw)&&el.value&&(el.selectionStart!==0||el.selectionEnd!==el.value.length)){
            const next=el.value.slice(0,el.selectionStart??el.value.length)+raw+el.value.slice(el.selectionEnd??el.value.length);
            session.edit({host:next.slice(0,512)});return;
          }
          acceptHostInput(raw);
        }}
        onChange={e=>{
          const next=e.target.value;
          const parsed=next.length-host.length>1?parseSshAddressInput(next):null;
          if(parsed&&(parsed.user!==undefined||parsed.port!==undefined||parsed.host!==next)){acceptHostInput(next);return;}
          session.edit({host:next});
        }}
        onBlur={e=>{if(e.target.value.trim()&&!validSshHost(e.target.value))acceptHostInput(e.target.value);}}/></label>
      <label className="ssh-port-field">{t('sshStatus.port')}<input data-ssh-port value={port} inputMode="numeric" maxLength={5} onChange={e=>session.edit({port:e.target.value})}/></label>
      <label className="ssh-user-field">{t('sshStatus.user')}<input data-ssh-user value={user} placeholder={t('sshStatus.userExample')} maxLength={128} autoComplete="off" spellCheck={false} onChange={e=>session.edit({user:e.target.value})}/></label>
      <label className="ssh-connect-method">{t('sshStatus.method')}
        <select data-ssh-method value={passwordLogin?'password':'key'} onChange={e=>session.edit({method:e.target.value==='password'?'password':'key'})}>
          <option value="key">{t('sshStatus.privateKey')}</option><option value="password">{t('sshStatus.password')}</option>
        </select>
      </label>
      {!passwordLogin&&<div className="ssh-key-field"><span id="ssh-key-title">{t('sshStatus.keyFile')}</span><button type="button" data-ssh-key aria-labelledby="ssh-key-title ssh-key-value" onClick={()=>session.pick()}><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round"><path d="M3 7V5h6l2 3h10v11H3z"/></svg><span id="ssh-key-value" data-ssh-key-label={key?'':undefined}>{key?key.label:t('sshStatus.key')}</span></button></div>}
      {review?<div className="ssh-trust" data-ssh-review>
        <strong>{t('sshStatus.verify')}</strong>
        <p>{user.trim()}@{host.trim()} · {port} · {review.algorithm}</p><code data-ssh-fingerprint>{review.fingerprint}</code>
        <p>{t('sshStatus.trustHint')}</p>
        {passwordLogin&&<>
          <label>{t('sshStatus.password')}<input type="password" autoComplete="off" ref={password} required maxLength={512}
            data-ssh-password spellCheck={false} onKeyDown={e=>{if(e.key==='Enter'&&!e.nativeEvent.isComposing){e.preventDefault();connect();}}}/></label>
          <label className="ssh-remember"><input type="checkbox" ref={remember}/>{t('sshStatus.remember')}</label>
          <small>{t('sshStatus.temporary')}</small>
        </>}
        <div className="ssh-actions">
          <button type="button" data-ssh-trust onClick={connect}>{t('sshStatus.trust')}</button>
          <button type="button" data-ssh-cancel-trust onClick={()=>session.cancelReview()}>{t('sshStatus.editConnection')}</button>
        </div>
      </div>:<div className="ssh-footer"><details><summary>{t('sshStatus.formHelp')}</summary><p>{t('sshStatus.pasteHint')}</p><p>{t('sshStatus.setupHint')}</p></details><button type="button" data-ssh-inspect disabled={!canInspect(draft)||!!pending} onClick={()=>session.inspect()}>{t('sshStatus.inspect')}</button></div>}
    </fieldset>
    {dirty&&<div className="ssh-actions"><button type="button" data-ssh-discard
      disabled={pending==='connect'} onClick={()=>session.discard()}>{t('sshStatus.discard')}</button></div>}
    {pending&&<p role="status">{t('sshStatus.working')}</p>}
    {error&&<p role="alert" data-ssh-error={error}>{t(draft.ticketExpired?'sshStatus.ticketExpired':'sshStatus.errors.'+error)}</p>}
    </div>
  </dialog>;
}
