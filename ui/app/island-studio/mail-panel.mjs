/* NotchShare · GPL-3.0-or-later */
import {mailCopy} from './mail-strings.mjs'
import {mailMarks} from './mail-marks.mjs'
import {contactsPane,contactRows,defaults,draftFor,renderBody,translator} from './mail-reader.mjs'

// Escape mailbox data. Sender HTML, remote images, URLs and credentials never enter markup.
const escape=value=>String(value??'').replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
  .replaceAll('"','&quot;').replaceAll("'",'&#39;')
const paths={
  home:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  back:'M15 5l-7 7 7 7',next:'M9 5l7 7-7 7',
  external:'M7 17 19 5M8 5h11v11',
  refresh:'M20 10A8 8 0 1 0 19 16M20 4v6h-6',
  accounts:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 20a8 6 0 0 1 16 0',
  compose:'M12 5H6a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-6M10 14l1-4 8-8 3 3-8 8z',
  send:'M3 3l18 9-18 9 3-9zM6 12h15',
  mail:'M3 5H21V19H3zM3 6l9 7 9-7',
  clip:'m20 11-8.5 8.5a5.5 5.5 0 0 1-7.8-7.8L12 3.4a3.7 3.7 0 0 1 5.2 5.2l-8 8a1.8 1.8 0 1 1-2.6-2.5L14 6.7',
  download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  folder:'M3 6V4h6l3 3h9v12H3z',
  manage:'M3 6h18v13H3zM6 6V3h12v3M3 7l9 6 9-6',
  translate:'M2 5h13M8 2v3M5 8q2 5 8 8M12 5Q11 13 3 17M12 22l5-12 5 12M14 18h6',
  reply:'M10 5l-7 7 7 7v-5c6 0 9 1 11 5-1-8-5-10-11-10z',
  forward:'M14 5l7 7-7 7v-5c-6 0-9 1-11 5 1-8 5-10 11-10z',
  trash:'M3 6h18M9 6V3h6v3M5 6l1.4 15h11.2L19 6M10 10v7M14 10v7',
  add:'M12 4v16M4 12h16',clear:'M6 6l12 12M18 6L6 18',
}
const icon=name=>'<svg class="mail-icon no-filter" viewBox="0 0 24 24" aria-hidden="true"><path d="'+paths[name]+'"/></svg>'
function button(action,label,{glyph,attrs='',compact=false,primary=false}={}){
  return '<button type="button" data-mail="'+action+'" class="mail-button'+(primary?' mail-primary':'')+'" '+
    (compact?'aria-label="'+escape(label)+'" title="'+escape(label)+'" ':'')+attrs+'>'+
    (glyph?icon(glyph):'')+(compact?'':escape(label))+'</button>'
}
function when(value,language,full=false){
  const date=new Date(value)
  if(!value||!Number.isFinite(date.getTime()))return '—'
  const now=new Date()
  const options=full?{dateStyle:'medium',timeStyle:'short'}:date.toDateString()===now.toDateString()
    ?{hour:'2-digit',minute:'2-digit'}:{month:'short',day:'numeric',year:date.getFullYear()===now.getFullYear()?undefined:'numeric'}
  return '<time datetime="'+date.toISOString()+'">'+escape(date.toLocaleString(language,options))+'</time>'
}
function reason(t,code){
  return typeof code==='string'&&code.startsWith('mail_')&&Object.hasOwn(t,code)?t[code]:t.failure
}
function inboxRows(items,t,language){
  return items.map(item=>
    '<button type="button" data-mail="read" data-mail-id="'+escape(item.id)+'" class="mail-row" data-unread="'+!!item.unread+'">'+
    '<span class="mail-subject" dir="auto">'+(item.unread?'<span class="mail-sr">'+t.unread+' </span>':'')+
      (item.hasAttachments?'<span class="mail-sr">'+t.files+' </span>'+icon('clip'):'')+escape(item.subject||t.noSubject)+'</span>'+
    '<span class="mail-from" dir="auto">'+escape(item.from||t.noSender)+'</span>'+
    '<span class="mail-snippet" dir="auto">'+escape(item.snippet)+'</span>'+when(item.date,language)+'</button>'
  ).join('')
}
function accountList(accounts,t){
  return accounts.map(account=>'<div class="mail-account"><div><strong dir="ltr">'+escape(account.email)+'</strong>'+
    '<small>'+escape(t[account.provider]||t.imap)+(account.canSend?'':' · '+t.receiveOnly)+'</small>'+
    (account.provider!=='imap'&&(!account.canManage||!account.contacts)?'<small>'+t.grantHint+'</small>':'')+
    (account.error?'<small role="alert">'+reason(t,account.error)+'</small>':'')+'</div>'+
    (account.provider!=='imap'?button('reauthorize',t.updateGrant,{attrs:'data-mail-account="'+escape(account.id)+'"'}):'')+
    button('remove',t.remove,{attrs:'data-mail-account="'+escape(account.id)+'"'})+'</div>').join('')
}
function providers(t,configured){
  const row=provider=>{
    const manual=provider==='imap',ready=configured?.[provider]===true
    const mark=manual?icon('mail'):'<img src="'+mailMarks[provider]+'" alt="" draggable="false">'
    return '<button type="button" class="mail-provider" data-mail="'+provider+'">'+
      '<span class="mail-mark" aria-hidden="true">'+mark+'</span><span><strong>'+t[provider]+'</strong>'+
      '<small>'+(manual?'IMAP / SMTP':ready?t.syncHint:t.webHint)+'</small></span>'+
      '<span class="mail-entry-action">'+(manual?t.manual:ready?t.auth:t.openWeb)+icon(manual?'next':'external')+'</span></button>'
  }
  return '<div class="mail-intro"><p>'+(configured?.google||configured?.microsoft?t.accountHint:t.webOnlyHint)+'</p>'+
    row('google')+row('microsoft')+row('imap')+'</div>'
}
function setupHelp(t,configured){
  return '<section class="mail-intro mail-help"><p>'+t.setupHint+'</p>'+
    (configured?.google&&configured?.microsoft?'':'<p>'+t.webGuide+'</p>')+
    '<p>'+t.imapGuide+'</p><div class="mail-web-links">'+
    (configured?.google?button('google-web','Gmail',{glyph:'external'}):'')+
    (configured?.microsoft?button('microsoft-web','Outlook',{glyph:'external'}):'')+
    button('microsoft-work',t.workWeb,{glyph:'external'})+'</div>'+
    (configured?.google&&configured?.microsoft?'':'<details class="mail-advanced"><summary>'+t.advanced+'</summary>'+
      (configured?.google?'':'<p>'+t.googleGuide+'</p>'+button('google-custom',t.importGoogle))+
      (configured?.microsoft?'':'<p>'+t.microsoftGuide+'</p>'+button('microsoft-custom',t.useMicrosoft))+
    '</details>')+'</section>'
}
const field=(name,label,attributes)=>'<label class="mail-field"><span>'+label+'</span><input name="'+name+
  '" autocomplete="off" spellcheck="false" '+attributes+'></label>'
