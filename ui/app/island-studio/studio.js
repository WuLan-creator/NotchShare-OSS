'use strict'
;(() => {
  const host = window.studio
  const t = {...window.StudioLocale['zh-CN']}
  let layout=window.StudioModules.layout(), workspace={pages:[],language:t.language}
  let hoverEnabled=true
  const enabled=name=>layout.panes.includes(name)
  const canShowSites=()=>enabled('alerts')||enabled('site')
  const root = document.getElementById('island-root')
  const find = (el, selector) => el.querySelector(selector)
  const all = (el, selector) => [...el.querySelectorAll(selector)]
  const esc = value => String(value).replace(/[&<>"']/g, c =>
    ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[c])

  const paths = {
    mail:'M3 5h18v14H3zM3 6l9 7 9-7',
    add:'M12 5v14M5 12h14', arrow:'M19 5v8a2 2 0 0 1-2 2H5m5-5-5 5 5 5',
    tasks:'M20 11v7a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3h8M8 10l4 4 9-10',
    clip:'M9 5H6q-2 0-2 2v12q0 2 2 2h12q2 0 2-2V7q0-2-2-2h-3M9 3h6v4H9zM8 12h8m-8 4h5',
    alerts:'M4 17q-1 0 0-2 2-2 2-6a6 6 0 1 1 12 0q0 4 2 6 1 2 0 2ZM10 20q2 2 4 0',
    files:'M3 6q0-2 2-2h4l3 3h7q2 0 2 2v9q0 2-2 2H5q-2 0-2-2ZM3 10h18',
    ai:'M4 5h11q2 0 2 2v8q0 2-2 2H9l-5 4v-4q-2 0-2-2V7q0-2 2-2ZM6 10h6M6 13h3M19 2v6m-3-3h6',
    ssh:'M4 4h16q1 0 1 1v5H3V5q0-1 1-1ZM3 14h18v5q0 1-1 1H4q-1 0-1-1ZM7 7h1M7 17h1',
    gear:'M9 4l1-2h4l1 2 2 1 2-.4 2 3.5-1.6 2v3.8l1.6 2-2 3.5-2-.4-2 1-1 2h-4l-1-2-2-1-2 .4-2-3.5 1.6-2v-3.8L3 8.1l2-3.5 2 .4zM15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0Z',
    tools:'M4 7h16q1 0 1 1v11q0 1-1 1H4q-1 0-1-1V8q0-1 1-1ZM8 7V4h8v3M3 12h18m-9 0v2',
    date:'M4 6q0-1 2-1h12q2 0 2 1v13q0 2-2 2H6q-2 0-2-2ZM4 10h16M8 3v4m8-4v4M9 14h.1M13 14h.1',
    close:'M6 6l12 12M18 6 6 18', up:'m6 15 6-6 6 6', right:'m10 6 6 6-6 6', done:'M5 12l5 5 9-10',
    time:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 6v6l4 2',
    dawn:'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1 1m12 12 1 1M5 19l1-1M18 6l1-1',
    night:'M20 15A9 9 0 0 1 9 4 9 9 0 1 0 20 15Z',
    web:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18',
    upload:'M12 15V3m-5 5 5-5 5 5M4 16v3q0 2 2 2h12q2 0 2-2v-3',
    local:'M12 3 4 6v5q0 6 8 10 8-4 8-10V6ZM8 11l3 3 5-5',
    bar:'M5 9h14a3 3 0 0 1 0 6H5a3 3 0 0 1 0-6',
    pin:'M9 4h9l-2 2v5l3 3v1H6v-1l3-3V6L7 4h2M12.5 15v6',
    screen:'M3 5h18v12H3zM9 21h6m-3-4v4',
    mark:'M4 17V7q0-3 2-1l12 12q2 2 2-1V7M4 14l4-4m8 4 4-4'
  }
  function icon(name) {
    return '<svg class="ico" aria-hidden="true" viewBox="0 0 24 24"><path d="'+paths[name==='site'?'web':name]+'"/></svg>'
  }
  function btn(action, text, symbol='', css='', label=text) {
    if(['primary','secondary'].includes(css))css+=' capsule-btn'
    return '<button type="button" data-act="'+action+'" class="'+css+'" title="'+esc(label)+'" aria-label="'+esc(label)+'">'+
      (symbol ? icon(symbol) : '')+esc(text)+'</button>'
  }

  let storage
  try { storage = window.localStorage } catch { storage = null }
  const legacy = window.StudioTasks.create(storage)
  const shared = host?.live?.todos ? sharedTodos(host.live.todos) : null
  const tasks = shared || legacy
  const pref = 'notchshare.island-studio.'
  function read(key) { try { return storage?.getItem(pref+key) } catch { return null } }
  function remember(key,value) { try { storage?.setItem(pref+key,value) } catch { warn(t.temporary) } }
  const dark = window.matchMedia('(prefers-color-scheme: dark)')
  let preference = ['night','dawn'].includes(read('theme')) ? read('theme') : 'auto'
  const resolveTheme = () => preference==='auto' ?
    workspace.theme==='light'?'dawn':workspace.theme==='night'?'night':dark.matches?'night':'dawn' : preference
  let theme=resolveTheme()
  // The last intentional destination survives a temporary alert, tray open
  // and a fresh renderer. Wait for the actual module list before falling back.
  let lastPage=read('last-page')
  function choose(name) {
    if(!enabled(name))return
    mailIntroUntil=0
    pane=name
    if(lastPage!==name){
      lastPage=name
      remember('last-page',name)
    }
  }
  const restorePage=()=>enabled(lastPage)?lastPage:layout.panes[0]
  let pane = restorePage(), mode = 'tabQuick', preset = 'none', history = false, compact = false
  let site = '', siteWake = 0, offer = '', upload = '', target = '', demoDue = false
  let timer, hide, hover, isComposing = false, dragging = null, lastSize = '', over = false
  let blockHover = false, mailIntroUntil = 0
  let peek=null, reading=null, liftTimer, stowed=true, dock='top'
  const quiet=()=>workspace.quiet===true||workspace.muteUntil>Date.now()
  const notices=window.StudioNoticeMemory.create(read,remember)
  let pendingFocus=null, highlight=null, ringTimer
  const sensors=()=>workspace.locked?[]:workspace.sensors||[]
  const letters=()=>!enabled('alerts')||workspace.locked||workspace.mailNotices===false?[]:workspace.mail?.alerts||[]
  const mailKey=row=>'mail/'+row.accountId+'/'+row.id
  const sensorId=row=>JSON.stringify([row.metric,row.ref||row.index])
  const sensorTitle=row=>row.metric==='latency'?t.highLatency:
    [row.metric==='cpu'?'CPU':t[row.metric],t.resourceHigh].join(' ')
  const sensorText=row=>[row.metric==='latency'?row.name||t.deviceNumber.replace('{n}',row.index):
    [t.monitorName.replace('{n}',row.index),row.name].filter(Boolean).join(' · '),row.value+(row.metric==='latency'?' ms':'%')].filter(Boolean).join(' · ')
  const dueRows=()=>workspace.todoNotices===false||workspace.locked?[]:tasks.due()
  const eventKey = item => item.id+'@'+item.nextPrompt
  const midnight = ms => { const d=new Date(ms); return new Date(d.getFullYear(),d.getMonth(),d.getDate()).getTime() }
  const tomorrow = () => { const d=new Date(); d.setDate(d.getDate()+1); return d.setHours(9,0,0,0) }
  const pad = value => String(value).padStart(2,'0')
  function format(ms) {
    if (!ms) return t.noTime
    const d = new Date(ms)
    const prefix = midnight(ms) === midnight(Date.now()) ? '' : midnight(ms) === midnight(tomorrow()) ?
      t.next+' ' : (d.getMonth()+1)+'/'+d.getDate()+' '
    return prefix+pad(d.getHours())+':'+pad(d.getMinutes())
  }

  // In the desktop island, legacy storage is read only for the one-way import.
  // The desktop owns both deadlines and reminders, even when the island is hidden.
  function sharedTodos(api) {
    let rows=[], revision=-1, unsubscribe, loading=true, failed=false, busy=false
    function accept(snapshot) {
      if (!Array.isArray(snapshot?.rows) || !Number.isSafeInteger(snapshot.revision)) return false
      if (snapshot.revision<=revision) return true
      revision=snapshot.revision
      // The shared order needs creation dates and reminder state, omitted from island IPC.
      rows=snapshot.rows
      tick()
      return true
    }
    async function start() {
      if (busy) return
      busy=loading=true
      failed=false
      paint()
      try {
        if (!unsubscribe) {
          unsubscribe=api.subscribe(accept)
          window.addEventListener('pagehide',()=>unsubscribe?.(),{once:true})
        }
        const old=legacy.list()
        const response=await (old.length ? api.migrate(old) : api.read())
        failed=!!response?.error || !accept(response?.result)
      } catch { failed=true }
      finally {
        busy=loading=false
        paint()
      }
    }
    async function write(send) {
      if (busy || failed) return null
      busy=true
      toggleButtons()
      try {
        const response=await send()
        if (!response?.error && accept(response?.result)) return response.result
      } catch { /* Keep the draft intact so the user can retry. */ }
      finally { busy=false; toggleButtons() }
      warn(t.todoFailed)
      return null
    }
    function toggleButtons() {
      for (const button of all(root,'[data-act="save"],.entry button,[data-act="finish"],[data-act="later"]')) {
        button.disabled=busy || failed
      }
    }
    async function copy(id,button) {
      if (button.disabled) return
      button.disabled=true
      try {
        const response=await api.copy(id)
        if (response?.result===true && !response.error) {
          button.textContent=t.copied
          return
        }
      } catch { /* Report the failure without exposing the clipboard content. */ }
      finally { button.disabled=false }
      warn(t.copyFailed)
    }
    return {
      start,copy,toggleButtons,persistent:true,
      get loading(){ return loading },
      get failed(){ return failed },
      list:()=>rows, due:()=>rows.filter(x=>!x.done && x.alert).sort((a,b)=>b.dueAt-a.dueAt), nextAt:()=>0,
      async add(text,dueAt) {
        const before=new Set(rows.map(x=>x.id))
        const result=await write(()=>api.add(text.trim(),dueAt))
        if (!result) return null
        return result.rows.find(x=>!before.has(x.id) && x.text===text.trim()) || result
      },
      async update(id,operation) {
        if (await write(()=>api.update(id,operation))) {
          if (operation==='undo') history=false
          paint()
        }
      }
    }
  }

  // Seed only the browser comparison, once.
  if (!host && !read('seeded') && tasks.persistent && !tasks.list().length) {
    tasks.add(t.sample1, Math.ceil((Date.now()+3600000)/900000)*900000)
    tasks.add(t.sample2, tomorrow())
    tasks.add(t.sample3)
    remember('seeded','1')
  }
  function tabs(){
    return '<span class="dock-lens" aria-hidden="true"></span>'+layout.panes.map(p=>btn(p,t[p],p,'tab-btn',t[p+'Title']||t[p])).join('')
  }
  function panel(name) {
    const grip = host ? t.grip : t.collapse
    return '<section class="island '+name+(name==='dawn'?' light':'')+'" aria-label="'+t[name]+'">'+
      '<button class="strip pill-view" aria-label="'+(host?t.show:t.expand)+'" hidden><b></b>'+
      '<canvas id="pillCatCanvas" aria-hidden="true"></canvas><span class="pill-info"></span>'+
      '<span class="signal" aria-hidden="true"><em></em><em></em><em></em></span><i hidden></i></button>'+
      '<button class="peek-body" hidden><span class="peek-title"></span><strong role="status"></strong><span class="pull-bar"></span></button>'+
      '<canvas id="catSpriteCanvas" aria-hidden="true"></canvas><button type="button" class="cat-hit" id="catHit" aria-label="🐈"></button>'+
      '<span class="cat-bubble" id="catBubble"></span>'+
      '<div class="shell shell-body"><button class="grip grabber-wrap" aria-label="'+grip+'"><span class="grabber"></span><span class="grab-tip">'+grip+'</span></button>'+
      '<div class="opts win-ctrls">'+(host ? btn('theme','','dawn','wbtn',t.change) : '')+
      (host?btn('pin','','pin','wbtn',t.pinTop):'')+btn('small','','up','wbtn',t.collapse)+(host?.live ? btn('live-desktop','','screen','wbtn is-on',t.desk) : host ? btn('quit','','close','wbtn',t.quit) : '')+'</div>'+
      (host?.live?btn('tool-page',t.toolPage,'gear','tool-customize capsule-btn'):'')+
      (host?'<div class="palette platter" hidden>'+btn('auto',t.themeAuto,'screen')+btn('night',t.night,'night')+btn('dawn',t.dawn,'dawn')+'</div>':'')+
      '<header class="hero hdr"><h1></h1><p></p>'+
      '<button type="button" class="letter-cue" data-act="mail-open" aria-live="polite" hidden>'+icon('mail')+
      '<strong></strong><span dir="auto"></span></button></header>'+
      '<div class="pane pages"><section class="todo page active"><div class="top-shelf"><div class="quick composer">'+icon('add')+
      '<input class="text" maxlength="2000" autocomplete="off" aria-label="'+t.quick+'" placeholder="'+t.quick+'">'+
      btn('save','','arrow','enter-btn',t.save+' · '+t.send)+'</div>'+
      '<div class="times seg"></div><label class="datebar" hidden>'+t.choose+'<input aria-label="'+t.choose+'" type="datetime-local"></label>'+
      '<div class="notice msg alert-banner" aria-live="polite" hidden></div><div class="meta sec-bar"></div></div>'+
      '<div class="items list-scroll" aria-label="'+t.list+'"></div><div class="bottom-shelf"></div></section>'+
      '<div class="events page" hidden></div><div class="clip-pocket page" hidden></div><div class="utility page" hidden></div>'+
      '<div class="warning msg" role="alert" hidden></div></div>'+
      '<nav class="nav tab-dock">'+tabs()+'</nav></div></section>'
  }
  document.body.className = host ? 'live' : 'review'
  const modes = {tabQuick:'tasks',taskDue:'time',web:'web',fileDemo:'files',bar:'bar'}
  root.innerHTML = host ? panel(theme) :
    '<header class="mast"><div class="brand"><span class="mark">'+icon('mark')+'</span>'+t.brand+'<b>'+t.lab+'</b></div>'+
    '<span class="privacy">'+icon('local')+t.local+'</span></header><div class="grid">'+
    ['night','dawn'].map((n,i)=>'<article class="slot"><div class="pal"><h2><i>'+(i?'B':'A')+'</i>'+t[n]+
      '</h2><small>'+t[n+'Note']+'</small></div>'+panel(n)+'<p hidden>'+t.compactHint+'</p></article>').join('')+
    '</div><div class="modes" aria-label="'+t.select+'">'+Object.keys(modes).map(n=>btn(n,t[n],modes[n])).join('')+
    '</div><footer class="foot"><span>'+t.hint+'</span><span>'+t.hint2+'</span></footer>'
  const views = all(root,'.island')
  const cats = views.map(view=>window.StudioCat.mount(view))
  const palette=find(root,'.palette')
  const linked=host?.live ? window.createLinkedUI({bridge:host.live,t,btn,esc,card,icon,change:refreshLive}) : null
  // Share the same enabled, ordered page list with Settings. Avoid recreating active
  // editors on every telemetry update, particularly during IME composition.
  function syncWorkspace() {
    const next=linked?.workspace
    if(!next)return
    const languageChanged=next.language!==t.language&&Object.hasOwn(window.StudioLocale,next.language)
    const updated=window.StudioModules.layout(next.pages)
    const pagesChanged=layout.panes.join()!==updated.panes.join()
    const first=!workspace.pages.length
    const timingChanged=next.todoPreset!==workspace.todoPreset || JSON.stringify(next.todoOptions)!==JSON.stringify(workspace.todoOptions)
    workspace=next
    if(languageChanged)Object.assign(t,window.StudioLocale[next.language])
    if(host && theme!==resolveTheme()){
      theme=resolveTheme()
      views[0].classList.toggle('dawn',theme==='dawn')
      views[0].classList.toggle('light',theme==='dawn')
      views[0].classList.toggle('night',theme==='night')
    }
    // Changing preferences must never retime a task while the user is editing it.
    if(timingChanged||languageChanged||first){
      const editing=inputs.some(input=>input.value)||dates.some(input=>input.value)
      if(!editing) preset=next.todoPreset||'none'
      renderTimes(editing)
    }
    if(!first&&!languageChanged&&!pagesChanged)return
    layout=updated
    if(first||!enabled(lastPage)){
      lastPage=restorePage()
    }
    if(first || !enabled(pane)){pane=lastPage;history=false}
    if(!languageChanged&&!pagesChanged)return
    if(languageChanged){
      showPin()
      document.documentElement.lang=t.language
      document.title=t.appTitle
    }
    for(const view of views) {
      view.style.setProperty('--island-width',layout.width+'px')
      find(view,'.nav').innerHTML=tabs()
      if(!languageChanged)continue
      clippings.get(view).language(t.clipWords)
      view.setAttribute('aria-label',t[theme])
      const describe=(selector,label)=>{
        const el=find(view,selector)
        if(!el)return
        el.setAttribute('aria-label',label)
        el.title=label
      }
      describe('.strip',hoverEnabled?t.show:t.showClick)
      describe('.grip',t.grip)
      describe('[data-act=small]',t.collapse)
      const gear=find(view,'[data-act=tool-page]')
      if(gear){
        describe('[data-act=tool-page]',t.toolPage)
        gear.lastChild.textContent=t.toolPage
      }
      describe('[data-act=live-desktop]',t.desk)
      describe('[data-act=save]',t.save+' · '+t.send)
      describe('.text',t.quick)
      find(view,'.text').placeholder=t.quick
      find(view,'.items').setAttribute('aria-label',t.list)
      find(view,'.datebar').firstChild.nodeValue=t.choose
      describe('.datebar input',t.choose)
      for(const el of all(view,'.palette button')) {
        const key=el.dataset.act
        const label=key==='auto'?t.themeAuto:t[key]
        if(el.lastChild?.nodeType===Node.TEXT_NODE)el.lastChild.nodeValue=label
        el.setAttribute('aria-label',label)
        el.title=label
      }
    }
  }
  function refreshLive(focus) {
    const wasPaused=workspace.muteUntil>Date.now()
    syncWorkspace()
    if(!wasPaused&&workspace.muteUntil>Date.now()&&!compact&&pane==='alerts'&&!linked?.editingSite){
      pendingFocus=reading=null
      shrink(true)
    }
    const readings=sensors()
    if(workspace.locked){
      pendingFocus=reading=null
      for(const view of views){
        const rows=find(view,'.linked-alert-rows')
        if(rows){rows.replaceChildren();delete rows._noticeHTML}
        find(view,'.peek-title').textContent=''
        find(view,'.peek-body strong').textContent=''
      }
      if(!compact||peek)shrink(true)
      else paint()
      return
    }
    if(peek&&!currentPeek(peek))shrink(true)
    if(quiet()){
      pendingFocus=null
      focus=null
    }
    if(focus==='alerts'&&linked?.newIncident){
      const item=linked.newIncident
      if(deliver({type:'site',target:enabled('alerts')?'alerts':'site',item,title:item.kind==='info'?t.webMessage:t.web,
        key:JSON.stringify([item.source,item.id,item.since]),text:[item.name,item.detail].filter(Boolean).join(' · ')}))return
    }
    const shown=peek||reading
    if(shown?.type==='sensor'){
      const active=readings.find(row=>sensorId(row)===shown.id)
      if(active){
        shown.title=sensorTitle(active)
        shown.text=sensorText(active)
        if(peek)for(const view of views){
          find(view,'.peek-title').textContent=shown.title
          find(view,'.peek-body strong').textContent=shown.text
        }
      }
    }
    // Background site refreshes and recoveries do not expand the whole island.
    if(focus==='alerts')focus=null
    if(focus==='interaction'&&linked.requestKey){
      if(!notices.take('request',linked.requestKey))focus=null
    }
    const interaction=focus==='interaction'
    const typing=document.activeElement?.matches('input,textarea,[contenteditable]')
    const target=interaction?(enabled('site')?'site':'alerts'):focus
    if (enabled(target) && (compact || (interaction && !typing && !linked?.editingSite && !utilityEditing())) && !dragging && !isComposing) {
      pane=target
      if(interaction)pendingFocus={type:'request',target,key:linked.requestKey}
      shrink(false,true)
      maybeHide(interaction?30000:8500)
    } else {
      paint()
      if (!over && (pane==='alerts'||pane==='site') && !hide) maybeHide(8500)
    }
  }
  function applyTheme(){
    if (!host) return
    theme=resolveTheme()
    const view=views[0]
    for(const name of ['night','dawn']) view.classList.toggle(name,theme===name)
    view.setAttribute('aria-label',t[theme])
    view.classList.toggle('light',theme==='dawn')
    paint()
  }
  dark.addEventListener('change',()=>{if(preference==='auto') applyTheme()})
  const inputs = all(root,'.text')
  const dates = all(root,'input[type=datetime-local]')
  const mark = (el,active) => { el.classList.toggle('on',active); el.setAttribute('aria-pressed',String(active)) }
  const clippings = new Map(views.map(view=>[view,window.mountClipView({
    el:find(view,'.clip-pocket'),api:host?.live?.history,icon,esc,resize,t
  })]))
  const utilities = new Map(views.map(view=>[view,window.StudioModules.mount({
    el:find(view,'.utility'),api:host?.live,icon,esc,resize,t,btn
  })]))
  const utilityEditing=()=>utilities.get(views[0])?.editing
  function resize() {
    if (!host) return
    const size = peek ? [408,124] : compact ? stowed ? [132,12] : [266,38] : [layout.width,582]
    if (String(size) !== lastSize) { lastSize = String(size); host.resize(...size) }
  }
  function warn(message='') {
    for (const el of all(root,'.warning')) {
      el.textContent = message || (linked?.down ? t.coreDown : !tasks.persistent ? t.temporary : '')
      el.hidden = !el.textContent
    }
    resize()
  }
  function minutes(id){return /^min[1-9]\d{0,4}$/.test(id)?Number(id.slice(3)):0}
  function renderTimes(editing=false){
    const ids=workspace.todoOptions?.filter(item=>item.enabled).map(item=>item.id)||['none','min1','min10','tomorrow','custom']
    if(!ids.includes(preset)){
      if(editing)ids.push(preset)
      else preset=ids[0]
    }
    for(const group of all(root,'.times')){
      group.innerHTML='<span class="seg-thumb" aria-hidden="true"></span>'+ids.map(id=>
        btn(id,t[id]||t.minutesAfter.replace('{n}',String(minutes(id))))).join('')
    }
    showPreset(preset)
  }
  function alignTime(){
    for(const group of all(root,'.times')){
      const current=find(group,'.on'),thumb=find(group,'.seg-thumb')
      if(!current||!current.offsetWidth)continue
      thumb.style.width=current.offsetWidth+'px'
      thumb.style.transform='translate('+current.offsetLeft+'px,'+(current.offsetTop-2.5)+'px)'
    }
  }
  function showPreset(id) {
    preset = id
    for (const el of all(root,'.times button')) mark(el,el.dataset.act === id)
    for (const el of all(root,'.datebar')) el.hidden = id !== 'custom'
    alignTime()
    resize()
  }
  async function save(view) {
    const input = find(view,'.text')
    if (isComposing) return
    if (!input.value.trim()) { warn(t.blank); input.focus(); return }
    const now = Date.now()
    const dueAt = minutes(preset)?now+minutes(preset)*60000:{none:0,tomorrow:tomorrow(),
      custom:new Date(dates[0].value).getTime()}[preset]
    if (preset !== 'none' && !(dueAt > now)) { warn(t.invalid); return }
    const draft=input.value, selected=preset, date=dates[0].value
    const task = shared ? await shared.add(draft,dueAt) : legacy.add(draft,dueAt)
    if (!task) { if (!shared) warn(t.failed); return }
    if (input.value!==draft || preset!==selected || dates[0].value!==date) return
    for (const el of [...inputs,...dates]) el.value = ''
    history = false
    preset=workspace.todoPreset||'none'
    renderTimes()
    for(const cat of cats)cat.action('celebrate')
    paint()
    for (const slot of views) all(slot,'.entry').find(el=>el.dataset.id===task.id)?.scrollIntoView({block:'nearest'})
    if (!compact && pane==='tasks' && (!shared || document.hasFocus())) input.focus({preventScroll:true})
  }
  function entry(item) {
    const {text,id,done,dueAt,nextPrompt} = item
    const overdue = shared ? item.alert : dueAt && nextPrompt <= Date.now()
    const label = nextPrompt>dueAt ? t.snoozed+' '+format(nextPrompt)+' · '+t.deadline+' '+format(dueAt) : format(dueAt)
    return '<div data-id="'+esc(id)+'" class="entry row'+(done?' done':'')+'">'+
      btn(done?'undo':'finish','',done?'done':'',done?'':'check',(done?t.undo:t.finish)+' '+text)+
      '<div class="r-body"><span class="r-title" title="'+esc(text)+'">'+esc(text)+'</span>'+
      (!done&&dueAt?'<time title="'+esc(label)+'" class="r-sub due-tag'+(overdue?' late':'')+'">'+
        (overdue?t.overdue+' ':'')+format(nextPrompt||dueAt)+'</time>':'')+'</div>'+
      (shared ? btn('copy-task',t.copyFull,'','task-copy') : '')+
      (done ? btn('remove','','close','',t.remove) : '')+'</div>'
  }
  function card(symbol,title,name,detail,actions,id='',demo=false) {
    return '<section class="card platter" data-id="'+esc(id)+'"><div class="card-title">'+icon(symbol)+esc(title)+
      (demo?'<small>'+t.demo+'</small>':'')+'</div><h3>'+esc(name)+'</h3><p>'+esc(detail)+'</p><div class="actions">'+actions+'</div></section>'
  }
  const primary = id => btn(id,t[id],'','primary')
  const secondary = id => btn(id,t[id],'','secondary')
  function mailCard(row){
    const title=esc(row.subject||t.mailUntitled),sender=esc(row.from||t.mailShort)
    const stamp=row.date?format(row.date):'—'
    return '<section class="card platter letter-alert" data-id="'+esc(mailKey(row))+'">'+
      '<button type="button" class="letter-open" data-act="mail-open">'+
      '<span class="letter-sign" aria-label="'+t.mailNew+'">'+icon('mail')+'</span>'+
      '<strong dir="auto" title="'+title+'">'+title+'</strong>'+
      '<bdi title="'+sender+'">'+sender+'</bdi><small dir="auto">'+esc(row.snippet||'—')+'</small>'+
      '<time>'+esc(stamp)+'</time></button>'+
      '<button type="button" class="letter-dismiss" data-act="mail-dismiss" title="'+t.mailDismiss+
      '" aria-label="'+t.mailDismiss+'">'+icon('close')+'</button></section>'
  }
  function sensorCard(row){
    const latency=row.metric==='latency'
    if(!latency||!row.ref)return card(latency?'screen':'ssh',sensorTitle(row),sensorText(row),'','',sensorId(row))
    // Keep the card identity for focus and the device reference for actions.
    // Neither the rendered name nor the current list position is an identifier.
    return '<section class="card platter latency-notice" data-id="'+esc(sensorId(row))+'">'+
      '<div class="latency-reading"><div class="card-title">'+icon('screen')+esc(t.highLatency)+'</div>'+
      '<h3 dir="auto">'+esc(sensorText(row))+'</h3></div>'+
      '<div class="actions" data-id="'+esc(row.ref)+'">'+
      btn('live-latency-ack',t.latencyAck,'','primary',t.latencyAckHint)+
      btn('live-latency-mute',t.latencyMute,'','secondary',t.latencyMuteHint)+'</div></section>'
  }
  function alertView(due,events) {
    const dueCard = item => card('time',t.taskDue,item.text,t.deadline+' '+format(item.dueAt),
      primary('finish')+secondary('later')+(shared ? btn('copy-task',t.copyFull,'','secondary') : ''),item.id)
    if(linked){
      const resources=sensors().map(sensorCard).join('')
      return linked.siteCards(events,due.map(dueCard).join('')+letters().map(mailCard).join('')+resources)
    }
    const simulated = demoDue ? card('time',t.taskDue,t.dueDemo,t.demoDeadline,
      primary('finish')+btn('later',t.previewLater,'','secondary'),'example',true) : ''
    const web = site ? card('web',site==='down'?t.web:t.website,t.website,
      site==='down'?t.webDown:site==='muted'?t.muted+' · '+format(siteWake):t.webUp,
      site==='down'?primary('details')+secondary('mute'):secondary('ok'),'',true) : ''
    const content = simulated+web+due.map(dueCard).join('')
    return '<div class="cards">'+(content || '<div class="empty">'+icon('alerts')+t.noAlerts+'</div>')+
      (!site ? btn('web',t.replay,'web','simulate') : '')+'</div>'
  }
  function fileView() {
    if(linked) return linked.files()
    const file = offer ? card('files',offer==='offered'?t.fileDemo:t[offer],t.fileName,t.source,
      offer==='offered'?primary('accept')+secondary('decline'):secondary('ok'),'',true) : ''
    const sent = upload ? card('upload',target?t.selected:t.via,upload,target || t.demoOnly,
      target ? secondary('cancel') : btn('uos','UOS','','primary')+btn('mac','Mac','','secondary')+secondary('cancel'),'',true) :
      '<div class="empty dropbox">'+icon('upload')+t.drop+'</div>'
    return '<div class="cards">'+sent+file+(!offer ? btn('fileDemo',t.again,'files','simulate'):'')+'</div><p class="expl">'+t.demoOnly+'</p>'
  }
  function paint() {
    if (compact || !['alerts','site'].includes(pane)) linked?.hideSite()
    const due = dueRows(), rows = tasks.list(), active = rows.filter(x => !x.done)
    const done = rows.length-active.length
    const siteCount=canShowSites()&&workspace.siteNotices!==false?(linked?linked.count():Number(demoDue)+Number(site==='down')):0
    const resources=enabled('alerts')?sensors():[]
    const mail=letters()
    const pending=((enabled('tasks')||enabled('alerts'))?due.length:0)+siteCount+resources.length+mail.length
    const needsSummary=[due.length||demoDue,siteCount,resources.length,mail.length].filter(Boolean).length>1||resources.length>1
    const incoming=enabled('files')?(linked?linked.offers():Number(offer==='offered')):0
    // A pending to-do is not a reminder until it is due. Keep the strip
    // small through updates, hover delay, re-docking and resume from sleep.
    const slim=!!workspace.locked||quiet()||(!pending&&(!incoming||workspace.fileNotices===false))
    if(slim!==stowed){
      stowed=slim
      if(compact&&!peek)frame()
    }
    // Task IPC and telemetry arrive independently. Only process an edge when
    // preferences are known, so locked snapshots cannot re-arm old notices.
    if(!workspace.locked&&(!linked||linked.ready)){
      if(pendingFocus&&!currentPeek(pendingFocus))pendingFocus=null
      let fresh
      if(enabled('alerts')){
        // Consume the whole batch at once and highlight only the newest mail.
        for(const row of mail){
          const id=mailKey(row)
          if(notices.take('mail',id)&&!fresh)
            fresh={type:'mail',target:'alerts',id,title:t.mailNew+' · '+row.from,text:row.subject||t.mailUntitled}
        }
        const high=new Set(resources.map(sensorId))
        notices.reconcileSensors(high)
        for(const row of resources){
          const id=sensorId(row)
          if(notices.take('sensor',id)&&!fresh)
            fresh={type:'sensor',target:'alerts',id,title:sensorTitle(row),text:sensorText(row)}
        }
      }
      if(linked?.allowTodo!==false&&workspace.todoNotices!==false){
        for(const row of rows)if(!row.done&&!row.alert&&row.nextPrompt>row.dueAt)notices.forget('todo',eventKey({...row,nextPrompt:row.dueAt}))
        const first=notices.dueBatch(due,eventKey)
        if(first&&fresh?.type!=='mail')fresh={type:'todo',id:first.id,key:eventKey(first),
          target:enabled('alerts')?'alerts':'tasks',title:t.dueShort,text:first.text}
      }
      if(fresh&&offerFocus(fresh))return
    }
    const stamp = new Intl.DateTimeFormat(t.language,{month:'long',day:'numeric'}).format(new Date())+
      '  ·  '+new Intl.DateTimeFormat(t.language,{weekday:'short'}).format(new Date())
    if (history && !done) history=false
    const visible = history ? rows.filter(x=>x.done) : active
    for (const view of views) {
      const header = find(view,'h1')
      header.textContent = {tasks:t.today,alerts:t.inbox,clip:t.clipTitle,files:t.box}[pane]||t[pane+'Title']
      find(view,'.hero p').textContent = pane==='tasks'?stamp+(host&&!host.release?'  ·  '+t.start:''):
        pane==='clip'?t.clipHint:pane==='alerts'?pending+' '+(pending===1?t.oneAlert:t.pending):
        pane==='files'&&linked?linked.subtitle+(host.release?'':' · '+t.linked):pane==='files'?t.fileHint:
        pane==='tools'?find(view,'.utility').dataset.toolTitle||t.toolsHint:t[pane+'Hint']
      view.dataset.quiet=String(quiet())
      // A pinned/expanded island cannot show the compact peek. Keep a visible,
      // actionable cue until this arrival is viewed, without changing pages.
      const cue=find(view,'.letter-cue')
      const arrival=!compact&&pane!=='alerts'&&pendingFocus?.type==='mail'&&currentPeek(pendingFocus)
        ?mail.find(row=>mailKey(row)===pendingFocus.id):null
      cue.hidden=!arrival
      if(arrival){
        const id=mailKey(arrival)
        if(cue.dataset.id!==id){
          cue.dataset.id=id
          find(cue,'strong').textContent=t.mailNew
          find(cue,'span').textContent=arrival.subject||t.mailUntitled
          cue.title=arrival.from+' · '+(arrival.subject||t.mailUntitled)
        }
      }else if(cue.dataset.id){
        delete cue.dataset.id
        find(cue,'strong').textContent=find(cue,'span').textContent=cue.title=''
      }
      find(view,'.strip>i').hidden=true
      find(view,'.pill-info').innerHTML=esc(incoming&&workspace.fileNotices!==false?t.files+' '+incoming:t.alerts+' '+pending)+' <span>· '+esc(t.tasks)+' '+active.length+'</span>'
      find(view,'.composer').classList.toggle('ready',!!find(view,'.text').value.trim())
      find(view,'.todo').hidden = pane!=='tasks'
      const hasEvents=!compact && ['alerts','files','site'].includes(pane)
      find(view,'.events').hidden=!hasEvents
      utilities.get(view).update(pane,workspace,compact)
      if (pane==='clip'&&!compact&&!workspace.locked) clippings.get(view).show()
      else clippings.get(view).hide()
      if (pane==='tasks') {
        const message = find(view,'.notice')
        message.hidden = !pending && !incoming
        message.innerHTML = incoming ? icon('files')+t.fileDemo+' · '+incoming+btn('files',t.files,'right') :
          pending ? icon('alerts')+esc(needsSummary?t.inbox:due.length||demoDue?t.taskDue:siteCount?linked?.siteHeadline || t.web:mail.length?t.mailNew:sensorTitle(resources[0]))+' · '+
            pending+' '+(pending===1?t.oneAlert:t.pending)+(enabled('alerts')?btn('alerts',t.tryAlert,'right'):
              siteCount?btn('site',t.site,'right'):'') : ''
        find(view,'.meta').innerHTML = '<span>'+(history?t.finished:t.active)+' · '+visible.length+'</span>'+
          (history ? btn('history',t.active,'right','',t.showTasks) : done ? btn('history',t.finished+' '+done,'right','',t.showDone) : '')
        find(view,'.items').innerHTML = (shared?.failed ?
          '<div class="msg" role="alert">'+t.todoUnavailable+btn('retry-todos',t.retry)+'</div>' : '')+
          (visible.length?'<div class="platter">'+visible.map(entry).join('')+'</div>': (shared?.failed ? '' :
            '<div class="empty">'+icon('tasks')+(shared?.loading?t.todoLoading:done?t.doneHint:t.ready)+'</div>'))
      } else if (hasEvents) {
        const events=find(view,'.events')
        const scroll=find(events,'.cards')?.scrollTop
        const html=pane==='alerts'?alertView(due,events):pane==='site'?linked.siteCards(events,'','site'):fileView()
        if (html!==undefined && (events.innerHTML!==html || events.dataset.pane!==pane)) {
          events.innerHTML=html
          if (scroll && events.dataset.pane===pane) find(events,'.cards').scrollTop=scroll
          events.dataset.pane=pane
        }
      }
      for(const section of all(view,'.page'))section.classList.toggle('active',!section.hidden)
      view.dataset.page=pane
      view.style.setProperty('--tab-count',layout.panes.length)
      const lens=find(view,'.dock-lens')
      if(!lens.dataset.bouncing)lens.style.transform='translateX('+Math.max(0,layout.panes.indexOf(pane))*100+'%)'
      if(pane==='tasks'&&!compact)alignTime()
      const switching = find(view,'[data-act=theme]')
      if (switching) {
        switching.innerHTML=icon(theme)
        switching.title=t.change+' · '+(preference==='auto'?t.themeAuto:t[theme])
        for (const el of all(palette,'button')) mark(el,el.dataset.act===preference)
        switching.setAttribute('aria-label',switching.title)
      }
      for (const el of all(view,'.nav button')) {
        mark(el,el.dataset.act===pane)
        el.classList.toggle('active',el.dataset.act===pane)
        const n = el.dataset.act==='alerts'?pending:el.dataset.act==='files'?incoming:
          el.dataset.act==='site'&&!enabled('alerts')?siteCount:0
        el.querySelector('b')?.remove()
        if (n) el.insertAdjacentHTML('beforeend','<b class="tab-badge">'+(n>99?'99+':n)+'</b>')
      }
    }
    for (const el of all(root,'.modes button')) mark(el,el.dataset.act===mode)
    syncHighlight()
    shared?.toggleButtons()
    warn()
    schedule()
  }
  function currentPeek(item){
    if(workspace.locked||quiet()||!enabled(item.target))return false
    if(item.type==='todo')return dueRows().some(task=>eventKey(task)===item.key)
    if(item.type==='mail')return letters().some(row=>mailKey(row)===item.id)
    if(item.type==='request')return workspace.siteNotices!==false && linked?.activeRequest(item.key)
    if(item.type==='site')return workspace.siteNotices!==false && linked?.activeIncident(item.item)
    return sensors().some(row=>sensorId(row)===item.id)
  }
  function frame(){
    for(const view of views){
      view.classList.toggle('small',compact&&!peek)
      view.classList.toggle('collapsed',compact&&!peek)
      view.classList.toggle('stowed',stowed&&compact&&!peek)
      view.classList.toggle('peek',!!peek)
      view.classList.toggle('lifting',!!liftTimer)
      find(view,'.shell').hidden=compact
      find(view,'.strip').hidden=!compact||!!peek
      const bubble=find(view,'.peek-body')
      bubble.hidden=!peek
      find(bubble,'.peek-title').textContent=peek?.title||''
      find(bubble,'strong').textContent=peek?.text||''
      if(!host)find(view.parentNode,':scope > p').hidden=!compact
    }
    resize()
  }
  function deliver(item){
    return notices.take(item.type,item.key)&&offerFocus(item)
  }
  function offerFocus(item){
    if(!host||!currentPeek(item))return false
    // Never take the cursor from a draft. An open list gets an inline cue;
    // another page keeps working until the next ordinary expansion.
    pendingFocus=item
    return preview(item)
  }
  function clearHighlight(){
    clearTimeout(ringTimer)
    if(highlight?.node){
      const node=highlight.node
      node.classList.remove('fresh-notice','reminder-focus')
      node.style.removeProperty('--notice-elapsed')
      if(highlight.tabAdded)node.removeAttribute('tabindex')
    }
    highlight=null
  }
  function noticeNode(item){
    const active=find(root,'.page.active')
    if(!active)return
    if(item.type==='request')return find(active,'.site-task')
    if(item.item?.source)return all(active,'[data-incident]').find(el=>
      el.dataset.incident===item.item.id&&el.dataset.origin===item.item.source)
    return all(active,'.entry[data-id],.card[data-id]').find(el=>el.dataset.id===String(item.item?.id??item.id))
  }
  function syncHighlight(){
    if(compact||workspace.locked||quiet()){
      clearHighlight()
      return
    }
    if(highlight&&(highlight.item.target!==pane||!currentPeek(highlight.item)))clearHighlight()
    const fresh=pendingFocus?.target===pane&&currentPeek(pendingFocus)&&!linked?.editingSite
    if(fresh&&noticeNode(pendingFocus)){
      clearHighlight()
      highlight={item:pendingFocus,start:performance.now()}
      pendingFocus=null
      ringTimer=setTimeout(clearHighlight,2700)
    }
    if(!highlight)return
    const {item,start}=highlight
    const node=noticeNode(item)
    if(!node||highlight.node===node)return
    const elapsed=performance.now()-start
    if(elapsed>=2700){clearHighlight();return}
    // A changing latency can replace a row mid-animation. Continue at the
    // same phase, without re-scrolling or restarting the effect.
    const first=!highlight.node
    highlight.node=node
    node.style.setProperty('--notice-elapsed',-Math.round(elapsed)+'ms')
    node.classList.add('fresh-notice','reminder-focus')
    if(!first)return
    if(reading===item&&!node.hasAttribute('tabindex')){
      highlight.tabAdded=true
      node.tabIndex=-1
      node.focus({preventScroll:true})
    }
    node.scrollIntoView({block:'center',inline:'nearest'})
  }
  function preview(item){
    if(!host||!compact||dragging||!currentPeek(item))return false
    clearTimeout(hide);clearTimeout(hover);clearTimeout(liftTimer)
    liftTimer=null
    peek=item;reading=null
    frame();paint()
    return true
  }
  function readPeek(){
    const event=peek
    if(!event || liftTimer || !currentPeek(event))return
    pendingFocus=reading=event
    shrink(false)
  }
  function retract(){
    if(!reading||!currentPeek(reading)||views[0].dataset.reduce==='true'){
      reading=null;shrink(true);return
    }
    peek=reading;reading=null;compact=true
    document.activeElement?.blur()
    liftTimer=setTimeout(()=>{liftTimer=null;shrink(true)},420)
    frame();paint()
  }
  function shrink(yes,explicit=false) {
    if(!yes&&!explicit&&peek&&currentPeek(peek))reading=peek
    clearTimeout(liftTimer);liftTimer=null
    peek=null
    document.getElementById('pause-menu')?.hidePopover()
    if(yes){
      mailIntroUntil=0
      reading=null
      clearHighlight()
    }else if(!explicit&&compact){
      pane=pendingFocus&&currentPeek(pendingFocus)?pendingFocus.target:restorePage()
    }
    const reopening = compact && !yes
    clearTimeout(hide)
    hide=null
    clearTimeout(hover)
    blockHover = yes && !!root.querySelector('.grip:hover')
    compact = yes
    if(palette) palette.hidden=true
    if(yes) for(const cat of cats) cat.reset()
    if (yes) {
      document.activeElement?.blur()
      history = false
      pane = restorePage()
      mode = 'bar'
    } else if (mode==='bar') mode='tabQuick'
    frame()
    paint()
    if (reopening && pane==='tasks') resetTaskScroll()
  }
  function resetTaskScroll() {
    for (const view of views) find(view,'.items').scrollTop=0
  }
  function maybeHide(ms=750) {
    clearTimeout(hide)
    hide=null
    // A tray or startup request can lose focus while the window is still expanding.
    // Give the user time to reach Mail, then resume ordinary pointer-leave timing.
    if(mailIntroUntil)ms=Math.max(ms,mailIntroUntil-performance.now())
    if (host && !compact) hide=setTimeout(()=>{
      hide=null
      const el = document.activeElement
      const editing = el?.tagName==='INPUT' && (el.value || el.type==='datetime-local')
      if (!over && !dragging && !isComposing && !editing && !utilityEditing() && !linked?.editingSite && !linked?.busy) retract()
    },ms)
  }

  // Keep a single deadline timer, including when the trial is compact.
  function schedule() {
    clearTimeout(timer)
    const next = Math.min(tasks.nextAt() || Infinity,siteWake || Infinity,workspace.muteUntil>Date.now()?workspace.muteUntil:Infinity)
    if (Number.isFinite(next)) timer = setTimeout(tick,Math.min(2147483647,Math.max(10,next-Date.now()+5)))
  }
  function tick() {
    const newSite = siteWake && Date.now()>=siteWake
    if (newSite) { siteWake=0; site='down' }
    if(peek&&!currentPeek(peek))shrink(true)
    if(compact&&newSite&&!quiet()){pane='alerts';shrink(false,true);maybeHide(8000)}
    else paint()
  }
  function scenario(name) {
    mode = name
    if (name==='web') { site='down'; siteWake=0; demoDue=false; pane='alerts' }
    if (name==='taskDue') { demoDue=true; site=''; siteWake=0; pane='alerts' }
    if (name==='fileDemo') { offer='offered'; target=upload=''; pane='files' }
    if (name==='tabQuick') { site=offer=''; siteWake=0; demoDue=history=false; pane='tasks' }
    shrink(name==='bar')
  }
  root.addEventListener('click',event=>{
    const b=event.target.closest('[data-act]')
    if(palette && b?.dataset.act!=='theme') palette.hidden=true
    if (!b) return
    const a=b.dataset.act, view=b.closest('.island')
    const id=b.closest('[data-id]')?.dataset.id
    if(a==='mail-open'||a==='mail-dismiss'){
      const row=letters().find(r=>mailKey(r)===id)
      if(!row||b.disabled)return
      b.disabled=true
      host.live.mail(a==='mail-open'?'open':'dismiss',{accountId:row.accountId,id:row.id})
        .then(reply=>{if(!reply?.ok)warn(t.failedAction)},()=>warn(t.failedAction))
        .finally(()=>{b.disabled=false})
      return
    }
    if (shared) {
      if (a==='retry-todos') { void shared.start(); return }
      if (a==='copy-task') { void shared.copy(id,b); return }
      if (['finish','later','undo','remove'].includes(a)) { void shared.update(id,a); return }
    }
    if(linked && a.startsWith('live-')){void linked.perform(a,id);return}
    if (Object.hasOwn(modes,a)) { scenario(a); return }
    if (b.closest('.times') && (minutes(a)||['none','tomorrow','custom'].includes(a))) {
      showPreset(a)
      warn()
      find(view, a==='custom'?'.datebar input':'.text').focus({preventScroll:true})
      return
    }
    switch(a) {
      case 'theme':
        palette.hidden=!palette.hidden
        return
      case 'auto': case 'night': case 'dawn':
        preference=a
        remember('theme',a)
        applyTheme()
        return
      case 'quit': host.quit(); return
      case 'pin': host?.togglePin?.(); return
      case 'tool-page': void host.live.desktop('tools');return
      case 'small': shrink(true); return
      case 'save': save(view); return
      case 'tasks': case 'alerts': case 'clip': case 'files': case 'site': case 'ai': case 'ssh': case 'tools':
        if(!enabled(a))return
      document.getElementById('pause-menu')?.hidePopover()
        reading=null
        if (a==='tasks') history=false
        choose(a)
        mode=pane==='clip'?'clip':pane==='tasks'?'tabQuick':pane==='files'?'fileDemo':site?'web':'taskDue'
        break
      case 'history': history=!history; break
      case 'finish': case 'later':
        if (id==='example') demoDue=false
        else if (a==='finish') tasks.complete(id)
        else tasks.snooze(id)
        break
      case 'undo': tasks.complete(id,false); history=false; break
      case 'remove': tasks.remove(id); break
      case 'details': site='recovered'; break
      case 'mute': site='muted'; siteWake=Date.now()+3600000; break
      case 'ok': if (pane==='alerts') site=''; else offer=''; break
      case 'accept': case 'decline': offer=a==='accept'?'accepted':'declined'; break
      case 'uos': case 'mac': target=a==='uos'?'UOS':'Mac'; break
      case 'cancel': target=upload=''; break
    }
    paint()
    if (a==='history'||a==='tasks') resetTaskScroll()
  })

  for (const group of [inputs,dates]) for (const el of group) {
    el.addEventListener('input',()=>{ el.closest('.composer')?.classList.toggle('ready',!!el.value.trim()); for (const other of group) if (el!==other) other.value=el.value; warn() })
    el.addEventListener('compositionstart',()=>{ isComposing=true })
    el.addEventListener('compositionend',()=>{ isComposing=false })
    el.addEventListener('blur',()=>{ if (!over) maybeHide() })
    el.addEventListener('keydown',e=>{
      if (e.key==='Enter' && !e.isComposing && !isComposing && e.keyCode!==229) {
        e.preventDefault()
        save(el.closest('.island'))
      }
    })
  }
  document.addEventListener('keydown',e=>{
    if(e.defaultPrevented || root.querySelector(':popover-open'))return
    if (e.key==='Escape' && !e.isComposing && !isComposing) shrink(true)
  })
  for (const view of views) {
    let dockWheelAcc = 0;
    let dockLastStepT = 0;
    let dockLastEventT = 0;
    let dockBounceT = null;

    function nudgeDockEdge(idx, dir) {
      const lens = find(view,'.dock-lens');
      clearTimeout(dockBounceT);
      lens.dataset.bouncing="true";
      lens.style.transform = `translateX(calc(${idx * 100}% + ${dir * 4.5}px))`;
      dockBounceT = setTimeout(() => {
        delete lens.dataset.bouncing;
        lens.style.transform = `translateX(${layout.panes.indexOf(pane) * 100}%)`;
      }, 130);
    }

    find(view,'.tab-dock').addEventListener('wheel', e => {
      e.preventDefault();
      e.stopPropagation();

      const raw = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (raw === 0) return;

      const now = performance.now();
      if (now - dockLastEventT > 240 || (raw * dockWheelAcc < 0)) {
        dockWheelAcc = 0;
      }
      dockLastEventT = now;

      let step = 0;
      // Physical mouse-wheel notch (deltaMode !== 0 or |delta| >= 80): 1 notch = 1 exact tab step
      if (e.deltaMode !== 0 || Math.abs(raw) >= 80) {
        step = raw > 0 ? 1 : -1;
        dockWheelAcc = 0;
      } else {
        // Smooth precision touchpad swipe
        dockWheelAcc += raw;
        if (Math.abs(dockWheelAcc) >= 48 && now - dockLastStepT >= 115) {
          step = dockWheelAcc > 0 ? 1 : -1;
          dockWheelAcc = 0;
        }
      }

      if (step === 0) return;
      dockLastStepT = now;

      const curIdx = layout.panes.indexOf(pane);
      const nextIdx = curIdx + step;
      if (nextIdx < 0 || nextIdx >= layout.panes.length) {
        // Reached the first or last enabled page: clamp cleanly & give subtle Apple rubber-band feedback
        nudgeDockEdge(curIdx, step);
        return;
      }
      clearTimeout(dockBounceT);
      find(view,'.dock-lens').removeAttribute('data-bouncing');
      all(view,'.tab-btn')[nextIdx]?.click();
    }, { passive: false });
    view.addEventListener('wheel',e=>{
      if(compact)return
      if(e.target.closest('.tab-dock,.list-scroll,textarea,:popover-open'))return
      const list=find(view,'.page.active .list-scroll')
      if(!list)return
      e.preventDefault()
      list.scrollTop+=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?list.clientHeight:1)
    },{passive:false})
  }
  const moved = (e,start) => Math.hypot(e.screenX-start.x,e.screenY-start.y)>3
  for (const el of all(root,'.grip,.strip')) {
    const strip=el.classList.contains('strip')
    el.addEventListener('pointerdown',e=>{
      if (e.button!==0 || dragging) return
      clearTimeout(hover)
      clearTimeout(hide)
      el.setPointerCapture(e.pointerId)
      dragging={id:e.pointerId,x:e.screenX,y:e.screenY,moved:false}
      host?.moveStart()
    })
    el.addEventListener('pointermove',e=>{
      if (dragging && moved(e,dragging)) dragging.moved=true
    })
    function release(e) {
      if (dragging?.id!==e.pointerId) return
      const click=e.type==='pointerup' && !dragging.moved && !moved(e,dragging)
      dragging=null
      host?.moveEnd()
      if (click) shrink(!strip)
      else if (!over) maybeHide()
    }
    for (const name of ['pointerup','pointercancel','lostpointercapture']) el.addEventListener(name,release)
    el.addEventListener('click',e=>{if (e.detail===0) shrink(!strip)})
    if (strip) {
      el.addEventListener('pointerenter',()=>{
        clearTimeout(hover)
        if (hoverEnabled && !blockHover && !dragging && compact) hover=setTimeout(()=>{if (hoverEnabled && !dragging && compact) shrink(false)},210)
      })
      el.addEventListener('pointerleave',()=>{blockHover=false;clearTimeout(hover)})
    }
  }
  for (const el of views) {
    const bubble=find(el,'.peek-body')
    bubble.addEventListener('click',readPeek)
    bubble.addEventListener('pointerenter',()=>{if(peek&&!liftTimer)readPeek()})
    el.addEventListener('pointerenter',()=>{over=true;mailIntroUntil=0;clearTimeout(hide);hide=null})
    el.addEventListener('pointerleave',()=>{over=false;blockHover=false;maybeHide()})
  }
  window.addEventListener('focus',()=>{for(const utility of utilities.values())utility.refreshModel()})
  window.addEventListener('blur',()=>{
    over=false
    if (!isComposing && document.activeElement?.type!=='datetime-local') {
      document.activeElement?.blur()
      maybeHide()
    }
  })
  window.addEventListener('dragover',e=>{
    e.preventDefault()
    if (!enabled('files') || !e.dataTransfer.types.includes('Files')) return
    clearTimeout(hide)
    if (compact || pane!=='files') { pane='files'; mode='fileDemo'; shrink(false,true) }
    document.body.classList.add('dragover')
    if(!linked) for(const el of all(root,'.dropbox')) el.textContent=t.dropHere
  })
  window.addEventListener('dragleave',e=>{
    if (!e.relatedTarget) { document.body.classList.remove('dragover'); paint(); maybeHide() }
  })
  window.addEventListener('drop',e=>{
    e.preventDefault()
    document.body.classList.remove('dragover')
    const files=e.dataTransfer.files
    if (enabled('files') && files.length) {
      if(linked){
        pane='files'
        const pending=linked.perform('live-drop',null,Array.from(files))
        shrink(false,true)
        void pending
        return
      }
      upload=files.length>1?files.length+' '+t.count:files[0].name
      target=''
      pane='files'
      mode='fileDemo'
      shrink(false,true)
    }
  })
  document.addEventListener('visibilitychange',()=>{
    if (!document.hidden) tick()
    else if (linked && ['alerts','site','ai'].includes(pane) && !compact) shrink(true)
  })
  host?.onResume(tick)
  host?.onPeek(mode=>{
    if(workspace.locked)return
    if(mode?.page==='mail'){
      if(!enabled('tools'))return
      choose('tools')
      pendingFocus=reading=null
      history=false
      shrink(false,true)
      if(!over){
        mailIntroUntil=performance.now()+12000
        maybeHide(12000)
      }
      for(const instance of utilities.values())instance.openMail(mode)
      return
    }
    if(mode==='ai'){
      if(!enabled('ai'))return
      choose('ai')
      reading=null
      history=false
      shrink(false,true)
      requestAnimationFrame(()=>{
        if(!compact&&pane==='ai'&&!workspace.locked)find(views[0],'.ask-text')?.focus({preventScroll:true})
      })
      return
    }
    shrink(false);maybeHide(12000)
  })
  host?.onCollapse(()=>{
    if (!dragging) shrink(true)
  })
  function showPin(){
    for(const button of all(root,'[data-act=pin]')){
      const fixed=dock==='top'
      button.title=fixed?t.unpin:t.pinTop
      button.setAttribute('aria-label',button.title)
      button.setAttribute('aria-pressed',String(fixed))
      button.classList.toggle('is-on',fixed)
    }
  }
  host?.onDock?.(options=>{
    if(typeof options.hover==='boolean')hoverEnabled=options.hover
    dock=options.dock
    showPin()
    if(!hoverEnabled)clearTimeout(hover)
    for(const el of all(root,'.strip'))el.setAttribute('aria-label',hoverEnabled?t.show:t.showClick)
  })
  if(host?.startCompact)shrink(true)
  renderTimes()
  if (linked) void linked.start()
  if (!host && tasks.due().length) { pane='alerts';mode='taskDue' }
  if (shared) void shared.start()
  else paint()
  if (host) {
    new ResizeObserver(()=>{resize();alignTime()}).observe(views[0])
    maybeHide(12000)
    window.mountStudioDock?.(host,views)
  }
})()
