'use strict'
const {app,dialog,ipcMain,safeStorage,clipboard} = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const {createSites} = require('./live-sites.cjs')
const {historyImage} = require('./clip-images.cjs')
const {createFiles} = require('./live-files.cjs')
const {createWindow} = require('./window.cjs')
const {isRelease} = require('./mode.cjs')
const {workspaceView,publicStatus} = require('./island-view.cjs')
const {createQuickChat} = require('./island-chat.cjs')

// These are the display fields of the site center. Answers, images and
// connection credentials never travel in the periodic snapshot.
function siteView(state) {
  return {locked:false,sources:(state?.sources || []).map(source=>({
    id:source.id,name:source.name,canAct:source.canAct,
    diagnosticCount:source.diagnostics?.length || 0,
    availability:source.availability,
    notices:source.notices.map(({id,kind,name,reason,count,at,mutedUntil,action_path,acknowledged,archived,silent,related,expiresAt})=>({id,kind,name,reason,count,at,mutedUntil,acknowledged,archived,silent,related,expiresAt,
      hasAction:!!action_path})),
    tasks:source.tasks.map(task=>({
      id:task.id,revision:task.revision,kind:task.kind,title:task.title,body:task.body,
      expires_at:task.expires_at,refreshable:task.refreshable,needs_image:task.needs_image,result:task.result,pending:task.pending,
      input:task.input && {max_length:task.input.max_length},
      options:task.options?.map(({id,label,style,confirm})=>({id,label,style,confirm}))
    })),
    receipt:source.receipt && {task_id:source.receipt.task_id,revision:source.receipt.revision,state:source.receipt.state}
  }))}
}

