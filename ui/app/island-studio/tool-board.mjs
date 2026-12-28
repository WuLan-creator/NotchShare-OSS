import {engines,initialGrid,tile,validGrid,timerText,cells} from './tool-model.mjs'
import {builtinMark,labels,tileHTML,clocksHTML,linksHTML,engineIcon} from './tool-view.mjs'

// The grid is mounted only on the open Tools page. Telemetry must not replace
// focused inputs, interrupt an IME or create background countdown intervals.
export function mountBoard(el,initial,{api,openCalculator,calculate,formula,mathError}){
  const abort=new AbortController(),{signal}=abort
  const listen=(target,name,fn)=>target.addEventListener(name,fn,{signal})
  const find=selector=>el.querySelector(selector)
  const all=selector=>Array.from(el.querySelectorAll(selector))
  const t=labels(initial.language)
  let data={},engine='',layout='',clockTimer,timerTimer,noteTimer,statusTimer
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
  function desktop(app){
    if(app==='calculator'){openCalculator();return}
    api.desktop('tools',app).then(reply=>{if(reply?.error)tell(t.failure)}).catch(()=>tell(t.failure))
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
  async function click(button){
    const {toolOpen,bookmark,symbol,engine:name}=button.dataset
    if(toolOpen)return desktop(toolOpen==='settings'?undefined:toolOpen)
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
  function update(workspace){
    const grid=validGrid(workspace.toolGrid)?workspace.toolGrid:initialGrid()
    const next=JSON.stringify(grid),before=data
    const provider=engines.includes(workspace.searchEngine)?workspace.searchEngine:'bing'
    data=workspace.toolData||{}
    const changed=layout!==next
    if(changed){
      const query=find('.tg-query')?.value||''
      layout=next
      engine=provider
      el.innerHTML='<div class="top-shelf"></div><div class="tg-scroll list-scroll"><div class="tg-board"></div></div><div class="tg-feedback bottom-shelf" role="status" hidden></div>'
      const board=find('.tg-board')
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
        board.append(node)
      }
      if(!grid.length){
        board.innerHTML='<button type="button" class="tg-empty" data-tool-open="settings">＋ '+t.empty+'</button>'
      }else if(!busy.has(10)&&!busy.has(11)&&!busy.has(14)&&!busy.has(15)){
        board.insertAdjacentHTML('beforeend','<button type="button" class="tg-empty tg-quarter" data-tool-open="settings"><span>＋</span>'+t.empty+'</button>')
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
    }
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
      if(locked)draft=undefined
      else if(!conflict)void saveNote()
    }
  }
}
