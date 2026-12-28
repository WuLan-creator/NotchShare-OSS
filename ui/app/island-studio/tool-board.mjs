import {engines,initialGrid,tile,validGrid,timerText,cells,suites} from './tool-model.mjs'
import {builtinMark,labels,tileHTML,clocksHTML,linksHTML,shortcutsHTML,engineIcon,mailRows} from './tool-view.mjs'

// The grid is mounted only on the open Tools page. Telemetry must not replace
// focused inputs, interrupt an IME or create background countdown intervals.
export function mountBoard(el,initial,{api,openTool,detail,calculate,formula,mathError}){
  const abort=new AbortController(),{signal}=abort
  const listen=(target,name,fn)=>target.addEventListener(name,fn,{signal})
  const find=selector=>el.querySelector(selector)
  const all=selector=>Array.from(el.querySelectorAll(selector))
  const t=labels(initial.language)
  let data={},engine='',layout='',mailVersion='',clockTimer,timerTimer,noteTimer,statusTimer
  let lastQuery='',lastNote='',draft,writing=false,conflict=false,pendingTimer=false,duration=25,changedDuration=false
  function tell(message){
    const status=find('.tg-feedback')
    if(!status||signal.aborted)return
    status.textContent=message
    status.hidden=!message
    clearTimeout(statusTimer)
    if(message)statusTimer=setTimeout(()=>{status.hidden=true},3200)
  }
  async function call(name,value){
    const response=await api.tool(name,value)
    if(!response||response.error)throw Error(response?.error||'failed')
    return response.result
  }
  function launch(app){
    if(app){if(app!==detail)openTool(app);return}
    api.desktop('tools').then(reply=>{if(reply?.error)tell(t.failure)}).catch(()=>tell(t.failure))
  }
  function sheetStatus(text){
    if(signal.aborted)return
    for(const node of all('.tg-save-status')){
      node.textContent=text
      node.title=text
      node.setAttribute('role',text===t.conflict||text===t.failure?'alert':'status')
    }
  }
  function syncSheets(value){
    for(const node of all('.tg-sheet'))if(node.value!==value)node.value=value
  }
  async function saveNote(){
    clearTimeout(noteTimer)
    if(writing||draft===undefined||conflict)return
    const note=draft
    writing=true
    sheetStatus(t.saving)
    let success=false
    try{
      await call('note',{note,previous:lastNote})
      lastNote=note
      if(draft===note)draft=undefined
      success=true
      sheetStatus(t.saved)
    }catch(error){
      conflict=error.message==='note_changed'
      sheetStatus(conflict?t.conflict:t.failure)
      tell(conflict?t.conflict:t.failure)
    }finally{
      writing=false
      if(success&&draft!==undefined)void saveNote()
    }
  }
  function clockTick(){
    clearTimeout(clockTimer)
    const node=find('.tg-times')
    if(!node||document.hidden||signal.aborted)return
    node.innerHTML=clocksHTML(data.cities,t,Date.now())
    clockTimer=setTimeout(clockTick,60040-Date.now()%60000)
  }
  function timerTick(){
    clearTimeout(timerTimer)
    const digits=find('.tg-digits')
    if(!digits||document.hidden||signal.aborted)return
    const delta=(data.timer?.deadline||0)-Date.now()
    digits.textContent=timerText(changedDuration&&delta<=0?{remaining:duration*60000}:data.timer)
    const play=find('.tg-start')
    play.textContent=delta>0?t.pause:t.start
    play.classList.toggle('is-running',delta>0)
    if(delta>0)timerTimer=setTimeout(timerTick,(delta%1000||1000)+12)
  }
  async function changeTimer(reset){
    if(pendingTimer)return
    const now=Date.now(),timer=data.timer||{}
    const running=timer.deadline>now
    const durationInput=find('.tg-timer-controls input')
    duration=Math.min(1440,Math.max(1,Math.round(Number(durationInput.value))||25))
    durationInput.value=String(duration)
    const ms=duration*60000
    const value={completed:false,deadline:0,remaining:ms}
    if(!reset){
      if(running)value.remaining=timer.deadline-now
      else{value.deadline=now+(!changedDuration&&!timer.deadline&&timer.remaining||ms);value.remaining=0}
    }
    pendingTimer=true
    try{
      await call('timer',value)
      changedDuration=false
      data={...data,timer:value}
      timerTick()
    }finally{pendingTimer=false}
  }
  function calc(symbol){
    const input=find('.tg-expression')
    if(symbol==='='){
      const result=calculate(input.value)
      if(result===null){tell(mathError);return}
      input.value=result
    }else if(symbol==='C')input.value=''
    else{
      let start=input.selectionStart
      const end=input.selectionEnd
      if(start===end&&symbol==='⌫')start=Math.max(0,start-1)
      if(symbol==='⌫'||input.value.length-(end-start)<160)input.setRangeText(symbol==='⌫'?'':symbol,start,end,'end')
    }
    tell('')
    formula.value=input.value
    input.focus({preventScroll:true})
  }
  async function search(){
    const input=find('.tg-query')
    if(!input.value.trim()){input.focus();return}
    const query=input.value
    await call('search',query.trim())
    lastQuery=query
  }
  function chooseEngine(name){
    engine=name
    const control=find('.tg-engine')
    if(!control||signal.aborted)return
    control.innerHTML=engineIcon(engine,t)
    for(const item of all('[data-engine]'))item.setAttribute('aria-pressed',String(item.dataset.engine===engine))
  }
  let shortcutVersion=0,launching=false
  async function refreshShortcuts(){
    const version=++shortcutVersion
    if(signal.aborted||!find('.tg-shortcuts'))return
    try{
      const result=await call('shortcuts')
      if(signal.aborted||version!==shortcutVersion)return
      if(!result?.items)throw Error('unavailable')
      for(const node of all('.tg-shortcuts')){
        node.innerHTML=shortcutsHTML(result.items,t,Number(node.dataset.count))
      }
    }catch{if(!signal.aborted&&version===shortcutVersion)tell(t.failure)}
  }
  const unsubscribe=api.onToolAppsChanged?.(refreshShortcuts)
  signal.addEventListener('abort',()=>unsubscribe?.(),{once:true})
  async function click(button){
    if(button.dataset.mailIndex!==undefined){
      const row=mailRows(data.mail)[Number(button.dataset.mailIndex)]
      if(row)return openTool('mail',{accountId:row.accountId,id:row.id})
      return launch('mail')
    }
    if(button.dataset.shortcut){
      if(launching)return
      if(button.dataset.missing==='true')return launch('software')
      launching=true
      try{
        const result=await call('shortcuts',button.dataset.shortcut)
        if(!result?.opened){
          tell(result?.error==='missing'?t.shortcutMissing:t.failure)
          void refreshShortcuts()
        }
      }finally{launching=false}
      return
    }
    const {toolOpen,bookmark,symbol,engine:name}=button.dataset
    if(toolOpen)return launch(toolOpen==='settings'?undefined:toolOpen)
    if(symbol)return calc(symbol)
    if(bookmark)return call('bookmark',bookmark)
    if(button.matches('.tg-go'))return search()
    if(button.matches('.tg-start,.tg-reset'))return changeTimer(button.matches('.tg-reset'))
    if(name){
      find('.tg-providers').hidePopover()
      await call('engine',name)
      chooseEngine(name)
      find('.tg-query')?.focus()
    }
  }
  listen(el,'click',event=>{
    const button=event.target.closest('button')
    if(button)void click(button).catch(()=>tell(t.failure))
  })
  listen(el,'input',({target})=>{
    if(target.matches('.tg-expression'))formula.value=target.value
    if(target.matches('.tg-sheet')){
      draft=target.value
      syncSheets(draft)
      clearTimeout(noteTimer)
      sheetStatus(conflict?t.conflict:t.saving)
      noteTimer=setTimeout(saveNote,320)
    }
  })
  listen(el,'focusout',event=>{if(event.target.matches('.tg-sheet'))void saveNote()})
  listen(el,'change',event=>{
    if(event.target.matches('.tg-timer-controls input')){
      duration=Math.min(1440,Math.max(1,Math.round(+event.target.value)||25))
      event.target.value=String(duration)
      changedDuration=true
      if(!(data.timer?.deadline>Date.now()))find('.tg-digits').textContent=timerText({remaining:duration*60000})
    }
  })
  listen(el,'keydown',event=>{
    if(event.isComposing||event.keyCode===229)return
    if(event.target.matches('.tg-query')&&event.key==='Enter'){
      event.preventDefault()
      void search().catch(()=>tell(t.failure))
    }
    if(event.target.matches('.tg-expression')&&['Enter','='].includes(event.key)){
      event.preventDefault()
      calc('=')
    }
  })
  listen(document,'visibilitychange',()=>{clockTick();timerTick()})
  function anchorEngines(event){
    if(event.newState!=='open')return
    const anchor=find('.tg-engine').getBoundingClientRect()
    const menu=event.target
    menu.style.left=Math.max(6,Math.min(window.innerWidth-221,anchor.left))+'px'
    menu.style.top=Math.max(5,anchor.bottom+195>window.innerHeight?anchor.top-190:anchor.bottom+7)+'px'
  }
  let iconRequest=0
  async function loadMarks(){
    const generation=++iconRequest
    if(!find('.tg-links')||!data.links?.some(link=>!builtinMark(link.host)))return
    let icons
    try{icons=await call('icons')}catch{return}
    if(signal.aborted||generation!==iconRequest||!icons||!Object.keys(icons).length)return
    // Replace just the marks, retaining keyboard focus and pointer targets.
    const template=document.createElement('template')
    template.innerHTML=linksHTML(data.links,t,icons)
    for(const link of all('[data-bookmark]')){
      const fresh=Array.from(template.content.querySelectorAll('[data-bookmark]')).find(x=>x.dataset.bookmark===link.dataset.bookmark)
      if(fresh?.querySelector('img'))link.querySelector('.tg-mark').replaceWith(fresh.querySelector('.tg-mark'))
    }
  }
  const full=detail==='toolbox'?suites.map((id,i)=>({id,x:i%4,y:Math.floor(i/4)})):
    detail?[{id:detail+'2',x:0,y:0}]:null
  function update(workspace){
    const grid=full??(validGrid(workspace.toolGrid)?workspace.toolGrid:initialGrid())
    const next=JSON.stringify(grid),before=data
    const provider=engines.includes(workspace.searchEngine)?workspace.searchEngine:'bing'
    data={...workspace.toolData,mail:workspace.locked?undefined:workspace.mail}
    const mailKey=JSON.stringify([data.mail?.secure,data.mail?.accounts?.length,
      mailRows(data.mail).map(({accountId,id,from,subject,snippet,date,unread})=>[accountId,id,from,subject,snippet,date,unread])])
    const changed=layout!==next
    if(changed){
      const query=find('.tg-query')?.value||''
      layout=next
      engine=provider
      el.innerHTML='<div class="top-shelf"></div><div class="tg-scroll list-scroll"><div class="tg-board"></div></div><div class="tg-feedback bottom-shelf" role="status" hidden></div>'
      const board=find('.tg-board')
      if(detail)board.dataset.full=detail
      const busy=new Set(grid.flatMap(cells))
      for(const item of grid){
        const node=document.createElement('section')
        const {app,w,h}=tile(item.id)
        node.className='tg-tile '+(w===1?'tg-app':'tg-widget')
        node.dataset.item=item.id
        node.dataset.app=app
        node.setAttribute('aria-label',t[app])
        node.style.gridArea=(item.y+1)+' / '+(item.x+1)+' / span '+h+' / span '+w
        node.innerHTML=tileHTML(item.id,workspace.language,data,provider)
        if(detail&&w>1){
          node.querySelector('.tg-heading')?.remove()
          if(detail==='note')node.querySelector('.tg-sheet').classList.add('list-scroll')
        }
        board.append(node)
      }
      if(!grid.length){
        board.innerHTML='<button type="button" class="tg-empty" data-tool-open="settings">＋ '+t.empty+'</button>'
      }else if(!detail&&!busy.has(10)&&!busy.has(11)&&!busy.has(14)&&!busy.has(15)){
        const customize='<button type="button" class="tg-empty tg-quarter" data-tool-open="settings"><span>＋</span>'+t.empty+'</button>'
        // A suggested launcher takes no saved cells. The first 2 x 2 widget
        // can still be added in one click, and custom layouts stay untouched.
        board.insertAdjacentHTML('beforeend',next===JSON.stringify(initialGrid())?
          '<div class="tg-suggestions"><section class="tg-tile tg-app" data-app="mail">'+
            tileHTML('mail',workspace.language,data)+ '</section>'+customize+'</div>':customize)
      }
      if(find('.tg-expression'))find('.tg-expression').value=formula.value
      if(find('.tg-query')){
        find('.tg-query').value=query
        find('.tg-providers').addEventListener('beforetoggle',anchorEngines)
      }
      const durationInput=find('.tg-timer-controls input')
      if(durationInput){
        if(!data.timer?.deadline&&data.timer?.remaining>0)duration=Math.ceil(data.timer.remaining/60000)
        durationInput.value=String(duration)
      }
      if(data.error){
        for(const node of all('.tg-sheet,.tg-timer-controls input,.tg-timer-controls button'))node.disabled=true
        tell(t.failure)
      }
    }else{
      if(engine!==provider)chooseEngine(provider)
      if(JSON.stringify(before.links)!==JSON.stringify(data.links)){
        for(const node of all('.tg-links'))node.innerHTML=linksHTML(data.links,t)
      }
      if(mailVersion!==mailKey){
        for(const node of all('.tg-tile[data-app="mail"]')){
          node.innerHTML=tileHTML(node.dataset.item||'mail',workspace.language,data,provider)
        }
      }
    }
    mailVersion=mailKey
    if(changed)void refreshShortcuts()
    if(changed||JSON.stringify(before.links)!==JSON.stringify(data.links))void loadMarks()
    if(!writing&&draft===undefined){
      lastNote=data.note??''
      syncSheets(lastNote)
    }else if(draft!==undefined)syncSheets(draft)
    if(changed||JSON.stringify(before.cities)!==JSON.stringify(data.cities))clockTick()
    if(changed||JSON.stringify(before.timer)!==JSON.stringify(data.timer)){
      if(!pendingTimer&&data.timer?.deadline>Date.now())changedDuration=false
      timerTick()
    }
  }
  update(initial)
  return {
    update,
    get editing(){
      const query=find('.tg-query')?.value
      return writing||draft!==undefined||!!(query&&query!==lastQuery)||!!find(':popover-open')
    },
    stop(locked=false){
      abort.abort()
      for(const id of [clockTimer,timerTimer,noteTimer,statusTimer])clearTimeout(id)
      if(locked){
        draft=undefined
        data.mail=undefined
        mailVersion=''
        for(const node of all('.tg-tile[data-app="mail"]'))node.textContent=''
      }
      else if(!conflict)void saveNote()
    }
  }
}

