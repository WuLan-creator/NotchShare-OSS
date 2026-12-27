/* eIsland · GPL-3.0-or-later. */
import {useEffect,useRef,useState,type FormEvent,type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import type {CandidateState} from '@notchshare/../sdk/candidate';
import {IslandIcon} from './IslandIcon';
import './devicePairCode.css';

const validId=(v:unknown):v is string=>typeof v==='string'&&/^[0-9]{9}$/.test(v);
const validCode=(v:unknown):v is string=>typeof v==='string'&&/^[0-9]{6}$/.test(v);
type Action='pair_code_view'|'pair_code_reveal'|'pair_code_connect';
async function call<T>(name:Action,fields?:Record<string,unknown>){
  const response=await window.notchCandidate.action<T>(name,fields);
  if(!response?.ok||response.result===false)throw Error(response?.error||'');
  return response.result;
}
function errorKey(e:unknown){
  const code=e instanceof Error?e.message:'';
  switch(code){
    case 'pair_code_expired':case 'pair_expired':return 'expired';
    case 'pair_code_invalid':case 'pair_code_mismatch':return 'rejected';
    case 'pair_code_locked':case 'pair_code_rate_limited':case 'rate_limited':return 'limited';
    case 'pair_code_self':case 'self_pair':return 'self';
    case 'pair_code_not_found':case 'pair_not_found':case 'device_not_found':case 'pair_code_unreachable':return 'notFound';
    case 'pair_code_ambiguous':return 'ambiguous';
    case 'pair_code_busy':return 'busy';
    case 'pair_code_storage':return 'storage';
    case 'unknown_action':case 'unsupported':return 'unsupported';
    case 'pair_code_declined':return 'declined';
    case 'pair_code_timeout':return 'requestExpired';
    case 'pair_code_changed':return 'pairChanged';
    case 'pair_code_upgrade_required':return 'upgradeRequired';
    case 'pair_code_cleanup':return 'cleanupFailed';
    case 'pair_code_uncertain':return 'switchUncertain';
    case 'pair_code_unavailable':return 'unavailable';
    default:return 'connectFailed';
  }
}

// Remount the secret holder on a verified request or a change of either device.
export function disclosureKey(state:CandidateState|null|undefined){
  const peer=state?.peers.find(p=>p.online)??state?.peers[0];
  return JSON.stringify([state?.id,peer?.id,state?.peers.map(p=>p.id),state?.pairCodeRequest?.id]);
}

export function PairCodeHome({go,meters,homeError}:{go:()=>void;meters?:ReactNode;homeError?:string}){
  const {t}=useTranslation();
  return <div className="wi-computer wi-pair-home" data-pair-home>
    <button type="button" className="wi-pair-open" data-notch-nav="devices" onClick={go}>
      <span className="wi-art"><IslandIcon id="devices"/></span><strong>{t('devicePair.connectDevice')}</strong>
    </button>
    <PairCodeDisclosure fallback={homeError?<small role="status">{homeError}</small>:meters}/>
  </div>;
}

export function PairCodeDisclosure({fallback,onCapability}:{fallback?:ReactNode;onCapability?:(canAdd:boolean)=>void}={}){
  const {t}=useTranslation();
  const [id,setId]=useState(''),[secret,setSecret]=useState<{code:string;expires:number}|null>(null);
  const [loading,setLoading]=useState(true),[revealing,setRevealing]=useState(false),[error,setError]=useState(''),[retry,setRetry]=useState(0);
  const version=useRef(0),lock=useRef(false);
  function hide(){++version.current;lock.current=false;setSecret(null);setRevealing(false);}
  useEffect(()=>{
    let active=true;
    setLoading(true);setError('');
    void call<{id:string;canAdd?:boolean}>('pair_code_view').then(r=>{
      if(!validId(r?.id))throw Error();
      if(active){setId(r.id);onCapability?.(r.canAdd===true);}
    }).catch(e=>{if(active){setId('');const key=errorKey(e);setError(key==='connectFailed'?'viewFailed':key);}}).finally(()=>{if(active)setLoading(false);});
    const hidden=()=>{if(document.hidden)hide();};
    window.addEventListener('blur',hide);document.addEventListener('visibilitychange',hidden);
    return ()=>{active=false;++version.current;lock.current=false;window.removeEventListener('blur',hide);document.removeEventListener('visibilitychange',hidden);};
  },[retry,onCapability]);
  useEffect(()=>{
    if(!secret)return;
    const timer=setTimeout(()=>{hide();setError('expired');},Math.max(0,secret.expires*1000-Date.now()));
    return ()=>clearTimeout(timer);
  },[secret]);
  async function reveal(){
    if(lock.current||!id)return;
    if(secret){hide();return;}
    lock.current=true;const v=++version.current;setRevealing(true);setError('');
    try{
      const r=await call<{id:string;code:string;expires:number}>('pair_code_reveal');
      if(v!==version.current||document.hidden)return;
      if(!r||!validId(r.id)||r.id!==id||!validCode(r.code)||!Number.isSafeInteger(r.expires))throw Error();
      if(r.expires*1000<=Date.now())throw Error('pair_code_expired');
      setSecret({code:r.code,expires:r.expires});
    }catch(e){if(v===version.current){setSecret(null);const key=errorKey(e);setError(key==='connectFailed'?'revealFailed':key);}}
    finally{if(v===version.current){lock.current=false;setRevealing(false);}}
  }
  const visible=!!secret&&secret.expires*1000>Date.now();
  return <div className="wi-pair-disclosure" data-pair-disclosure data-draft={!!(secret||revealing)}>
    <div className="wi-pair-line"><span>{t('devicePair.thisId')}</span>
      {!id&&!loading?<button type="button" data-pair-retry onClick={()=>setRetry(n=>n+1)}>{t('devicePair.retry')}</button>:
        <span className="wi-pair-digits" data-pair-id aria-busy={loading} dir="ltr">{id||'—'}</span>}</div>
    <div className="wi-pair-line"><span>{t('devicePair.code')}</span>
      <span className="wi-pair-digits" data-pair-code dir="ltr">{visible?secret.code:'••••••'}</span>
      <button type="button" className="wi-pair-eye" data-pair-eye disabled={!id||revealing} aria-pressed={visible}
        aria-label={t(visible?'devicePair.hide':'devicePair.reveal')} onClick={reveal}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>{visible&&<path d="M3 3l18 18"/>}
        </svg></button></div>
    {error?<small role="status" data-pair-error={error}>{t('devicePair.'+error)}</small>:fallback}
  </div>;
}

interface PairCodeOptions {
  currentPeer?:{id?:string;name:string};
  workspaceMode?:'add'|'replace'|'legacy';
  disabled?:boolean;
  onPending?:(busy:boolean)=>void;
}
export function PairCodeConnect({currentPeer,workspaceMode,disabled=false,onPending}:PairCodeOptions={}){
  const {t}=useTranslation();
  const [id,setId]=useState(''),[code,setCode]=useState(''),[busy,setBusy]=useState(false),[feedback,setFeedback]=useState('');
  const [touched,setTouched]=useState({id:false,code:false});
  const live=useRef(false),locked=useRef(false);
  useEffect(()=>{live.current=true;return ()=>{live.current=false;};},[]);
  const invalidId=touched.id&&!!id&&!validId(id), invalidCode=touched.code&&!!code&&!validCode(code);
  async function submit(e:FormEvent){
    e.preventDefault();if(disabled||locked.current||!validId(id)||!validCode(code)||(workspaceMode==='replace'&&!currentPeer?.id))return;
    locked.current=true;setBusy(true);onPending?.(true);setCode('');setTouched({id:false,code:false});setFeedback('');
    try{
      const fields={device_id:id,code};
      // The additive request cannot be mistaken for a switch by a legacy core.
      const payload=workspaceMode==='add'?{add:fields}:workspaceMode==='replace'?{...fields,replace_peer:currentPeer?.id}:fields;
      await call('pair_code_connect',payload);
      if(live.current){setId('');setFeedback('paired');}
    }catch(error){if(live.current)setFeedback(errorKey(error));}
    finally{locked.current=false;if(live.current)setBusy(false);onPending?.(false);}
  }
  return <form className={workspaceMode?"wi-pair-form":"settings-card wi-pair-form"} data-pair-connect-form data-draft={!!(id||code||busy)} onSubmit={submit} autoComplete="off" aria-busy={busy}>
    {!workspaceMode&&<h3 className="settings-card-title">{t('devicePair.connectDevice')}</h3>}
    {currentPeer&&<p className="wi-pair-warning" data-pair-switch-warning>{t('devicePair.switchWarning',{name:currentPeer.name||t('devicePair.currentDevice')})}</p>}
    <fieldset disabled={busy||disabled}><label>{t('devicePair.peerId')}
      <input type="text" data-pair-peer-id dir="ltr" inputMode="numeric" pattern="[0-9]{9}" maxLength={32} spellCheck={false} required
        placeholder={workspaceMode?t('pairMethods.idPlaceholder'):undefined} value={id} aria-invalid={invalidId} aria-describedby="wi-pair-id-help" onChange={e=>{setId(e.target.value);setFeedback('');}} onBlur={()=>setTouched(v=>({...v,id:true}))}/></label>
      <label>{t('devicePair.peerCode')}
      <input type="password" data-pair-peer-code dir="ltr" inputMode="numeric" pattern="[0-9]{6}" maxLength={32} autoComplete="off" required
        placeholder={workspaceMode?t('pairMethods.codePlaceholder'):undefined} value={code} aria-invalid={invalidCode} aria-describedby="wi-pair-code-help" onChange={e=>{setCode(e.target.value);setFeedback('');}} onBlur={()=>setTouched(v=>({...v,code:true}))}/></label></fieldset>
    {!workspaceMode&&feedback!=='notFound'&&<p className="wi-pair-network">{t('devicePair.networkHint')}</p>}
    <div className="wi-pair-help"><span id="wi-pair-id-help">{t('devicePair.idFormat')}</span>{' · '}<span id="wi-pair-code-help">{t('devicePair.codeFormat')}</span></div>
    <button type="submit" className={workspaceMode?'primary':undefined} data-pair-submit disabled={disabled||busy||!validId(id)||!validCode(code)}>{t(busy?'devicePair.connecting':workspaceMode==='replace'?'devicePair.switchConnect':'devicePair.connect')}</button>
    {feedback&&<p role={feedback==='paired'?'status':'alert'} data-pair-feedback={feedback}>{t('devicePair.'+feedback)}</p>}
  </form>;
}
