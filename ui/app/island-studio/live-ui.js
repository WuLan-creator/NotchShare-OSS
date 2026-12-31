'use strict'

function createSiteV2({api,esc,icon,change,t={}}) {
  const tr=key=>t.siteWords?.[key]||key
  const kinds = new Set(['approval','text','captcha'])
  const receiptText = new Map([
    ['accepted','accepted'], ['rejected','rejected'], ['refreshed','refreshed'],
    ['expired','expired'], ['handled_elsewhere','elsewhere']
  ])
  const recoveryTime = 6500
  const errors = new Map([
    ['task_expired','expired'], ['handled_elsewhere','elsewhere'],
    ['site_busy','busy'], ['action_unconfirmed','noReceipt'],
    ['confirmation_required','confirmRequired'], ['credential_locked','credentials'],
    ['clipboard_locked','locked'], ['site_unavailable','offline']
  ])
  let state={locked:true,sources:[]}, shelf, editor, selected, timer, feedback='', feedbackUntil=0
  let incidentKeys=new Set(), taskKeys=new Set()
  let taskWake=false, incidentWake, requestKey
  const requested = new Map()
  const key = (source,id,revision) => JSON.stringify([source.id,id,revision])
  const expiry = task => Date.parse(task.expires_at)
  const terminal = (source,task) => tr(receiptText.get(task.result) ||
    (source.receipt?.task_id===task.id && source.receipt.revision===task.revision ?
      receiptText.get(source.receipt.state) : ''))
  const tasks = (now=Date.now()) => state.sources.flatMap(source=>source.tasks
    .filter(task=>kinds.has(task.kind) && expiry(task)>now && !terminal(source,task))
    .map(task=>({source,task,key:key(source,task.id,task.revision)})))
    .sort((a,b)=>Number(b.task.kind==='captcha')-Number(a.task.kind==='captcha'))
  const currentNotices = () => state.sources.filter(source=>source.availability==='online')
    .flatMap(source=>source.notices.map(notice=>({source,notice})))
  const reports = (now=Date.now()) => currentNotices()
    .filter(({notice})=>notice.kind==='incident' ? !notice.archived && !notice.acknowledged && (notice.mutedUntil??0)<=now && (notice.expiresAt??Infinity)>now : !notice.silent && notice.at+recoveryTime>now)
  const canAct = source => !state.locked && source.canAct===true && source.availability==='online'
  const running = row => !!(row.task.pending || requested.has(row.key))
  const eligible = row => canAct(row.source) && expiry(row.task)>Date.now() && !terminal(row.source,row.task)
  const info = text => '<p role="status">'+esc(text)+'</p>'
  const status = (text, now=Date.now()) => { feedback=text;feedbackUntil=now+recoveryTime }
  const fields = row => ({sourceId:row.source.id,taskId:row.task.id,revision:row.task.revision})

  function tick() {
    const now=Date.now()
    if (editor && expiry(editor.row.task)<=now && !state.locked) status(tr('expired'),now)
    if (feedbackUntil<=now) feedback=''
    change()
    schedule()
  }
  function schedule() {
    clearTimeout(timer)
    const now=Date.now()
    const times=state.sources.flatMap(source=>[
      ...source.notices.flatMap(notice=>[notice.mutedUntil,notice.expiresAt]),
      ...source.notices.filter(notice=>notice.kind==='recovery').map(notice=>notice.at+recoveryTime),
      ...source.tasks.map(expiry)
    ])
    const next=Math.min(...times.filter(time=>time>now),feedbackUntil>now?feedbackUntil:Infinity)
    if (Number.isFinite(next)) timer=setTimeout(tick,Math.min(2147483647,next-now+5))
  }
  function ingest(next, notify, notifyIncidents=true) {
    const previous=state, oldEditor=editor
    state=next?.locked===false ? next : {locked:true,sources:[]}
    if (state.locked) {
      hide()
      requested.clear()
      feedback=''
    }
    if (!state.locked && oldEditor) {
      const row=oldEditor.row
      const source=state.sources.find(item=>item.id===row.source.id)
      const task=source?.tasks.find(item=>item.id===row.task.id && item.revision===row.task.revision)
      const result=source && terminal(source,task || row.task)
      if (result) status(result)
      else if (expiry(row.task)<=Date.now() && !task) status(tr('expired'))
    }
    const pending=tasks()
    const keys=new Set(pending.map(row=>row.key))
    for (const id of requested.keys()) if (!keys.has(id)) requested.delete(id)
    const found=reports()
    const nextIncidents=new Set(found.map(({source,notice})=>key(source,notice.id,notice.kind)))
    const taskEvent=({source,task})=>key(source,task.id,task.needs_image?'get-image':task.kind)
    const nextTasks=new Set(pending.map(taskEvent))
    // A locked snapshot carries no rows. Keep the previous event identities until unlock.
    const newTask=notify && !state.locked && pending.find(row=>eligible(row) &&
      !running(row) && !taskKeys.has(taskEvent(row)))
    taskWake=Boolean(newTask)
    requestKey=newTask?key(newTask.source,newTask.task.id,newTask.task.kind):null
    if (newTask && !oldEditor) selected=newTask.key
    incidentWake=notify && notifyIncidents && !state.locked && !previous.locked &&
      found.find(({source,notice})=>notice.kind==='incident'&&!notice.silent&&!incidentKeys.has(key(source,notice.id,notice.kind)))
    const wake=taskWake || !!incidentWake || (notify && notifyIncidents && !state.locked && !previous.locked &&
      found.some(({source,notice})=>notice.kind==='recovery'&&!notice.silent&&!incidentKeys.has(key(source,notice.id,notice.kind))))
    if (!state.locked) { incidentKeys=nextIncidents;taskKeys=nextTasks }
    schedule()
    return wake
  }

  function clearEditor() {
    if (!editor) return
    if (editor.input) editor.input.value=''
    if (editor.canvas) editor.canvas.width=editor.canvas.height=0
    editor.decoder?.close()
    editor.decoder=null
    editor.el.replaceChildren()
    editor=null
  }
  function hide() {
    clearEditor()
    if (shelf) shelf.replaceChildren()
    shelf=null
    selected=null
  }
  function button(label,css,act) {
    const el=document.createElement('button')
    el.type='button'
    el.className=css
    el.textContent=label
    el.addEventListener('click',act)
    return el
  }
  async function image(view) {
    const canvas=view.canvas, caption=view.imageState
    const valid=()=>editor===view && eligible(view.row) && !running(view.row)
    if (!canvas || view.loading || !valid()) return
    view.loading=true
    const retry=view.retry
    view.imageStarted=true
    retry.hidden=true
    caption.textContent=tr('loading')
    let decoder,frame
    try {
      const reply=await api.image(fields(view.row))
      if (!valid()) return
      const data=reply?.result
      const match=typeof data==='string' && data.match(/^data:(image\/(?:png|jpeg));base64,([A-Za-z0-9+/]+={0,2})$/)
      if (!match || match[2].length>Math.ceil(256*1024/3)*4) throw Error()
      // Decode in memory. The island CSP and request allowlist need no image URL permissions.
      const bytes=Uint8Array.from(atob(match[2]),char=>char.charCodeAt(0))
      if (bytes.length>256*1024) throw Error()
      decoder=new ImageDecoder({type:match[1],data:bytes})
      view.decoder=decoder
      frame=(await decoder.decode({frameIndex:0})).image
      if (!valid()) return
      const {displayWidth:width,displayHeight:height}=frame
      if (width<1 || height<1 || width>4096 || height>4096) throw Error()
      const scale=Math.min(1,320/width,100/height)
      canvas.width=Math.max(1,Math.round(width*scale))
      canvas.height=Math.max(1,Math.round(height*scale))
      canvas.getContext('2d').drawImage(frame,0,0,canvas.width,canvas.height)
      canvas.hidden=false
      caption.textContent=''
    } catch {
      if (valid()) { caption.textContent=tr('imageError');retry.hidden=false }
    } finally {
      frame?.close()
      if (decoder && view.decoder===decoder) {
        decoder.close()
        view.decoder=null
      }
      view.loading=false
    }
  }

  async function send(view, value) {
    if (editor!==view || !eligible(view.row) || running(view.row)) return
    const row=view.row
    const request={state:'sending'}
    requested.set(row.key,request)
    view.error=''
    view.confirm.hidden=true
    view.confirmation=null
    change()
    try {
      const reply=await api.action({...fields(row),...value})
      if (reply?.error) throw Error(reply.error)
      if (requested.get(row.key)!==request) return
      request.state='sent'
      if (editor===view && view.input) view.input.value=''
    } catch (error) {
      if (requested.get(row.key)!==request) return
      const message=tr(errors.get(error.message)) || tr('failed')
      if (['task_expired','handled_elsewhere','action_unconfirmed'].includes(error.message)) {
        request.state='settled'
        request.message=message
        if (editor===view && view.input) view.input.value=''
      } else {
        requested.delete(row.key)
        if (editor===view) view.error=message
      }
    } finally { change() }
  }
  async function snooze(source, notice, choice='hour') {
    if (state.locked || !shelf || !state.sources.some(item=>item.id===source.id)) return
    try {
      const reply=await api.snooze({sourceId:source.id,noticeId:notice.id,choice})
      if (reply?.error) throw Error(reply.error)
      if (!state.locked && shelf) status(choice==='ack'?tr('archived'):choice==='tomorrow'?tr('tomorrow'):tr('hour'))
    } catch {
      if (!state.locked && shelf) status(tr('snoozeError'))
    } finally { change();schedule() }
  }

  function editorFor(el,row,controls) {
    el.innerHTML='<section class="card platter site-task"><div class="card-title">'+icon('web')+
      '<span class="site-task-source"></span><small class="site-task-queue"></small></div>'+
      '<h3></h3><p class="site-task-body"></p><p class="site-task-time"></p>'+
      '<div class="site-task-controls"></div><p class="site-task-feedback" role="status"></p></section>'
    const find = selector=>el.querySelector(selector)
    const view={el,row,controls,source:find('.site-task-source'),queue:find('.site-task-queue'),
      title:find('h3'),body:find('.site-task-body'),time:find('.site-task-time'),
      settings:find('.site-task-controls'),message:find('.site-task-feedback')}
    view.confirm=document.createElement('div')
    view.confirm.hidden=true
    view.confirm.className='site-confirm'
    if (!eligible(row)) return view
    const {task}=row
    if (task.needs_image) {
      view.settings.append(button(tr('getImage'),'primary',()=>void send(view,{refresh:true})))
      return view
    }
    if (task.kind==='approval') {
      const actions=document.createElement('div')
      actions.className='actions'
      const prompt=document.createElement('p')
      view.confirm.append(prompt,button(tr('confirm'),'primary',()=>{
        if (view.confirmation) void send(view,{option:view.confirmation,confirmed:true})
      }),button(tr('cancel'),'secondary',()=>{
        view.confirm.hidden=true
        view.confirmation=null
      }))
      for (const option of task.options || []) {
        const pick=button(option.label,option.style==='primary'?'primary':'secondary',()=>{
          if (running(view.row)) return
          if (option.confirm || option.style==='danger') {
            view.confirmation=option.id
            prompt.textContent=tr('question').replace('{choice}',()=>option.label)
            view.confirm.hidden=false
            view.confirm.lastElementChild.focus({preventScroll:true})
          } else void send(view,{option:option.id})
        })
        actions.append(pick)
      }
      view.settings.append(actions,view.confirm)
    } else {
      if (task.kind==='captcha') {
        view.settings.insertAdjacentHTML('beforeend',
          '<div class="site-captcha"><canvas role="img" aria-label="'+tr('captcha')+'" width="0" height="0" hidden></canvas>'+
          '<p role="status"></p></div>')
        view.canvas=find('canvas')
        view.imageState=find('.site-captcha p')
        view.retry=button(tr('retry'),'secondary',()=>void image(view))
        view.retry.hidden=true
        view.settings.append(view.retry)
      }
      const form=document.createElement('form')
      form.className='site-form'
      const input=document.createElement('input')
      input.type='text'
      input.autocomplete='off'
      input.autocapitalize='off'
      input.spellcheck=false
      input.required=true
      if (Number.isInteger(task.input?.max_length) && task.input.max_length>0) input.maxLength=task.input.max_length
      input.setAttribute('aria-label',task.kind==='captcha'?tr('captcha'):tr('reply'))
      input.placeholder=input.getAttribute('aria-label')
      input.addEventListener('compositionstart',()=>{view.composing=true})
      input.addEventListener('compositionend',()=>{view.composing=false})
      input.addEventListener('keydown',e=>{
        if (e.key==='Enter' && (e.isComposing || view.composing || e.keyCode===229)) e.preventDefault()
      })
      form.addEventListener('submit',e=>{
        e.preventDefault()
        if (!view.composing && input.value.trim()) void send(view,{answer:input.value})
      })
      const submit=document.createElement('button')
      submit.type='submit'
      submit.textContent=tr('submit')
      submit.className='primary'
      form.append(input,submit)
      view.input=input
      if (task.kind==='captcha' && task.refreshable)
        form.append(button(tr('refresh'),'secondary',()=>void send(view,{refresh:true})))
      view.settings.append(form)
    }
    return view
  }

  function render(el) {
    if (!shelf || shelf!==el) {
      const initialSelection=selected
      hide()
      selected=initialSelection
      shelf=el
      el.innerHTML='<div class="site-task-slot"></div><div class="site-reports"></div>'
      el.addEventListener('click',click)
    }
    const rows=tasks()
    const row=rows.find(item=>item.key===selected) ||
      rows.find(({source,task})=>source.id===editor?.row.source.id && task.id===editor.row.task.id) || rows[0]
    selected=row?.key
    if (!row) clearEditor()
    else {
      const controls=JSON.stringify([t.language,eligible(row),row.task.kind,row.task.options,row.task.input,row.task.refreshable,row.task.needs_image])
      if (editor?.row.key!==row.key || editor.controls!==controls) {
        clearEditor()
        editor=editorFor(el.querySelector('.site-task-slot'),row,controls)
      }
      const view=editor, {source,task}=row
      view.row=row
      view.source.textContent=source.name
      view.source.title=source.name
      view.title.textContent=task.title
      view.body.textContent=task.body || ''
      view.body.hidden=!task.body
      view.time.textContent=task.needs_image?tr('imageNeeded'):
        tr('deadline')+' '+new Date(expiry(task)).toLocaleString(t.language,{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
      const busy=running(row)
      if (view.canvas && !view.imageStarted && !busy) void image(view)
      for (const control of view.settings.querySelectorAll('button')) control.disabled=busy
      if (view.input) view.input.readOnly=busy
      const request=requested.get(row.key)
      view.message.textContent=busy?(request?.message || (request?.state==='sending'?tr('sending'):tr('submitted'))):
        view.error || (!source.canAct?tr('readonly'):source.availability==='auth'?tr('reauth'):
          source.availability!=='online'?tr('unavailable'):'')
      view.message.hidden=!view.message.textContent
      if (rows.length>1 && !view.queue.firstChild) view.queue.append(
        button(tr('next'),'secondary',()=>{
          const latest=tasks()
          selected=latest[(latest.findIndex(item=>item.key===view.row.key)+1)%latest.length]?.key
          change()
        }))
      if (rows.length>1) view.queue.firstChild.textContent=tr('remaining').replace('{n}',String(rows.length-1))
      view.queue.hidden=rows.length<2
    }
    const report=el.querySelector('.site-reports')
    const content=(feedback?info(feedback):'')+reportCards()
    if (report.innerHTML!==content) {
      const active=document.activeElement
      const focused=report.contains(active) ? active.dataset : null
      if(report.dataset.content===content)return
      report.dataset.content=content
      report.innerHTML=content
      const focusKey=focused?.siteOpen?'siteOpen':focused?.siteSnooze?'siteSnooze':null
      if (focusKey) [...report.querySelectorAll('[data-site-snooze],[data-site-open]')].find(button=>
        button.dataset.siteSource===focused.siteSource && button.dataset[focusKey]===focused[focusKey]
      )?.focus({preventScroll:true})
    }
  }
  function reportCards() {
    const found=reports()
    const cards=(kind)=> {
      const incident=kind==='incident'
      const groups=new Map()
      for (const {source,notice} of found) {
        if (notice.kind!==kind) continue
        if (!groups.has(source)) groups.set(source,[])
        groups.get(source).push(notice)
      }
      return [...groups].map(([source,notices])=>{
        const label=incident?tr('issues').replace('{n}',String(notices.length)):tr('recovered')+(notices.length>1?' · '+notices.length:'')
        return '<section class="card platter site-report" data-report-state="'+kind+'">'+
          '<header class="site-report-head">'+icon('web')+'<h3>'+esc(source.name)+'</h3>'+
          '<span class="site-report-state">'+label+'</span></header>'+
          '<ul class="site-report-list" role="list">'+notices.map(notice=>{
            const detail=[notice.reason,notice.related>1 ? tr('sources').replace('{n}',String(notice.related)) : ''].filter(Boolean).join(' · ')
            const control=(choice,text)=>'<button type="button" class="site-report-action" data-site-source="'+esc(source.id)+
              '" data-choice="'+choice+'" '+(choice==='open'?'data-site-open':'data-site-snooze')+'="'+esc(notice.id)+
              '" aria-label="'+text+' '+esc(notice.name)+'">'+text+'</button>'
            const action=incident?'<div class="site-report-buttons">'+
              (notice.hasAction?control('open',tr('open')):'')+control('ack',tr('ack'))+
              '<details><summary aria-label="'+tr('snooze')+'">'+tr('later')+'</summary><div>'+control('hour',tr('inHour'))+
              control('tomorrow',tr('inMorning'))+'</div></details></div>':''
            return '<li class="site-report-row" data-incident="'+esc(notice.id)+'" data-origin="'+esc(source.id)+'"><div class="site-report-copy"><strong>'+esc(notice.name)+'</strong>'+
              (detail?'<p>'+esc(detail)+'</p>':'')+'</div>'+action+'</li>'
          }).join('')+'</ul></section>'
      }).join('')
    }
    const unavailable=state.sources.filter(source=>source.availability!=='online')
    const availability=unavailable.map(source=>esc(source.name)+' · '+
      (source.availability==='auth'?tr('reauth'):tr('unavailable'))).join('<br>')
    const muted=mutedCount()
    return cards('incident')+cards('recovery')+
      (muted?'<p class="linked-info">'+tr('muted').replace('{n}',String(muted))+'</p>':'')+
      (availability?'<p class="linked-info">'+availability+'</p>':'')
  }
  function mutedCount(now=Date.now()) {
    return currentNotices().filter(({notice})=>notice.kind==='incident' && notice.mutedUntil>now).length
  }
  async function click(event) {
    const target=event.target.closest('[data-site-snooze],[data-site-open]')
    const source=target && state.sources.find(item=>item.id===target.dataset.siteSource)
    const notice=source?.notices.find(item=>item.id===(target.dataset.siteOpen || target.dataset.siteSnooze))
    if (notice?.kind!=='incident') return
    if (target.dataset.siteSnooze) return snooze(source,notice,target.dataset.choice)
    if (!notice.hasAction) return
    if (state.locked) return
    try {
      const reply=await api.open({sourceId:source.id,noticeId:notice.id})
      if (reply?.error) throw Error()
    } catch {
      if (!state.locked && shelf) { status(tr('openError'));change();schedule() }
    }
  }
  return {ingest,render,hide,
    get newIncident(){return incidentWake && {id:incidentWake.notice.id,source:incidentWake.source.id,name:incidentWake.notice.name,detail:incidentWake.notice.reason}},
    activeIncident:target=>reports().some(({source,notice})=>source.id===target.source && notice.id===target.id && notice.kind==='incident'),
    get taskWake(){return taskWake},
    get requestKey(){return requestKey},
    activeRequest:id=>tasks().some(row=>key(row.source,row.task.id,row.task.kind)===id&&eligible(row)),
    count:()=>tasks().length+reports().filter(({notice})=>notice.kind==='incident').length,
    get hasTasks(){return tasks().length>0},
    get hasContent(){return !!(feedback || tasks().length || reports().length || mutedCount() ||
      state.sources.some(source=>source.availability!=='online'))},
    get editing(){return !!editor && (editor.composing || editor.confirmation || editor.input?.value ||
      (editor.input && document.activeElement===editor.input) || editor.row.task.pending ||
      ['sending','sent'].includes(requested.get(editor.row.key)?.state))}
  }
}
// Live trial renderer. The isolated comparison page never receives this bridge.
window.createLinkedUI = function({bridge,t,btn,esc,card,icon,change}) {
  let ready=false, selection, peer='', processing=false, feedback='', toastTimer
  let lastIncident
  let data={peers:[],transfers:[],sites:{alerts:[],online:false,total:0}}
  // Legacy URL/metric observations have no producer-side snooze action. Acknowledge
  // the specific episode instead of starting a periodic wakeup for a known fault.
  const acknowledged=new Set(), seen=new Set()
  const remember=(set,key)=>{
    set.add(key)
    if(set.size>512)set.delete(set.values().next().value)
  }
  const siteV2=createSiteV2({api:bridge.sites,esc,icon,change,t})
  const epoch=site=>site.id+'-'+site.since+'-'+site.kind
  const incoming=item=>item.direction==='receive' && item.state==='offered'
  const visibleSites=()=>data.sites.alerts.filter(s=>!acknowledged.has(epoch(s)))
  const count=()=>siteV2.count()+visibleSites().filter(s=>s.kind!=='recovered').length
  const offers=()=>data.transfers.filter(incoming).length
  const primary=(id,label)=>btn(id,label,'','primary')
  const secondary=(id,label)=>btn(id,label,'','secondary')
  const notice=()=>feedback?'<p class="linked-info" role="status">'+esc(feedback)+'</p>':''
  const amount=item=>{
    const n=item.count>1 ? item.count+(item.count===1?t.oneItem:t.itemCount)+' · ' : ''
    const b=item.bytes
    if (item.folder) return item.count+(item.count===1?t.oneItem:t.itemCount)
    return n+(b>1048576?(b/1048576).toFixed(1)+' MB':b>=1024?Math.ceil(b/1024)+' KB':b+' B')
  }
  function ingest(next) {
    if (!next) return
    const known=new Set(data.transfers.map(x=>x.id+'-'+x.state))
    const file=next.fileNotices && next.transfers.some(x=>x.direction==='receive' &&
      ['offered','completed'].includes(x.state) && !known.has(x.id+'-'+x.state))
    const site=next.siteNotices && next.sites.alerts.find(x=>!seen.has(epoch(x)) && !acknowledged.has(epoch(x)))
    for (const item of next.sites.alerts) remember(seen,epoch(item))
    const siteWake=siteV2.ingest(next.siteV2,!next.offline && next.siteNotices,ready)
    lastIncident=siteV2.newIncident || (site && site.kind!=='recovered' ? {id:site.id,since:site.since,name:site.name,detail:site.detail,kind:site.kind}:null)
    // Existing actionable tasks can wake the island once after a restart.
    const focus=siteV2.taskWake?'interaction':siteWake?'alerts':ready && !next.offline ? file?'files':site?'alerts':null : null
    data=next
    ready=true
    if(!next.peers.some(x=>x.id===peer&&x.online)) peer=''
    change(focus)
  }
  function siteList() {
    if(data.workspace?.locked)return '<div class="empty">'+t.locked+'</div>'
    const row=(name,level,label)=>'<li data-health="'+level+'">'+icon('web')+
      '<bdi title="'+esc(name)+'">'+esc(name)+'</bdi><span>'+esc(label)+'</span></li>'
    const connectors=(data.siteV2?.sources||[]).map(source=>{
      const active=source.availability==='online'
      const issue=active&&source.notices.some(n=>n.kind==='incident'&&!n.archived&&(n.expiresAt??Infinity)>Date.now())
      const detail=!active?source.availability==='auth'?t.siteWords.reauth:t.siteChecking:
        issue?t.siteIssue:source.diagnosticCount?t.siteOnline+' · '+t.siteChecking+' '+source.diagnosticCount:t.siteOnline
      return row(source.name,active?issue?'issue':'online':'waiting',detail)
    })
    const sites=(data.publicStatus||[]).map(site=>row(site.name,site.state,
      (site.state==='healthy'?t.siteUp:site.state==='restricted'?t.siteRestricted:
        site.state==='issue'?t.siteIssue:t.siteChecking)+(site.responseMs!=null?' · '+site.responseMs+' ms':'')))
    const hooks=(data.hooks||[]).map(link=>row(link.name,link.online&&link.received?'online':'waiting',
      !link.online?t.hookOffline:link.verified?t.hookTested:link.received?t.hookReceived:t.hookWaiting))
    const statuses=[...connectors,...sites,...hooks]
    return statuses.length?'<ul class="site-status">'+statuses.join('')+'</ul>':''
  }
  function legacy(text) {
    if(Object.hasOwn(t.siteLegacy,text))return t.siteLegacy[text]
    const http=/^(.+ HTTP) (\d{3})$/.exec(text)
    return http&&Object.hasOwn(t.siteLegacy,http[1])?t.siteLegacy[http[1]]+' '+http[2]:text
  }
  function siteCards(el,tasks,page='alerts') {
    if (!['site','alerts'].includes(el.dataset.pane)) {
      el.innerHTML='<div class="top-shelf platter row feed-summary"></div><div class="cards list-scroll"><div class="site-v2"></div><div class="linked-alert-rows"></div></div>'+
        '<div class="linked-alert-foot bottom-shelf"></div>'
    }
    el.dataset.pane=page
    const enabled=page==='site'||data.workspace?.siteNotices!==false
    if(enabled)siteV2.render(el.querySelector('.site-v2'))
    else siteV2.hide()
    const rows=(enabled?visibleSites():[]).map(s=>{
      const title=s.kind==='recovered'?t.siteRecovered:s.kind==='login'?t.siteLogin:s.kind==='info'?t.webMessage:t.web
      return card('web',title,s.hook?s.name:legacy(s.name),s.hook?s.detail:legacy(s.detail),
        (s.publicId?secondary('live-recheck',t.siteRetry):primary('live-sites',t.siteAll))+
        secondary('live-ack',s.kind==='recovered'?t.ok:t.ack),s.id)
    }).join('')
    const total=data.sites.total+(data.siteV2?.sources.length||0)
    const isSite=page==='site'
    const summary=el.querySelector('.feed-summary')
    const pref=data.workspace||{}
    const groups=[pref.todoNotices!==false&&t.tasks,pref.siteNotices!==false&&t.site,
      ['cpu','ram','disk'].some(key=>pref[key+'Notices']!==false)&&t.ssh,pref.latencyNotices!==false&&t.latencyShort,
      pref.mailNotices!==false&&t.mailShort]
    const caption=groups.filter(Boolean).join(' · ')||t.noticeOff
    const paused=pref.muteUntil>Date.now()
    const time=paused?new Intl.DateTimeFormat(t.language,{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',hour12:false}).format(pref.muteUntil):''
    const pauseText=paused?t.pausedUntil.replace('{time}',time):t.pauseAlerts
    const pauseButton='<button type="button" class="capsule-btn pause-toggle" popovertarget="pause-menu" aria-haspopup="dialog" aria-label="'+
      esc(pauseText)+'">'+esc(paused?t.quietSummary:t.pauseAlerts)+'</button>'
    const menu='<div id="pause-menu" class="pause-menu" popover aria-label="'+esc(t.pauseAlerts)+'" role="dialog"><strong>'+esc(pauseText)+'</strong>'+
      [5,30,60,360,720,1440,...(paused?[0]:[])].map(n=>'<button type="button" data-act="live-pause" data-id="'+n+'">'+
        esc(n?t['pause'+n]:t.endPause)+'</button>').join('')+'</div>'
    const summaryHTML='<span class="medallion m-blue">'+icon(isSite?'web':'alerts')+'</span><span class="r-body"><strong class="r-title">'+
      esc(isSite?t.siteSources:paused?pauseText:pref.quiet?t.quietSummary:t.noticeSummary)+'</strong><small class="r-sub">'+esc(isSite?total+(total===1?t.oneSite:t.siteCount):caption)+'</small></span>'+
      (isSite?'<span class="tag-pill tag-amber">'+count()+'</span>':pauseButton+btn('live-bell',t.alertSettings,'','capsule-btn')+menu)
    if(summary && summary.innerHTML!==summaryHTML)summary.innerHTML=summaryHTML
    const empty='<div class="empty dropbox">'+icon('web')+
      (!total?(isSite?t.noSites:t.noAlerts):
      ((data.sites.online||data.siteV2?.sources.some(source=>source.availability==='online'))?t.siteNone:t.siteWaiting))+'</div>'
    const body=el.querySelector('.linked-alert-rows')
    const html=tasks+rows+(isSite?siteList():'') || (enabled&&siteV2.hasContent?'':isSite?empty:
      '<div class="empty">'+icon('alerts')+esc(t.reminderHint)+'</div>')
    // Temporary focus attributes and a running halo are not a data change.
    if (body._noticeHTML!==html) {body._noticeHTML=html;body.innerHTML=html}
    const footer=el.querySelector('.linked-alert-foot')
    const tools=notice()+(!enabled||data.workspace?.locked?'':
      isSite?btn('live-site-setup',total?t.manageSites:t.addSites,'right','simulate'):
        total?btn('live-sites',t.siteAll+' · '+total+(total===1?t.oneSite:t.siteCount),'right','simulate'):'')
    if (footer.innerHTML!==tools) footer.innerHTML=tools
  }
  function files() {
    const peers=data.peers.filter(x=>x.online)
    const chosen=peers.find(x=>x.id===peer)
    const choose='<div class="dropbox drop-buttons drop-shelf"><span>'+icon('upload')+t.liveHint+'</span>'+
      secondary('live-choose',t.fileSelect)+secondary('live-folder',t.folderSelect)+'</div>'
    const sending=selection?'<div class="card"><div class="card-title">'+icon('upload')+t.selection+' · '+amount(selection)+'</div>'+
      '<h3>'+esc(selection.name)+'</h3><p>'+ (peers.length?t.selectPeer:t.noPeers)+'</p><div class="targets">'+
      peers.map(x=>'<span data-id="'+esc(x.id)+'">'+btn('live-peer',x.name,'',x.id===peer?'target-on':'secondary')+'</span>').join('')+
      '</div><div class="actions">'+(chosen?primary('live-send',t.sendNow+' · '+chosen.name):'')+secondary('live-cancel',t.cancel)+'</div></div>':choose
    const rows=data.transfers.map(x=>{
      const direction=x.direction==='receive'?t.incoming:t.outgoing
      const state=t.transferState[x.state]||x.state
      const title=(incoming(x)?t.fileDemo:state)+(x.peer?' · '+direction+' '+x.peer:'')
      const progress=['sending','receiving','transferring','verifying'].includes(x.state)?' · '+x.progress+'%':''
      const actions=incoming(x)?primary('live-accept',t.pickup)+secondary('live-decline',t.decline):
        x.direction==='receive'&&x.state==='completed'?secondary('live-open',t.folderOpen):''
      const percent=Number.isFinite(x.progress)?Math.min(100,Math.max(0,x.progress)):0
      const ring=progress?'<svg class="prog-ring" width="26" height="26" viewBox="0 0 26 26" aria-hidden="true">'+
        '<circle class="bg" cx="13" cy="13" r="10"/><circle class="fg" cx="13" cy="13" r="10" pathLength="100" stroke-dasharray="100" stroke-dashoffset="'+(100-percent)+'"/></svg>':''
      return '<section class="file-transfer platter" data-id="'+esc(x.id)+'"><div class="row">'+
        '<span class="medallion '+(x.state==='completed'?'m-green':'m-blue')+'">'+icon(x.state==='completed'?'done':'files')+'</span>'+
        '<div class="r-body"><div class="r-title" title="'+esc(x.name)+'">'+esc(x.name)+'</div>'+
        '<div class="r-sub">'+esc(title+' · '+amount(x)+progress)+'</div></div>'+ring+'</div>'+
        (actions?'<div class="actions">'+actions+'</div>':'')+'</section>'
    }).join('')
    return '<div class="top-shelf">'+(selection?'':choose)+'</div><div class="cards list-scroll">'+
      (selection?sending:'')+(rows||selection?'':'<div class="empty file-empty">'+icon('files')+'<strong>'+esc(t.fileEmpty)+
        '</strong><span>'+esc(peers.length?t.fileReady:t.noPeers)+'</span></div>')+rows+'</div><div class="bottom-shelf">'+notice()+btn('live-history',t.transferAll,'right','simulate footer-action')+'</div>'
  }
  function message(text) {
    clearTimeout(toastTimer)
    feedback=text
    if (text) toastTimer=setTimeout(()=>{ feedback=''; change() },5500)
  }
  const errors=()=>({
    invalid_task_state:t.failOffer, task_missing:t.failOffer, receive_choosing:t.failPick, core_unavailable:t.coreDown,
    peer_offline:t.failPeer, not_authorized:t.failPeer,selection_expired:t.failSelection,
    files_only:t.invalidFile,too_many_files:t.invalidFile,invalid_selection:t.invalidFile
  })
  async function perform(action,id,dropped) {
    if (processing) return
    if (action==='live-peer'){peer=id;change();return}
    if (action==='live-cancel'){selection=null;peer='';message('');change();return}
    if (action==='live-ack'){
      const issue=data.sites.alerts.find(s=>s.id===id)
      if (issue) remember(acknowledged,epoch(issue))
      change()
      return
    }
    processing=true
    message('')
    const run=async promise=>{
      const reply=await promise
      if(reply.error) throw Error(reply.error)
      return reply.result
    }
    try {
      if(action==='live-latency-ack'||action==='live-latency-mute'){
        const mute=action==='live-latency-mute'
        if(!await run(bridge.latencyNotice(mute?'mute':'ack',id)))throw Error('invalid_request')
        if(mute)message(t.latencyMuted)
      }else if(action==='live-pause'){
        document.getElementById('pause-menu')?.hidePopover()
        await run(bridge.pauseNotices(Number(id)))
      }else if (action==='live-bell')await run(bridge.desktop('bell'))
      else if(action==='live-choose'||action==='live-folder'||action==='live-drop'){
        const result=await run(dropped?bridge.stage(dropped):bridge.choose(action==='live-folder'))
        if (result) {selection=result;peer=''}
      } else if (action==='live-send' && selection && peer) {
        await run(bridge.send(selection.id,peer))
        selection=null;peer=''
        message(t.initiated)
      } else if(action==='live-accept'||action==='live-decline') await run(bridge.decide(id,action==='live-accept'))
      else if(action==='live-open') await run(bridge.open(id))
      else if(action==='live-recheck') {await run(bridge.recheck(id));message(t.checkSent)}
      else if(action==='live-site-setup')await run(bridge.desktop('site'))
      else if(action==='live-sites'||action==='live-history'||action==='live-desktop')
        await run(bridge.desktop(action==='live-sites'?'server':action==='live-history'?'files':'devices'))
    } catch (error) {
      if (action==='live-send' && error.message!=='peer_offline') {selection=null;peer=''}
      message(errors()[error.message] || (action==='live-send'?t.failTransfer:t.failedAction))
    } finally {processing=false;change()}
  }
  return {siteCards,files,count,offers,perform,
    hideSite:siteV2.hide,
    get ready(){return ready},
    get workspace(){return data.workspace},
    get siteHeadline(){return siteV2.hasTasks?t.sitePending:siteV2.count()||visibleSites().some(s=>s.kind!=='info'&&s.kind!=='recovered')?t.web:t.webMessage},
    get editingSite(){return siteV2.editing},
    get busy(){return processing},
    get newIncident(){return lastIncident},
    get requestKey(){return siteV2.requestKey},
    activeRequest:siteV2.activeRequest,
    activeIncident:target=>target.source?siteV2.activeIncident(target):visibleSites().some(row=>row.id===target.id && row.kind!=='recovered'),
    get allowTodo(){return data.todoNotices!==false},
    get down(){return data.offline},
    get hasSite(){return count()>0},
    get subtitle(){return data.peers.filter(x=>x.online).length+' / '+data.peers.length},
    async start(){
      bridge.subscribe(ingest)
      try { const reply=await bridge.read();if(reply.error) throw Error(reply.error);if(!ready)ingest(reply.result) }
      catch {data.offline=true;change()}
    }}
}
