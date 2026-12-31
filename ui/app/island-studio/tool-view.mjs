import {apps,tile,engines,timerText} from './tool-model.mjs'
import {mailCopy} from './mail-strings.mjs'

// Shared visuals. All variable text is escaped, all icons use local vectors.
// Painting favorites must not contact a site or a third-party favicon service.
const copy={
  mail:['邮箱','信箱','Mail','メール'],
  calculator:['计算器','計算機','Calculator','電卓'],
  worldClock:['世界时钟','世界時鐘','World clock','世界時計'],
  urlFavorites:['网址收藏','網址收藏','Bookmarks','ブックマーク'],
  note:['便签','便箋','Note','メモ'],timer:['计时器','計時器','Timer','タイマー'],
  toolbox:['实用工具','實用工具','Utilities','ユーティリティ'],
  download:['下载管理','下載管理','Downloads','ダウンロード'],
  software:['常用软件','常用軟體','Software','ソフトウェア'],
  translate:['翻译','翻譯','Translate','翻訳'],
  fileService:['文件工具','檔案工具','File tools','ファイル'],
  encodingService:['编码工具','編碼工具','Encoding','エンコード'],
  networkService:['网络工具','網路工具','Network','ネットワーク'],
  fileCompression:['文件压缩','檔案壓縮','Compress','圧縮'],
  formatFactory:['格式转换','格式轉換','Convert','形式変換'],
  engine:['切换搜索引擎','切換搜尋引擎','Search engine','検索エンジン'],
  search:['搜索','搜尋','Go','検索'],
  query:['请输入搜索内容','請輸入搜尋內容','Search the web','キーワードを入力'],
  addShortcut:['添加快捷入口','加入捷徑','Add shortcut','追加'],
  shortcutMissing:['快捷入口已失效，点标题重新添加','捷徑已失效，請點標題重新加入','Shortcut unavailable. Select the title to edit.','項目が見つかりません。タイトルから再追加してください'],
  folder:['文件夹','資料夾','Folder','フォルダー'],
  appFiles:['文件管理器','檔案管理員','File manager','ファイル'],
  appEditor:['文本编辑器','文字編輯器','Text editor','テキストエディット'],
  appNotepad:['记事本','記事本','Notepad','メモ帳'],
  appCalc:['计算器','計算機','Calculator','電卓'],
  appPaint:['画图','小畫家','Paint','ペイント'],
  appPreview:['预览','預覽','Preview','プレビュー'],
  appFinder:['访达','Finder','Finder','Finder'],
  addLink:['添加收藏','加入收藏','Add bookmark','追加'],
  addCity:['添加城市','新增城市','Add city','都市を追加'],
  write:['记下想法…','記下想法…','Write a note…','メモを入力…'],
  saved:['已保存','已儲存','Saved','保存済み'],
  saving:['保存中…','儲存中…','Saving…','保存中…'],
  conflict:['内容有更新，请先复制草稿','內容有更新，請先複製草稿','Note changed. Copy your draft first.','別の変更あり。先に下書きをコピーしてください'],
  failure:['操作失败，请重试','操作失敗，請重試','Could not complete. Try again.','操作に失敗しました'],
  start:['开始','開始','Start','開始'],pause:['暂停','暫停','Pause','一時停止'],
  reset:['重设','重設','Reset','リセット'],mins:['分钟','分鐘','min','分'],
  clear:['清除','清除','Clear','クリア'],back:['退格','退格','Delete','削除'],
  settings:['页面设置','頁面設定','Customize','ページ設定'],
  library:['应用','應用','Apps','アプリ'],widgets:['小组件','小工具','Widgets','ウィジェット'],
  arrange:['灵动岛布局','靈動島配置','Island layout','アイランド配置'],
  hint:['拖到空格即可添加。按住移动，同尺寸可互换。','拖到空格即可新增。按住移動，相同尺寸可互換。','Drag to an empty spot. Move or swap tiles of the same size.','空いたマスにドラッグして追加。同じサイズなら入れ替えもできます。'],
  blockedBy:['被占用','已佔用','Occupied by','配置済み'],
  dropHere:['松开放置','放開來放置','Release to place','放して配置'],
  swapWith:['松开互换','放開來交換','Release to swap with','放して入れ替え'],
  dragRemove:['松开移回右栏','放開移回右欄','Release to move back to the library','放して一覧に戻す'],
  full:['空位不足，先移走或重新排列其他项目','空位不足，請先移除或重新排列','Make room by removing or moving an item.','空きがありません。移動または取り除いてください。'],
  remove:['移出布局','移出配置','Remove from layout','配置から外す'],
  open:['打开','開啟','Open','開く'],add:['添加','新增','Add','追加'],
  undo:['撤销','復原','Undo','元に戻す'],restore:['恢复默认','恢復預設','Reset layout','初期配置'],
  inUse:['已使用','已使用','In use','使用中'],
  ready:['已同步到灵动岛','已同步至靈動島','Synced to island','同期しました'],
  searchLinks:['搜索与收藏','搜尋與收藏','Search & bookmarks','検索とブックマーク'],
  previews:['拖动或点 ＋ 添加组件','拖動或點 ＋ 新增小工具','Drag or select + to add','ドラッグか ＋ で追加'],
  move:['按方向键移动','方向鍵移動','Move with arrow keys','矢印キーで移動'],
  empty:['添加应用或小组件','新增應用或小工具','Add apps or widgets','アプリやウィジェットを追加'],
  pauseAlerts:['暂不提醒','暫不提醒','Pause alerts','通知を一時停止'],
  resumeAlerts:['结束暂停','結束暫停','End pause','一時停止を解除'],
  until:['暂停至','暫停至','Paused until','停止期限'],
  shanghai:['上海','上海','Shanghai','上海'],ny:['纽约','紐約','New York','ニューヨーク'],
  baidu:['百度','百度','Baidu','Baidu']
}
const dictionaries=new Map()
export function labels(lang){
  const idx=['zh-CN','zh-TW','en-US','ja-JP'].indexOf(lang)
  if(!dictionaries.has(idx))dictionaries.set(idx,Object.fromEntries(Object.entries(copy).map(([key,row])=>[key,row[idx]||row[2]])))
  return dictionaries.get(idx)
}
const icons={
  mail:'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM3.5 7l7.2 5.8q1.3 1 2.6 0L20.5 7',
  calculator:'M4 9h5M6.5 6.5v5M15 9h5M4.5 16l4 4m0-4-4 4M15 16h5m-5 3h5',
  worldClock:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M12 5v1m0 6V8m0 4 4 2',
  urlFavorites:'M7 4h10a1 1 0 0 1 1 1v16l-6-4-6 4V5a1 1 0 0 1 1-1ZM10 8h4',
  note:'M5 5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v10l-6 6H7a2 2 0 0 1-2-2V5M13 21v-6h6M8 8h8m-8 3h6',
  timer:'M20 14a8 8 0 1 1-16 0 8 8 0 1 1 16 0M12 14l3-4M10 2h4m-2 0v4m6 2 2-2',
  toolbox:'M3 8h18v12H3zM8 8V5h8v3M3 12h18m-9 0v3',
  download:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  software:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zm13 0v6m-3-3h6',
  translate:'M3 6h12M9 3v3m3 0Q10 14 4 17m2-8q1 4 6 6m0 6 5-12 5 12m-8-4h6',
  fileService:'M6 3h8l5 5v13H6zM14 3v6h5M9 14h7m-7 3h5',
  encodingService:'m7 7-5 5 5 5m10-10 5 5-5 5M14 4l-4 16',
  networkService:'M3 7q9-8 18 0M6 11q6-5 12 0m-9 4q3-2 6 0m-3 4h.01',
  fileCompression:'M4 6h6l2 2h8v12H4zM12 8v2m0 3v3M10 12h4',
  formatFactory:'M3 8h17l-4-4M21 16H4l4 4',
  add:'M5 12h14M12 5v14',open:'M6 18 18 6M8 6h10v10',
  arrow:'m6 9 6 6 6-6',reset:'M4 5v5h5M4 10a8 8 0 1 1 1 7',
  close:'M6 6l12 12M6 18 18 6',play:'M7 4v16l13-8z',pause:'M8 5v14M16 5v14'
}
export function glyph(app){
  return '<svg class="tg-glyph no-filter" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="'+icons[app]+'"/></svg>'
}
export function badge(app){
  return '<span class="tg-icon tg-'+(apps.includes(app)?app:'toolbox')+'">'+glyph(app)+'</span>'
}
const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c])
const logos={
  google:'<path fill="#4285f4" d="M22 12q0-1-.2-2H12v4h5.6q-.5 2-2.2 3.2l3.4 2.5Q22 17 22 12"/>',
  baidu:'<g fill="#2948de"><ellipse cx="4" cy="9" rx="2.3" ry="3.2"/><ellipse cx="9" cy="5.5" rx="2.25" ry="3.4"/><ellipse cx="15" cy="5.5" rx="2.25" ry="3.4"/><ellipse cx="20" cy="9" rx="2.3" ry="3.2"/><path d="M5 16q7-12 14 0 4 7-7 5-11 2-7-5"/></g><text x="12" y="19" fill="white" text-anchor="middle" font-size="7" font-weight="800">du</text>',
  bing:'<path d="M6 2q0-1 1-.5l4 2.7v12L6 19z" fill="#12a6eb"/><path fill="#0879c3" d="m6 19 12-6 1 4-8 5z"/><path fill="#31c3bf" d="m13 8 6 3q4 4 0 6l-7-4z"/>',
  duckduckgo:'<circle cx="12" cy="12" r="11" fill="#de5833"/><path fill="white" d="M8 20C11 14 4 11 7 6q6-5 9 2l-2 5 2 7z"/><path fill="#ffcf32" d="M11 10h9q-6 6-9 2z"/><circle cx="11" cy="8" r="1"/><path fill="#46aa52" d="m9 15 7 3v-3l-7 3z"/>',
  gemini:'<path fill="#547ef3" d="M12 1Q14 10 23 12 14 14 12 23 10 14 1 12 10 10 12 1Z"/><path fill="#a57fec" d="M1 12Q10 10 12 1v11Z"/>',
  bilibili:'<g stroke="#ee709d" stroke-width="2.2" fill="none" stroke-linecap="round"><rect x="2.5" y="6.5" width="19" height="14" rx="4"/><path d="m8 3 3 3m5-3-3 3m-5 6v3m8-3v3"/></g>'
}
logos.google+='<path fill="#34a853" d="M18.8 19.7A10 10 0 0 1 3 16.5l3.5-2.6a6 6 0 0 0 8.9 3.3Z"/><path fill="#fbbc05" d="M3 16.5a10 10 0 0 1 0-9L6.5 10a6 6 0 0 0 0 4Z"/><path fill="#ea4335" d="M3 7.5A10 10 0 0 1 19 5l-3 2.8a6 6 0 0 0-9.5 2.3Z"/>'
export function builtinMark(host){
  return Object.hasOwn(logos,host)?host:
    host==='gemini.google.com'?'gemini':Object.keys(logos).find(key=>host===key+'.com'||host.endsWith('.'+key+'.com'))
}
function logo(host,source){
  const id=builtinMark(host)
  if(!id&&typeof source==='string'&&source.length<90000&&/^data:image\/(?:png|x-icon);base64,[A-Za-z0-9+/]+=*$/.test(source)){
    return '<span class="tg-mark no-filter" aria-hidden="true"><img alt="" draggable="false" class="no-filter" src="'+source+'"></span>'
  }
  return '<span class="tg-mark no-filter" aria-hidden="true">'+(id?'<svg class="no-filter" viewBox="0 0 24 24">'+logos[id]+'</svg>':escape(Array.from(host)[0]?.toUpperCase()||'•'))+'</span>'
}
export function engineName(engine,t){
  return ({google:'Google',baidu:t.baidu,bing:'Bing',duckduckgo:'DuckDuckGo'})[engine]
}
export function engineIcon(engine,t){
  return logo(engine)+glyph('arrow')+'<span class="tg-sr">'+engineName(engine,t)+'</span>'
}
// Locally drawn alternatives when macOS doesn't have an icon for a bundle.
// Use the same source in both widget sizes, layout previews and the app list.
const appArt={
  finder:['#48bcfe','#076adf','<path fill="#e2f3ff" d="M33 3h15q13 0 13 13v32q0 13-13 13H31q-5-14-2-25H21Q25 14 33 3Z"/><path d="M17 20v5m28-5v5M14 39q16 14 36 0" stroke="#102d53" stroke-width="3" fill="none" stroke-linecap="round"/>'],
  editor:['#f9fbff','#c7daf2','<path d="M14 17h31M14 26h25M14 35h15M14 44h8" stroke="#5985b3" stroke-linecap="round" stroke-width="3"/><g transform="rotate(38 41 34)"><rect x="36" y="10" width="11" height="39" rx="2" fill="#ffae2a"/><path d="M36 17h11" stroke="#555e78" stroke-width="6"/><path d="M36 49h11l-5.5 10Z" fill="#364760"/></g>'],
  calc:['#535b71','#151a29','<rect x="11" y="11" width="42" height="12" rx="4" fill="#e9f2ff"/><path d="M15 34h12m-6-6v12m-6 9h12" stroke="#fff" stroke-width="3" stroke-linecap="round"/><rect x="34" y="28" width="20" height="26" rx="7" fill="#ff9821"/><path d="M39 38h10m-10 6h10" stroke="#fff" stroke-width="3" stroke-linecap="round"/>'],
  preview:['#a5e3ff','#337de1','<rect x="9" y="11" width="43" height="35" rx="5" fill="#fff"/><rect x="12" y="14" width="37" height="29" rx="3" fill="#68caff"/><circle cx="21" cy="22" r="4" fill="#fff7b5"/><path d="m12 39 12-12 7 8 6-8 12 12v4H12Z" fill="#147498"/><path d="m45 44 10 11" stroke="#172d52" stroke-width="7" stroke-linecap="round"/><circle cx="37" cy="36" r="12" stroke="#f8fbff" stroke-width="4" fill="#2668a5" fill-opacity=".48"/>'],
  safari:['#32d9ff','#0845da','<circle cx="32" cy="32" r="23" fill="none" stroke="white" stroke-width="3" stroke-dasharray="2 3"/><path d="M48 16 36 36 28 28Z" fill="#ff4949"/><path d="M16 48 36 36 28 28Z" fill="#fff"/>'],
  chrome:['#fff','#d6e6fb','<circle cx="32" cy="32" r="22" fill="none" stroke="#2779db" stroke-width="4"/><path d="M10 32h44M32 10c-15 12-15 32 0 44 15-12 15-32 0-44" fill="none" stroke="#2779db" stroke-width="3"/>']
}
const localMarks=new Map()
export function shortcutIcon(item){
  if(typeof item.icon==='string' && item.icon.length<100000 && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(item.icon))return item.icon
  if(!Object.hasOwn(appArt,item.label))return undefined
  if(!localMarks.has(item.label)){
    const [a,b,art]=appArt[item.label]
    const svg='<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="i" x2="0" y2="1"><stop stop-color="'+a+'"/><stop offset="1" stop-color="'+b+'"/></linearGradient></defs><rect x="3" y="3" width="58" height="58" rx="13" fill="url(#i)"/>'+art+'</svg>'
    localMarks.set(item.label,'data:image/svg+xml,'+encodeURIComponent(svg))
  }
  return localMarks.get(item.label)
}
export function shortcutsHTML(items,t,count){
  const names={files:t.appFiles,editor:t.appEditor,notepad:t.appNotepad,calc:t.appCalc,paint:t.appPaint,
    preview:t.appPreview,finder:t.appFinder,edge:'Edge',chrome:'Chrome',firefox:'Firefox',safari:'Safari'}
  return Array.from({length:count},(_,i)=>{
    const item=items?.[i]
    if(!item||!/^[0-9a-f]{32}$/.test(item.id))return '<button type="button" class="tg-book tg-book-add" data-tool-open="software" title="'+t.addShortcut+'">'+
      '<span class="tg-mark">'+glyph('add')+'</span><span>'+(i===(items?.length||0)?t.addShortcut:'&nbsp;')+'</span></button>'
    const name=escape(Object.hasOwn(names,item.label)?names[item.label]:item.name)
    const title=item.available?(item.folder?t.folder:t.open)+' · '+name:t.shortcutMissing
    const src=shortcutIcon(item)
    const icon=item.folder?'<svg aria-hidden="true" viewBox="0 0 32 32" class="no-filter"><path fill="#4899e3" d="M2 7q0-3 3-3h7l4 4h11q3 0 3 3v13q0 3-3 3H5q-3 0-3-3Z"/><rect x="4" y="10" width="24" height="8" rx="2" fill="#c8e7ff"/><rect x="2" y="12" width="28" height="15" rx="3" fill="#6ac6ff"/></svg>':
      src?'<img draggable="false" alt="" class="no-filter" src="'+src+'"/>':glyph('software')
    return '<button type="button" class="tg-book tg-local" data-shortcut="'+item.id+'" data-missing="'+!item.available+
      '" title="'+title+'" aria-label="'+title+'"><span class="tg-mark">'+icon+'</span><span dir="auto">'+name+'</span></button>'
  }).join('')
}
export function linksHTML(links,t,icons){
  return Array.from({length:4},(_,i)=>{
    const link=links?.[i]
    if(!link)return '<button type="button" class="tg-book tg-book-add" data-tool-open="urlFavorites" aria-label="'+t.addLink+'"><span class="tg-mark">'+glyph('add')+'</span><span>'+(i===(links?.length||0)?t.addLink:'&nbsp;')+'</span></button>'
    return '<button type="button" class="tg-book" data-bookmark="'+escape(link.key)+'" title="'+escape(link.name+' · '+link.host)+'">'+
      logo(link.host,icons?.[link.key])+'<span dir="auto">'+escape(link.name)+'</span></button>'
  }).join('')
}
export function clocksHTML(cities,t,now){
  return Array.from({length:2},(_,i)=>{
    const city=cities?.[i]
    if(!city)return '<button type="button" data-tool-open="worldClock" class="tg-time tg-add-city">'+glyph('add')+t.addCity+'</button>'
    const time=new Intl.DateTimeFormat('en-GB',{timeZone:city.timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(now)
    const label=city.label==='上海'?t.shanghai:city.label==='纽约'?t.ny:city.label
    const night=Number(time.slice(0,2))<6||Number(time.slice(0,2))>=18
    return '<button type="button" data-tool-open="worldClock" class="tg-time" title="'+escape(city.timezone)+'"><span class="tg-sun '+(night?'tg-night':'')+'"></span><span dir="auto">'+escape(label)+'</span><time>'+time+'</time></button>'
  }).join('')
}
export function searchHTML(engine,t){
  if(!engines.includes(engine))engine='bing'
  return '<div class="tg-search"><button type="button" title="'+t.engine+'" aria-label="'+t.engine+'" class="tg-engine" popovertarget="tg-providers">'+
    engineIcon(engine,t)+'</button><input type="search" class="tg-query" maxlength="500" autocomplete="off" aria-label="'+t.query+'" placeholder="'+t.query+'">'+
    '<button type="button" class="tg-go">'+t.search+'</button></div>'+
    '<div popover id="tg-providers" class="tg-providers" role="group" aria-label="'+t.engine+'">'+
    engines.map(name=>'<button type="button" data-engine="'+name+'" aria-pressed="'+(name===engine)+'">'+logo(name)+engineName(name,t)+'</button>').join('')+'</div>'
}
// The index is local to this view. Account and message IDs stay out of the DOM.
export function mailRows(mail){
  if(!mail?.secure||!Array.isArray(mail.accounts)||!Array.isArray(mail.items))return []
  const accounts=new Set(mail.accounts.map(a=>a.id))
  return mail.items.filter(row=>row&&typeof row.accountId==='string'&&accounts.has(row.accountId)&&
    typeof row.id==='string'&&row.id).sort((a,b)=>b.date-a.date).slice(0,2)
}
function mailHTML(mail,locale,now){
  const t=mailCopy(locale),rows=mailRows(mail)
  const empty=!mail?t.inbox:!mail.secure?t.mail_storage:!mail.accounts?.length?t.add:t.empty
  if(!rows.length)return '<button type="button" class="tg-mail-empty" data-tool-open="mail">'+
    glyph(mail?.secure&&!mail.accounts?.length?'add':'mail')+escape(empty)+'</button>'
  const today=new Date(now).toDateString()
  return '<div class="tg-inbox">'+rows.map((row,index)=>{
    const date=new Date(row.date)
    const time=!(row.date>0&&Number.isFinite(date.getTime()))?'':date.toDateString()===today?
      date.toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit',hourCycle:'h23'}):
      date.toLocaleDateString(locale,{month:'short',day:'numeric'})
    const unread=row.unread===true
    return '<button type="button" class="tg-letter" data-mail-index="'+index+'" data-unread="'+unread+'">'+
      (unread?'<span class="tg-sr">'+t.unread+'</span>':'')+
      '<span class="tg-sender" dir="auto">'+escape(row.from||t.noSender)+'</span><time>'+escape(time)+'</time>'+
      '<strong dir="auto">'+escape(row.subject||t.noSubject)+'</strong>'+
      '<span class="tg-snippet" dir="auto">'+escape(row.snippet)+'</span></button>'
  }).join('')+(rows.length===1?'<button type="button" class="tg-mail-more" data-tool-open="mail">'+t.inbox+glyph('open')+'</button>':'')+'</div>'
}
export function tileHTML(id,locale,data={},engine='bing',now=Date.now()){
  const {app,w}=tile(id),t=labels(locale)
  if(w===1){
    const unread=app==='mail'&&mailRows(data.mail).some(row=>row.unread)
    return '<button class="tg-shortcut" type="button" data-tool-open="'+app+'" title="'+t[app]+'">'+badge(app)+
      (unread?'<span class="tg-mail-dot"><span class="tg-sr">'+mailCopy(locale).unread+'</span></span>':'')+
      '<span>'+t[app]+'</span></button>'
  }
  const heading='<button type="button" class="tg-heading" data-tool-open="'+app+'" title="'+t.open+' · '+t[app]+'">'+glyph(app)+'<span>'+t[app]+'</span>'+glyph('open')+'</button>'
  switch(app){
    case 'mail':
      return heading+mailHTML(data.mail,locale,now)
    case 'software':
      return heading+'<div class="tg-shortcuts" data-count="'+(w*2)+'">'+shortcutsHTML(data.shortcuts,t,w*2)+'</div>'
    case 'urlFavorites':
      return heading+(w===4?searchHTML(engine,t):'')+'<div class="tg-links">'+linksHTML(data.links,t,data.icons)+'</div>'
    case 'worldClock':
      return heading+'<div class="tg-times">'+clocksHTML(data.cities,t,now)+'</div>'
    case 'note':
      return heading+'<textarea class="tg-sheet" maxlength="4000" spellcheck="false" placeholder="'+t.write+'" aria-label="'+t.note+'">'+escape(data.note)+'</textarea>'+
        '<span class="tg-save-status" role="status"></span>'
    case 'timer':
      return heading+'<time class="tg-digits">'+timerText(data.timer,now)+'</time><div class="tg-timer-controls">'+
        '<label><input aria-label="'+t.mins+'" min="1" max="1440" type="number" value="25">'+t.mins+'</label><button type="button" class="tg-reset" title="'+t.reset+'" aria-label="'+t.reset+'">'+glyph('reset')+'</button>'+
        '<button type="button" class="tg-start">'+(data.timer?.deadline?t.pause:t.start)+'</button></div>'
    case 'calculator':
      return '<div class="tg-display">'+heading+'<input type="text" inputmode="decimal" maxlength="160" class="tg-expression" autocomplete="off" placeholder="0" aria-label="'+t.calculator+'"></div>'+
        '<div class="tg-keys">'+['C','(',')','⌫','7','8','9','÷','4','5','6','×','1','2','3','−','0','.','=','+'].map(k=>
          '<button type="button" data-symbol="'+k+'" aria-label="'+(k==='C'?t.clear:k==='⌫'?t.back:k)+'">'+k+'</button>').join('')+'</div>'
  }
}
