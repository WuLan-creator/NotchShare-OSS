/* eIsland · GPL-3.0-or-later. */
import {useEffect,useId,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import {useTranslation} from 'react-i18next';
import {Activity,CalendarDays,Check,ChevronDown,Clock3,Copy,Cpu,FolderKey,HardDrive,History,KeyRound,
  MapPin,MemoryStick,Pencil,Plus,RefreshCw,Search,Server,ShieldCheck,SquareTerminal,Timer,Trash2,X} from 'lucide-react';
import {errorCode,result,STALE_MS,type SshApi,type SshHost,type SshProfile,type SshSample} from './sshSampling';
import {hasEntries,sshSessionFor,useSshSession,type SshSetupSession} from './sshSetupSession';
import {SshSetup} from './SshSetup';
import {SshProfileFields} from './SshProfileFields';
import {displayProfile} from './sshPresentation';

type Details=(s:SshSample)=>ReactNode;
type Action='command'|'alternate'|'password'|'locate';
type Pane='connect'|'details'|'history';
const percent=(n:number)=>Math.min(100,Math.max(0,Math.round(n)));
const tone=(n:number)=>n>=90?'high':n>=75?'warm':'normal';
const stamp=(h:SshHost)=>h.checkedAt??h.sample?.at;
function fresh(host:SshHost,now:number){
  const at=stamp(host);
  return at!=null&&now>=at&&now-at<STALE_MS&&!host.error?host.sample:null;
}
function capacity(s: {used:number;total:number}|undefined,locale:string){
  if(!s||!s.total)return null;
  const unit=s.total>=2**40?4:s.total>=2**30?3:s.total>=2**20?2:1;
  const formatter=new Intl.NumberFormat(locale,{maximumFractionDigits:1});
  const value=(n:number)=>formatter.format(n/(1024**unit));
  return {value:percent(s.used*100/s.total),label:value(s.used)+' / '+value(s.total)+' '+['B','KiB','MiB','GiB','TiB'][unit]};
}
function useLabels(){
  const {t,i18n}=useTranslation();
  const b=(key:string,values:Record<string,number|string>={})=>t('sshStatus.board.'+key,values);
  return {t,b,locale:i18n.language};
}
function Uptime({seconds}:{seconds:number}){
  const {b}=useLabels();
  const d=Math.floor(seconds/86400),h=Math.floor(seconds/3600)%24,m=Math.floor(seconds/60)%60;
  return <>{d?b('durationDays',{d,h}):h?b('durationHours',{h,m}):b('minutes',{m})}</>;
}
function Expiry({date,now}:{date:string;now:number}){
  const {b,locale}=useLabels();
  const today=new Date(now),end=new Date(date+'T00:00:00Z');
  const days=(end.getTime()-Date.UTC(today.getFullYear(),today.getMonth(),today.getDate()))/86400000;
  if(!Number.isFinite(days))return null;
  return <span className="sb-expiry" data-urgent={days<=7}>
    <CalendarDays size={14}/>{b('expiresLabel',{date:end.toLocaleDateString(locale,{timeZone:'UTC'})})}
    <span>·</span>{days>0?b('expiresIn',{days}):b(days===0?'expiresToday':'expired')}
  </span>;
}
function Meter({label,icon,space}:{label:string;icon:ReactNode;space:ReturnType<typeof capacity>}){
  const n=space?.value;
  return <div className="sb-meter" data-tone={tone(n??0)}>
    <div className="sb-meter-line"><span>{icon}{label}</span>
      <b>{n==null?'—':n+'%'}</b>{space&&<small>{space.label}</small>}
    </div>
    <div className="sb-track"><i style={{width:(n??0)+'%'}}/></div>
  </div>;
}
function Meters({sample}:{sample:SshSample|null|undefined}){
  const {b,locale}=useLabels(),gradient=useId().replaceAll(':','');
  const cpu=sample?percent(sample.cpu):null,root=sample?.disks.find(d=>d.mount==='/')||sample?.disks[0];
  return <section className="sb-meters">
    <div className="sb-cpu" data-tone={tone(cpu??0)}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <defs><linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="var(--sb-start)"/><stop offset="1" stopColor="var(--sb-end)"/>
        </linearGradient></defs>
        <circle cx="50" cy="50" r="44" fill="none" stroke="var(--sb-track)" strokeWidth="9"/>
        {cpu!==null&&cpu>0&&<circle className="sb-arc" cx="50" cy="50" r="44" fill="none"
          transform="rotate(-90 50 50)" stroke={'url(#'+gradient+')'} strokeWidth="9" strokeLinecap="round"
          pathLength={100} strokeDasharray="100" style={{strokeDashoffset:100-cpu}}/>}
      </svg>
      <div><strong>{cpu===null?'—':cpu+'%'}</strong><span><Cpu size={13}/>CPU</span></div>
    </div>
    <div className="sb-bars">
      <Meter label={b('ram')} icon={<MemoryStick size={16}/>} space={capacity(sample?.memory,locale)}/>
      <Meter label={b('disk')} icon={<HardDrive size={15}/>} space={capacity(root,locale)}/>
    </div>
  </section>;
}
function HistoryList({host}:{host:SshHost}){
  const {t,b,locale}=useLabels();
  const rows=host.history||[];
  if(!rows.length)return <p className="sb-caption">{b('none')}</p>;
  return <div className="sb-history">
    <p className="sb-caption">{b('recent')}</p>
    <table><thead><tr><th>{b('last')}</th><th>CPU</th><th>{b('ram')}</th><th>{b('disk')}</th></tr></thead>
      <tbody>{rows.map((r,i)=><tr key={r.at+'-'+i}>
        <td title={new Date(r.at).toLocaleString(locale)}>{new Date(r.at).toLocaleTimeString(locale,{hour12:false})}</td>
        {r.error?<td colSpan={3} className="sb-danger">{t('sshStatus.errors.'+r.error)}</td>:
          [r.cpu,r.ram,r.disk].map((x,j)=><td key={j} data-tone={tone(x??0)}>{x==null?'—':percent(x)+'%'}</td>)}
      </tr>)}</tbody>
    </table>
  </div>;
}

function Connection({host,api,reconnect}:{host:SshHost;api:SshApi;reconnect:()=>void}){
  const {b,t}=useLabels();
  const [busy,setBusy]=useState(false),[copied,setCopied]=useState(''),[error,setError]=useState('');
  const timer=useRef<ReturnType<typeof setTimeout>|undefined>(undefined);
  useEffect(()=>()=>clearTimeout(timer.current),[]);
  async function runAction(action:Action){
    if(!api.use||busy)return;
    setBusy(true);setError('');setCopied('');
    try{
      if(result(await api.use(host.id,action))&&action!=='locate'){
        clearTimeout(timer.current);setCopied(action);
        timer.current=setTimeout(()=>setCopied(''),3000);
      }
    }catch(e){setError(errorCode(e));}
    finally{setBusy(false);}
  }
  const copy=(action:Action,label:string)=><button type="button" className="sb-tool" disabled={!api.use||busy}
    aria-label={label} title={label} data-server-copy={action} onClick={()=>void runAction(action)}>
    {copied===action?<Check size={15}/>:<Copy size={15}/>}<span>{label}</span></button>;
  const line=(address:string,alt=false)=><div className="sb-command">
    <code dir="ltr" title={host.user+'@'+address}>ssh {host.port!==22?'-p '+host.port+' ':''}{host.user}@{address}</code>
    {copy(alt?'alternate':'command',b(alt?'altCommand':'command'))}
  </div>;
  return <div className="sb-connection">
    {line(host.host)}
    {host.profile?.alternate&&<>
      <small>{b('alternate')}</small>{line(host.profile.alternate,true)}
      <p className="sb-caption">{b('altWarning')}</p>
    </>}
    {host.method==='password'?<div className="sb-credential">
      <span><ShieldCheck size={16}/>{b(host.temporary?'session':'remembered')}</span>
      {!host.temporary&&copy('password',b('copyPassword'))}
    </div>:host.keyLabel&&<>
      <div className="sb-credential">
        <span><KeyRound size={15}/><bdi>{host.keyLabel}</bdi></span>
        <button type="button" className="sb-tool" data-server-locate disabled={busy||!api.use} onClick={()=>void runAction('locate')}><FolderKey size={16}/>{b('locate')}</button>
      </div>
      <p className="sb-caption">{b('keyHint')}</p>
    </>}
    {copied&&<p className="sb-success" role="status">{b('copied')}</p>}
    {error&&<p role="alert">{t('sshStatus.errors.'+error)}</p>}
    <button type="button" className="sb-link" data-server-reconnect onClick={reconnect}>{b('changeLogin')}</button>
  </div>;
}
function Card({host,now,api,details,refresh,busy,edit,reconnect,single}:{
  host:SshHost;now:number;api:SshApi;details:Details;refresh:()=>void;busy:boolean;edit:()=>void;reconnect:()=>void;single:boolean
}){
  const {b,t,locale}=useLabels(),panel=useId();
  const [pane,setPane]=useState<Pane|null>(single?'connect':null);
  const s=fresh(host,now),at=stamp(host),profile=displayProfile(host.profile,locale),name=profile.name||host.host;
  const elapsed=at==null?null:Math.floor((now-at)/60000);
  const checked=at==null?'—':elapsed!==null&&elapsed>=0&&elapsed<60?
    (elapsed===0?b('now'):b('ago',{n:elapsed})):new Date(at).toLocaleString(locale,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit'});
  const status=s?'online':busy?'checking':host.error?'offline':'waiting';
  const problem=['ssh_changed','ssh_auth','ssh_key','ssh_secure_store'].includes(host.error||'');
  const formattedAddress=host.user+'@'+(host.host.includes(':')?'['+host.host+']':host.host)+(host.port===22?'':':'+host.port);
  const note=[profile.location,profile.note].filter(Boolean).join(' · ');
  return <article className="sb-card" data-server-card={host.id} data-health={status}>
    <header className="sb-head">
      <div className="sb-title">
        <div><h3 title={name}><bdi>{name}</bdi></h3><span className="sb-health"><i/>{b(status)}</span></div>
        <div className="sb-subtitle" title={note||formattedAddress}>{note?<><MapPin size={13}/>{note}</>:<><SquareTerminal size={14}/>{formattedAddress}</>}</div>
      </div>
      <div className="sb-controls">
        <button type="button" className="sb-icon" aria-label={t('sshStatus.refresh')+' · '+name}
          title={t('sshStatus.refresh')} data-ssh-refresh disabled={busy} onClick={refresh}><RefreshCw size={16} className={busy?'sb-spin':''}/></button>
        <button type="button" className="sb-icon" aria-label={b('edit')+' · '+name}
          title={b('edit')} data-server-edit onClick={edit}><Pencil size={16}/></button>
      </div>
    </header>
    <Meters sample={s}/>
    <dl className="sb-stats">
      <div><dt><Timer size={13}/>{t('sshStatus.uptime')}</dt><dd>{s?<Uptime seconds={s.uptime}/>:'—'}</dd></div>
      <div title={b('loadPeriod')}><dt><Activity size={14}/>{b('load')}</dt>
        <dd className="sb-load" aria-label={s?t('sshStatus.load')+' '+s.load.join(', '):undefined}>
          {s?s.load.map((v,i)=><span key={i}>{v.toFixed(2)}</span>):'—'}
        </dd>
      </div>
      <div><dt><Clock3 size={13}/>{b('last')}</dt>
        <dd title={at==null?'':new Date(at).toLocaleString(locale)}>{checked}</dd></div>
    </dl>
    {host.error&&!busy&&<div className="sb-problem">
      <p data-ssh-error={host.error}>{t('sshStatus.errors.'+host.error)}</p>
      <button type="button" className="sb-link" onClick={problem?reconnect:refresh}>{problem?b('recheck'):t('sshStatus.retry')}</button>
    </div>}
    {(profile.expiresOn||host.temporary)&&<div className="sb-flags">
      {profile.expiresOn&&<Expiry date={profile.expiresOn} now={now}/>}
      {host.temporary&&<span><KeyRound size={13}/>{b('session')}</span>}
    </div>}
    <div className="sb-options">
      {([['connect',SquareTerminal],['details',Activity],['history',History]] as const).map(([key,Icon])=>(
        <button type="button" key={key} className="sb-option" data-server-pane={key} aria-controls={panel}
          aria-expanded={pane===key} onClick={()=>setPane(p=>p===key?null:key)}>
          <Icon size={15}/>{b(key)}<ChevronDown size={13}/>
        </button>
      ))}
    </div>
    <div id={panel} hidden={!pane} className="sb-drawer">
      {pane==='connect'&&<Connection key={formattedAddress} api={api} host={host} reconnect={reconnect}/>}
      {pane==='connect'&&!single&&profile.note&&<p className="sb-note-full">{profile.note}</p>}
      {pane==='details'&&(s?details(s):<p className="sb-caption">{host.error?t('sshStatus.errors.'+host.error):b('waiting')}</p>)}
      {pane==='history'&&<HistoryList host={host}/>}
    </div>
  </article>;
}

function Editor({host,session,close}:{host:SshHost;session:SshSetupSession;close:()=>void}){
  const {t,b}=useLabels(),title=useId();
  const [fields,setFields]=useState<SshProfile>(host.profile||{});
  const [confirm,setConfirm]=useState(false),[saving,setSaving]=useState(false),[error,setError]=useState('');
  const dialog=useRef<HTMLDialogElement>(null);
  useLayoutEffect(()=>{
    const el=dialog.current;
    if(el&&!el.open){el.showModal();el.querySelector('input')?.select();}
  },[]);
  async function save(){
    if(saving)return;
    setSaving(true);setError('');
    try{
      await session.saveProfile(host.id,Object.fromEntries(Object.entries(fields).map(([key,value])=>[key,value.trim()])));
      close();
    }catch(e){setError(errorCode(e));}
    finally{setSaving(false);}
  }
  async function remove(){
    setSaving(true);setError('');
    try{
      session.select(host.id);
      await session.remove(host.id);
      if(session.snapshot().removeError)setError(session.snapshot().removeError);
      else close();
    }finally{setSaving(false);}
  }
  return <dialog ref={dialog} className="ssh-dialog sb-editor" aria-labelledby={title} onCancel={e=>{e.preventDefault();if(!saving)close();}}>
    <form onSubmit={e=>{e.preventDefault();if(!confirm)void save();}}>
      <header className="ssh-dialog-heading"><h2 id={title}>{b('edit')}</h2>
        <button type="button" className="sb-icon" aria-label={t('sshStatus.cancel')} disabled={saving} onClick={close}><X size={17}/></button>
      </header>
      <div className="sb-identity"><Server size={16}/><bdi>{host.user}@{host.host} · {host.port}</bdi></div>
      <SshProfileFields profile={fields} change={setFields}/>
      {error&&<p role="alert">{t('sshStatus.errors.'+error)}</p>}
      {confirm?<div className="sb-confirm"><p>{b('confirmLoss')}</p>
        <footer><button type="button" disabled={saving} onClick={()=>setConfirm(false)}>{t('sshStatus.cancel')}</button>
          <button type="button" className="sb-danger" disabled={saving} data-ssh-confirm-remove onClick={()=>void remove()}>{t('sshStatus.confirmRemove')}</button></footer>
      </div>:<footer>
        <button type="button" className="sb-danger" disabled={saving} data-ssh-remove aria-label={t('sshStatus.remove')}
          title={t('sshStatus.remove')} onClick={()=>setConfirm(true)}><Trash2 size={16}/></button>
        <button type="button" disabled={saving} onClick={close}>{t('sshStatus.cancel')}</button>
        <button type="submit" disabled={saving} className="sb-primary" data-server-save>{b('save')}</button>
      </footer>}
    </form>
  </dialog>;
}
export function ServerDashboard({api,details}:{api:SshApi;details:Details}){
  const {b,t,locale}=useLabels(),session=sshSessionFor(api);
  const {hosts,loaded,loadError,adding,draft,removing}=useSshSession(session);
  const [query,setQuery]=useState(''),[editor,setEditor]=useState('');
  const [lastSync,setNow]=useState(Date.now);
  const now=Math.max(lastSync,Date.now());
  const [pending,mark]=useState<string[]>([]),[failure,setFailure]=useState('');
  const refreshing=useRef(new Set<string>()),active=useRef(false);
  const opener=useRef<HTMLButtonElement>(null);
  const current=hosts.find(h=>h.id===editor);
  const search=query.trim().toLocaleLowerCase();
  const shown=search?hosts.filter(h=>[h.host,h.user,...Object.values(h.profile||{}),displayProfile(h.profile,locale).location]
    .some(s=>s?.toLocaleLowerCase().includes(search))):hosts;
  const online=hosts.filter(h=>fresh(h,now)).length,issues=hosts.filter(h=>h.error).length;
  useEffect(()=>{
    active.current=true;
    let timer:ReturnType<typeof setInterval>|undefined;
    const sync=()=>{
      if(document.hidden||!active.current)return;
      setNow(Date.now());
      void session.load().then(()=>{if(active.current)setNow(Date.now());});
    };
    // Pull the existing main-process cache while visible. This never creates a second SSH polling loop.
    const visible=()=>{
      clearInterval(timer);
      if(!document.hidden){sync();timer=setInterval(sync,15000);}
    };
    if(document.hidden)void session.load();
    else visible();
    document.addEventListener('visibilitychange',visible);
    return ()=>{active.current=false;clearInterval(timer);document.removeEventListener('visibilitychange',visible);};
  },[session]);
  useEffect(()=>{
    if(!adding&&!editor&&opener.current?.isConnected){opener.current.focus({preventScroll:true});opener.current=null;}
  },[adding,editor]);
  useEffect(()=>{if(hosts.length<4)setQuery('');},[hosts.length]);
  const focus=()=>{if(document.activeElement instanceof HTMLButtonElement)opener.current=document.activeElement;};
  async function refresh(list:SshHost[]){
    setFailure('');
    for(const h of list){
      if(!active.current||document.hidden)break;
      if(refreshing.current.has(h.id))continue;
      refreshing.current.add(h.id);mark([...refreshing.current]);
      try{result(await (api.refresh?api.refresh(h.id):api.read(h.id)));}
      catch(e){const code=errorCode(e);if(code==='ssh_busy'||code==='ssh_expired')setFailure(code);}
      finally{
        refreshing.current.delete(h.id);
        if(active.current){
          await session.load();setNow(Date.now());mark([...refreshing.current]);
        }
      }
    }
  }
  const add=<button type="button" className="sb-primary" data-ssh-open-setup disabled={removing||hosts.length>=8&&!draft.replaceId}
    aria-haspopup="dialog" onClick={()=>{focus();session.add();}}><Plus size={16}/>
    {hasEntries(draft)?b('draft'):hosts.length>=8?b('max'):t('sshStatus.addServer')}</button>;
  return <div className="max-expand-settings-panel ssh-page server-board" data-ssh-page>
    {(failure||loadError)&&<div className="sb-problem"><p role="alert">{t('sshStatus.errors.'+(failure||loadError))}</p>
      <button type="button" onClick={()=>{setFailure('');void session.load();}}>{t('sshStatus.retry')}</button></div>}
    {!loaded&&!loadError&&<p role="status">{t('sshStatus.loading')}</p>}
    {loaded&&(hosts.length?<><div className="sb-toolbar">
      <div className="sb-summary">
        <span><i/>{b('online')} <strong>{online}</strong></span>
        {!!issues&&<span className="sb-issue"><i/>{b('issue')} <strong>{issues}</strong></span>}
        <span>{b('count',{count:hosts.length})}</span>
      </div>
      <div className="sb-buttons">
        <button type="button" className="sb-refresh" data-server-refresh-all disabled={pending.length>0} onClick={()=>void refresh(hosts)}>
          <RefreshCw size={15} className={pending.length?'sb-spin':''}/>{b('refreshAll')}</button>
        {add}
      </div>
    </div>
    {hosts.length>=4&&<label className="sb-filter"><Search size={15}/><input type="search" placeholder={b('filter')} aria-label={b('filter')}
      value={query} onChange={e=>setQuery(e.target.value)}/></label>}
    <div className="sb-grid">
      {shown.map(host=><Card key={host.id} host={host} now={now} api={api} details={details} single={hosts.length===1}
        busy={pending.includes(host.id)} refresh={()=>void refresh([host])}
        edit={()=>{focus();setEditor(host.id);}}
        reconnect={()=>{focus();session.reconnect(host);}}/>)}
    </div>
    {!shown.length&&<p className="sb-caption">{b('notFound')}</p>}</>:<div className="sb-empty">
      <Server size={30}/><h3 data-ssh-empty>{b('empty')}</h3><p>{b('emptyHint')}</p>{add}
    </div>)}
    {current&&<Editor key={current.id} session={session} host={current} close={()=>setEditor('')}/>}
    {adding&&<SshSetup session={session}/>}
  </div>;
}
