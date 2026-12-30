'use strict'
// A click authorizes only the selected service and only the opened body.
// No mailbox credential, device, cookies, HTML, sender, subject or file is forwarded.
const languages=new Set(['en','zh-CN','zh-TW','ja','ko','de','fr','ru','es','it','pt','ar'])
const fail=code=>{throw Error(code)}
const clean=s=>s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/gu,'')
async function request(url,form,fetch,signal,headers){
  const response=await fetch(url,{method:'POST',headers:headers||{'Content-Type':'application/x-www-form-urlencoded;charset=UTF-8'},
    body:form.toString(),credentials:'omit',cache:'no-store',redirect:'error',signal})
  if(response.redirected||response.status!==200||!response.body){
    await response.body?.cancel()
    fail(response.status===429?'mail_quota':'mail_translate')
  }
  const bytes=[]
  let size=0
  for await(const block of response.body){
    if((size+=block.length)>512*1024)fail('mail_large')
    bytes.push(block)
  }
  return JSON.parse(Buffer.concat(bytes).toString('utf8'))
}
function microsoftReady(config){
  return typeof config?.key==='string'&&/^[\x21-\x7e]{1,512}$/.test(config.key)&&
    (!config.region||/^[a-z0-9-]{1,64}$/i.test(config.region))
}
const msLanguage=language=>({'zh-CN':'zh-Hans','zh-TW':'zh-Hant'})[language]||language
async function translate(body,{engine,from,to},{fetch=globalThis.fetch,signal,microsoft}={}){
  if(!['google','mymemory','microsoft'].includes(engine)||!languages.has(to)||from!=='auto'&&!languages.has(from))fail('mail_invalid')
  if(engine==='microsoft'&&!microsoftReady(microsoft))fail('mail_translate')
  if(!body.trim())fail('mail_missing')
  if(body.length>20000||engine==='mymemory'&&body.length>5000)fail('mail_large')
  if(from===to)return body
  // A translation service will process the message. Reduce incidental exposure
  // of verification codes, addresses and tracking URLs in the plain alternative.
  const privateParts=[]
  const safe=body.replace(/https?:\/\/[^\s<>"']+|[^\s@<>]{1,80}@[\w.-]{1,255}\.[a-z]{2,}|\b\d{4,8}\b/giu,
    part=>'⟦'+(privateParts.push(part)-1)+'⟧')
  if(safe.length>20000||engine==='mymemory'&&safe.length>5000)fail('mail_large')
  const stop=AbortSignal.timeout(35000)
  const abort=signal?AbortSignal.any([signal,stop]):stop
  const output=[]
  try{
    // POST keeps text out of the request URL and navigation history.
    const {segments}=require('./tool-services.cjs')
    const chunks=engine==='mymemory'?segments(safe):safe.match(/[\s\S]{1,3000}(?:\n|$)|[\s\S]{1,3000}/gu)
    for(const piece of chunks){
      if(abort.aborted)fail('mail_cancelled')
      const input=piece.trim()
      if(!input){output.push(piece);continue}
      let value
      if(engine==='microsoft'){
        const params=new URLSearchParams({'api-version':'3.0',to:msLanguage(to)})
        if(from!=='auto')params.set('from',msLanguage(from))
        const data=await request('https://api.cognitive.microsofttranslator.com/translate?'+params,
          JSON.stringify([{Text:input}]),fetch,abort,{
            'Content-Type':'application/json;charset=UTF-8','Ocp-Apim-Subscription-Key':microsoft.key,
            ...(microsoft.region&&{'Ocp-Apim-Subscription-Region':microsoft.region})
          })
        value=data?.[0]?.translations?.[0]?.text
      }else if(engine==='google'){
        const params=new URLSearchParams({client:'gtx',sl:from,tl:to,dt:'t'})
        const data=await request('https://translate.googleapis.com/translate_a/single?'+params,new URLSearchParams({q:input}),fetch,abort)
        if(!Array.isArray(data?.[0]))fail('mail_translate')
        value=data[0].map(part=>typeof part?.[0]==='string'?part[0]:'').join('')
      }else{
        const langpair=(from==='auto'?'autodetect':from)+'|'+to
        const data=await request('https://api.mymemory.translated.net/get',new URLSearchParams({q:input,langpair}),fetch,abort)
        if(data?.quotaFinished||Number(data?.responseStatus)===429)fail('mail_quota')
        if(Number(data?.responseStatus)!==200)fail('mail_language')
        value=data.responseData?.translatedText
      }
      if(typeof value!=='string'||!value.trim())fail('mail_translate')
      output.push(piece.slice(0,piece.indexOf(input))+clean(value.trim())+piece.slice(piece.trimEnd().length))
      if(output.join('').length>64000)fail('mail_large')
    }
    const translated=output.join('').replace(/⟦\s*(\d{1,6})\s*⟧/gu,(token,i)=>privateParts[Number(i)]??token)
    if(translated.length>128000)fail('mail_large')
    return translated
  }catch(error){
    if(signal?.aborted)fail('mail_cancelled')
    if(/^mail_(quota|language|large)$/.test(error?.message))throw error
    fail('mail_translate')
  }
}
module.exports={translate,microsoftReady}
