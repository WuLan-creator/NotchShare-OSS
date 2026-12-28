'use strict'
const http=require('node:http')
const {calculate}=require('./modules.js')

// Explicitly visiting AI chat is the only discovery trigger. Never start a daemon,
// download a model, follow a redirect or forward an unconfigured prompt to a cloud.
function request(path,body,signal) {
  const data=body?Buffer.from(JSON.stringify(body)):null
  const timeout=AbortSignal.timeout(data?60000:650)
  return new Promise((resolve,reject)=>{
    const fail=()=>reject(Error(timeout.aborted?'model_timeout':'model_unavailable'))
    const req=http.request({
      host:'127.0.0.1',port:11434,path,method:data?'POST':'GET',agent:false,
      signal:signal?AbortSignal.any([timeout,signal]):timeout,
      headers:{Accept:'application/json',...(data?{'Content-Type':'application/json','Content-Length':data.length}:{})}
    },res=>{
      if(res.statusCode!==200||!/^application\/json\b/i.test(res.headers['content-type']||'')){
        res.destroy();fail();return
      }
      const chunks=[]
      let size=0
      res.on('error',fail)
      res.on('data',chunk=>{
        size+=chunk.length
        if(size>512*1024){res.destroy();fail()}else chunks.push(chunk)
      })
      res.on('end',()=>{
        try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))}catch{fail()}
      })
    })
    req.on('error',fail)
    req.end(data)
  })
}

function smallestLocalModel(list){
  // Skip remote, embedding-only and unusually heavy models on low-memory machines.
  return (Array.isArray(list?.models)?list.models:[]).filter(item=>
    typeof item?.name==='string'&&/^[\w.-]+(?:\/[\w.-]+)?(?::[\w.-]+)?$/.test(item.name)
    &&item.name.length<=96&&!/cloud|embed|rerank|bge-|nomic-|all-minilm/i.test(item.name)
    &&!item.remote_host&&!item.remote_model&&item.details?.format==='gguf'
    &&Number.isSafeInteger(item.size)&&item.size>16*1024**2&&item.size<=4*1024**3
  ).sort((a,b)=>a.size-b.size)[0]?.name||''
}

