import {useLayoutEffect,useRef} from 'react';
import type {Data} from './shared';
import '../../../../../app/island-studio/locale.js';
import '../../../../../app/island-studio/clip-view.js';
import '../../../../../app/island-studio/clip-view.css';
import './clipboard-page.css';

type HistoryHost={
  StudioLocale:Record<string,{clipWords:{locked:string}}>;
  mountClipView:(options:{
    el:HTMLElement; t:HistoryHost['StudioLocale'][string]; showName:boolean;
    api:{
      list:(page:number)=>Promise<unknown>;
      image:(id:string,mode:'thumb'|'large')=>Promise<unknown>;
      copy:(id:string)=>Promise<unknown>;
      remove:(id:string)=>Promise<unknown>;
      clear:()=>Promise<unknown>;
      onChanged:(update:()=>void)=>void;
    };
  })=>{show:()=>void|Promise<void>;hide:()=>void};
};

// Use the same bounded list, image decoder and copy/preview gestures as the island.
// The workspace state only carries a revision. Never cache clipboard payloads in it.
export function ClipboardHistory({data:{state,pref}}:{data:Data}){
  const host=window as unknown as HistoryHost;
  const locale=host.StudioLocale[pref.language]??host.StudioLocale['en-US'];
  const holder=useRef<HTMLDivElement>(null);
  const refresh=useRef<(()=>void)|undefined>(undefined);
  const clip=state.clipboard;
  const locked=clip?.locked!==false;
  const status=JSON.stringify([clip?.historyRevision,clip?.historyEnabled,clip?.historyError,
    clip?.enabled,clip?.error,clip?.peer,clip?.persistent,state.peers.map(p=>[p.id,p.online,p.name])]);
  useLayoutEffect(()=>{refresh.current?.();},[status]);
  useLayoutEffect(()=>{
    if(locked||!holder.current)return;
    const el=document.createElement('div');
    holder.current.replaceChildren(el);
    const {action}=window.notchCandidate;
    const view=host.mountClipView({el,t:locale,showName:pref.showName,api:{
      list:page=>action('clipboard_history_list',{page}),
      image:(id,mode)=>action('clipboard_history_image',{id,mode}),
      copy:id=>action('clipboard_history_copy',{id}),
      remove:id=>action('clipboard_history_remove',{id}),
      clear:()=>action('clipboard_history_clear'),
      onChanged:update=>{refresh.current=update;}
    }});
    // Settings temporarily hides the current page without unmounting it.
    const pane=el.closest<HTMLElement>('.pageContents');
    const visibility=()=>{if(document.hidden||pane?.hidden)view.hide();else void view.show();};
    const observer=new MutationObserver(visibility);
    if(pane)observer.observe(pane,{attributes:true,attributeFilter:['hidden']});
    document.addEventListener('visibilitychange',visibility);
    visibility();
    return ()=>{
      observer.disconnect();
      document.removeEventListener('visibilitychange',visibility);
      refresh.current=undefined;
      view.hide();
      el.remove();
    };
  },[host,locale,locked,pref.showName]);
  return locked?<p role="status" className="note">{locale.clipWords.locked}</p>:
    <div className="clipboard-page" ref={holder}/>;
}
