'use strict'
const {randomUUID}=require('node:crypto')
const {TRIAL,LOCAL}=require('../ai-trial.cjs')

// Keep a short conversation in main-process memory. Neither profile credentials
// nor provider URLs, tool calls or private reasoning are forwarded to the island.
function createQuickChat({models,allowed,emit,local}) {
  let selected, request, turns=[]
  function cancel() {
    const prev=request
    if(!prev)return false
    request=null
    clearTimeout(prev.timer)
    prev.service.abort(prev.id)
    return true
  }
  function clear() {
    cancel()
    selected=null
    turns=[]
    return true
  }
  function authorize() {
    if(!allowed()) {clear();throw Error('chat_locked')}
  }
  function profile() {
    authorize()
    let service=models(),status=service?.quickStatus?.()??service?.status()
    if(!status?.selected&&local){service=local;status=service.status()}
    const picked=status?.selected
    const provider=picked && status.profiles.find(item=>item.id===picked.profileId)
    if(!provider) {clear();return null}
    // Never continue an existing conversation with a newly selected endpoint.
    const key=JSON.stringify([status.contextId,picked.profileId,picked.model,provider.url,provider.protocol,
      picked.profileId===LOCAL?status.local:undefined])
    if(selected?.key!==key) {
      clear()
      selected={key,service,revision:randomUUID(),selection:{profileId:picked.profileId,model:picked.model,contextId:status.contextId}}
    }
    const display={revision:selected.revision,name:String(provider.name||'').slice(0,80),model:picked.model.slice(0,96)}
    if(picked.profileId===TRIAL)return {...display,mode:TRIAL,trial:status.trial}
    if(picked.profileId===LOCAL&&status.local)return {...display,mode:status.local.profileId,model:status.local.model}
    return {...(service===local?{mode:picked.profileId}:{}),...display}
  }
  async function send(text,revision) {
    authorize()
    if(request)throw Error('model_busy')
    if(typeof text!=='string'||!text.trim()||text.length>8000)throw Error('invalid_request')
    if(!profile() || revision!==selected.revision)throw Error('model_changed')
    const input={role:'user',content:text.trim()}
    const job=request={service:selected.service,id:randomUUID(),timer:null}
    let output='',sent=0
    function flush(){
      job.timer=null
      if(request!==job || !allowed())return
      if(output.length>sent && emit)emit({revision,text:output.slice(sent)})
      sent=output.length
    }
    try {
      await job.service.chat({id:job.id,selection:selected.selection,
        messages:[...turns,input],effort:'low'},event=>{
        if(request!==job || event?.id!==job.id || event.type!=='chunk')return
        if(!allowed()){clear();return}
        if(typeof event.text!=='string'||!event.text)return
        if(output.length+event.text.length>65536){cancel();throw Error('model_context')}
        output+=event.text
        if(!sent)flush()
        else if(!job.timer)job.timer=setTimeout(flush,80)
      })
      authorize()
      if(request!==job)throw Error('chat_cancelled')
      if(!output.trim())throw Error('model_empty')
      const current=profile()
      if(current?.revision!==revision)throw Error('model_changed')
      turns=[...turns,input,{role:'assistant',content:output}].slice(-12)
      while(turns.length>2 && JSON.stringify(turns).length>180000)turns.splice(0,2)
      return {revision,text:output,...(current.trial?{trial:current.trial}:{})}
    }finally{
      clearTimeout(job.timer)
      if(request===job)request=null
    }
  }
  return {profile,send,cancel,clear,get busy(){return !!request}}
}

module.exports={createQuickChat}
