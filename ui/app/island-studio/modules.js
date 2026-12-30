'use strict'
;(() => {
  const tabs = {todo:'tasks',alerts:'alerts',clip:'clip',files:'files',ai:'ai',site:'site',ssh:'ssh',tools:'tools'}
  function layout(ids) {
    const pages=Array.isArray(ids) ? [...new Set(ids)].filter(id=>Object.hasOwn(tabs,id)) : ['todo','alerts','clip','files']
    return {panes:pages.length ? pages.map(id=>tabs[id]) : ['tasks'],width:584}
  }

  // Only arithmetic, including unary signs and grouping. Never evaluate browser code.
  function calculate(input) {
    if(typeof input!=='string'||input.length>160)return null
    const text=input.replaceAll('×','*').replaceAll('÷','/').replaceAll('−','-')
    let pos=0
    const skip=()=>{while(/\s/.test(text[pos]||''))pos++}
    function eat(char){skip();if(text[pos]!==char)return false;pos++;return true}
    function atom() {
      if(eat('-'))return -atom()
      if(eat('+'))return atom()
      if(eat('(')) {
        const value=sum()
        return eat(')')?value:NaN
      }
      const number=/^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(text.slice(pos))?.[0]
      if(!number)return NaN
      pos+=number.length
      return Number(number)
    }
    function product() {
      let value=atom()
      while(true) {
        if(eat('*'))value*=atom()
        else if(eat('/'))value/=atom()
        else return value
      }
    }
    function sum() {
      let value=product()
      while(true) {
        if(eat('+'))value+=product()
        else if(eat('-'))value-=product()
        else return value
      }
    }
    const result=sum()
    skip()
    if(pos!==text.length||!Number.isFinite(result))return null
    return String(Number(result.toPrecision(14)))
  }

  function mount({el,api,t,btn,icon,esc,resize}) {
    const find=s=>el.querySelector(s)
    let visible='',lang='',stamp='',calcValue='',calcError=false
    let session=null,history=[],draft='',inFlight=false,epoch=0,pendingProfile=null
    const cursorEnd=()=>{const list=find('.conversation');if(list)list.scrollTop=list.scrollHeight}
    function open(name) {
      const current=visible
      api?.desktop(name).then(response=>{
        if(response?.error&&visible===current)notice(t.failedAction)
      }).catch(()=>{if(visible===current)notice(t.failedAction)})
    }
    function notice(text) {
      const n=find('.module-status')
      if(n){n.textContent=text;n.hidden=!text;resize()}
    }
    function resetChat() {
      epoch++
      if(session||inFlight)void api?.ai?.clear().catch(()=>{})
      session=null;history=[];draft='';inFlight=false
    }
    function cancel() {
      if(!inFlight)return
      epoch++
      inFlight=false
      void api.ai.cancel().catch(()=>{})
    }
    function line(role,text) {
      const row=document.createElement('p')
      row.className=role
      row.dir='auto'
      row.textContent=text
      find('.conversation').append(row)
      return row
    }
    const exhausted=()=>session?.trial?.remaining===0
    function trialLabel(trial) {
      if(trial.remaining===0)return t.trialEnded
      if(trial.available===false)return t.trialOffline
      if(!Number.isInteger(trial.remaining))return t.trial
      return (trial.mode==='daily'?t.trialDaily:t.trialLeft).replace('{n}',String(trial.remaining))
    }
    function compose() {
      const messages=find('.conversation')
      const send=find('[data-module="send"]')
      const box=find('.ask-text')
      messages.replaceChildren()
      for(const turn of history)line(turn.role,turn.text)
      const guide=session?.trial?t.trialPrivacy:session?.mode==='basic-offline'?t.basicHint:session?.mode==='loopback-ollama'?t.ollamaHint:t.quickChatHint
      if(!inFlight && exhausted()){
        const card=document.createElement('div')
        card.className='trial-end'
        card.setAttribute('role','status')
        const detail=document.createElement('span')
        detail.textContent=session.trial.mode==='daily'?t.trialTomorrow:t.trialContinue
        const button=document.createElement('button')
        button.type='button'
        button.className='capsule-btn'
        button.dataset.module='models'
        button.textContent=t.trialAccount
        card.append(detail,button)
        messages.append(card)
      }else if(!history.length&&!inFlight)line('conversation-note',session?guide:t.noModel)
      box.disabled=!!inFlight
      box.placeholder=t.ask
      const value=inFlight?'':draft
      if(box.value!==value)box.value=value
      send.disabled=!session
      send.classList.toggle('cancel',inFlight)
      send.textContent=inFlight?t.stop:exhausted()?t.trialSwitch:t.sendChat
      find('[data-module="reset"]').disabled=!history.length&&!draft&&!inFlight
      const status=find('.model-label')
      status.textContent=session?.trial?trialLabel(session.trial):session?[session.name,session.model].filter(Boolean).join(' · '):t.noModelLabel
      status.title=status.textContent
      cursorEnd();resize()
    }
    async function load(refresh=false) {
      const ticket=++epoch
      try{
        const result=await api.ai.profile()
        if(ticket!==epoch||visible!=='ai')return
        if(result.error)throw Error(result.error)
        if(refresh && session && session.revision===result.result?.revision &&
          session.name===result.result.name && session.model===result.result.model &&
          JSON.stringify(session.trial)===JSON.stringify(result.result.trial))return
        if(session&&session.revision!==result.result?.revision){
          history=[]
          if(draft)notice(t.modelChanged)
        }
        session=result.result
        compose()
      }catch {
        if(ticket!==epoch)return
        const unsent=draft
        resetChat();draft=unsent;compose();notice(t.modelLoadError)
      }
    }
    async function send() {
      if(inFlight){cancel();compose();notice(t.stopped);return}
      if(exhausted()){open('models');return}
      const input=find('.ask-text')
      draft=input.value
      if(!draft.trim()){input.focus();return}
      if(!session && pendingProfile){
        const prompt=draft, ready=pendingProfile
        await ready
        if(ready!==pendingProfile || find('.ask-text')!==input || draft!==prompt || inFlight)return
      }
      if(!session){input.focus();return}
      if(exhausted()){open('models');return}
      if(session.trial&&Array.from(draft.trim()).length>2000){notice(t.trialLength);input.focus();return}
      const ticket=++epoch, text=draft.trim()
      inFlight=true
      notice('')
      compose()
      line('user',text)
      line('assistant waiting',t.thinking)
      cursorEnd();resize()
      try{
        const reply=await api.ai.send(text,session.revision)
        if(epoch!==ticket)return
        if(reply.error)throw Error(reply.error)
        if(reply.result?.revision!==session.revision || !reply.result?.text)throw Error('model_empty')
        if(reply.result.trial)session.trial=reply.result.trial
        history=[...history,{role:'user',text},{role:'assistant',text:reply.result.text}].slice(-12)
        draft=''
      }catch(error){
        if(epoch!==ticket)return
        if(error.message==='model_changed'){
          history=[];session=null;inFlight=false
          notice(t.modelChanged)
          await load()
          return
        }
        if(session?.trial){
          if(error.message==='model_trial_quota')session.trial={...session.trial,remaining:0}
          else {
            if(error.message==='model_trial_unavailable')session.trial={...session.trial,available:false}
            notice(({model_trial_length:t.trialLength,model_trial_rate:t.trialRate,
              model_busy:t.modelBusy,model_timeout:t.modelTimeout})[error.message]||t.trialRetry)
          }
        }else notice(error.message==='model_busy'?t.modelBusy:error.message==='model_timeout'?t.modelTimeout:t.modelFailed)
      }finally{
        if(epoch===ticket&&visible==='ai'){
          inFlight=false
          compose()
          if(document.hasFocus())input.focus({preventScroll:true})
        }
      }
    }
    const refreshModel=()=>{if(visible==='ai'&&!inFlight)pendingProfile=load(true)}
    api?.ai?.onProfileChanged?.(refreshModel)
    api?.ai?.onText?.(event=>{
      if(visible!=='ai' || !inFlight || event.revision!==session?.revision)return
      const reply=find('.assistant:last-child')
      if(!reply)return
      const list=find('.conversation')
      const atBottom=list.scrollHeight-list.scrollTop-list.clientHeight<48
      if(reply.classList.contains('waiting')){
        reply.classList.remove('waiting')
        reply.textContent=''
      }
      reply.append(document.createTextNode(event.text))
      if(atBottom)cursorEnd()
    })
    function chat() {
      el.innerHTML='<section class="module-card platter chat-card">'+
        '<header class="module-head top-shelf"><button type="button" data-module="models" class="model-label">'+t.models+'</button>'+
        '<button type="button" class="minor capsule-btn" data-module="reset" disabled>'+t.newChat+'</button></header>'+
        '<div class="conversation list-scroll" role="log" aria-label="'+t.aiTitle+'"></div>'+
        '<div class="ask-bar bottom-shelf"><input class="ask-text" type="text" aria-label="'+t.ask+'" placeholder="'+t.ask+
        '" maxlength="8000" autocomplete="off" spellcheck="false">'+
        '<button type="button" class="primary capsule-btn" data-module="send" disabled>'+t.sendChat+'</button></div></section>'+
        '<p class="module-status" role="status" hidden></p>'+
        '<button type="button" data-module="models" class="simulate footer-action bottom-shelf">'+icon('right')+t.models+'</button>'
      const input=find('.ask-text')
      input.value=draft
      input.addEventListener('input',()=>{draft=input.value;find('[data-module="reset"]').disabled=!history.length&&!draft})
      input.addEventListener('keydown',e=>{
        if(e.key==='Enter'&&!e.isComposing&&e.keyCode!==229){e.preventDefault();void send()}
      })
      // Reuse this unlocked session on expansion. The main process rechecks
      // the active profile before sending, even if a background refresh races.
      let loadingTimer
      if(session)compose()
      else {
        line('conversation-note',t.preparingChat)
        const label=find('.model-label')
        // Avoid a loading flash on a fast IPC round trip or a second expansion.
        loadingTimer=setTimeout(()=>{if(!session&&label.isConnected)label.textContent=t.loading},350)
      }
      pendingProfile=load(!!session)
      if(loadingTimer)void pendingProfile.finally(()=>clearTimeout(loadingTimer))
    }
    function ssh(servers) {
      const scroll=find('.server-list')?.scrollTop||0
      const rows=servers.map((server,i)=>{
        const name=server.name || t.serverName.replace('{n}',String(i+1))
        const metrics=[['CPU',server.cpu],[t.ram,server.ram],[t.disk,server.disk]]
        const failed=server.failed===true
        const status=failed?t.serverFailed:metrics.some(([,v])=>Number.isFinite(v))?'':t.noSample
        return '<section class="module-card platter server-card" data-failed="'+failed+'"><header class="module-head top-shelf">'+icon('ssh')+
          '<div class="server-id"><strong dir="auto" title="'+esc(name)+'">'+esc(name)+'</strong>'+
          (status?'<small>'+status+'</small>':'')+'</div></header><div class="usage">'+
          metrics.map(([label,reading])=>{
            // A failed connection gets empty bars here only. History, alerts and the side dock keep nulls.
            const value=failed?0:reading
            const valid=Number.isFinite(value)
            return '<div class="usage-item"'+(failed?' aria-hidden="true"':'')+'><span>'+label+'</span><b>'+(valid?value+'%':'—')+
              '</b>'+(valid?'<meter min="0" max="100" low="70" high="90" optimum="10" aria-label="'+label+
              '" value="'+value+'"></meter>':'<i></i>')+'</div>'
          }).join('')+'</div></section>'
      }).join('')
      el.innerHTML='<header class="top-shelf row platter server-summary">'+icon('ssh')+esc(t.monitoredHosts)+'<span class="tag-pill">'+servers.length+'</span></header><div class="server-list cards list-scroll">'+(rows||'<div class="empty dropbox">'+icon('ssh')+t.noServers+'</div>')+
        '</div><p class="module-status" role="status" hidden></p><button class="simulate footer-action bottom-shelf" type="button" data-module="ssh">'+
        icon('right')+(rows?t.manageSsh:t.connectSsh)+'</button>'
      find('.server-list').scrollTop=scroll
    }
    let board,boardTicket=0,toolState,currentTool='',resumeTool=''
    const formula={get value(){return calcValue},set value(next){calcValue=next;calcError=false}}
    const footer=()=>'<button type="button" data-module="tool-home" class="simulate footer-action bottom-shelf">'+icon('tools')+t.toolHome+'</button>'
    const title=text=>{
      el.dataset.toolTitle=text
      const subtitle=el.closest('.island')?.querySelector('.hero p')
      if(subtitle&&visible==='tools')subtitle.textContent=text||t.toolsHint
    }
    function leaveBoard(locked=false){
      boardTicket++
      board?.stop(locked)
      board=null
      currentTool=''
      title('')
    }
    async function tools(name='',target) {
      leaveBoard()
      currentTool=name
      const ticket=boardTicket
      el.innerHTML='<small class="module-status">'+t.loading+'</small>'+(name?footer():'')
      try{
        const {mountBoard,mountPanel,toolTitle}=await import('./tool-board.mjs')
        if(ticket!==boardTicket||visible!=='tools')return
        title(toolTitle(name,toolState.language))
        if(name==='calculator'){openCalculator();return}
        if(name==='mail'){
          const {mountMail}=await import('./mail-panel.mjs')
          if(ticket!==boardTicket||visible!=='tools')return
          const mail=mountMail(el,{api,target,state:toolState.mail,language:toolState.language,back:()=>tools()})
          board={update:state=>mail.update(state.mail),openMail:mail.navigate,stop:()=>mail.destroy(),get editing(){return mail.editing}}
          return
        }
        if(!['','note','timer','toolbox'].includes(name)){
          el.innerHTML='<div class="tool-frame platter" role="region"><small class="module-status" role="status">'+esc(t.loading)+'</small></div>'+footer()
          board=mountPanel(find('.tool-frame'),toolState,{api,name,ticket,back:()=>tools(),error:t.failedAction})
          return
        }
        board=mountBoard(el,toolState,{api,openTool:tools,detail:name,calculate,formula,mathError:t.mathError})
        if(name)el.insertAdjacentHTML('beforeend',footer())
      }catch{
        if(ticket===boardTicket)el.innerHTML='<small class="module-status">'+esc(t.failedAction)+'</small>'+footer()
      }
    }
    function openCalculator() {
      const symbols=['C','(',')','⌫','7','8','9','÷','4','5','6','×','1','2','3','−','0','.','=','+']
      el.innerHTML='<section class="module-card platter math"><input class="formula top-shelf" type="text" inputmode="decimal" maxlength="160" '+
        'aria-label="'+t.calculate+'" placeholder="0" autocomplete="off" spellcheck="false">'+
        '<div class="keys list-scroll">'+symbols.map((symbol,i)=>'<button type="button" data-key="'+symbol+'" class="'+
          (symbol==='='?'primary':i<4||i%4===3?'operator':'')+'" aria-label="'+
          (symbol==='C'?t.clearAll:symbol==='⌫'?t.backspace:symbol)+'">'+symbol+'</button>').join('')+'</div></section>'+
        '<p class="module-status" role="status" hidden></p>'+footer()
      const input=find('.formula')
      input.value=calcValue
      if(calcError)notice(t.mathError)
      input.addEventListener('input',()=>{calcValue=input.value;calcError=false;notice('')})
      input.addEventListener('keydown',e=>{
        if(!e.isComposing&&e.keyCode!==229&&(e.key==='Enter'||e.key==='=')){e.preventDefault();key('=')}
      })
    }
    function key(symbol) {
      const input=find('.formula')
      let start=input.selectionStart,end=input.selectionEnd
      calcError=false
      if(symbol==='='){
        const result=calculate(input.value)
        if(result===null)calcError=true
        else input.value=result
      } else if(symbol==='C')input.value=''
      else{
        if(symbol==='⌫'&&start===end)start=Math.max(0,start-1)
        if(symbol==='⌫'||input.value.length-(end-start)<160)input.setRangeText(symbol==='⌫'?'':symbol,start,end,'end')
      }
      calcValue=input.value
      input.focus({preventScroll:true})
      notice(calcError?t.mathError:'')
    }
    el.addEventListener('click',event=>{
      const control=event.target.closest('button')
      if(!control)return
      if(control.dataset.key&&visible==='tools'){key(control.dataset.key);return}
      const action=control.dataset.module
      if(action==='tool-home'){void tools();return}
      if(action==='reset'){resetChat();chat()}
      else if(action==='send')void send()
      else if(['models','ssh'].includes(action))open(action)
    })
    return {
      update(pane,workspace,compact){
        const {locked,language,servers=[],pages=[]}=workspace
        const next=compact||locked||!['ai','ssh','tools'].includes(pane)?'':pane
        if((locked||!pages.includes('ai')) && (session||history.length||draft||inFlight))resetChat()
        if(locked||!pages.includes('tools')){calcValue='';calcError=false;resumeTool=''}
        else if(compact&&pane==='tools'&&visible==='tools')resumeTool=currentTool
        else if(!compact&&pane!=='tools')resumeTool=''
        toolState=next==='tools'?workspace:undefined
        if(next===visible&&lang===language&&(next!=='ssh'||stamp===JSON.stringify(servers))){
          if(next==='tools')board?.update(workspace)
          return
        }
        const reopen=visible==='tools'?currentTool:resumeTool
        if(next==='tools')resumeTool=''
        if(visible==='tools')leaveBoard(locked)
        if(visible==='ai'){cancel();epoch++;pendingProfile=null}
        visible=next
        lang=language
        el.hidden=!next
        if(next==='ssh'){stamp=JSON.stringify(servers);ssh(servers)}
        else if(next==='ai')chat()
        else if(next==='tools')void tools(reopen)
        else el.replaceChildren()
      },
      openMail(target){
        if(visible!=='tools')return
        if(board?.openMail)board.openMail(target)
        else void tools('mail',target)
      },
      refreshModel,
      get editing(){return (visible==='ai'&&(inFlight||!!draft))||!!board?.editing},
    }
  }
  if(typeof window!=='undefined')window.StudioModules={layout,mount}
  if(typeof module!=='undefined')module.exports={layout,calculate}
})()
