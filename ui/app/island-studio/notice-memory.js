'use strict'
;(() => {
  // Comparison tokens only. Do not put task text, host names, clipboard
  // content, site data or a pattern of readings into the preferences.
  function token(type,id){
    const value=String(id)
    let a=2166136261,b=5381
    for(let i=0;i<value.length;i++){
      const c=value.charCodeAt(i)
      a=Math.imul(a^c,16777619)
      b=Math.imul(b,33)^c
    }
    return type+':'+(a>>>0).toString(36)+'.'+(b>>>0).toString(36)
  }
  function create(read,remember){
    const key='seen-reminders'
    let prior
    try {prior=JSON.parse(read(key))} catch {prior=null}
    const seen=new Set(Array.isArray(prior)?prior.slice(-512).filter(x=>typeof x==='string'&&x.length<36):[])
    const active=new Set()
    const activeTasks=new Set()
    let dirty=false
    // Fold a whole telemetry frame into one local write; no periodic wakeups.
    function save(){
      if(dirty)return
      dirty=true
      queueMicrotask(()=>{
        dirty=false
        remember(key,JSON.stringify([...seen]))
      })
    }
    function take(type,id){
      const key=token(type,id)
      if(type==='todo'){
        if(activeTasks.has(key))return false
        activeTasks.add(key)
      }
      if(seen.has(key))return false
      seen.add(key)
      if(seen.size>512)seen.delete(seen.values().next().value)
      save()
      return true
    }
    function forget(type,id){
      const key=token(type,id)
      if(type==='todo')activeTasks.delete(key)
      if(seen.delete(key))save()
    }
    function reconcileSensors(next){
      // Do not treat missing samples during startup as a recovery.
      for(const id of active)if(!next.has(id)){
        active.delete(id)
        forget('sensor',id)
      }
      for(const id of next)active.add(id)
    }
    function dueBatch(items,identity){
      let first
      const current=new Set()
      for(const item of items){
        const key=identity(item)
        current.add(token('todo',key))
        if(take('todo',key))first??=item
      }
      for(const key of activeTasks)if(!current.has(key))activeTasks.delete(key)
      return first
    }
    return {take,forget,reconcileSensors,dueBatch}
  }
  if(typeof window!=='undefined')window.StudioNoticeMemory={create}
  if(typeof module!=='undefined')module.exports={create}
})()
