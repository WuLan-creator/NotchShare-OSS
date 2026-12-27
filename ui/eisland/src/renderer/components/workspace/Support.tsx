import {useState} from 'react';
import {Button,Row,Section,type Data} from './shared';
import {t} from './strings';

export default function Support({data}:{data:Data}){
  const [type,setType]=useState('bug'),[title,setTitle]=useState(''),[detail,setDetail]=useState('');
  const [consent,setConsent]=useState(false),[pending,setPending]=useState(false),[notice,setNotice]=useState('');
  function edit(){setConsent(false);setNotice('');}
  async function open(target:string){
    if(pending)return;
    setPending(true);setNotice('');
    try{
      const fields=target==='issue'?{target,type,title,detail,consent}:{target};
      const result=await window.notchCandidate.action('workspace_support',fields);
      if(!result.ok)setNotice(target==='issue'&&result.error==='invalid_request'?'feedbackPrivate':'openFailed');
      else if(target==='issue')setNotice('reviewIssue');
    }catch{setNotice('openFailed');}finally{setPending(false);}
  }
  return <div className="supportPage">
    <div className="box">
      <Row title={t('guide')} detail={t('guideHint')} icon="info">
        <Button label="userGuide" onClick={()=>void open(data.pref.language==='zh-CN'||data.pref.language==='zh-TW'?'guide':'english')}/>
      </Row>
      {(['connect','web'] as const).map(id=><details key={id} className="howTo"><summary>{t(id+'Question')}</summary>
        <p>{t(id+'Answer')}</p><Button label="readMore" onClick={()=>void open(id)}/></details>)}
    </div>
    <Section title="feedback"/>
    <div className="box">
      <Row title={t('githubAccount')} detail={t('githubHelp')}>
        <Button data-help="signin" label="signIn" onClick={()=>void open('signin')}/>
        <Button data-help="signup" label="signUp" onClick={()=>void open('signup')}/>
      </Row>
      <form className="feedbackForm" onSubmit={e=>{e.preventDefault();void open('issue');}}>
        <div className="feedbackSubject">
          <select aria-label={t('feedbackType')} value={type} onChange={e=>{edit();setType(e.target.value);}}>
            {['bug','idea','usage'].map(k=><option key={k} value={k}>{t('feedback_'+k)}</option>)}
          </select>
          <input data-issue-title required maxLength={72} autoComplete="off" value={title} aria-label={t('subject')} placeholder={t('subject')} onChange={e=>{edit();setTitle(e.target.value);}}/>
        </div>
        <textarea data-issue-body required rows={4} maxLength={420} aria-label={t('feedbackDetails')} value={detail} placeholder={t('feedbackDetails')} onChange={e=>{edit();setDetail(e.target.value);}}/>
        <small>{t('privacyNote')}</small>
        <label><input type="checkbox" checked={consent} onChange={e=>setConsent(e.target.checked)}/>{t('publicConsent')}</label>
        <div className="actions">
          <Button label="browseIssues" onClick={()=>void open('issues')}/>
          <Button type="submit" kind="primary" label="draftIssue" disabled={pending||!title.trim()||!detail.trim()||!consent}/>
        </div>
      </form>
      {notice&&<p className="feedbackNotice" role="status">{t(notice)}</p>}
    </div>
    <div className="box below"><Row title={t('securityIssue')} detail={t('securityHint')}>
      <Button label="reportPrivate" onClick={()=>void open('security')}/>
    </Row></div>
  </div>;
}