const submit=(text,glyph)=>'<button type="submit" class="mail-button mail-primary" data-mail="submit">'+icon(glyph)+text+'</button>'
function serverFields(t,type){
  const name=type.toUpperCase()
  return '<div class="mail-server">'+field(type+'Host',name+' '+t.host,'dir="ltr" maxlength="253" required')+
    field(type+'Port',t.port,'type="number" min="1" max="65535" value="'+(type==='imap'?993:465)+'" required')+
    '<label class="mail-field"><span>'+t.security+'</span><select name="'+type+'Secure" aria-label="'+name+' '+t.security+'">'+
    '<option value="tls">TLS</option><option value="starttls">STARTTLS</option></select></label></div>'
}
function serverForm(t){
  return '<form class="mail-form mail-setup" autocomplete="off" data-mail-form="imap">'+
    '<div class="mail-fields"><div class="mail-pair">'+field('email',t.email,'type="email" dir="ltr" maxlength="254" required')+
    field('user',t.user,'dir="auto" maxlength="320"')+'</div>'+
    field('password',t.password,'type="password" maxlength="4096" required')+serverFields(t,'imap')+
    '<label class="mail-check"><input type="checkbox" name="smtp">'+t.smtp+'</label>'+
    '<fieldset class="mail-smtp" disabled hidden>'+serverFields(t,'smtp')+'<small>'+t.sameLogin+'</small></fieldset></div>'+
    '<div class="mail-commands">'+submit(t.connect,'mail')+'</div></form>'
}
function clientForm(t){
  return '<form class="mail-form mail-client" autocomplete="off" data-mail-form="microsoft"><p>'+t.microsoftSetup+'</p>'+
    field('clientId',t.clientId,'dir="ltr" maxlength="128" required')+
    '<div class="mail-commands">'+submit(t.authorize,'next')+'</div></form>'
}
function composeForm(t,account){
  return '<form autocomplete="off" data-mail-form="compose" class="mail-form mail-compose">'+
    '<div class="mail-ident"><span>'+t.sender+'</span><bdi dir="ltr">'+escape(account.email)+'</bdi></div>'+
    field('to',t.to,'type="email" maxlength="254" dir="ltr" required placeholder="'+t.oneRecipient+'"')+
    field('subject',t.subject,'dir="auto" maxlength="200"')+
    '<textarea name="body" dir="auto" maxlength="20000" required aria-label="'+t.body+'" placeholder="'+t.body+'"></textarea>'+
    '<div class="mail-commands">'+submit(t.send,'send')+'</div></form>'+
    '<div class="mail-discard" role="group" aria-label="'+t.discardAsk+'" hidden><strong>'+t.discardAsk+'</strong>'+
    button('keep',t.keep)+button('discard',t.discard)+'</div>'
}
function fileSize(bytes,language){
  if(!Number.isSafeInteger(bytes)||bytes<0)return ''
  const unit=bytes>=1048576?2:bytes>=1024?1:0
  return (bytes/1024**unit).toLocaleString(language,{maximumFractionDigits:1})+' '+['B','KiB','MiB'][unit]
}
function fileShelf(t,language,message,account){
  const files=message.attachments||[]
  if(!files.length&&!message.fileListError&&!message.moreFiles)return ''
  const web=account.provider==='imap'?'':button('fileWeb',t.openWeb,{glyph:'external'})
  if(message.fileListError)return '<div class="mail-reconnect"><small>'+t.listFailed+'</small>'+button('reloadFiles',t.retryFile)+web+'</div>'
  const rows=files.map((file,index)=>{
    const ext=file.name.match(/\.([a-z0-9]{1,5})$/i)?.[1].toUpperCase()||''
    const color=/^PDF$/.test(ext)?'pdf':/^(?:XLSX?|CSV|ODS)$/.test(ext)?'sheet':/^(?:ZIP|RAR|7Z|TAR|GZ)$/.test(ext)?'zip':'doc'
    const size=fileSize(file.size,language)
    const attrs='data-index="'+index+'"'
    const subtitle=file.error?reason(t,file.error):[file.saved&&t.savedFile,size&&(file.approximate?'≈ ':'')+size].filter(Boolean).join(' · ')
    const save=button('download',file.failed?t.retryFile:t.download,{glyph:'download',attrs,compact:!!file.saved&&!file.failed})
    const actions=file.error?web:(file.saved?button('showFile',t.showFile,{glyph:'folder',attrs}):'')+save
    return '<div class="mail-file"><span class="mail-file-mark" data-kind="'+color+'">'+(ext||icon('clip'))+'</span>'+
      '<div class="mail-file-info"><bdi title="'+escape(file.name)+'">'+escape(file.name)+'</bdi>'+
      (subtitle?'<small>'+escape(subtitle)+'</small>':'')+'</div>'+actions+'</div>'
  })
  return '<details class="mail-files"'+(message.foldFiles?'':' open')+'><summary>'+icon('clip')+t.files+' · '+files.length+
    (message.moreFiles?'+':'')+icon('next')+'</summary>'+rows.join('')+
    (message.moreFiles?'<div class="mail-reconnect"><small>'+t.moreFiles+'</small>'+web+'</div>':'')+'</details>'
}
function messageHTML(t,language,message,account,alert){
  return '<article class="mail-reader"><h3 dir="auto">'+escape(message.subject||t.noSubject)+'</h3>'+
    '<div class="mail-byline"><strong dir="auto">'+escape(message.from||t.noSender)+'</strong>'+when(message.date,language,true)+'</div>'+
    '<div class="mail-byline"><span>'+t.receivedBy+' · <bdi dir="ltr">'+escape(account.email)+'</bdi></span>'+
    (alert?button('dismiss',t.dismiss,{glyph:'clear'}):'')+'</div>'+
    (message.localOnly?'<div class="mail-reconnect"><small>'+t.localRead+'</small>'+
      (account.provider!=='imap'?button('reauthorize',t.updateGrant,{attrs:'data-mail-account="'+escape(account.id)+'"'}):'')+'</div>':'')+
    fileShelf(t,language,message,account)+
    '<div class="mail-text" dir="auto"></div></article>'
}
function serverOptions(form){
  const controls=form.elements
  const options={provider:'imap',email:controls.email.value.trim(),user:controls.user.value.trim(),password:controls.password.value}
  controls.password.value=''
  for(const type of controls.smtp.checked?['imap','smtp']:['imap']){
    options[type+'Host']=controls[type+'Host'].value.trim()
    options[type+'Port']=Number(controls[type+'Port'].value)
    options[type+'Secure']=controls[type+'Secure'].value==='tls'
  }
  return options
}

