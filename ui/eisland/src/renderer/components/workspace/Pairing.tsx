import {useTranslation} from 'react-i18next';
import {useEffect,useRef,useState} from 'react';
import {PairCodeConnect,PairCodeDisclosure,disclosureKey} from '../focused/DevicePairCode';
import {t} from './strings';
import {type Data,Button,Icon,Row,Section,route,tName} from './shared';
import './pairing.css';

type Invite={ticket:string;expires:number};

function NumberPairing({data,busy,onPending}:{data:Data;busy:boolean;onPending:(pending:boolean)=>void}){
  const {t:tr}=useTranslation();
  const {state:s,pref}=data;
  const [canAdd,setCanAdd]=useState<boolean|null>(null);
  const [approved,setApproved]=useState('');
  const peer=s.peers.length===1?s.peers[0]:undefined;
  const legacyId=peer?.id??(canAdd===false&&!s.peers.length?'first':'');
  const legacy=!!legacyId&&approved===legacyId;
  // Disallow a stale consent if a peer arrives, leaves, or changes identity.
  useEffect(()=>setApproved(''),[legacyId]);
  const mode=legacy?(peer?'replace':'legacy'):'add';
  return <section className="pairPanel" data-pair-numbers aria-labelledby="pair-by-id">
    <header><Icon id="devices"/><h3 id="pair-by-id">{tr('pairMethods.byId')}</h3>
      <span>{tr('pairMethods.local')}</span></header>
    <div className="pairIdGrid">
      <div className="wi-pair-local pairIdentity">
        <PairCodeDisclosure key={disclosureKey(s)} onCapability={setCanAdd}/>
        <p>{tr('pairMethods.revealNote')}</p>
      </div>
      <PairCodeConnect key={mode} workspaceMode={mode} disabled={busy||(!legacy&&canAdd!==true)}
        currentPeer={legacy&&peer?{id:peer.id,name:tName(peer.name,pref.showName)}:undefined}
        onPending={onPending}/>
    </div>
    {canAdd===false&&<p className="pairCompatibility" role="status">{tr('pairMethods.upgrade')}</p>}
    {legacyId&&<label className="pairReplace" data-draft={legacy}>
      <input type="checkbox" data-pair-replace checked={legacy} disabled={busy}
        onChange={e=>setApproved(e.target.checked?legacyId:'')}/>
      {tr(peer?'pairMethods.replace':'pairMethods.legacy')}
    </label>}
  </section>;
}

