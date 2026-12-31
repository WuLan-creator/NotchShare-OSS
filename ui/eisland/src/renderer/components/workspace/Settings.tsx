import {labels as toolLabels} from '../../../../../app/island-studio/tool-view.mjs';
import {ChatKey,TodoTimes} from './TodoTimes';
import {lazy,Suspense,useEffect,useState} from 'react';
import {errorText} from '@notchshare/candidate-text';
import {Button,Choices,Icon,IconButton,Modal,Row,Section,Toggle,route,selected,tName,type Data,type Preferences} from './shared';
import {t} from './strings';
import UpdateSettings from './UpdateSettings';
import IslandPreview from './IslandPreview';
import Support from './Support';
import './release-settings.css';
import ScreenLayout from './ScreenLayout';
const Ssh=lazy(()=>import('../focused/SshStatusPage'));
const SiteSettings=lazy(()=>import('../focused/WebsiteStatus'));
const Collaboration=lazy(()=>import('../states/maxExpand/components/notchShare/NotchShareSettings').then(m=>({default:m.NotchShareSettings})));
const Remote=lazy(()=>import('./Applications').then(m=>({default:m.Remote})));
const Apps=lazy(()=>import('./Applications'));
export const sections=['general','look','island','layout','sharing','bell','todoSettings','siteSettings','sshSettings','models','updates','help'];
export const navigation:Record<string,string>={todoSettings:'todo',alerts:'bell',general:'settings',sharing:'devices',siteSettings:'site',sshSettings:'ssh',models:'ai',updates:'reset',help:'info',settings:'settings'};
export const keywords:Record<string,string>={
  general:'语言 language 登录 启动 自启 名称 节能 低功耗 性能 内存 默认 重置 退出',look:'主题 紧凑 颜色 深色 浅色 动画 密度',island:'位置 悬停 灵动岛 停靠 显示器 连接',
  layout:'排序 隐藏 显示 页面 工作区 工具',sharing:'键盘 鼠标 键鼠 共享 剪贴板 本机 历史 同步 clipboard history sync 远程控制 主屏 免确认 授权 撤销 无人值守 remote access RDP 方向 屏幕 权限 排列 桌面 穿屏 拖动 辅助功能 录屏',
  bell:'免打扰 提醒 静音 恢复 通知 传输 邮件 邮箱 郵件 信箱 メール mail inbox alerts notifications',todoSettings:'待办 提醒 时间 到期 deadline reminder tasks',siteSettings:'网站 网址 监控 管理 专属 收消息 链接 开发者 选项 导入 模块 授权 website monitor webhook URL developer JSON',sshSettings:'SSH 主机 服务器 凭证 密码 监控 server password',models:'AI 账号 对话 模型 Kimi Codex',
  updates:'版本 安装 下载 自动更新 GitHub 令牌 许可 更新',help:'问题 反馈 建议'};
