'use strict'

const ids=new Set(['todo','alerts','clip','files','ai','site','ssh','tools'])
const languages=['zh-CN','zh-TW','en-US','ja-JP']
const list=value=>Array.isArray(value)?value:[]
const {validTime,validOptions}=require('../workspace-alerts.cjs')
const {validGrid,engines}=require('./tool-model.mjs')
const {telemetry}=require('./dock-geometry.cjs')

// Expose names, not credentials, connection strings, paths or SSH session data.
function workspaceView(workspace,locked,widgets) {
  const config=workspace||{}
  const pages=Array.isArray(config.pages)?
    [...new Set(config.pages.filter(id=>ids.has(id)))]:['todo','alerts','clip','files']
  const language=languages.includes(config.language)?config.language:'zh-CN'
  const servers=!locked&&pages.includes('ssh')?telemetry({servers:config.servers}).servers:[]
  const todoPreset=validTime(config.todoPreset)?config.todoPreset:'none'
  const result={pages,language,servers,locked,todoPreset}
  if(!locked&&pages.includes('tools')&&validGrid(config.toolGrid)){
    result.toolGrid=config.toolGrid.map(({id,x,y})=>({id,x,y}))
    result.searchEngine=engines.includes(config.searchEngine)?config.searchEngine:'bing'
    const sources=config.toolSources||{},ids=new Set(result.toolGrid.map(i=>i.id))
    const data=result.toolData={}
    if(ids.has('search4')||ids.has('favorites2')){
      data.links=list(sources.links).slice(0,4).map(({name,host,key})=>({name,host,key}))
    }
    if(ids.has('clock2'))data.cities=list(sources.cities).slice(0,2).map(({timezone,label})=>({timezone,label}))
    if((ids.has('timer')||ids.has('timer2'))&&widgets?.timer){
      const {deadline,remaining,completed}=widgets.timer
      data.timer={deadline,remaining,completed}
    }
    if([...ids].some(id=>['note','note2','noteTall','noteWide'].includes(id)))data.note=widgets?.note||''
    if(widgets?.error)data.error='widget_storage_failed'
  }
  if(Number.isSafeInteger(config.muteUntil))result.muteUntil=config.muteUntil
  if(validOptions(config.todoOptions))result.todoOptions=config.todoOptions.map(({id,enabled})=>({id,enabled}))
  if(Array.isArray(config.sensors)){
    result.sensors=locked?[]:config.sensors.map(({metric,value,name,index,ref})=>({
      metric,value,name,index,...(typeof ref==='string'&&/^[a-f0-9]{16}$/.test(ref)&&{ref})
    }))
  }
  for(const key of ['quiet','fileNotices','todoNotices','siteNotices','mailNotices','cpuNotices','ramNotices','diskNotices','latencyNotices']){
    if(typeof config[key]==='boolean')result[key]=config[key]
  }
  if(['light','night','system'].includes(config.theme))result.theme=config.theme
  return result
}

function publicStatus(sites,offline,now=Date.now()) {
  const result=[]
  for(const site of list(sites)){
    let name
    try{
      const url=new URL(site.url)
      if(!['https:','http:'].includes(url.protocol))continue
      name=url.hostname.slice(0,100)
    }catch{continue}
    const fresh=!offline && Number.isSafeInteger(site.checked) && site.checked<=now &&
      now-site.checked<=75000 && (site.expires==null||site.expires>now)
    const restricted=site.mode==='http'&&site.status==='auth'
    const state=!fresh?'waiting':restricted?'restricted':site.alerted?'issue':site.status==='healthy'?'healthy':'waiting'
    const latency=fresh&&Number.isSafeInteger(site.responseMs)&&site.responseMs>=0&&
      ['healthy','restricted'].includes(state)?{responseMs:site.responseMs}:{}
    result.push({name,state,...latency})
  }
  return result
}
module.exports={workspaceView,publicStatus}