export function toolTitle(name,language){return name?labels(language)[name]:''}

// Keep the header, cat, return button and tab bar in the island. Only the live
// content slot belongs to the tool. Use its measured CSS box even on short screens.
export function mountPanel(node,initial,{api,name,ticket,back,error}){
  const island=node.closest('.island')
  const status=node.querySelector('[role=status]')
  const send=(action,extra={})=>api.tool('panel',{action,ticket,...extra})
  let stopped=false,busy=false,typing=false,ready=false,last='',frame=0
  function fail(){
    if(stopped)return
    status.hidden=false
    status.textContent=error
    busy=typing=false
  }
  const off=api.onToolEvent?.(event=>{
    if(stopped||event.ticket!==ticket)return
    if(event.type==='failure')fail()
    if(event.type==='back')back()
    if(event.type==='busy')busy=event.value
    if(event.type==='input')typing=event.value
    if(event.type==='pointer'){
      if(event.inside){
        island.dispatchEvent(new PointerEvent('pointerenter'))
        island.dispatchEvent(new PointerEvent('pointermove',{clientX:event.x,clientY:event.y}))
      }else island.dispatchEvent(new PointerEvent('pointerleave'))
    }
  })
  const sync=()=>{
    if(stopped)return
    const rect=node.getBoundingClientRect()
    const box={x:Math.round(rect.left),y:Math.round(rect.top),width:Math.round(rect.width),height:Math.round(rect.height)}
    if(box.width<1||box.height<1)return
    const theme=island.classList.contains('dawn')?'light':'dark'
    const fingerprint=JSON.stringify([box,theme])
    if(last===fingerprint)return
    last=fingerprint
    const opening=!ready
    ready=true
    void send(opening?'open':'resize',{name,box,theme,language:initial.language}).then(res=>{
      if(res?.error)return fail()
      if(opening&&!stopped)status.hidden=true
    }).catch(fail)
  }
  const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(sync)}
  const observer=new ResizeObserver(schedule)
  const appearance=new MutationObserver(schedule)
  appearance.observe(island,{attributes:true,attributeFilter:['class']})
  observer.observe(node)
  sync()
  return {
    update:schedule,
    get editing(){return busy||typing},
    stop(){
      stopped=true
      appearance.disconnect()
      observer.disconnect()
      cancelAnimationFrame(frame)
      off?.()
      if(ready)void send('close').catch(()=>{})
    }
  }
}
