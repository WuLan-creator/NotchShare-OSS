import {useState} from 'react';
import type {MailAlert} from '@notchshare/../sdk/candidate';
import {mailCopy} from '../../../../../app/island-studio/mail-strings.mjs';
import {Icon,Section,type Preferences} from './shared';

type Props={items:MailAlert[];language:Preferences['language']};

function MailCard({item,language,when}:{item:MailAlert;language:Preferences['language'];when:string}){
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const copy=mailCopy(language);
  const title=item.subject||copy.noSubject;
  const sender=item.from||copy.noSender;
  async function act(action:'mail_open'|'mail_dismiss'){
    if(busy)return;
    setBusy(true);setError('');
    try{
      const {accountId,id}=item;
      const result=await window.notchCandidate.action<boolean>(action,{accountId,id});
      if(!result.ok||result.result!==true){
        const code=result.error??'';
        setError(code.startsWith('mail_')&&Object.hasOwn(copy,code)?code:'failure');
      }
    }catch{setError('failure');}
    finally{setBusy(false);}
  }
  return <div className="mailAlert" aria-busy={busy}>
    <button type="button" className="mailAlertOpen" disabled={busy} onClick={()=>void act('mail_open')}
      aria-label={[copy.read,title,item.snippet,sender,when].filter(Boolean).join(' · ')}>
      <span className="ft"><Icon id="mail"/></span>
      <span className="mailAlertText"><strong><bdi>{title}</bdi></strong><small><bdi>{item.snippet}</bdi></small></span>
      <span className="mailAlertSender"><bdi>{sender}</bdi><time dateTime={when?new Date(item.date).toISOString():undefined}>{when}</time></span>
    </button>
    <button type="button" className="icon" title={copy.dismiss} aria-label={copy.dismiss+' · '+title}
      disabled={busy} onClick={()=>void act('mail_dismiss')}><Icon id="close"/></button>
    {error&&<p role="alert">{copy[error]}</p>}
  </div>;
}

export function MailAlerts({items,language}:Props){
  const format=new Intl.DateTimeFormat(language,{month:'short',day:'numeric',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  return <div className="box mailAlerts">
    <Section title="mailNotices"><span className="pill">{items.length}</span></Section>
    {items.map(item=><MailCard key={item.accountId+'/'+item.id} item={item} language={language}
      when={item.date>0&&item.date<8640000000000000?format.format(item.date):''}/>)}
  </div>;
}