function createLive({open,allowed,qa,preview=false,preferences,onMove,pauseNotices,latencyNotice,tool}) {
  let settings=preferences,panel
  const profile = path.join(app.getPath(qa?'userData':'appData'),'notchshare-island-studio')
  fs.mkdirSync(profile,{recursive:true,mode:0o700})
  const sites = createSites()
  const history=require('../clipboard-history.cjs').createHistory({
    directory:profile,storage:qa&&!(preview&&process.platform==='win32')?null:safeStorage,
    changed:()=>{handler?.clip?.historyChanged?.();historyChanged()}
  })
  // Only accept locally pinned identities. The KVM layout, incoming requests
  // and further pairing events cannot increase clipboard access.
  const lease=qa?{}:isRelease()?require('./clipboard-grant.cjs').readClipboardGrant(profile):process.platform==='win32'
    ? require('./trial-core.cjs').trialCore({profile,root:process.env.NOTCH_INSTALL_ROOT})
    : require('./unix-trial.cjs').readGrant(profile,app.getPath('userData'))
  function historyChanged(){
    if (enabled && win && !win.isDestroyed()) win.webContents.send('studio:history',handler?.clip?.locked!==false)
  }
  let win, files, handler, hosted, snapshot, previous, pending, lastHealth, chooser=false
  let enabled = false, offline=false
  let todos, sentTodos
  const health = () => {
    if (qa || !snapshot || !enabled) return
    const data=JSON.stringify({pid:process.pid,online:!offline,paired:snapshot.peers.length,
      clipboard:snapshot.clipboard,
      linked:snapshot.peers.filter(p=>p.online).length,monitoring:snapshot.sites.online,
      total:snapshot.sites.total,alerts:snapshot.sites.alerts.length,
      incoming:snapshot.transfers.filter(t=>t.direction==='receive'&&t.state==='offered').length})
    if (lastHealth!==data) {
      lastHealth=data
      try {fs.writeFileSync(path.join(profile,'linked-status.json'),data,{mode:0o600})}
      catch {console.warn('studio_status_write_failed')}
    }
  }
  let siteState,currentPages
  const siteActions = new Set(['site_v2_action','site_v2_image','site_v2_snooze','site_v2_open_notice'])
  const siteLocked = () => handler?.clip?.locked !== false || siteState?.locked === true
  const active = page => !!currentPages?.includes(page)
  const websites = () => active('alerts') || active('site')
  const siteSnapshot = () => siteLocked() || !websites() ? {locked:true,sources:[]} : siteView(siteState)
  const local=require('./local-chat.cjs').createLocalChat({context:()=>snapshot?.workspace,discover:!qa||preview})
  const chat = createQuickChat({
    local,
    models:()=>handler?.models,allowed:()=>active('ai') && siteAllowed(),
    emit:data=>win.webContents.send('studio:ai-text',data)
  })
  const siteAllowed = () => !siteLocked() && win && !win.isDestroyed() && win.isVisible()
  function push(state) {
    if (!files || !state) return
    offline=state.error==='core_unavailable'
    siteState=state.siteV2
    const locked=siteLocked()
    const workspace=workspaceView(state.workspace,locked,state.widgets)
    if(!locked&&handler.mail){
      if(workspace.pages.includes('tools'))workspace.mail=handler.mail.view()
      else if(workspace.pages.includes('alerts'))workspace.mail={alerts:handler.mail.view().alerts}
    }
    const hasSites=!locked && (workspace.pages.includes('alerts') || workspace.pages.includes('site'))
    if(locked || !workspace.pages.includes('ai')) chat.clear()
    const next = {...files.snapshot(state),offline,workspace,
      clipboard:{enabled:!!handler.clip.state.enabled,group:!!handler.clip.state.group,
        route:handler.clip.state.enabled?(handler.clip.preferred?
          (handler.clip.state.peer===handler.clip.preferred?'primary':'fallback'):
          handler.clip.state.legacyBridge?'bridge':'single'):'off',
        protected:history.persistent,error:handler.clip.state.error||'',
        historyEnabled:handler.clip.state.historyEnabled,historyError:handler.clip.state.historyError||'',
        locked:handler.clip.locked!==false,
        count:handler.clip.state.enabled?handler.clip.state.peers?.length||0:0},
      sites:hasSites ? (siteState?.readOnly || sites.snapshot(state,handler.isMuted)) : {total:0,online:false,alerts:[]},
      publicStatus:hasSites?publicStatus(state.publicSites?.sites,state.localNetworkOffline):[],
      hooks:hasSites?(state.webhook?.links||[]).map(({name,online,receivedAt,verifiedAt})=>
        ({name,online,received:!!receivedAt,verified:!!verifiedAt})):[],
      siteV2:hasSites ? siteView(siteState) : {locked:true,sources:[]},siteNotices:hasSites && allowed('siteNotices'),
      fileNotices:allowed('fileNotices'),todoNotices:allowed('todoNotices')}
    const key=JSON.stringify(next)
    if (key===previous) return
    const clipEvent = JSON.stringify([snapshot?.peers,snapshot?.clipboard])!==JSON.stringify([next.peers,next.clipboard])
    snapshot=next
    if(clipEvent)historyChanged()
    previous=key
    if(enabled && !win.isDestroyed()) win.webContents.send('studio:snapshot',next)
    health()
  }
  // Both windows read the same bounded store. Do not expose payloads in the
  // state stream. Recheck visibility and lock state after asynchronous reads.
  async function historyAction(action,a,b,visible){
    const clip=handler?.clip
    const epoch=clip?.captureEpoch
    const canAccess=()=>!!clip&&!clip.closed&&clip.locked===false&&clip.captureEpoch===epoch&&visible()
    if(!canAccess())throw Error('clipboard_locked')
    if(action==='history-list'){
      const display=name=>settings?.showName===false?'':name
      const names=new Map((snapshot?.peers||[]).map(p=>[p.id,display(p.name)]))
      const page=history.page(a)
      const rows=page.rows.map(row=>({...row,source:names.get(row.source)||'',
        origin:row.source==='local'?'self':names.has(row.source)?'peer':'removed'}))
      const {enabled,group,peers:ids,historyEnabled,historyError,error}=clip.state
      const peers=enabled?(snapshot?.peers||[]).filter(p=>ids?.includes(p.id)).map(({name,online})=>({name:display(name),online})):[]
      return {...page,persistent:history.persistent,historyEnabled,historyError,enabled,group,peers,error,rows}
    }
    if(action==='history-config')return clip.setHistory(a)
    if(action==='history-clear')return history.clear()
    if(typeof a!=='string'||!a||a.length>192)throw Error('invalid_request')
    if(action==='history-image')return historyImage(history,a,b,canAccess)
    if(action==='history-copy')return clip.restore(a,canAccess)
    if(action==='history-remove')return history.remove(a)
    throw Error('invalid_request')
  }
  async function invoke(action,a,b) {
    if (action==='snapshot') {
      enabled=true
      health()
      // A renderer can reload between the lock event and the queued push.
      if(snapshot && siteLocked())return {...snapshot,workspace:workspaceView(snapshot.workspace,true),
        clipboard:{...snapshot.clipboard,locked:true},siteV2:{locked:true,sources:[]},
        sites:{total:0,online:false,alerts:[]},hooks:[],publicStatus:[]}
      return snapshot && {...snapshot,siteV2:siteSnapshot()}
    }
    if(action==='mail'){
      const canUse=()=>!siteLocked()&&!!handler?.mail&&win&&!win.isDestroyed()&&
        (qa&&!preview||win.isVisible()&&!win.isMinimized())&&
        (active('tools')||(['open','dismiss'].includes(a)&&active('alerts')))
      if(!canUse())return {ok:false,error:'mail_locked'}
      if(a==='open')return {ok:handler.openMail(b)}
      const result=await handler.mail.act(a,b,canUse)
      if(!canUse())return {ok:false,error:'mail_locked'}
      if(!active('tools'))delete result.view
      return result
    }
    if(action==='tool'){
      if(a==='shortcuts'){
        const limit=()=>settings?.toolGrid?.some(item=>item.id==='software4')?8:
          settings?.toolGrid?.some(item=>item.id==='software2')?4:0
        const count=limit()
        const allowed=()=>count>0&&count===limit()&&active('tools')&&!siteLocked()&&
          win&&!win.isDestroyed()&&(qa&&!preview||win.isVisible()&&!win.isMinimized())
        return require('../tool-services.cjs').widgetApps(win,b,count,qa&&!preview,allowed)
      }
      if(a==='panel'){
        if(b?.action==='close')return panel?.handle(b)
        if(!active('tools')||siteLocked()||!panel||(!win.isVisible()&&!(qa&&!preview)))throw Error('clipboard_locked')
        return panel.handle(b)
      }
      if(!active('tools')||!siteAllowed())throw Error('clipboard_locked')
      if(a==='note'){
        if(typeof b?.note!=='string'||typeof b.previous!=='string')throw Error('invalid_request')
        return handler.saveWidget({note:b.note},b.previous).note
      }
      if(a==='timer'){
        if(!b)throw Error('invalid_request')
        return handler.saveWidget({timer:b}).timer
      }
      return tool(a,b)
    }
    if(action==='latency-notice'){
      if(!active('alerts')||!siteAllowed()||win.isMinimized()||!['ack','mute'].includes(a)||
         typeof latencyNotice!=='function')throw Error('invalid_request')
      return latencyNotice(a,b)
    }
    if(action==='notices-pause'){
      if(!active('alerts')||!siteAllowed()||typeof pauseNotices!=='function')throw Error('invalid_request')
      return pauseNotices(a)
    }
    if(action==='ai-profile'){
      if(!active('ai')||!siteAllowed())throw Error('chat_locked')
      if(handler?.models?.prepareIsland)await handler.models.prepareIsland()
      else if(handler?.models?.prepare)await handler.models.prepare()
      else if(!handler?.models?.status()?.selected)await local.prepare()
      return chat.profile()
    }
    if(action==='ai-send')return chat.send(a,b)
    if(action==='ai-cancel')return chat.cancel()
    if(action==='ai-clear')return chat.clear()
    if (siteActions.has(action)) {
      if (!websites() || !siteAllowed()) throw Error('clipboard_locked')
      if (typeof handler.siteV2!=='function') throw Error('invalid_request')
      const result=await handler.siteV2(action,a,{visible:true,locked:false})
      if (action==='site_v2_image' && (!websites() || !siteAllowed())) throw Error('clipboard_locked')
      return result
    }
    if (typeof action==='string' && action.startsWith('todo-')) {
      if (!todos) throw Error('desktop_storage_failed')
      return todos.invoke(action,a,b)
    }
    if (typeof action==='string'&&action.startsWith('history-')) {
      return historyAction(action,a,b,()=>!!win&&!win.isDestroyed()&&((qa&&!preview)||win.isVisible()))
    }
    if (action==='desktop') {
      if(['layout','models','site','ssh','bell','todoSettings','sharing'].includes(a)) {
        if(!['layout','sharing','bell'].includes(a) && !active(a==='models'?'ai':a==='todoSettings'?'todo':a))throw Error('invalid_request')
        open({page:'settings',view:a,activate:true})
        return true
      }
      if(a==='tools'){
        if(!active('tools')||siteLocked()||b!==undefined)throw Error('invalid_request')
        open({page:'tools',view:'tools',activate:true})
        return true
      }
      if (!['files','server','devices'].includes(a)) throw Error('invalid_request')
      // A bare devices route means "pair a device" in the v102 renderer.
      // The desktop button should open the ordinary page, without a dialog.
      open({page:a,view:a==='devices'?'restore':a==='server'?'sites':a,activate:true})
      return true
    }
    if (!snapshot || offline) throw Error('core_unavailable')
    if (action==='choose') {
      if (chooser || typeof a!=='boolean') throw Error('receive_choosing')
      chooser=true
      try {
        const pick=await dialog.showOpenDialog(win,{properties:a?['openDirectory']:['openFile','multiSelections']})
        return pick.canceled?null:files.stage(pick.filePaths)
      } finally {chooser=false}
    }
    if(action==='stage') return files.stage(a)
    if(typeof a!=='string' || a.length>160) throw Error('invalid_request')
    if(action==='send' && typeof b==='string') return files.send(a,b)
    if(action==='decide' && typeof b==='boolean') return files.decide(a,b)
    if(action==='open') return files.open(a)
    if(action==='recheck') {
      const site=snapshot.sites.alerts.find(item=>item.id===a)
      if (!site?.publicId) throw Error('invalid_request')
      await handler.check(site.publicId)
      return true
    }
    throw Error('invalid_request')
  }
  const api = {
    history,historyAction,preview,lease,group:lease.group,
    bind(options) { handler=options; files=createFiles(options) },
    bindTodos(desktop) {
      todos=require('./todo-bridge.cjs').createTodoBridge({desktop,copyText:async text=>{
        if (!handler || handler.clip.locked || !win || win.isDestroyed() || (!qa&&!win.isVisible())) throw Error('clipboard_locked')
        await clipboard.writeText(text)
      }})
    },
    todosChanged() {
      if (!todos || !win || win.isDestroyed() || win.webContents.isDestroyed()) return
      try {
        const next=todos.snapshot()
        if (next!==sentTodos) { win.webContents.send('studio:todos',next); sentTodos=next }
      } catch { console.warn('studio_todos_unavailable') }
    },
    modelsChanged(){
      if(active('ai') && siteAllowed() && !win.webContents.isDestroyed()) {
        // No model names, endpoints or account data in unsolicited events.
        win.webContents.send('studio:ai-profile-changed')
      }
    },
    get parent(){return win&&!win.isDestroyed()?win:undefined},
    get enabled(){return enabled},
    get busy(){return chooser || chat.busy || !!handler?.mail?.busy || !!hosted?.busy},
    configure(prefs,options) {
      const refresh=settings?.showName!==prefs?.showName
      settings=prefs;hosted?.configure(prefs,options)
      if(refresh)historyChanged()
    },
    update(state) {
      // A poll can publish the same state twice, first before feed metadata is attached.
      siteState=state?.siteV2
      const locked=siteLocked()
      currentPages=state?.workspace?.pages || ['todo','alerts','clip','files']
      if(locked || !active('ai')) chat.clear()
      if(locked || !active('tools'))panel?.close()
      hosted?.telemetry({delay:state?.workspace?.delay ?? null,servers:locked?[]:(state?.workspace?.servers||[]),
        locale:state?.workspace?.language})
      clearImmediate(pending)
      pending=setImmediate(()=>{try {push(state)} catch { console.warn('studio_snapshot_failed') }})
    },
    attach(window,url) {
      win=window
      require('../tool-services.cjs').observe(win.webContents)
      panel=require('./tool-panel.cjs').createPanel(win,qa&&!preview,()=>active('tools')&&!siteLocked())
      const wc=win.webContents
      ipcMain.handle('studio:request',async(event,action,a,b)=>{
        if(event.sender!==wc || event.senderFrame!==wc.mainFrame || wc.getURL()!==url) return {error:'denied'}
        try {return {result:await invoke(action,a,b)}}
        catch(error) {return {error:/^[a-z_]{1,52}$/.test(error.message)?error.message:'operation_failed'}}
      })
      win.on('hide',()=>chat.clear())
      win.once('closed',()=>{chat.clear();enabled=false;ipcMain.removeHandler('studio:request')})
    },
    async start(){ hosted=createWindow({profile,qa:qa&&!preview,live:api,preferences:settings,onMove}); await hosted.ready },
    get canOpenChat(){return !!hosted && !siteLocked()},
    peek(mode,state){
      if(mode?.page==='mail'){
        if(siteLocked()||!active('tools'))return
        if(state)push(state)
      }
      if(mode==='ai'){
        if(!api.canOpenChat||!active('ai'))return
        if(state)push(state) // publish newly enabled pages before the focus command
      }
      if (hosted?.win.isDestroyed()) {
        previous=undefined
        void api.start().then(()=>hosted?.peek(mode)).catch(()=>console.warn('studio_reopen_failed'))
      } else hosted?.peek(mode)
    },
    close(){ panel?.close();chat.clear();clearImmediate(pending);hosted?.close() }
  }
  return api
}
module.exports={createLive}