export default function Pairing({data}:{data:Data}){
  const {state:s,act,report,pref}=data;
  const {t:tr}=useTranslation();
  const [method,choose]=useState<'code'|'lan'|'tail'>('code');
  const ts=s.tailscale;
  const active=ts&&['checking','download','install','login'].includes(ts.state);
  const fault=(error:string)=>{
    const kind=['missing','unsupported','download','integrity','installer','login','listener','changed','approval','storage','offline'].includes(error)?error:'unverified';
    return tr('pairMethods.errors.'+kind);
  };
  const [ticket,setTicket]=useState(''),[invite,setInvite]=useState<Invite|null>(null);
  const [copied,setCopied]=useState(false),[expired,setExpired]=useState(false);
  const [revoke,setRevoke]=useState(''),[action,setAction]=useState(''),[pairing,setPairing]=useState(false);
  const inFlight=useRef(false),match=useRef<HTMLDivElement>(null);
  const pending=s.pairs.find(p=>!p.confirmed)?.id;
  useEffect(()=>{
    if(!pending||s.pairCodeRequest?.id)return;
    // A new comparison can appear above the visible invitation form. Put it in
    // view without making Enter approve a request that hasn't been checked yet.
    match.current?.scrollIntoView({block:'nearest'});
    match.current?.focus({preventScroll:true});
  },[pending,s.pairCodeRequest?.id]);
  const busy=!!action||pairing;
  useEffect(()=>{
    if(!invite)return;
    const timer=setTimeout(()=>{setInvite(null);setCopied(false);setExpired(true);},Math.max(0,invite.expires*1000-Date.now()));
    return ()=>clearTimeout(timer);
  },[invite]);
  const peers=s.peers??[],nearby=(s.nearbyDevices||[]).filter(d=>!peers.some(p=>p.id===d.id));
  const request=async(name:string,fields:Record<string,unknown>={})=>{
    if(busy||inFlight.current)return;
    inFlight.current=true;setAction(name);
    try{return await act<Partial<Invite>>(name,fields);}finally{inFlight.current=false;setAction('');}
  };
  const createInvite=async()=>{
    setInvite(null);setExpired(false);setCopied(false);
    const result=await request('invite');
    if(!result?.ticket||!result.expires||!Number.isSafeInteger(result.expires))return;
    if(result.expires*1000<=Date.now()){setExpired(true);return;}
    setInvite({ticket:result.ticket,expires:result.expires});
  };
  const copyInvite=async()=>{
    if(!invite)return;
    if(invite.expires*1000<=Date.now()){setInvite(null);setExpired(true);return;}
    try{await navigator.clipboard.writeText(invite.ticket);setCopied(true);}
    catch{report({ok:false,error:'operation_failed',result:null});}
  };
  return <div className="pairBody" data-draft={!!(busy||peers.some(peer=>peer.id===revoke)||invite||ticket||s.pairs.length||s.pairCodeRequest)}>
    {s.pairs.map(pair=><div className="box pairMatch" key={pair.id} role="group" aria-label={pair.name}
      ref={pending===pair.id?match:null} tabIndex={-1} data-pair-match>
      <h3>{pair.name}</h3><p>{t('pairAsk')}</p><output className="code">{pair.code}</output>
      <div className="flex"><Button label="mismatch" disabled={!!busy} onClick={()=>void request('confirm_pair',{id:pair.id,accept:false})}/>
        <Button kind="primary" disabled={pair.confirmed||!!busy} label={pair.confirmed?'waiting':'match'} onClick={()=>void request('confirm_pair',{id:pair.id,accept:true})}/></div>
    </div>)}
    <div className="pairMethods" role="group" aria-label={tr('pairMethods.title')}>
      {(['code','lan','tail'] as const).map(k=><button type="button" aria-pressed={method===k} data-pair-method={k} disabled={busy} key={k} onClick={()=>{
        if(k===method)return;
        setInvite(null);setTicket('');setCopied(false);setExpired(false);choose(k);
      }}>{tr('pairMethods.'+k)}</button>)}
    </div>
    {method==='code'&&<>
      <NumberPairing data={data} busy={busy} onPending={setPairing}/>
      {pairing&&<p className="pairStatus" role="status">{tr('pairMethods.pending')}</p>}
      <section className="pairPanel" data-pair-invite aria-labelledby="pair-by-invite">
        <header><Icon id="link"/><h3 id="pair-by-invite">{tr('pairMethods.byInvite')}</h3>
          <span>{tr('pairMethods.crossNetwork')}</span></header>
        <p className="pairInviteHelp">{tr('pairMethods.explainCode')}</p>
        <div className="pairInviteActions">
          <Button icon="plus" data-create-invite disabled={busy} onClick={()=>void createInvite()}>
            {tr(invite?'pairMethods.regenerate':'pairMethods.create')}
          </Button>
          <textarea rows={1} autoComplete="off" spellCheck="false" data-pair-ticket dir="ltr"
            placeholder={tr('pairMethods.paste')} aria-label={tr('pairMethods.paste')} value={ticket}
            onChange={e=>setTicket(e.target.value)} disabled={busy}/>
          <Button kind="primary" disabled={busy||!ticket.trim()} data-join-invite onClick={()=>{
            const input=ticket.trim();setTicket('');void request('join',{ticket:input});
          }}>{tr('devicePair.join')}</Button>
        </div>
        {invite&&<div className="pairInviteOutput">
          <textarea rows={1} aria-label={tr('pairMethods.mine')} data-own-invite dir="ltr"
            readOnly value={invite.ticket} onFocus={e=>e.target.select()}/>
          <Button data-copy-invite onClick={()=>void copyInvite()}>{tr(copied?'pairMethods.copied':'pairMethods.copyInvite')}</Button>
        </div>}
        {expired&&<p role="status">{tr('pairMethods.inviteExpired')}</p>}
      </section>
    </>}
    {method==='tail'&&<div className="box tailCard">
      <div className="tailIntro">
        <div className="tailMark" aria-hidden="true">{Array.from({length:9},(_,i)=><i key={i}/>)}</div>
        <div><h3>Tailscale</h3><p>{tr('pairMethods.explainTail')}</p></div>
      </div>
      <div className="tailState" role="status" aria-live="polite" data-live={ts?.state==='running'}>
        <strong>{!s.persistent?tr('pairMethods.errors.storage'):!ts?.supported?tr('pairMethods.errors.unsupported'):ts.error?fault(ts.error):tr('pairMethods.phase.'+ts.state)}</strong>
        {ts?.channel&&<span>{ts.channel.toUpperCase()}</span>}
      </div>
      {ts?.links.map(link=>{
        const device=peers.find(p=>p.id===link.peer);
        return device&&<Row key={link.peer} icon="computer" title={tName(device.name,pref.showName)}
          detail={tr('pairMethods.route.'+link.route)+' · '+route(device)}/>;
      })}
      {ts?.state==='running'&&!ts.links.length&&<p>{tr('pairMethods.look')}</p>}
      <div className="tailActions">
        {ts?.supported&&!active&&<Button kind="primary" disabled={!!busy||!s.persistent} onClick={()=>void request(ts.enabled&&ts.state==='running'?'tailscale_refresh':'tailscale_enable')}>
          {tr(ts.enabled&&ts.state==='running'?'pairMethods.refresh':'pairMethods.enable')}</Button>}
        {(ts?.enabled||active)&&<Button disabled={!!busy} onClick={()=>void request('tailscale_disable')}>{active?t('cancel'):tr('pairMethods.disable')}</Button>}
        {ts&&!active&&<Button kind="link" disabled={!!busy} onClick={()=>void request('tailscale_help')}>{tr('pairMethods.help')}</Button>}
      </div>
      <p>{tr('pairMethods.boundary')}</p>
    </div>}
    {method==='lan'&&<><Section title="nearby"/><div className="box">
      {nearby.length?nearby.map(d=><Row key={d.id} title={d.name} icon="computer">
        <Button label="pair" icon="plus" kind="primary" disabled={!!busy||s.pairs.some(p=>p.peer===d.id)} onClick={()=>void request('pair_nearby',{peer:d.id})}/>
      </Row>):<Row title={t('noNearby')} detail={t('nearbyNote')} icon="devices"/>}
    </div></>}
    {peers.length>0&&<><Section title="paired"/><div className="box">{peers.map(v=><div key={v.id}>
      <Row title={tName(v.name,pref.showName)} detail={route(v)} icon="computer">
        <Button kind="link bad" label="revoke" disabled={!!busy} onClick={()=>setRevoke(v.id)}/>
      </Row>
      {v.id===revoke&&<div className="note"><p>{t('revokeWarn')}</p><div className="actions">
        <Button label="cancel" onClick={()=>setRevoke('')}/><Button label="revokeQuestion" kind="btn bad" disabled={!!busy} onClick={()=>void request('revoke',{peer:v.id})}/>
      </div></div>}
    </div>)}</div></>}
  </div>;
}
