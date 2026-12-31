import type {Item,Data as ToolData} from '../../../../../app/island-studio/tool-model.mjs';
import {useEffect,useRef,type ReactNode,type ButtonHTMLAttributes} from 'react';
import type {CandidateState,Peer} from '@notchshare/../sdk/candidate';
import {paths} from './art';
import type {useNotchShare} from '../states/maxExpand/components/notchShare/useNotchShare';
import {t} from './strings';
export interface Preferences {
  platform:string;error?:string;theme:string;tone:string;density:string;dock:string;autoHide?:boolean;placement?:{display:number;x:number;y:number}|null;hover:boolean;reduce:boolean;
  showName:boolean;metric:string;workload:string;monitor:string;autoUpdate:boolean;quiet:boolean;wallpaper:boolean;
  fileNotices:boolean;todoNotices:boolean;siteNotices:boolean;mailNotices:boolean;updateNotices:boolean;remoteNotices:boolean;
  order:string[];hide:string[];pages:string[];
  toolGrid:Item[];toolSources?:ToolData;searchEngine:string;muteUntil:number;
  todoPreset:string;todoOptions:Array<{id:string;enabled:boolean}>;
  chatKey:'Space'|'J'|'K'|'off';chatShortcutReady?:boolean;
  cpuNotices:boolean;ramNotices:boolean;diskNotices:boolean;latencyNotices:boolean;
  sensors:{name:string;index:number;metric:'cpu'|'ram'|'disk'|'latency';value:number;ref?:string}[];
  mutedLatency?:{name:string;index:number;ref:string}[];
  locale:'system'|'zh-CN'|'zh-TW'|'en-US'|'ja-JP';
  language:'zh-CN'|'zh-TW'|'en-US'|'ja-JP';
  delay:number|null;servers:Array<{name:string;cpu:number|null;ram:number|null;disk:number|null}>;
}
export type State=CandidateState&{workspace?:Preferences;mutedSites?:{key:string;name:string}[]};
export type Data=Pick<ReturnType<typeof useNotchShare>,'act'|'report'>&{state:State;pref:Preferences};
export const tName=(name:string,show:boolean,other=true)=>show?name:t(other?'other':'thisComputer');
export const platform=(value?:string)=>value==='linux'?t('uosPlatform'):value==='win32'?'Windows':value==='darwin'?'macOS':t('platformUnknown');
export const route=(peer?:Peer)=>!peer?t('noPeers'):!peer.online?t('offline'):peer.path==='direct'?t('localLink'):peer.path==='relay'?t('relay'):t('connected');
export const selected=(s:State)=>s.peers.find(p=>p.id===s.sharing?.peer)??(!s.sharing?.peer&&s.peers.length===1?s.peers[0]:undefined);
export const bytes=(n:number)=>{const k=Math.max(0,Math.min(4,Math.floor(Math.log(Math.max(1,n))/Math.log(1024))));return Number((n/1024**k).toFixed(1))+' '+['B','KB','MB','GB','TB'][k];};
export const terminal=(s:string)=>['completed','failed','cancelled','declined','expired','paused'].includes(s);
export function Icon({id}:{id:string}){return <svg className="i" viewBox="0 0 24 24" aria-hidden="true"><path d={paths[id]||paths.info}/></svg>;}
export function Button({icon,label,kind='btn',children,...props}:ButtonHTMLAttributes<HTMLButtonElement>&{icon?:string;label?:string;kind?:string}){
  return <button type="button" className={kind} {...props}>{icon&&<Icon id={icon}/>}{label?t(label):children}</button>;
}
export function IconButton({icon,label,...props}:ButtonHTMLAttributes<HTMLButtonElement>&{icon:string;label:string}){
  return <button type="button" className="icon" title={t(label)} aria-label={t(label)} {...props}><Icon id={icon}/></button>;
}
export function Toggle({label,on,change,disabled=false}:{label:string;on:boolean;change:(v:boolean)=>void;disabled?:boolean}){
  return <button type="button" role="switch" className="switch" aria-checked={on} disabled={disabled} aria-label={t(label)} onClick={()=>change(!on)}/>;
}
export function Choices({label,value,choices,onSelect}:{label:string;value:string;choices:string[];onSelect:(id:string)=>void}){
  return <div className="choices" role="group" aria-label={t(label)}>{choices.map(id=><button type="button" key={id} aria-pressed={value===id} onClick={()=>onSelect(id)}>{t(id)}</button>)}</div>;
}
export function Section({title,children}:{title:string;children?:ReactNode}){
  return <div className="section"><h2>{t(title)}</h2><span className="spacer"/>{children}</div>;
}
export function Row({title,detail,icon,children}:{title:ReactNode;detail?:ReactNode;icon?:string;children?:ReactNode}){
  return <div className="row">{icon&&<span className="ft"><Icon id={icon}/></span>}<div className="copy"><strong>{title}</strong>{detail&&<small>{detail}</small>}</div>{children}</div>;
}
export function Empty({title,detail,icon}:{title:string;detail?:string;icon:string}){
  return <div className="empty"><Icon id={icon}/><h2>{t(title)}</h2>{detail&&<p>{t(detail)}</p>}</div>;
}
export function Modal({title,close,children,wide=false}:{title:string;close:()=>void;children:ReactNode;wide?:boolean}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const d=ref.current;const focus=document.activeElement as HTMLElement|null;
    d?.showModal();return ()=>{d?.close();if(focus?.isConnected)focus.focus({preventScroll:true});};
  },[]);
  return <dialog ref={ref} data-panel={title} className={wide?'wide':''} aria-label={t(title)} onCancel={e=>{e.preventDefault();close();}}>
    <div className="dialogTop"><h2>{t(title)}</h2><span className="spacer"/><IconButton icon="close" label="close" onClick={close}/></div>{children}
  </dialog>;
}