const help={
  'zh-CN':['本机助手','基础问答','我能算数、换算单位、查日期和本机提醒。例如“25 公里是多少米”或“15 天后”。更多问题可在「模型与账号」连接模型。','在「设置 → 通知与提醒」可分别开启待办、网站、CPU、内存、硬盘和设备延迟提醒。','当前没有服务器或延迟提醒。','设置 → 灵动岛 → 唤起 AI 对话','设置 → 待办设置 → 快捷时间'],
  'zh-TW':['本機助手','基礎問答','我能計算、換算單位、查日期和本機提醒。例如「25 公里是多少公尺」或「15 天後」。更多問題可在「模型與帳號」連接模型。','在「設定 → 通知與提醒」可分別開啟待辦、網站、CPU、記憶體、硬碟和裝置延遲提醒。','目前沒有伺服器或延遲提醒。','設定 → 靈動島 → 喚起 AI 對話','設定 → 待辦設定 → 快捷時間'],
  'en-US':['On-device helper','Basic answers','I can calculate, convert units and check dates or local alerts. Try “25 km to m” or “in 15 days”. For other questions, connect a model in Models and accounts.','Manage due tasks, site issues, CPU, RAM, disk and latency under Settings → Notifications.','No current server or latency alerts.','Settings → Island → Open AI chat','Settings → To-do settings → Quick times'],
  'ja-JP':['端末内アシスタント','基本の質問','計算、単位換算、日付、通知の確認ができます。「25 km を m に」「15 日後」などを試してください。他の質問には設定でモデルを接続してください。','設定の通知からタスク、サイト、CPU、メモリ、ディスク、遅延の通知を選べます。','サーバーまたは遅延の通知はありません。','設定 → アイランド → AI チャットを開く','設定 → タスク設定 → 時間の選択肢']
}
const units=[
  {'km':1000,'公里':1000,'千米':1000,'m':1,'米':1,'公尺':1,'cm':0.01,'厘米':0.01,'公分':0.01,'mm':0.001,'毫米':0.001},
  {'t':1000,'吨':1000,'噸':1000,'kg':1,'公斤':1,'千克':1,'g':0.001,'克':0.001},
  {'h':3600,'小时':3600,'小時':3600,'min':60,'分钟':60,'分鐘':60,'s':1,'秒':1,'ms':0.001,'毫秒':0.001}
]
function answer(text,lang,sensors=[],now=new Date()){
  const t=help[lang]||help['en-US']
  const q=text.trim().toLowerCase().slice(0,320).replace(/[？?。=]+$/u,'').trim()
  const calc=calculate(q.replace(/^(?:请|請)?(?:计算|計算|算一下|算一算|calculate|what is)\s*/,'').replace(/(?:是多少|等于多少|等於多少)$/,'').replace(/(\d+(?:\.\d+)?)%/g,'($1/100)'))
  if(calc!==null)return calc
  const conversion=q.match(/^(\d{1,16}(?:\.\d{1,9})?)\s*([a-z\u4e00-\u9fa5]{1,4}?)\s*(?:等于多少|等於多少|是多少|是几|是幾|换算成|換算成|を|=|to|in)\s*([a-z\u4e00-\u9fa5]{1,4}?)\s*に?$/u)
  if(conversion){
    const [,n,from,to]=conversion
    const u=units.find(map=>Object.hasOwn(map,from)&&Object.hasOwn(map,to))
    if(u)return Number((Number(n)*u[from]/u[to]).toPrecision(14))+' '+to
  }
  const days=q.match(/^(?:in\s*)?(\d{1,4})\s*(?:天后|天後|日後|days?)(?:是什么时候|是几号|是星期几|是幾號)?$/)
  if(days||/^(?:今天|明天|后天|後天|今日|明日|日期|星期|现在几点|現在幾點|今何時|date|time|today|tomorrow|what (?:time|day|date) is it)/.test(q)){
    const d=new Date(now)
    d.setDate(d.getDate()+(days?Number(days[1]):/^(?:明天|明日|tomorrow)/.test(q)?1:/^(?:后天|後天)/.test(q)?2:0))
    return d.toLocaleString(lang,{dateStyle:'full',...(/几点|幾點|何時|time/.test(q)?{timeStyle:'short'}:{})})
  }
  if(/快捷键|快捷鍵|hotkey|shortcut|ショートカット/.test(q))return t[5]
  if(/快捷时间|快捷時間|quick times|時間の選択肢/.test(q))return t[6]
  if(/服务器|伺服器|サーバー|cpu|内存|記憶體|硬盘|硬碟|延迟|延遲|遅延|latency|server/.test(q)){
    return sensors.map(x=>(x.name||'#'+x.index)+' · '+x.metric.toUpperCase()+' '+x.value+(x.metric==='latency'?' ms':'%')).join('\n')||t[4]
  }
  if(/提醒|通知|reminder|notification/.test(q))return t[3]
  return t[2]
}

function createLocalChat({context,fetch=request,discover=true}){
  let model='',lastProbe=0,updating
  const jobs=new Map()
  const locale=()=>context()?.language||'en-US'
  return {
    async prepare(){
      if(!discover||Date.now()-lastProbe<30000)return
      if(!updating)updating=fetch('/api/tags').then(list=>{model=smallestLocalModel(list)},()=>{model=''})
        .finally(()=>{lastProbe=Date.now();updating=null})
      await updating
    },
    status(){
      const lang=help[locale()]||help['en-US']
      const id=model?'loopback-ollama':'basic-offline'
      const name=model?'Ollama':lang[0]
      const picked=model||lang[1]
      return {selected:{profileId:id,model:picked},profiles:[{id,name,protocol:id,models:[picked]}]}
    },
    async chat({id,messages,selection},emit){
      const job=new AbortController()
      jobs.set(id,job)
      try{
        let text
        if(selection.profileId==='basic-offline'){
          text=answer(messages.at(-1).content,locale(),context()?.sensors)
        }else{
          if(!model||selection.model!==model)throw Error('model_changed')
          const data=await fetch('/api/chat',{model,messages,stream:false,keep_alive:0,options:{num_ctx:2048,num_predict:384}},job.signal)
          text=data?.message?.content
        }
        if(!job.signal.aborted&&typeof text==='string'&&text.trim())emit({id,type:'chunk',text})
      }finally{jobs.delete(id)}
    },
    abort(id){jobs.get(id)?.abort()}
  }
}
module.exports={createLocalChat,smallestLocalModel,answer}
