/* eIsland · GPL-3.0-or-later. */
import {useTranslation} from 'react-i18next';
import type {SshProfile} from './sshSampling';

export function SshProfileFields({profile={},change,compact=false}:{
  profile?:SshProfile;change:(p:SshProfile)=>void;compact?:boolean
}){
  const {t}=useTranslation();
  const text=(key:string)=>t('sshStatus.board.'+key);
  const field=(key:keyof SshProfile,max:number,hint?:string)=>(
    <label className={'sb-field sb-'+key}>{text(key==='expiresOn'?'expires':key)}
      <input type={key==='expiresOn'?'date':'text'} maxLength={max} data-server-field={key}
        value={profile[key]||''} placeholder={text(hint||'optional')} autoComplete="off" spellCheck={false}
        onChange={e=>change({...profile,[key]:e.currentTarget.value})}/>
    </label>
  );
  const rest=<>{field('note',320,'noteHint')}{field('alternate',255,'altHint')}{field('expiresOn',10)}
    <details className="sb-extra">
      <summary>{text('english')}</summary>
      <p className="sb-caption">{text('englishHint')}</p>
      <div className="sb-fields">{field('nameEn',48)}{field('locationEn',36)}{field('noteEn',320)}</div>
    </details></>;
  return <div className="sb-fields">
    {field('name',48,'placeholder')}{field('location',36,'regionHint')}
    {compact?<details className="sb-extra"><summary>{text('more')}</summary><div className="sb-fields">{rest}</div></details>:rest}
  </div>;
}
