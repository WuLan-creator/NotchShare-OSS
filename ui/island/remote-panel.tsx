import {useEffect,useState} from 'react';
import {remoteTargetSupported} from './remote-target';
import type {CandidateState,Peer,Response} from '../sdk/candidate';
import {labels as t,errorText,islandLabels as p} from './candidate-text';
// App heartbeat loss clears the OS sample. A bound Windows RDP service
// remains reachable independently, including at the login screen.
export const windowsRemoteTarget=(peer:Peer)=>peer.system?.platform==='win32'||(!peer.system?.platform&&peer.host?.protocol===1);
export function RemotePanel({state,report,scope,consoleText,windowsText}:{scope?:'session'|'settings';state:CandidateState|null;
  windowsText?:{desktop:string;rdp:string;offline:string;rdpOffline:string;desktopOffline:string;scope:string;forget:string;forgotten:string;login:string};
  consoleText?:{scope:string;authorized:string;revoke:string};report:<T>(r:Response<T>)=>T|null}){
  const r=state?.remote,[username,setUsername]=useState(''),[password,setPassword]=useState(''),[remember,setRemember]=useState(true),[busy,setBusy]=useState(false);
  useEffect(()=>{if(r?.credential||r?.incoming.some(s=>s.state==='waiting')||r?.host?.pending.length)document.querySelector('[data-feature=remote]')?.scrollIntoView({block:'start'});},[r?.credential,r?.incoming.some(s=>s.state==='waiting'),r?.host?.pending[0]?.id]);
  useEffect(()=>{if(r?.credential)setUsername(r.username_hint||'');},[r?.credential,r?.controller?.peer]);
  useEffect(()=>setPassword(''),[r?.credential,r?.controller?.peer]);
  const [forgotten,setForgotten]=useState('');
  const action=async(name:string,fields?:Record<string,unknown>)=>report(await window.notchCandidate.action(name,fields));
  const name=(peer:string)=>state?.peers.find(p=>p.id===peer)?.name||t.devices;
  if(!r)return null;
  const rdpReady=r.rdp_ready??r.host_ready;
  const windowsMode=(r.platform==='linux'||r.platform==='darwin')&&
    (r.windows_modes==='desktop'||r.windows_modes==='rdp')&&r.windows_modes;
  const canForget=(peer:Peer)=>windowsMode?windowsRemoteTarget(peer)||!peer.system?.platform:r.platform==='linux';
  const forget=(peer:Peer)=><button type="button" data-action="forget-rdp" disabled={busy}
    onClick={async()=>{
      setBusy(true);
      try{if(await action('remote_forget',{peer:peer.id}))setForgotten(peer.id);}finally{setBusy(false);}
    }}>{windowsText?(forgotten===peer.id?windowsText.forgotten:windowsText.forget):t.remoteForget}</button>;
  return <section className="remote-panel" data-feature="remote" aria-label={t.remote}>
    {!scope&&windowsMode&&state?.peers.some(windowsRemoteTarget)&&<p>{t.remoteRdpHint}</p>}
    {scope!=='settings'&&!r.engine_ready&&<p role="status">{t.remoteComponentMissing}</p>}
    {scope!=='settings'&&r.engine_ready&&!r.controller?.state.match(/^(waiting|ready|active)$/)&&state?.peers.map(p=>{
      if(windowsMode&&windowsRemoteTarget(p)){
        // RDP uses the bound service if present. Screen sharing always uses the paired app.
        const online={rdp:p.host?.online??p.online,desktop:p.online};
        const primary=online.rdp===online.desktop?windowsMode:online.rdp?'rdp':'desktop';
        return <div className="row" key={p.id}>
          <div className="copy"><strong><bdi>{p.name}</bdi></strong>
            {windowsText&&(!online.desktop||!online.rdp)&&<small>{[!online.desktop&&windowsText.desktopOffline,!online.rdp&&windowsText.rdpOffline].filter(Boolean).join(' · ')}</small>}
          </div>
          {(['rdp','desktop'] as const).map(mode=><button type="button" key={mode} data-mode={mode}
            className={mode===primary?'primary':'btn'}
            style={mode===primary?{background:'var(--accent)',color:'var(--on)'}:undefined}
            disabled={!online[mode]||r.setting||busy} title={online[mode]?undefined:windowsText?.offline}
            onClick={async()=>{
              setBusy(true);
              try{await action('remote_connect',{peer:p.id,mode});}finally{setBusy(false);}
            }}>{windowsText?.[mode]??(mode==='rdp'?t.remoteRdp:t.remoteDesktop)}</button>)}
          {!scope&&forget(p)}
        </div>;
      }
      return <div className="row" key={p.id}><span>{p.name}{p.host?(p.host.online?' · '+t.hostRemoteOnline:' · '+t.hostRemoteOffline):''}</span>{remoteTargetSupported(r.platform,p.system?.platform)?
        <button disabled={!p.online&&!p.host?.online||r.setting} onClick={()=>action('remote_connect',{peer:p.id})}>{t.remoteConnect}</button>:
        <small>{t.remoteUnsupportedTarget}</small>}{!scope&&canForget(p)&&forget(p)}</div>;
    })}
    {scope==='settings'&&state?.peers.filter(canForget).map(peer=><div className="row" key={peer.id}><span><bdi>{peer.name}</bdi></span>{forget(peer)}</div>)}
    {scope!=='session'&&r.platform==='win32'&&<div className="surface"><details className="host-options" open={r.setting||undefined}><summary>{p.hostSettings}</summary>
    {r.platform==='win32'&&<><p>{rdpReady?t.remoteHostReady:t.remoteHostHint}</p><button disabled={r.setting} onClick={()=>action('remote_setup',{enabled:!rdpReady})}>{r.setting?t.remoteSetting:rdpReady?t.remoteHostDisable:t.remoteHostEnable}</button></>}
    {rdpReady&&state?.power?.supported&&<p role="status">{state.power.error?errorText(state.power.error):state.power.active?t.remoteAwake:state.power.on_battery?t.remoteOnBattery:t.remoteAwakeWaiting}</p>}
    {r.platform==='win32'&&<><p>{r.host?.service.ready?t.hostServiceReady:r.host?.service.installed?t.hostServiceStopped:t.hostServiceMissing}</p><button disabled={!rdpReady||r.setting} onClick={()=>action('host_install')}>{r.setting?t.remoteSetting:r.host?.service.installed?t.hostServiceEnable:t.hostServiceInstall}</button>
      {r.host?.service.ready&&<><button disabled={r.setting} onClick={()=>action('host_disable')}>{t.hostServiceDisable}</button>{state?.peers.map(p=><div className="row" key={'host:'+p.id}><span>{p.name}</span><button disabled={!p.online||p.system?.platform==='darwin'||!!r.host?.pending.some(b=>b.peer===p.id)} onClick={()=>action('host_bind',{peer:p.id})}>{r.host?.service.status?.grants.includes(p.id)?t.hostRebind:t.hostBind}</button></div>)}</>}
      {r.host?.service.error&&<p className="error" role="alert">{errorText(r.host.service.error)}</p>}</>}
    </details></div>}
    {scope!=='settings'&&r.host?.pending.map(b=><article className="incoming" key={b.id}><strong>{name(b.peer)} · {t.hostCompare}</strong><output className="code" aria-label={t.hostCode}>{b.code}</output><p>{b.role==='office'?t.hostOfficeConfirm:t.hostControllerConfirm}</p>
      {b.local_confirmed?<p role="status">{t.hostWaitingOffice}</p>:<button className="primary" disabled={b.role==='office'&&!b.peer_confirmed} onClick={()=>action('host_bind_confirm',{id:b.id})}>{b.role==='office'&&!b.peer_confirmed?t.hostWaitingOther:t.hostSame}</button>}<button onClick={()=>action('host_bind_reject',{id:b.id})}>{t.different}</button></article>)}
    {scope!=='settings'&&r.incoming.map(request=><article className="incoming" key={request.id}><strong>{name(request.peer)} · {request.state==='waiting'?(request.interactive?t.remoteScreenRequest:t.remoteRequest):t.remoteBeingControlled}</strong>
      {request.state==='waiting'?<div className="row"><button onClick={()=>action('remote_decide',{id:request.id,accept:true})}>{t.remoteAllowOnce}</button>{!request.interactive&&<button className="primary" onClick={()=>action('remote_decide',{id:request.id,accept:true,remember:true})}>{t.remoteAllowAlways}</button>}<button onClick={()=>action('remote_decide',{id:request.id,accept:false})}>{t.decline}</button></div>:request.interactive?<button className="primary" onClick={()=>action('remote_end_desktop',{id:request.id})}>{t.remoteScreenStop}</button>:<button onClick={()=>action('remote_revoke',{peer:request.peer})}>{t.remoteEndRevoke}</button>}
    </article>)}
    {scope!=='session'&&r.grants.filter(peer=>!r.incoming.some(s=>s.peer===peer)).map(peer=><div className="row" key={peer}><span>{name(peer)} · {consoleText?.authorized??t.remoteAuthorized}</span><button onClick={()=>action('remote_revoke',{peer})}>{consoleText?.revoke??t.remoteRevoke}</button></div>)}
    {scope!=='settings'&&r.controller&&r.controller.state!=='ended'&&<><p role="status">{name(r.controller.peer)} · {r.controller.state==='waiting'?t.remoteWaiting:r.controller.state==='active'?t.remoteActive:t.remoteReady}</p><button onClick={()=>{setPassword('');action('remote_stop');}}>{t.remoteEnd}</button></>}
    {scope!=='settings'&&r.credential&&<form onSubmit={async e=>{e.preventDefault();if(busy)return;setBusy(true);const secret=password;setPassword('');try{await action('remote_login',{username,password:secret,remember:remember&&r.key_store});}finally{setBusy(false);}}}>
      <p>{windowsText?.login??t.remoteLoginHint}</p><label>{t.remoteUsername}<input autoComplete="username" value={username} onChange={e=>setUsername(e.target.value)} required maxLength={256}/></label>
      <label>{t.remotePassword}<input autoComplete="off" type="password" value={password} onChange={e=>setPassword(e.target.value)} required maxLength={1024}/></label>
      <label><input type="checkbox" checked={remember&&r.key_store} disabled={!r.key_store} onChange={e=>setRemember(e.target.checked)}/>{t.remoteSave}</label>{!r.key_store&&<p>{t.remoteNoKeyStore}</p>}
      <button className="primary" type="submit" disabled={busy}>{t.remoteLogin}</button>
    </form>}
    {r.error&&<p className="error" role="alert">{errorText(r.error)}</p>}<details className="help"><summary>{p.compatibility}</summary><p className="muted">{consoleText?.scope??windowsText?.scope??t.remoteScope}</p></details>
  </section>;
}
