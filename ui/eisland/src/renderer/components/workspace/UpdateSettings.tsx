import {useState} from 'react';
import {errorText,updateStates} from '@notchshare/candidate-text';
import {Button,Row,Section,Toggle,terminal,type Data} from './shared';
import {t} from './strings';

export default function UpdateSettings({data,setAutomatic}:{data:Data;setAutomatic:(value:boolean)=>void}){
  const {pref,state,act}=data;
  const update=state.updates;
  const [authorizing,setAuthorizing]=useState(false);
  const [confirm,setConfirm]=useState(false);
  const [token,setToken]=useState('');
  const [pending,setPending]=useState(false);
  const staged=update?.state==='staged';
  const configured=!!update?.github_configured;
  const busy=pending||!update||['checking','downloading','restarting'].includes(update.state);
  const working=!!state.kvm?.active||!!state.pairs.length||state.transfers.some(v=>!terminal(v.state));
  const automatic=pref.autoUpdate&&!update?.auto_blocked;
  const source=update?.source==='peer'?t('releasePeer'):update?.source==='github'?'GitHub':'';
  const when=update?.checked_at?new Date(update.checked_at).toLocaleString(pref.language,{
    month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'
  }):'';
  const checked=when && [update?.public_channel && updateStates.latest, t('updateChecked')+' '+when]
    .filter(Boolean).join(' · ');
  const checkState=update?.state==='current'
    ? checked || t('updateOffline')
    : updateStates[update?.state||'development'];
  function closeAccess(){
    setToken('');setConfirm(false);setAuthorizing(false);
  }
  async function run(action:string,fields?:Record<string,unknown>){
    if(busy)return;
    setPending(true);
    try{
      const result=await act(action,fields);
      if(result&&action==='update_github_token')closeAccess();
    }finally{setPending(false);}
  }
  const problem=update?.error||update?.github_error;
  const next=token.trim()||confirm?t('updateDraft'):working?t('updateWorking'):automatic?t('updateAuto'):t('updateManual');
  return <div data-updates="">
    <div className="box">
      <Row title={'NotchShare '+(update?.product||'—')} icon="reset"
        detail={<span role="status">{checkState}</span>}>
        {!staged&&<Button label="updateCheck" disabled={busy||update?.state==='development'}
          onClick={()=>void run('update_check')}/>}
      </Row>
      {staged&&<Row title={<>{t('updateAvailable')} {update.available_product} <span className="pill good">{t('updateVerified')}</span></>}
        detail={[source,next].filter(Boolean).join(' · ')}>
        <Button kind="primary" label="updateStart" disabled={busy||working||confirm||!!token.trim()}
          onClick={()=>void run('update_apply')}/>
      </Row>}
      <Row title={t('autoUpdate')} detail={t('updateIdle')}>
        <Toggle label="autoUpdate" on={pref.autoUpdate} change={setAutomatic}/>
      </Row>
    </div>
    {update?.auto_blocked&&<p className="note warn">{t('blocked')}</p>}
    {problem&&<p role="alert" className="note bad">{errorText(problem)}</p>}
    <Section title="updateChannel"/>
    <div className="box">
      {update?.public_channel?<Row title="GitHub Releases" detail="WuLan-creator / NotchShare-OSS" icon="link"/>:<Row title={configured?'GitHub':t('releasePeer')} icon={configured?'link':'devices'}
        detail={configured?t('checkAccess'):t(pref.platform==='darwin'?'macUpdates':'peerSourceHint')}>
        <Button data-release-access="" aria-expanded={authorizing} aria-controls="releaseAuth"
          disabled={pending} label={authorizing?'cancel':configured?'updateAccess':'addAccess'}
          onClick={()=>authorizing?closeAccess():setAuthorizing(true)}/>
      </Row>}
      {!update?.public_channel&&authorizing&&<form id="releaseAuth" data-draft={!!token.trim()||confirm} aria-busy={pending}
        onSubmit={e=>{e.preventDefault();if(token.trim())void run('update_github_token',{token:token.trim()});}}>
        <label htmlFor="releaseKey">{t('accessKey')}</label>
        <small id="releaseHelp">{t('accessHelp')}</small>
        <div className="releaseActions">
          <input id="releaseKey" aria-describedby="releaseHelp" type="password" value={token}
            autoComplete="off" autoCapitalize="off" spellCheck={false} maxLength={255}
            disabled={busy||update?.state==='development'} onChange={e=>{setConfirm(false);setToken(e.target.value);}}/>
          <Button type="submit" kind="primary" label="save" disabled={busy||!token.trim()}/>
          {configured&&<Button kind="btn bad" label={confirm?'confirmForget':'forgetAccess'}
            disabled={busy||!!token.trim()} onClick={()=>confirm?void run('update_github_token',{token:''}):setConfirm(true)}/>}
        </div>
      </form>}
      {!!update?.mirror_version&&<Row title="Intel Mac" detail={t('forMac')+' v'+update.mirror_version}/>}
    </div>
    {update?.mirror_error&&<p role="alert" className="note bad">{t('macMirrorError')} {errorText(update.mirror_error)}</p>}
    <footer className="creditsLine">
      <strong>{t('credits')}</strong>
      <button type="button" onClick={()=>void act('workspace_support',{target:'upstream'})}>{t('upstream')}</button>
      <button type="button" onClick={()=>void act('workspace_support',{target:'license'})}>GPL-3.0-or-later · § 7(b)</button>
      <span>Copyright (C) 2026-present JNTMTMTM</span>
      <span>Copyright (C) 2026-present pyisland.com</span>
      <span>Original author: JNTMTMTM (https://github.com/JNTMTMTM)</span>
    </footer>
  </div>;
}
