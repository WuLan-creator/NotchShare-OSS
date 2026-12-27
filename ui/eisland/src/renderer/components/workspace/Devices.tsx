import {useState,useSyncExternalStore,type CSSProperties} from 'react';
import type {Transfer,Peer} from '@notchshare/../sdk/candidate';
import {states,errorText,labels,candidateLocale} from '@notchshare/candidate-text';
import {islandFileDrop as dropped} from '@notchshare/island-file-drop';
import {device} from './art';
import {remoteTargetSupported} from '@notchshare/remote-target';
import {t} from './strings';
import {type Data,Icon,Button,Section,Row,Empty,Choices,bytes,tName,platform,route,selected,terminal} from './shared';

function when(value:number){
  if(!value)return '—';
  const d=new Date(value<1e12?value*1000:value),n=new Date(),y=new Date();
  y.setDate(n.getDate()-1);
  if(!Number.isFinite(d.getTime()))return '—';
  if(d.toDateString()===n.toDateString())return d.toLocaleTimeString(candidateLocale(),{hour:'2-digit',minute:'2-digit'});
  if(d.toDateString()===y.toDateString())return t('yesterday');
  return d.toLocaleDateString(candidateLocale(),{month:'2-digit',day:'2-digit',...(d.getFullYear()!==n.getFullYear()?{year:'numeric'}:{})});
}
const history=(rows:Transfer[])=>[...rows].sort((a,b)=>b.updated-a.updated);
function TransferRow({item:v,short=false,data}:{item:Transfer;short?:boolean;data:Data}){
  const {state,pref,act}=data;
  const name=state.peers.find(p=>p.id===v.peer)?.name;
  const fileNames=v.names.join(candidateLocale()==='en-US'?', ':'、');
  const ext=v.names.length!==1?'':v.names[0].match(/\.([a-zA-Z0-9]{1,6})$/)?.[1]?.toUpperCase().slice(0,4)||'';
  const color=/PDF/.test(ext)?'#e85652':/ZIP|RAR|7Z/.test(ext)?'#de9328':/XLS|CSV/.test(ext)?'#159d73':/JPG|PNG|WEBP|HEIC/.test(ext)?'#9658cf':'#477fe3';
  const sent=v.direction==='send',end=terminal(v.state),completed=v.state==='completed';
  const prompt=!sent&&v.state==='offered';
  const declined=v.state==='declined'||(v.state==='failed'&&v.error==='peer_declined');
  const status=declined?t(sent?'declinedByPeer':'declinedHere'):(states[v.state]||v.state);
  return <div className="transferRow">
    <div className="row">
      <div className="ft" style={{background:'none'}}>{ext?<span className="filepaper" style={{'--tag':color} as CSSProperties}><span className="filetag">{ext}</span></span>:<Icon id="folder"/>}</div>
      <div className="copy"><strong className="ellipsis" title={fileNames}>{fileNames||t('folder')}</strong>
        <small><Icon id={sent?'out':'in'}/>{t(sent?'sentTo':'receivedFrom')} {tName(name||t('other'),pref.showName)}</small></div>
      <span className="filemeta">{!end&&v.done>0?bytes(v.done)+' / ':''}{bytes(v.total)}</span>
      <span className="filemeta">{when(v.updated)}</span>
      <span className={'fileok'+(declined?' neutral':v.error?' bad':'')}>{completed&&<Icon id="ok"/>}<span>{status}</span></span>
    </div>
    {!short&&<>
      {!end&&v.total>0&&!prompt&&<progress aria-label={states[v.state]||v.state} max={v.total} value={v.done}/>}
      {v.error&&!declined&&<p role="alert">{errorText(v.error)}</p>}
      {v.state==='paused'&&<small>{labels.pausedHint}</small>}
      <div className="fileActions">
        {prompt?<><Button label="decline" onClick={()=>void act('decide',{id:v.id,accept:false})}/><Button kind="primary" label="receive" onClick={()=>void act('decide',{id:v.id,accept:true})}/></>:<>
          {v.resumable&&['offered','transferring','retrying'].includes(v.state)&&<Button label="pause" onClick={()=>void act('pause',{id:v.id})}/>}
          {!end&&<Button label="stop" onClick={()=>void act('cancel',{id:v.id})}/>}
        </>}
        {!sent&&completed&&v.destination&&<Button kind="link" icon="folder" label="openItem" onClick={()=>void act('open_received',{id:v.id})}/>}
      </div>
    </>}
  </div>;
}

