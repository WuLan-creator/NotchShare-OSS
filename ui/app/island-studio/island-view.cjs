'use strict'

const ids=new Set(['todo','alerts','clip','files','ai','site','ssh','tools'])
const languages=['zh-CN','zh-TW','en-US','ja-JP']
const list=value=>Array.isArray(value)?value:[]
const {validTime,validOptions}=require('../workspace-alerts.cjs')
const {telemetry}=require('./dock-geometry.cjs')

// Expose names, not credentials, connection strings, paths or SSH session data.
function workspaceView(workspace,locked) {
  const config=workspace||{}
  const pages=Array.isArray(config.pages)?
    [...new Set(config.pages.filter(id=>ids.has(id)))]:['todo','alerts','clip','files']
  const language=languages.includes(config.language)?config.language:'zh-CN'
  const servers=!locked&&pages.includes('ssh')?telemetry({servers:config.servers}).servers:[]
  const todoPreset=validTime(config.todoPreset)?config.todoPreset:'none'
  const result={pages,language,servers,locked,todoPreset}
  if(validOptions(config.todoOptions))result.todoOptions=config.todoOptions.map(({id,enabled})=>({id,enabled}))
  if(Array.isArray(config.sensors)){
    result.sensors=locked?[]:config.sensors.map(({metric,value,name,index})=>({metric,value,name,index}))
  }
  for(const key of ['quiet','todoNotices','siteNotices','cpuNotices','ramNotices','diskNotices','latencyNotices']){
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
    const state=!fresh?'waiting':site.alerted?'issue':site.status==='healthy'?'healthy':'waiting'
    result.push({name,state})
  }
  return result
}
module.exports={workspaceView,publicStatus}
