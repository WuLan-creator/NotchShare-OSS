/* NotchShare · GPL-3.0-or-later */
// Layout data is a bounded allowlist from the main process. Never parse sender
// markup in Chromium. No src, href, event attributes, forms or custom elements.
const tags=new Set('div p span b strong i em small u s code pre h1 h2 h3 h4 h5 h6 br hr ul ol li blockquote table thead tbody tfoot tr th td a sup sub'.split(' '))
const styles=new Set('color background-color font-size font-weight font-style text-align text-decoration vertical-align border-radius padding border display'.split(' '))
export function renderBody(container,message,translation,empty){
  container.textContent=translation||message.body||empty
  if(!container.ownerDocument||!Array.isArray(message.rich)||translation)return
  const doc=container.ownerDocument
  function node(block){
    if(typeof block==='string')return doc.createTextNode(block)
    if(!tags.has(block?.tag)||!Array.isArray(block.children))return doc.createTextNode('')
    const link=block.tag==='a'&&Number.isInteger(block.link)
    const el=doc.createElement(link?'button':block.tag==='a'?'span':block.tag)
    if(link){
      el.type='button'
      el.dataset.mail='link'
      el.dataset.index=String(block.link)
      el.title=block.host
    }
    if(block.colSpan&&['th','td'].includes(block.tag))el.colSpan=block.colSpan
    for(const [key,value] of Object.entries(block.style??{})){
      if(styles.has(key)&&typeof value==='string'&&!/[\\;{}@]|url|var\(/i.test(value))el.style.setProperty(key,value)
    }
    el.append(...block.children.map(node))
    return el
  }
  const fragment=doc.createDocumentFragment()
  fragment.append(...message.rich.map(node))
  if(fragment.textContent.trim()){
    container.classList.add('mail-rich')
    container.replaceChildren(fragment)
  }
}

const codes=['zh-CN','zh-TW','en','ja','ko','ru','de','es','fr','it','pt','ar']
export function defaults(language,microsoft){
  return {engine:microsoft?'microsoft':'mymemory',from:'auto',to:codes.includes(language)?language:language?.startsWith('ja')?'ja':'en'}
}
export function translator(t,language,selection,button,shown,translated,microsoft){
  const engines={...(microsoft&&{microsoft:'Microsoft'}),mymemory:'MyMemory',google:'Google'}
  const names=new Intl.DisplayNames([language],{type:'language',languageDisplay:'standard'})
  const langs=Object.fromEntries(codes.map(code=>[code,names.of(code)]))
  const select=(key,label,entries)=>'<select data-translation="'+key+'" aria-label="'+label+'">'+
    Object.entries(entries).map(([id,value])=>'<option value="'+id+'"'+
      (selection[key]===id?' selected':'')+'>'+value+'</option>').join('')+'</select>'
  return '<section class="mail-translator"><div>'+select('engine',t.engine,engines)+
    select('from',t.source,{auto:t.auto,...langs})+'<span aria-hidden="true">→</span>'+select('to',t.target,langs)+
    button('translate',t.translate,{primary:true})+'</div><div class="mail-tx-help"><small>'+t.share+'</small>'+
    (translated?button('original',shown?t.original:t.translated):'')+'</div></section>'
}
export function contactsPane(t,account,button,escape){
  return '<section class="mail-people" hidden>'+
    '<div class="mail-search"><input type="search" autocomplete="off" aria-label="'+t.contactHint+
    '" placeholder="'+t.contactHint+'">'+button('closeContacts',t.back,{glyph:'clear',compact:true})+'</div>'+
    (account.provider==='imap'?'<p class="mail-tip">'+t.recentHint+'</p>':!account.contacts?
      '<div class="mail-reconnect"><small>'+t.grantHint+'</small>'+button('reauthorize',t.updateGrant,
        {attrs:'data-mail-account="'+escape(account.id)+'"'})+'</div>':'')+
    '<div class="mail-directory"></div></section>'
}
export function contactRows(contacts,query,t,escape,button,limit){
  const text=query.toLowerCase().trim()
  const list=contacts.map((entry,index)=>({...entry,index})).filter(person=>
    !text||(person.name+' '+person.email).toLowerCase().includes(text))
  let html='',group
  for(const entry of list.slice(0,limit)){
    const title=entry.recent?t.recent:t.addressBook
    if(group!==title){html+='<h4>'+title+'</h4>';group=title}
    const name=entry.name&&entry.email!==entry.name?entry.name:entry.email
    html+='<button class="mail-person" type="button" data-mail="person" data-index="'+entry.index+'">'+
      '<span aria-hidden="true">'+escape(Array.from(name)[0]?.toUpperCase())+'</span><bdi>'+
      escape(name)+'</bdi>'+(name!==entry.email?'<small dir="ltr">'+escape(entry.email)+'</small>':'')+'</button>'
  }
  if(list.length>limit)html+=button('moreContacts',t.moreContacts)
  return html||'<p class="mail-tip">'+t.contactEmpty+'</p>'
}
export function draftFor(mode,message,t,language){
  const reply=mode==='reply'
  const subject=(reply?/^\s*re\s*:/i.test(message.subject):/^\s*fwd?\s*:/i.test(message.subject))?
    message.subject:(reply?'Re: ':'Fwd: ')+message.subject
  const date=message.date?new Date(message.date).toLocaleString(language):''
  const quote=reply?'':('\n\n—— '+t.forwarded+' ——\n'+message.from+' · '+date+'\n'+message.subject+'\n\n'+message.body)
  return {mode,to:reply?message.replyTo||'':'',subject:subject.slice(0,200),body:quote.slice(0,19000),
    truncated:quote.length>19000||subject.length>200,replyId:reply?message.id:null}
}