function Computer({name,os,other=false,left,show}:{name:string;os?:string;other?:boolean;left:boolean;show:boolean}){
  return <div className={'computer'+(other?' peer':'')} style={{order:other!==left?3:1}}>
    <span className="machine" aria-hidden="true" dangerouslySetInnerHTML={{__html:device(other?'peer':'self',os,other)}}/>
    <strong title={show?name:''}>{tName(name,show,other)}{!other&&<span className="local">{t('local')}</span>}</strong>
    <small>{platform(os)}{other?' · '+t('paired'):''}</small>
  </div>;
}
export function Devices({data,peer,choose}:{data:Data;peer?:Peer;choose:(id:string)=>void}){
  const {state:s,pref:p}=data;
  const local=s.system?.platform||p.platform;
  if(!peer)return <>
    <div className="hero"><div className="empty first-device">
      <span className="machine" aria-hidden="true" dangerouslySetInnerHTML={{__html:device('self',local,false)}}/>
      <h2>{tName(s.name,p.showName,false)} · {platform(local)}</h2><p>{t('toStart')}</p>
    </div></div><Section title="startHint"/><div className="note">{t('startText')}</div>
  </>;
  const tiles=s.sharing?.screens,here=tiles?.find(v=>v.id===s.id),there=tiles?.find(v=>v.id===peer.id);
  const left=here&&there?there.x<here.x:s.sharing?.side==='left',online=peer.online,active=selected(s)?.id===peer.id;
  const ownsInput=s.sharing?.participants?.includes(peer.id)??active;
  const input=ownsInput&&s.kvm?.enabled&&online&&(s.sharing?.available?.includes(peer.id)??s.kvm.peer===peer.id);
  const clipboard=active&&s.clipboard?.peer===peer.id&&s.clipboard.enabled&&online&&!s.clipboard.error;
  const caps:[string,string,string,boolean][]=[
    ['folder','transfer',online?'transferReady':'pending',online],
    ['keyboard','keyboard',input?s.kvm?.active&&s.kvm?.target===peer.id?'active':'enabled':ownsInput&&s.sharing?.keyboard?'paused':'disabled',!!input],
    ['clip','clipboard',clipboard?'syncing':active&&s.sharing?.clipboard?'paused':'disabled',!!clipboard],
    ['remote','remote',s.remote?.controller?.peer===peer.id&&s.remote.controller.state==='active'?'active':s.remote?.engine_ready&&remoteTargetSupported(local,peer.system?.platform)?'remoteByRequest':'unavailable',false],
  ];
  return <>
    {s.peers.length>1&&<div className="peerList" role="group" aria-label={t('target')}>{s.peers.map((v,i)=><button type="button" key={v.id} onClick={()=>choose(v.id)} aria-pressed={v.id===peer.id}><i className={'pip '+(!v.online?'gray':'')}/>{p.showName?v.name:t('other')+' '+(i+1)}</button>)}</div>}
    <div className={'hero'+(!online?' offline':'')}>
      <div className="diagram">
        <Computer name={s.name} os={local} left={left} show={p.showName}/>
        <div className="route" style={{order:2}}><div className="bridge"><Icon id={online?'transfer':'minus'}/></div>
          <b><i className="pip"/>{route(peer)}</b><small>{online&&Number.isFinite(peer.rtt_ms)?peer.rtt_ms+' ms':t('paired')}</small></div>
        <Computer name={peer.name} os={peer.system?.platform} other left={left} show={p.showName}/>
      </div>
      <div className="statuses">{caps.map(([icon,title,value,ok])=><div key={title} className="cap"><Icon id={icon}/><div><strong>{t(title)}</strong>
        <small className={ok?'ok':''}>{ok&&<i className="pip"/>}{t(value)}</small></div></div>)}</div>
    </div>
    {online&&peer.path==='relay'&&<p className="note below">{t('relayNote')}</p>}
    <Section title="recent"/>
    {s.transfers.length?<div className="rows">{history(s.transfers).slice(0,3).map(v=><TransferRow key={v.id} data={data} item={v} short/>)}</div>:<Empty title="filesEmpty" detail="filesHint" icon="folder"/>}
  </>;
}
export function ClipboardPage({data}:{data:Data}){
  const {state:s,pref:p}=data;
  const peer=selected(s),clip=s.clipboard;
  const ready=peer?.online&&clip?.enabled&&peer.id===clip.peer&&!clip.error;
  return <>
    <div className="box"><Row title={t('sharedWith')} detail={peer?tName(peer.name,p.showName)+' · '+route(peer):t('noPeers')} icon="clip">
      <span className={'pill '+(ready?'good':'')}>{t(ready?'syncing':s.sharing?.clipboard?'pending':'disabled')}</span>
    </Row></div>
    {!!clip?.error&&<p role="alert">{errorText(clip.error)}</p>}
    <Section title="clipIntro"/>
    <div className="clipCards">{(['sent','received','ignored'] as const).map((k,i)=><div key={k}><Icon id={['out','in','minus'][i]}/><strong>{clip?.[k]??0}</strong><small>{t(k)}</small></div>)}</div>
    <p className="note below">{t('clipPrivacy')}{!ready&&t('clipHeld')}</p>
  </>;
}
export function Transfers({data,tab,setTab,target,choose}:{data:Data;tab:string;setTab:(s:string)=>void;target:string;choose:(s:string)=>void}){
  const {state:s,pref:p,report}=data;
  const [selecting,setSelecting]=useState(false);
  const drop=useSyncExternalStore(dropped.subscribe,dropped.getSnapshot);
  const incoming=s.transfers.filter(v=>v.direction==='receive'&&v.state==='offered');
  const busy=selecting||drop.busy;
  const sdk=window.notchCandidate;
  async function pick(folder=false){
    setSelecting(true);
    try{const result=report(await (folder?sdk.selectFolders():sdk.select()));if(result)dropped.select(result);}
    catch{report({ok:false,result:null,error:'operation_failed'});}finally{setSelecting(false);}
  }
  const tasks=tab==='incoming'?incoming:tab==='history'?history(s.transfers):history(s.transfers.filter(v=>v.direction==='send'&&!terminal(v.state)));
  const recipient=s.peers.find(v=>v.id===target);
  return <>
    <div className="flex"><Choices label="transfer" choices={['send','incoming','history']} value={tab} onSelect={setTab}/><div className="spacer"/>
      <Button label="inbox" icon="folder" onClick={()=>void sdk.openInbox().then(report)}/></div>
    {tab==='send'&&<div className="box below">
      <Row title={t('destination')} icon="devices"><select aria-label={t('destination')} value={recipient?.id||''} disabled={busy} onChange={e=>choose(e.target.value)}>
        <option value="">{t('choose')}</option>{s.peers.map((v,i)=><option key={v.id} value={v.id}>{p.showName?v.name:t('other')+' '+(i+1)} · {t(v.online?'connected':'offlineShort')}</option>)}
      </select></Row>
      <div className={'dropzone'+(drop.dragging?' dragging':'')}>
        <span className="ft"><Icon id="folder"/></span><h2>{t(drop.dragging?'dropActive':'dropTitle')}</h2><p>{t('dropBlurb')}</p>
        <div className="flex"><Button kind="primary" icon="plus" label="fileSelect" disabled={busy} onClick={()=>void pick()}/><Button label="folderSelect" onClick={()=>void pick(true)} disabled={busy}/></div>
      </div>
      {drop.selection&&<>
        {drop.selection.files.map((f,i)=><Row key={i} title={f.name} icon={f.folder?'folder':'clip'}><small>{f.folder?t('folder'):bytes(f.size)}</small></Row>)}
        <div className="actions"><Button kind="link" label="clear" disabled={busy} onClick={()=>dropped.select(null)}/>
          <Button kind="primary" disabled={busy||!recipient?.online} onClick={()=>void dropped.send(sdk,target)}>{busy?states.preparing:t('send')+' · '+drop.selection.files.length}</Button></div>
      </>}
      {drop.offered&&<p className="note" role="status">{t('offerSent')}</p>}{drop.error&&<p role="alert">{errorText(drop.error)}</p>}
    </div>}
    <div className="rows below">{tasks.map(v=><TransferRow key={v.id} data={data} item={v}/>)}</div>
    {!tasks.length&&tab!=='send'&&<Empty title={tab==='incoming'?'emptyIncoming':'filesEmpty'} detail={tab==='incoming'?'inHint':'filesHint'} icon="transfer"/>}
  </>;
}