const dependencies:Record<string,string>={todoSettings:'todo',models:'ai',siteSettings:'site',sshSettings:'ssh'};
export const availableSections=(pages:string[])=>sections.filter(name=>!dependencies[name]||pages.includes(dependencies[name]));
const tabIcons:Record<string,string>={files:'transfer',alerts:'bell'};
function Sharing({data}:{data:Data}){
  const {pref:p,state:s,act}=data;
  const [pending,setPending]=useState('');
  const current=selected(s),target=s.peers.find(v=>v.id===pending);
  return <>
    <ScreenLayout data={data}/>
    <Section title="clipboard"/>
    <div className="box">
      <Row title={t('clipRecord')} detail={t(s.clipboard?.persistent?'clipRecordHint':'clipSessionHint')} icon="clip">
        <Toggle label="clipRecord" disabled={s.clipboard?.locked!==false} on={!!s.clipboard?.historyEnabled}
          change={enabled=>void act('clipboard_history_config',{enabled})}/>
      </Row>
      <Row title={t('clipTarget')} detail={t('clipNote')} icon="devices">
        <select aria-label={t('clipTarget')} value={current?.id??''} disabled={!s.peers.length} onChange={e=>setPending(e.target.value)}>
          <option value="" disabled>{t(s.peers.length?'choose':'noPeers')}</option>
          {s.peers.map((v,i)=><option key={v.id} value={v.id}>{p.showName?v.name:t('other')+' '+(i+1)}</option>)}
        </select>
      </Row>
      <Row title={t('clipSync')} detail={s.sharing?.clipboard&&s.clipboard?.error?errorText(s.clipboard.error):t('clipSyncHint')} icon="devices">
        <Toggle label="clipSync" disabled={!s.sharing||(!current&&!s.sharing.clipboard)||s.clipboard?.locked===true}
          on={!!s.sharing?.clipboard} change={enabled=>void act('clipboard_config',{enabled})}/>
      </Row>
    </div>
    {(s.remote||p.platform==='win32'||p.platform==='darwin'||s.peers.length)?<><Section title="remote"/><Remote settings data={data}/></>:null}
    {target&&<Modal title="clipConfirm" close={()=>setPending('')}><p>{tName(target.name,p.showName)} · {route(target)}</p>
      <p className="text">{t('clipChoose')}</p><div className="actions"><Button label="cancel" onClick={()=>setPending('')}/>
        <Button kind="primary" label="confirm" onClick={async()=>{if(await act('sharing_peer',{peer:target.id}))setPending('');}}/></div>
    </Modal>}
  </>;
}
export default function Settings({section,data,save}:{section:string;data:Data;save:(patch:Partial<Preferences>,reset?:boolean)=>Promise<void>}){
  const {state:s,pref:p,act}=data;
  const enabled=new Set(p.pages);
  const [advanced,setAdvanced]=useState(false);
  const [reset,setReset]=useState(false),[shown,setShown]=useState(0);
  useEffect(()=>{
    if(!shown)return;
    const timer=setTimeout(()=>setShown(0),8000);
    return ()=>clearTimeout(timer);
  },[shown]);
  const toggle=(key:keyof Preferences,detail?:string,disabled=false)=><Row title={t(key)} detail={detail&&t(detail)} key={key}>
    <Toggle label={key} on={key==='mailNotices'?p[key]!==false:!!p[key]} disabled={disabled} change={v=>void save({[key]:v})}/></Row>;
  const pick=(key:keyof Preferences,choices:string[],detail?:string,title?:string)=><Row title={t(title??key)} detail={detail&&t(detail)}>
    <Choices label={title??key} value={String(p[key])} choices={choices} onSelect={v=>void save(key==='dock'?{dock:v,placement:null}:{[key]:v})}/></Row>;
  const move=(i:number,d:number)=>{const order=[...p.order];[order[i],order[i+d]]=[order[i+d],order[i]];void save({order});};
  return <Suspense fallback={<small>{t('loading')}</small>}>
    {section==='general'&&<>
      <div className="box">
        <Row title={t('language')} detail={t('languageHint')}>
          <select data-language aria-label={t('language')} value={p.locale} onChange={e=>void save({locale:e.target.value as Preferences['locale']})}>
            <option value="system">{t('system')}</option>
            <option value="zh-CN">简体中文</option><option value="zh-TW">繁體中文</option>
            <option value="en-US">English</option><option value="ja-JP">日本語</option>
          </select>
        </Row>
        <Row title={t('start')} detail={s.startup?.error?errorText(s.startup.error):t('startDesc')}>
          <Toggle label="start" on={!!s.startup?.enabled} disabled={!s.startup?.available} change={enabled=>void act('startup_set',{enabled})}/>
        </Row>
        {toggle('showName','showNameNote')}
        <Row title={t('collapse')} detail={t('collapseHint')}><kbd>{p.platform==='darwin'?'⌘ ⌥ ⇧ N':'Ctrl Alt Shift N'}</kbd></Row>
      </div>
      <Section title="performance"/><div className="box">{pick('workload',['economy','balanced'],p.workload+'Note','performance')}</div>
      {p.platform==='linux'&&<p className="note">{t('graphicsRestart')}</p>}
      <Section title="more"/><div className="box">
        <Row title={t('reset')} detail={t('resetNote')}><Button label="reset" onClick={()=>setReset(true)}/></Row>
        <Row title={t('title')} detail={s.name}><Button label="quit" onClick={()=>void window.notchCandidate.quit()}/></Row>
      </div>
      {reset&&<Modal title="resetConfirm" close={()=>setReset(false)}><p>{t('resetNote')}</p><div className="actions">
        <Button label="cancel" onClick={()=>setReset(false)}/><Button label="confirm" kind="primary" onClick={async()=>{await save({},true);setReset(false);}}/>
      </div></Modal>}
    </>}
    {section==='look'&&<>
      <div className="preview appearance"><div className="mockRail"><span/><span/><span/></div><div className="mockArea"><i/><strong/><strong/></div></div>
      <div className="box below">{pick('theme',['system','light','night'])}{pick('tone',['blue','iris','pine'])}
        {pick('density',['normal','compact'])}{toggle('reduce','reduceHint')}{toggle('wallpaper','wallpaperHint')}</div>
    </>}
    {section==='island'&&<>
      <IslandPreview dock={p.dock} autoHide={p.autoHide} placement={p.placement} delay={p.delay} servers={p.servers} locale={p.language}/>
      <div className="box below">{pick('dock',['top','left','right','floating','off'],undefined,'position')}
        <Row title={t('islandPlacement')} detail={t(shown?'islandShown':'islandMoveTip')}>
          <Button label="islandDefault" onClick={()=>{setShown(0);void save({dock:'top',placement:null});}}/>
          <Button label="moveIsland" onClick={async()=>{if(await act('workspace_show_island'))setShown(Date.now());}}/>
        </Row>
        {toggle('autoHide','autoHideHint',p.dock!=='top')}
        {pick('monitor',['primary','current'],undefined,'screen')}
        {toggle('hover','hoverHint')}</div>
      <ChatKey pref={p} save={save}/>
      {p.error&&<p role="alert">{t(p.error==='storage_error'?'savingError':p.error==='island_drag_unavailable'?'dragUnavailable':'fallback')}</p>}
    </>}
    {section==='layout'&&<>
      <div className="layoutSummary">
        <div><strong>{t('islandTabs')}</strong><p className="note">{t('layoutHint')}</p></div>
        <span className="tabCounter" aria-live="polite">{enabled.size} / {p.order.length}</span>
      </div>
      <div className="layoutStrip" aria-label={t('islandTabs')}>{p.pages.map(id=>
        <span key={id}><Icon id={tabIcons[id]||id}/>{t(id)}</span>)}
      </div>
      <div className="box below layoutList">{p.order.map((page,index)=><div key={page} data-module={page} data-enabled={enabled.has(page)}>
        <Row title={t(page)} detail={t('tab_'+page)} icon={tabIcons[page]||page}>
          <IconButton label="moveUp" icon="up" aria-label={t('moveUp')+' · '+t(page)} disabled={index===0} onClick={()=>move(index,-1)}/>
          <IconButton label="moveDown" icon="down" aria-label={t('moveDown')+' · '+t(page)} disabled={index===p.order.length-1} onClick={()=>move(index,1)}/>
          <Toggle label={page} on={enabled.has(page)} disabled={enabled.has(page)&&enabled.size===1} change={on=>void save({hide:on?p.hide.filter(k=>k!==page):[...p.hide,page]})}/>
        </Row></div>)}</div>
      <p className="note below">{t('layoutLimit')}</p>
    </>}
    {section==='sharing'&&<Sharing data={data}/>}
    {section==='todoSettings'&&enabled.has('todo')&&<TodoTimes pref={p} save={save}/>}
    {section==='bell'&&<>
      <div className="box">{toggle('quiet','quietHint')}
        {p.muteUntil>Date.now()&&<Row title={toolLabels(p.language).pauseAlerts}
          detail={toolLabels(p.language).until+' '+new Date(p.muteUntil).toLocaleString(p.language)}>
          <Button onClick={()=>void save({muteUntil:0})}>{toolLabels(p.language).resumeAlerts}</Button>
        </Row>}
      </div>
      <Section title="islandEvents"/>
      <p className="note">{t('islandEventsHint')}</p>
      <div className="box" data-reminder-types>
        {toggle('todoNotices','dueEvent')}
        {toggle('siteNotices','siteEvent')}
        {toggle('cpuNotices','serverEvent')}
        {toggle('ramNotices','serverEvent')}
        {toggle('diskNotices','serverEvent')}
        {toggle('latencyNotices','latencyEvent')}
        {toggle('mailNotices','mailEvent')}
      </div>
      {!!p.mutedLatency?.length&&<><Section title="latencyMutedDevices"/>
        <div className="box" data-muted-latency>{p.mutedLatency.map(({ref,name,index})=>
          <Row key={ref} icon="devices" title={t('other')+' '+index+(p.showName&&name?' · '+name:'')}>
            <Button label="unmute" onClick={()=>void act('workspace_latency_notice',{operation:'restore',ref})}/>
          </Row>)}</div>
      </>}
      <Section title="notifications"/><div className="box">
        {enabled.has('files')&&toggle('fileNotices',undefined,p.quiet)}
        {toggle('remoteNotices',undefined,p.quiet)}{toggle('updateNotices',undefined,p.quiet)}
      </div>
      {enabled.has('site')&&<><Section title="muted"/><div className="box">{s.mutedSites?.length?s.mutedSites.map(site=><Row key={site.key} title={site.name}><Button label="unmute" onClick={()=>void act('website_unmute',{key:site.key})}/></Row>):<Row title={t('noneMuted')}/>}</div></>}
    </>}
    {section==='siteSettings'&&enabled.has('site')&&<SiteSettings mode="settings" language={p.language}
      noticesMuted={!p.siteNotices||p.quiet||p.muteUntil>Date.now()}>
      <details className="secondaryServices" onToggle={e=>setAdvanced(e.currentTarget.open)}>
        <summary>{t('sourceService')}</summary>
        {advanced&&<div className="legacy notchshare-native below"><Collaboration fixedPage="modules"/></div>}
      </details>
    </SiteSettings>}
    {section==='sshSettings'&&enabled.has('ssh')&&<div className="legacy notchshare-native"><Ssh mode="settings"/></div>}
    {section==='models'&&enabled.has('ai')&&<Apps page="models" tool="" choose={()=>{}} settings={()=>{}} data={data}/>}
    {section==='help'&&<Support data={data}/>}
    {section==='updates'&&<UpdateSettings data={data} setAutomatic={autoUpdate=>void save({autoUpdate})}/>}
  </Suspense>;
}
