'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {engines}=require('./island-studio/tool-model.mjs');
const {builtinMark}=require('./island-studio/tool-view.mjs');

// The browser receives a short handle. Only the main process can resolve
// it back to a saved target. Never send URL paths, queries or credentials.
const providers={
  bing:['https://www.bing.com/search','q'],
  google:['https://www.google.com/search','q'],
  baidu:['https://www.baidu.com/s','wd'],
  duckduckgo:['https://duckduckgo.com/','q']
};
function searchURL(engine,text){
  if(!engines.includes(engine)||typeof text!=='string'||!text.trim()||text.length>500)throw Error('invalid_request');
  const [url,param]=providers[engine],target=new URL(url);
  target.searchParams.set(param,text.trim());
  return target.href;
}
function clean(s){return typeof s==='string'?s.replace(/[\x00-\x1F\x7F\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,80):'';}
function bookmark(row){
  if(typeof row?.url!=='string'||row.url.length>4096||!/^[a-z]+:\/\//i.test(row.url))return null;
  let url;
  try{url=new URL(row.url);}catch{return null;}
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password)return null;
  const host=url.hostname.replace(/^www\./,'').slice(0,253);
  const name=clean(row.note)||clean(row.title===row.url?'':row.title)||host;
  const key=createHash('sha256').update(url.href).digest('hex').slice(0,32);
  return {view:{name,host,key},url:url.href};
}
function clockRows(rows){
  const cities=[];
  for(const item of rows.slice(0,128).sort((a,b)=>(a?.order||0)-(b?.order||0))){
    const zone=item?.timezone;
    if(typeof zone!=='string'||zone.length>100||cities.some(c=>c.timezone===zone))continue;
    try{new Intl.DateTimeFormat('en',{timeZone:zone});}catch{continue;}
    cities.push({timezone:zone,label:clean(item.label)||zone.split('/').pop().replaceAll('_',' ')});
    if(cities.length===2)break;
  }
  return cities;
}
// Unknown sites can supply their own icon when the user opens a bookmark
// widget. Do not follow redirects, use cookies or send bookmark paths to a
// favicon service. Leave the initial in place for offline and private sites.
const maxIcon=65536;
function imageURI(bytes){
  if(!bytes||bytes.length<24||bytes.length>maxIcon)return '';
  let type;
  if(bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a'&&bytes.toString('ascii',12,16)==='IHDR'){
    if([16,20].some(i=>!bytes.readUInt32BE(i)||bytes.readUInt32BE(i)>512))return '';
    type='png';
  }else if(bytes.readUInt32LE(0)===65536){
    const n=bytes.readUInt16LE(4);
    if(!n||n>16||6+16*n>bytes.length)return '';
    for(let i=6;i<6+16*n;i+=16){
      const size=bytes.readUInt32LE(i+8),start=bytes.readUInt32LE(i+12);
      if(!size||start<6+16*n||start+size>bytes.length)return '';
    }
    type='x-icon';
  }else return '';
  return 'data:image/'+type+';base64,'+bytes.toString('base64');
}
async function readIcon(origin){
  const signal=AbortSignal.timeout(3500);
  const {pin}=require('./monitor-transport.cjs');
  const lookup=await pin(new URL(origin).hostname,signal);
  return new Promise(resolve=>{
    const req=require('node:https').get(origin+'/favicon.ico',{lookup,agent:false,signal,headers:{Accept:'image/png, image/x-icon, image/vnd.microsoft.icon'}},res=>{
      if(res.statusCode!==200||Number(res.headers['content-length'])>maxIcon){
        resolve('');res.destroy();return;
      }
      const chunks=[];
      let length=0;
      res.on('error',()=>resolve(''));
      res.on('data',chunk=>{
        length+=chunk.length;
        if(length>maxIcon){resolve('');res.destroy();return;}
        chunks.push(chunk);
      });
      res.on('end',()=>resolve(res.complete&&length<=maxIcon?imageURI(Buffer.concat(chunks)):''));
      res.on('close',()=>resolve(''));
    });
    req.on('upgrade',(_,socket)=>{socket.destroy();resolve('');});
    req.on('error',()=>resolve(''));
  });
}
class ToolSources {
  constructor(directory,loadIcon=readIcon){
    this.dir=path.join(directory,'eIsland_store');
    this.loadIcon=loadIcon;this.iconCache=new Map();
  }
  async icons(){
    const result={};
    await Promise.all(this.favorites().map(async({view,url})=>{
      if(builtinMark(view.host))return;
      const {protocol,origin,port,hostname}=new URL(url);
      if(protocol!=='https:'||port||!hostname.includes('.')||/\.(?:test|invalid|internal|local|localhost|example|home\.arpa)\.?$/i.test(hostname))return;
      let entry=this.iconCache.get(origin);
      if(!entry||entry.expires<Date.now()){
        if(this.iconCache.size>=16)this.iconCache.delete(this.iconCache.keys().next().value);
        entry={expires:Date.now()+300000,promise:this.loadIcon(origin).catch(()=>'')};
        this.iconCache.set(origin,entry);
      }
      const icon=await entry.promise;
      if(icon){entry.expires=Date.now()+86400000;result[view.key]=icon;}
    }));
    return result;
  }
  rows(name,fallback=[]){
    try{
      const file=path.join(this.dir,name+'.json'),stat=fs.lstatSync(file);
      if(!stat.isFile()||stat.size>4194304)return [];
      const data=JSON.parse(fs.readFileSync(file,'utf8'));
      return Array.isArray(data)?data:fallback;
    }catch(error){return error.code==='ENOENT'?fallback:[];}
  }
  invalidate(name){
    if(name!=='url-favorites'&&name!=='worldClockCities')return false;
    this.cache=null;
    return true;
  }
  favorites(){
    const out=[];
    for(const row of this.rows('url-favorites')){
      const entry=bookmark(row);
      if(!entry||out.some(r=>r.view.key===entry.view.key))continue;
      out.push(entry);
      if(out.length===4)break;
    }
    return out;
  }
  snapshot(){
    return this.cache??={
      links:this.favorites().map(r=>r.view),
      cities:clockRows(this.rows('worldClockCities',[
        {timezone:'Asia/Shanghai',label:'上海'},{timezone:'America/New_York',label:'纽约'}
      ]))
    };
  }
  resolve(key){
    const link=this.favorites().find(r=>r.view.key===key);
    if(!link)throw Error('invalid_request');
    return link.url;
  }
}
module.exports={ToolSources,searchURL,imageURI};
