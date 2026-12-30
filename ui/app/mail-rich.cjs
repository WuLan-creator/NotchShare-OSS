'use strict'

// Parse untrusted HTML offline. Only a small, typed layout tree crosses IPC.
// Links stay in the main process. There is no live mail document, remote image,
// form, style sheet, CSS URL, inline handler, or navigation in the renderer.
const {createRequire}=require('node:module')
const path=require('node:path')
const allowed=new Set('div p span b strong i em small u s code pre h1 h2 h3 h4 h5 h6 br hr ul ol li blockquote table thead tbody tfoot tr th td a sup sub'.split(' '))
const ignore=new Set('head meta base link style title script noscript template form input button textarea select object embed iframe frame frameset svg math video audio canvas source track picture'.split(' '))
const aliases={center:'div',section:'div',article:'div',header:'div',footer:'div',main:'div',font:'span'}
const color=/^(?:#[\da-f]{3,4}|#[\da-f]{6}(?:[\da-f]{2})?|rgba?\([\d., %]+\)|black|white|blue|red|gray|grey|green|transparent|navy|teal|maroon|silver)$/i
const spacing=/^(?:0|(?:[1-9]|1\d|2[0-4])px)(?: (?:0|(?:[1-9]|1\d|2[0-4])px)){0,3}$/
const rules={
  color,'background-color':color,'font-size':/^(?:1[0-9]|2[0-9]|3[0-2])px$/,
  'font-weight':/^(?:[1-9]00|bold|normal)$/,'font-style':/^(?:normal|italic)$/,
  'text-align':/^(?:left|right|center|start|end|justify)$/,
  'text-decoration':/^(?:underline|line-through|none)$/,
  'vertical-align':/^(?:top|bottom|middle|baseline)$/,
  'border-radius':spacing,padding:spacing,
  border:/^[1-3]px (?:solid|dashed|dotted) #[a-f\d]{3,8}$/i,
  display:/^(?:block|inline-block|inline)$/
}
function format(node){
  const attrs=node.attribs||{}
  const props={}
  const set=(name,val)=>{
    if(typeof val==='string'&&val.length<=54&&Object.hasOwn(rules,name)&&rules[name].test(val))props[name]=val
  }
  set('text-align',node.name==='center'?'center':attrs.align)
  set('color',attrs.color)
  set('background-color',attrs.bgcolor)
  for(const decl of (attrs.style||'').slice(0,2048).split(';')){
    const [name,value]=decl.toLowerCase().split(':',2).map(s=>s.trim())
    if(!value)continue
    if((name==='display'&&value.startsWith('none'))||(name==='visibility'&&value.startsWith('hidden'))||
       (name==='mso-hide'&&value.startsWith('all'))||(name==='opacity'&&value==='0'))return null
    set(name==='background'?'background-color':name,value.replace(/\s*!important$/,''))
  }
  return props
}
let parse
function layout(html){
  if(typeof html!=='string'||!html||Buffer.byteLength(html)>256*1024)return {}
  const links=[]
  let count=0,visible=false
  function walk(node,depth){
    if(++count>5000||depth>36)throw Error('large')
    if(node.type==='text'){
      const data=node.data.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu,'')
      if(data.trim())visible=true
      return data
    }
    if(node.type!=='tag'||ignore.has(node.name)||Object.hasOwn(node.attribs||{},'hidden'))return
    const style=format(node)
    if(!style)return
    if(node.name==='img'){
      const alt=node.attribs.alt?.trim().slice(0,100)
      if(alt&&node.attribs.width!=='1'&&node.attribs.height!=='1')return {tag:'small',children:[alt]}
      return
    }
    const tag=allowed.has(node.name)?node.name:Object.hasOwn(aliases,node.name)?aliases[node.name]:'span'
    const children=node.children.map(child=>walk(child,depth+1)).filter(Boolean)
    if(!children.length&&!['hr','br','td','th'].includes(tag))return
    const result={tag,children}
    if(Object.keys(style).length)result.style=style
    if(['td','th'].includes(tag)&&/^[2-9]$/.test(node.attribs.colspan))result.colSpan=Number(node.attribs.colspan)
    if(tag==='a'&&links.length<80){
      const href=node.attribs.href
      if(href&&href.length<=2048){
        try{
          const url=new URL(href)
          if(url.protocol==='https:'&&!url.username&&!url.password&&url.href.length<=2048){
            result.link=links.push(url.href)-1
            result.host=url.host
          }
        }catch{/* Render a non-actionable label. */}
      }
    }
    return result
  }
  try{
    if(!parse){
      const app=createRequire(path.resolve(__dirname,'../eisland/package.json'))
      const load=createRequire(app.resolve('mailparser'))
      parse=createRequire(load.resolve('html-to-text'))('htmlparser2').parseDocument
    }
    const rich=parse(html,{decodeEntities:true}).children.map(node=>walk(node,0)).filter(Boolean)
    if(!visible||Buffer.byteLength(JSON.stringify(rich))>512*1024)return {}
    return {rich,...(links.length&&{links})}
  }catch{return {}} // Keep the readable plain part for unusual or very deep layouts.
}
module.exports={layout}
