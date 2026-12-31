/*
 * eIsland - A sleek, Apple Dynamic Island inspired floating widget for Windows, built with Electron.
 * https://github.com/JNTMTMTM/eIsland
 *
 * Copyright (C) 2026 JNTMTMTM
 * Copyright (C) 2026 pyisland.com
 *
 * Original author: JNTMTMTM[](https://github.com/JNTMTMTM)
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 */

/**
 * @file SoftwareToolSection.tsx
 * @description 工具箱软件列表模块
 * @author 鸡哥
 */

import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { shortcutIcon } from '../../../../../../../../../app/island-studio/tool-view.mjs';
import './utility-panel.css';

interface SoftwareToolSectionProps {
  onFeedbackNavigate?: () => void;
}

type AppReply = Awaited<ReturnType<Window['api']['toolApps']>>;
type Entry = NonNullable<AppReply['items']>[number];
const catalog = [
  ['firefox','Firefox','mozilla.org'], ['vlc','VLC','videolan.org'],
  ['libreoffice','LibreOffice','libreoffice.org'], ['vscode','VS Code','code.visualstudio.com'],
  ['sevenzip','7-Zip','7-zip.org'], ['inkscape','Inkscape','inkscape.org'],
];

export function SoftwareToolSection(_props: SoftwareToolSectionProps): ReactElement {
  const { t } = useTranslation();
  const label = (key: string) => t('maxExpand.toolbox.software.'+key);
  const [apps, setApps] = useState<Entry[] | null>(null);
  const [downloads, setDownloads] = useState(false);
  const [manage, setManage] = useState(false);
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const action = useCallback(async (op: Parameters<Window['api']['toolApps']>[0] | 'website', id?: string) => {
    if (busy.current) return;
    busy.current = true;
    setPending(true);
    setError('');
    try {
      const result: AppReply = op === 'website'
        ? await window.api.toolWebsite(id!)
        : await window.api.toolApps(op,id);
      if (result.error) setError(result.error);
      if (result.items) {
        setApps(result.items);
        if (op === 'add' || op === 'folder' || op === 'reset') setQuery('');
        if (op === 'add' || op === 'folder') setManage(false);
        if (op === 'reset' || !result.items.length) setManage(false);
      }
    } catch {
      setError('unavailable');
    } finally {
      busy.current = false;
      setPending(false);
    }
  }, []);
  useEffect(() => {
    void action('list');
    const reload = () => void action('list');
    window.addEventListener?.('focus',reload);
    const off = window.api?.onToolAppsChanged?.(reload);
    return () => { window.removeEventListener?.('focus',reload); off?.(); };
  }, [action]);
  const name = (app: Entry) => app.label ? label('apps.'+app.label) : app.name;
  const rows = (apps || []).filter(app => (name(app)+' '+app.name).toLowerCase().includes(query.toLowerCase().trim()));
  const tab = (download: boolean) => {
    setError(''); setDownloads(download); setManage(false); setQuery('');
  };
  return <div className="quick-software">
    <div className="quick-head">
      <div className="quick-tabs">
        <button type="button" aria-pressed={!downloads} onClick={()=>tab(false)}>{label('local')}</button>
        <button type="button" aria-pressed={downloads} onClick={()=>tab(true)}>{label('more')}</button>
      </div>
      {!downloads && <>
        <button type="button" className="quick-manage" disabled={pending || !apps?.length}
          onClick={()=>{setQuery("");setManage(!manage);}}>{label(manage?'done':'manage')}</button>
        <button type="button" className="quick-add" disabled={pending} onClick={()=>void action('add')}>＋ {label('add')}</button>
        <button type="button" className="quick-add quick-folder" disabled={pending} onClick={()=>void action('folder')}>＋ {label('folder')}</button>
      </>}
    </div>
    {error && <div role="alert" className="quick-error">{label('errors.'+error)}
      <button type="button" onClick={()=>void action('list')}>{label('refresh')}</button></div>}
    {downloads ? <>
      <p className="quick-help">{label('downloadHint')}</p>
      <div className="quick-grid quick-links">
        {catalog.map(([id,title,host])=><button type="button" key={id} disabled={pending}
          onClick={()=>void action('website',id)} title={host}>
          <span>{title}<small>{host}</small></span><b aria-hidden="true">↗</b>
        </button>)}
      </div>
    </> : <>
      {!manage && (query || (apps?.length??0)>9) && <input className="quick-search" type="search" placeholder={label('search')}
        aria-label={label('search')} value={query} onChange={event=>setQuery(event.target.value)}/>}
      {(!query || manage) && <p className="quick-help">{label(manage?'manageHint':'subtitle')}</p>}
      {apps===null && !error && <p className="quick-help">{label('loading')}</p>}
      {apps!==null && !rows.length && <p className="quick-help">{label(query?'noMatch':'empty')}</p>}
      <div className={'quick-grid'+(manage?' quick-edit':'')}>
        {rows.map((app,index)=>{
          const title=name(app), icon=shortcutIcon(app);
          const contents=<>{app.folder ?
            <svg className="no-filter quick-directory" viewBox="0 0 32 32" aria-hidden="true">
              <path fill="#4899e3" d="M2 7q0-3 3-3h7l4 4h11q3 0 3 3v13q0 3-3 3H5q-3 0-3-3Z"/>
              <rect x="4" y="10" width="24" height="8" rx="2" fill="#c8e7ff"/>
              <rect x="2" y="12" width="28" height="15" rx="3" fill="#6ac6ff"/>
            </svg> : icon ? <img className="no-filter" src={icon} alt="" draggable={false}/> :
            <b className="quick-letter" aria-hidden="true">{title[0]}</b>}
            <span dir="auto">{title}{!app.available ? <small>{label('errors.missing')}</small> :
              app.folder && <small>{label('folderName')}</small>}</span></>;
          if (!manage) return <button type="button" key={app.id} className="quick-open"
            data-quick={app.folder?'folder':app.label||'custom'} title={title} disabled={pending||!app.available}
            aria-label={label('open')+' '+title} onClick={()=>void action('open',app.id)}>{contents}</button>;
          return <div className="quick-edit-row" key={app.id}>
            <small>{index+1}</small>{contents}
            {(['up','down','remove'] as const).map(op=><button type="button" key={op}
              className={'quick-'+op} title={label(op)} aria-label={label(op)+' '+title}
              disabled={pending||(op==='up'&&index===0)||(op==='down'&&index===rows.length-1)}
              onClick={()=>void action(op,app.id)}>{op==='remove'?label(op):op==='up'?'↑':'↓'}</button>)}
          </div>;
        })}
      </div>
      {(apps?.length===0 || manage) && <button type="button" className="quick-reset" disabled={pending}
        onClick={()=>void action('reset')}>{label('reset')}</button>}
    </>}
  </div>;
}