// The island updates on every workspace snapshot. Keep forms and the reader mounted
// while typing, selecting text or receiving unrelated account changes.
export function mountMail(el,{language='en-US',api,back,target,state}){
  const t=mailCopy(language),lifetime=new AbortController(),{signal}=lifetime
  const find=selector=>el.querySelector(selector)
  const listen=(type,callback)=>el.addEventListener(type,callback,{signal})
  const accounts=()=>state?.accounts??[]
  const active=()=>accounts().find(account=>account.id===accountId)
  const secure=()=>state?.secure===true&&!state.locked
  let page='inbox',accountId=target?.accountId??accounts()[0]?.id,removing,message,job,leaving,signature=''
  const isLogin=()=>job?.op==='authorize'||job?.op==='connect'
  let scroll=0,returnId
  let editor,people,translation,showTranslation=false,txOpen=false,contactLimit=60,addFrom='accounts'
  const selection=defaults(language,state?.microsoftTranslator)
  function forget(item){
    if(item?.viewId)void Promise.resolve(api.mail('forget',{viewId:item.viewId})).catch(()=>{})
  }
  function clearDetail(){
    forget(message)
    message=editor=people=translation=undefined
    showTranslation=txOpen=false
  }
  const stamp=()=>JSON.stringify([page,accountId,state?.accounts,state?.items,state?.configured,state?.checkSeconds])
  const home='<button type="button" data-mail="home" class="simulate footer-action bottom-shelf mail-home">'+icon('home')+t.home+'</button>'
  function tell(text='',failed=false){
    const line=find('.mail-live')
    if(!line)return
    line.hidden=!text
    line.setAttribute('role',failed?'alert':'status')
    line.textContent=text
  }
  function inbox(account){
    const items=(state.items??[]).filter(item=>item.accountId===account.id)
    const select=accounts().length>1?'<select class="mail-select" aria-label="'+t.accounts+'">'+accounts().map(row=>
      '<option value="'+escape(row.id)+'"'+(row.id===account.id?' selected':'')+'>'+escape(row.email)+'</option>'
    ).join('')+'</select>':'<span class="mail-address" dir="ltr">'+escape(account.email)+'</span>'
    const row='<div class="mail-filter">'+select+
      button('add',t.accountAdd,{glyph:'add'})+
      (account.busy?'<span role="status">'+t.refreshing+'</span>':!account.canSend?'<span>'+t.receiveOnly+'</span>':
        !account.error&&state.checkSeconds?'<small class="mail-period">'+(state.checkSeconds===30?t.cadence:t.alertsOff)+'</small>':'')+'</div>'
    return row+(account.error?'<p class="mail-error" role="alert">'+reason(t,account.error)+'</p>':'')+
      (items.length?inboxRows(items,t,language):'<div class="mail-blank">'+icon('mail')+t.empty+'</div>')
  }
  // Clear sensitive DOM values even if a detached input is still referenced by a pending event.
  function clearPrivateText(){
    for(const field of el.querySelectorAll('[name="password"],[data-mail-form="compose"] input,[data-mail-form="compose"] textarea'))field.value=''
    const text=find('.mail-text')
    if(text)text.textContent=''
    const list=find('.mail-directory')
    if(list)list.textContent=''
  }
  function render(focus=false){
    if(signal.aborted)return
    signature=secure()?stamp():''
    const account=active()
    let title=t[page],contents='',actions='',previous='',shelf=''
    if(!secure()){
      title=t.inbox
      contents='<div class="mail-blank" role="status">'+(state?.locked?t.mail_locked:t.mail_storage)+'</div>'
    }else if(page==='inbox'&&account){
      actions=button('refresh',t.refresh,{glyph:'refresh',compact:true,attrs:account.busy?'disabled':''})+
        button('accounts',t.manage,{glyph:'manage'})+
        button('contacts',t.contacts,{glyph:'accounts'})+
        button('compose',t.compose,{glyph:'compose',primary:true,attrs:account.canSend?'':'disabled title="'+t.setSmtp+'"'})
      contents=inbox(account)
    }else{
      if(page!=='add'||accounts().length)previous=button('back',t.back,{glyph:'back',compact:true})
      if(page==='accounts'){
        actions=button('add',t.add,{glyph:'add'})
        contents=accountList(accounts(),t)+(accounts().some(row=>!row.canSend)?'<p class="mail-tip">'+t.setSmtp+'</p>':'')
      }else if(page==='remove'){
        contents='<section class="mail-confirm"><p>'+t.removeAsk+'</p><strong dir="ltr">'+escape(removing.email)+'</strong>'+
          '<div class="mail-commands">'+button('back',t.cancel)+button('confirm',t.remove)+'</div></section>'
      }else if(page==='add'){
        actions=button('setup',t.setup)
        contents=providers(t,state.configured)
      }else if(page==='setup')contents=setupHelp(t,state.configured)
      else if(page==='imap')contents=serverForm(t)
      else if(page==='microsoft')contents=clientForm(t)
      else if(page==='compose'){
        if(editor)title=t[editor.mode]
        actions=button('contacts',t.contacts,{glyph:'accounts'})
        contents=composeForm(t,account)
      }
      else if(page==='read'&&message){
        const disabled=account.canSend?'':'disabled title="'+t.setSmtp+'"'
        actions=button('translateMenu',t.translate,{glyph:'translate',attrs:'aria-expanded="'+txOpen+'"'+(!message.body?' disabled':'')})+
          button('reply',t.reply,{glyph:'reply',attrs:disabled})+
          button('forward',t.forward,{glyph:'forward',attrs:disabled})+
          button('trash',t.trash,{glyph:'trash'})
        if(txOpen)shelf=translator(t,language,selection,button,showTranslation,!!translation,state?.microsoftTranslator)
        const alert=state.alerts?.some(item=>item.accountId===account.id&&item.id===message.id)
        contents=messageHTML(t,language,message,account,alert)
      }
    }
    const selected=find('.mail-scroll')
    const offset=page==='inbox'?(selected&&find('[data-mail-view="inbox"]')?selected.scrollTop:scroll):0
    const selectedId=el.ownerDocument?.activeElement?.dataset?.mailId
    clearPrivateText()
    el.innerHTML='<section class="mail-panel platter" data-mail-view="'+page+'" aria-label="'+title+'">'+
      '<header class="mail-bar top-shelf">'+previous+'<h2 tabindex="-1">'+title+'</h2>'+actions+'</header>'+shelf+
      (secure()&&account&&['inbox','compose'].includes(page)?contactsPane(t,account,button,escape):'')+
      '<div class="mail-scroll list-scroll"'+(page==='read'?' tabindex="0"':'')+'>'+contents+'</div>'+
      '<div class="mail-status"><p class="mail-live" role="status" hidden></p>'+
      '<button type="button" data-mail="cancel" class="mail-button" hidden>'+t.cancel+'</button></div></section>'+home
    if(page==='read'&&message&&secure())renderBody(find('.mail-text'),message,showTranslation&&translation,
      message.bodyTooLarge?t.longBody:t.noBody)
    if(page==='compose'&&editor&&secure()){
      for(const field of ['to','subject','body'])find('[name="'+field+'"]').value=editor[field]
      const first=find(!editor.to?'[name="to"]':'textarea')
      first?.focus({preventScroll:true})
      if(editor.to)first?.setSelectionRange(0,0)
      focus=false
    }
    if(page==='inbox')find('.mail-scroll').scrollTop=offset
    const id=focus?returnId:selectedId
    const row=page==='inbox'&&id&&Array.from(el.querySelectorAll('[data-mail-id]')).find(node=>node.dataset.mailId===id)
    if(row)row.focus({preventScroll:true})
    else if(focus)(find('.mail-form input')??find('.mail-bar h2')).focus({preventScroll:true})
  }
  function go(next,feedback){
    if(page==='inbox')scroll=find('.mail-scroll')?.scrollTop||0
    if(next!=='read'&&!(next==='compose'&&editor))clearDetail()
    if(next!=='compose')editor=undefined
    people=undefined
    if(next!=='remove')removing=undefined
    leaving=undefined
    page=next==='inbox'&&!accounts().length?'add':next
    render(true)
    if(feedback)tell(feedback)
  }
  function busy(value){
    const area=find('.mail-scroll')
    area.setAttribute('aria-busy',String(value))
    area.inert=value
    find('.mail-bar').inert=value
    const extra=find('.mail-translator')
    if(extra)extra.inert=value
    find('[data-mail="home"]').disabled=value
    const cancel=find('[data-mail="cancel"]')
    cancel.hidden=!(value&&(isLogin()||job?.op==='download'))
    if(!cancel.hidden)cancel.focus({preventScroll:true})
  }
  function cancelLogin(){
    if(!isLogin())return
    job=undefined
    try{Promise.resolve(api.mail('cancel',{})).catch(()=>{})}catch{/* The pending reply is already invalidated. */}
  }
  async function run(op,fields,progress,success,onError){
    if(job||signal.aborted||!secure())return
    const request={op}
    job=request
    busy(true)
    tell(progress)
    let reply
    try{reply=await api.mail(op,fields)}catch{/* Never display API exception text. */}
    if(signal.aborted||request!==job){forget(reply?.message);return}
    job=undefined
    busy(false)
    if(reply?.view)state=reply.view
    if(!secure()){update(state);return}
    if(reply?.ok!==true){
      const error=reply?.error
      if(error==='mail_locked')return update({locked:true})
      if(page==='inbox')render()
      onError?.(error)
      tell(op==='send'&&(!error||error==='mail_offline')?t.mail_send:
        op==='translate'&&error==='mail_large'?t.translationLimit:reason(t,error),error!=='mail_cancelled')
      if(op==='connect')find('[name="password"]')?.focus()
      return
    }
    success(reply)
  }
  function openMessage(id){
    const source=accountId
    returnId=id
    return run('read',{accountId:source,id},t.reading,reply=>{
      const item=reply.message
      if(!active()||source!==accountId||!item||item.id!==id||item.accountId!==source||typeof item.body!=='string'){
        tell(t.mail_missing,true)
        return
      }
      message={...item,attachments:item.attachments?.map(file=>({...file}))}
      go('read')
    })
  }
  function fileAction(op,index){
    if(page!=='read'||!message?.attachments?.[index])return
    const file=message.attachments[index]
    if(file.error||op==='showFile'&&!file.saved)return
    const top=find('.mail-scroll').scrollTop
    const redraw=()=>{
      render()
      find('.mail-scroll').scrollTop=top
      find('[data-mail="'+(file.saved&&!file.failed?'showFile':'download')+'"][data-index="'+index+'"]')?.focus({preventScroll:true})
    }
    void run(op,{accountId,id:message.id,viewId:message.viewId,index},op==='download'?t.savingFile:'',reply=>{
      if(op==='showFile'){tell();return}
      Object.assign(file,{saved:true,failed:false,size:reply.size,approximate:false})
      redraw()
      tell(t.savedFile+' · '+file.name)
    },error=>{
      if(error==='mail_cancelled')return
      if(op==='showFile')file.saved=false
      file.failed=true
      if(error==='mail_file_large')file.error=error
      redraw()
    })
  }
  function connected(reply){
    accountId=reply.id??accounts().at(-1)?.id
    if(!active())accountId=accounts()[0]?.id
    scroll=0
    go('inbox',t.connected)
  }
  function showContacts(){
    const box=find('.mail-people')
    if(!box||!people)return
    const query=box.querySelector('input')
    box.hidden=false
    find('.mail-scroll').hidden=true
    find('.mail-directory').innerHTML=contactRows(people,query.value,t,escape,button,contactLimit)
    query.focus({preventScroll:true})
  }
  function closeContacts(){
    if(!people)return
    people=undefined
    const box=find('.mail-people')
    box.hidden=true
    box.querySelector('input').value=''
    find('.mail-directory').replaceChildren()
    find('.mail-scroll').hidden=false
    tell()
    find('[data-mail="contacts"]')?.focus()
  }
  function leave(home=false){
    if(people){closeContacts();if(!home)return}
    const compose=find('[data-mail-form="compose"]')
    if(compose&&Array.from(compose.elements).some(input=>input.value)){
      leaving=typeof home==='object'?home:home?'home':'inbox'
      const ask=find('.mail-discard')
      ask.hidden=false
      compose.inert=true
      find('[data-mail="keep"]').focus()
      return
    }
    if(typeof home==='object'){navigate(home,true);return}
    if(home){clearPrivateText();back();return}
    const previous={remove:'accounts',imap:'add',microsoft:'setup',setup:'add',add:addFrom}
    if(page==='add'&&!accounts().length){back();return}
    go(page==='compose'&&message?'read':previous[page]??'inbox')
  }
  function navigate(dest,confirmed=false){
    if(signal.aborted||!secure()||job)return
    if(page==='compose'&&!confirmed){leave(dest);return}
    if(dest?.accountId&&accounts().some(acc=>acc.id===dest.accountId))accountId=dest.accountId
    go('inbox')
    if(dest?.id&&dest.accountId===accountId)void openMessage(dest.id)
  }

  el.addEventListener('toggle',event=>{
    if(message&&event.target.matches?.('details.mail-files'))message.foldFiles=!event.target.open
  },{capture:true,signal})
  listen('click',event=>{
    const control=event.target.closest('button[data-mail]')
    if(!control||control.disabled||signal.aborted)return
    const action=control.dataset.mail
    if(job){
      if(action==='cancel'&&isLogin()){cancelLogin();busy(false);tell(t.mail_cancelled)}
      else if(action==='cancel'&&job.op==='download'&&message)
        void Promise.resolve(api.mail('cancelDownload',{viewId:message.viewId})).catch(()=>{})
      return
    }
    if(action==='home'){leave(true);return}
    if(!secure())return
    if(people&&!['closeContacts','contacts','person','moreContacts','reauthorize'].includes(action))closeContacts()
    switch(action){
      case 'back':leave();break
      case 'keep':
        leaving=undefined
        find('.mail-discard').hidden=true
        find('[data-mail-form="compose"]').inert=false
        find('textarea').focus()
        break
      case 'discard':
        if(leaving==='home'){clearPrivateText();back()}
        else if(typeof leaving==='object')navigate(leaving,true)
        else if(leaving)go('inbox')
        break
      case 'add':addFrom=page==='inbox'?'inbox':'accounts';go(action);break
      case 'accounts':case 'imap':case 'setup':go(action);break
      case 'compose':
        if(active()?.canSend)go('compose')
        break
      case 'contacts':
        if(people){closeContacts();break}
        void run('contacts',{accountId},t.contactLoading,result=>{
          people=result.contacts||[]
          contactLimit=60
          showContacts()
          tell(result.contactError?t.contactsOffline:result.truncated?t.contactLimit:'',!!result.contactError)
        })
        break
      case 'moreContacts':contactLimit+=60;showContacts();break
      case 'closeContacts':closeContacts();break
      case 'person':{
        const entry=people?.[Number(control.dataset.index)]
        if(!entry||!active()?.canSend){tell(t.setSmtp);break}
        closeContacts()
        if(page!=='compose')go('compose')
        find('[name="to"]').value=entry.email
        if(editor)editor.replyId=null
        find('[name="subject"]').focus()
        break
      }
      case 'reauthorize':{
        const item=accounts().find(account=>account.id===control.dataset.mailAccount)
        if(!item||item.provider==='imap')break
        // The native browser flow must not destroy a partially written draft.
        if(page==='compose'){
          closeContacts()
          void run('authorize',{provider:item.provider,accountId:item.id},t.waiting,()=>tell(t.connected))
        }else void run('authorize',{provider:item.provider,accountId:item.id},t.waiting,connected)
        break
      }
      case 'reply':case 'forward':
        if(page!=='read'||!message||!active()?.canSend)break
        editor=draftFor(action,message,t,language)
        go('compose',[action==='forward'?t.bodyOnly:!editor.to?t.wrongRecipient:'',editor.truncated?t.truncated:''].filter(Boolean).join(' '))
        break
      case 'trash':
        if(page!=='read'||!message)break
        if(active().provider!=='imap'&&active().canManage===false){go('accounts',t.mail_grant);break}
        void run('trash',{accountId,id:message.id},t.trashing,()=>go('inbox',t.trashed))
        break
      case 'download':case 'showFile':fileAction(action,Number(control.dataset.index));break
      case 'reloadFiles':if(page==='read'&&message?.fileListError)void openMessage(message.id);break
      case 'fileWeb':
        if(page==='read'&&message)void run('webmail',{provider:active().provider},'',()=>tell(t.webOpened))
        break
      case 'link':
        if(page==='read'&&message)void run('link',{accountId,id:message.id,index:Number(control.dataset.index)},'',()=>tell())
        break
      case 'translateMenu':
        txOpen=!txOpen
        if(!txOpen)showTranslation=false
        render()
        break
      case 'translate':
        if(!message||!txOpen||page!=='read')break
        void run('translate',{accountId,id:message.id,...selection},t.translating,reply=>{
          translation=reply.translation
          showTranslation=true
          message.foldFiles=true
          render()
        })
        break
      case 'original':
        showTranslation=!showTranslation
        render()
        break
      case 'remove':
        removing=accounts().find(item=>item.id===control.dataset.mailAccount)
        if(removing)go('remove')
        break
      case 'confirm':
        if(page!=='remove'||!removing)return
        void run('remove',{accountId:removing.id},t.removing,()=>{
          if(!active())accountId=accounts()[0]?.id
          go(accounts().length?'accounts':'add',t.removed)
        })
        break
      case 'google':case 'microsoft':
        if(state.configured?.[action])void run('authorize',{provider:action},t.waiting,connected)
        else void run('webmail',{provider:action},'',()=>tell(t.webOpened))
        break
      case 'google-web':case 'microsoft-web':case 'microsoft-work':
        if(page==='setup')void run('webmail',{provider:action==='microsoft-work'?'microsoftWork':action.split('-')[0]},'',()=>tell(t.webOpened))
        break
      case 'google-custom':
        if(page==='setup')void run('authorize',{provider:'google',custom:true},t.waiting,connected)
        break
      case 'microsoft-custom':
        if(page==='setup')go('microsoft')
        break
      case 'refresh':void run('refresh',{accountId},t.refreshing,()=>go('inbox'));break
      case 'read':void openMessage(control.dataset.mailId);break
      case 'dismiss':
        if(page==='read'&&message)void run('dismiss',{accountId,id:message.id},'',()=>{
          control.remove()
          tell()
        })
        break
    }
  })
  listen('input',event=>{
    if(people&&event.target.matches('.mail-search input')){
      contactLimit=60
      showContacts()
      find('.mail-directory').scrollTop=0
    }
  })
  listen('change',event=>{
    if(job||!secure())return
    const input=event.target
    if(input.dataset?.translation&&Object.hasOwn(selection,input.dataset.translation)){
      selection[input.dataset.translation]=input.value
    }else if(input.matches('.mail-select')){
      if(!accounts().some(item=>item.id===input.value))return
      accountId=input.value
      returnId=undefined
      render()
      find('.mail-scroll').scrollTop=0
      find('.mail-select').focus()
    }else if(input.name==='smtp'){
      const block=find('.mail-smtp')
      block.hidden=block.disabled=!input.checked
      if(input.checked)find('[name="smtpHost"]').focus()
    }else if(input.name==='imapSecure'||input.name==='smtpSecure'){
      const service=input.name.slice(0,4)
      const port=input.form.elements[service+'Port']
      const defaults=service==='imap'?[993,143]:[465,587]
      if(!port.value||defaults.includes(Number(port.value)))port.value=String(defaults[input.value==='tls'?0:1])
    }
  })
  listen('submit',event=>{
    const form=event.target
    if(!form.dataset.mailForm)return
    event.preventDefault()
    if(job||!secure()||leaving||signal.aborted||form.dataset.mailForm!==page)return
    const controls=form.elements
    if(page==='imap'){
      void run('connect',serverOptions(form),t.connecting,connected)
    }else if(page==='microsoft'){
      const clientId=controls.clientId.value.trim()
      if(!clientId){tell(t.mail_invalid,true);return}
      void run('authorize',{provider:'microsoft',clientId,custom:true},t.waiting,connected)
    }else if(page==='compose'&&active()?.canSend){
      const to=controls.to.value.trim(),subject=controls.subject.value.trim(),body=controls.body.value
      if(!/^[^\s<>,;@]+@[^\s<>,;@]+$/.test(to)||!body.trim()){tell(t.mail_invalid,true);return}
      if(subject.length>200||body.length>20000){tell(t.mail_large,true);return}
      void run('send',{accountId,to,subject,body,...(editor?.replyId&&{replyId:editor.replyId})},t.sending,()=>go('inbox',t.sent))
    }
  })
  listen('keydown',event=>{
    if(event.isComposing||event.keyCode===229)return
    if(page==='compose'&&event.key==='Enter'&&event.target.tagName==='INPUT')event.preventDefault()
    if(event.key!=='Escape'||(page==='inbox'&&!job&&!people))return
    event.stopPropagation()
    event.preventDefault()
    if(people&&!job)closeContacts()
    else if(isLogin()||job?.op==='download')find('[data-mail="cancel"]').click()
    else if(leaving)find('[data-mail="keep"]').click()
    else if(!job)leave()
  })

  function update(next){
    if(signal.aborted)return
    state=next
    if(!secure()){
      cancelLogin()
      clearDetail()
      job=removing=leaving=accountId=returnId=undefined
      if(state?.locked)target=undefined
      page='inbox'
      signature=''
      render()
      return
    }
    if(!active()&&accountId){
      if(page==='compose'||page==='read'||people||job){
        clearDetail()
        job=leaving=undefined
        page='inbox'
      }
      accountId=undefined
    }
    accountId??=accounts()[0]?.id
    if(job||people)return
    if(page==='remove'&&!accounts().some(item=>item.id===removing?.id)){
      removing=undefined
      page='accounts'
    }
    if(!accounts().length&&['accounts','inbox'].includes(page))page='add'
    if(page==='compose'||page==='read'||page==='imap'||page==='microsoft'||page==='remove')return
    if(signature!==stamp())render()
    if(target?.id&&target.accountId===accountId){
      const {id}=target
      target=undefined
      void openMessage(id)
    }
  }
  update(state)
  return {
    update,navigate,
    get editing(){return !signal.aborted&&(!!job||!!people||['compose','imap','remove','microsoft'].includes(page))},
    destroy(){
      if(signal.aborted)return
      lifetime.abort()
      cancelLogin()
      clearDetail()
      job=state=target=removing=undefined
      signature=''
      if(find('.mail-panel')){clearPrivateText();el.replaceChildren()}
    }
  }
}
