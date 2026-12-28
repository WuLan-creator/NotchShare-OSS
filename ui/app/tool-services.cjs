'use strict';
const {isIP}=require('node:net');
const path=require('node:path');
const fs=require('node:fs/promises');
const {createLauncher}=require('./tool-launcher.cjs');
const languages=new Set(['zh','en','ja','ko','fr','de','es','ru']);
const codes=key=>key==='auto'?'autodetect':key==='zh'?'zh-CN':key;
const catalog={
  firefox:'https://www.mozilla.org/firefox/new/',
  vlc:'https://www.videolan.org/vlc/',
  libreoffice:'https://www.libreoffice.org/download/download-libreoffice/',
  vscode:'https://code.visualstudio.com/Download',
  sevenzip:'https://www.7-zip.org/download.html',
  inkscape:'https://inkscape.org/release/',
  ffmpeg:'https://ffmpeg.org/download.html',
  translator:'https://translate.google.com/'
};
const fallback={error:'unavailable'};
let launcher;
// Keep paths and the full app library out of the general workspace stream.
// A change carries no data. Visible subscribers fetch only their own view.
const observers=new Set();
function observe(wc){
  observers.add(wc);
  wc.once('destroyed',()=>observers.delete(wc));
}
function localApps(){
  const {app,shell,dialog}=require('electron');
  return launcher??=createLauncher({directory:app.getPath('userData'),app,shell,dialog});
}
async function widgetApps(win,id,limit,hidden,allowed){
  if(![4,8].includes(limit)||!allowed()||
     (id!==undefined&&(hidden||typeof id!=='string'||!(/^[0-9a-f]{32}$/).test(id))))return fallback;
  const result=await localApps().run({operation:id?'open':'list',id},win,allowed,limit);
  return allowed()?result:fallback;
}

// No cookies, redirects, content logging, background requests or persistence.
// Both the service and the operation are fixed in the main process.
async function readJson(fetcher,url,signal){
  const response=await fetcher(url.href,{method:'GET',signal,redirect:'error',
    cache:'no-store',credentials:'omit',headers:{Accept:'application/json'}});
  if(!response.ok){
    await response.body?.cancel();
    return {error:response.status===429?'quota':'offline'};
  }
  let size=0;
  const parts=[];
  for await(const bytes of response.body){
    size+=bytes.length;
    if(size>512*1024)throw Error('invalid_response');
    parts.push(bytes);
  }
  return {data:JSON.parse(Buffer.concat(parts).toString('utf8'))};
}

// MyMemory's GET limit is 500 UTF-8 bytes per segment, not 500 JS chars.
// Break at phrases when possible and keep original paragraph separators.
function segments(text){
  const chunks=[];
  let block='',bytes=0,edge=0;
  for(const char of text){
    const length=Buffer.byteLength(char);
    if(bytes+length>500){
      const index=edge>block.length/2?edge:block.length;
      chunks.push(block.slice(0,index));block=block.slice(index);
      bytes=Buffer.byteLength(block);edge=0;
    }
    block+=char;bytes+=length;
    if(/[\s。！？；.!?]/u.test(char))edge=block.length;
  }
  if(block)chunks.push(block);
  return chunks;
}
async function translate({text,from,to},fetcher,signal){
  if(typeof text!=='string'||!text.trim()||text.length>5000||!languages.has(to)||
    (from!=='auto'&&!languages.has(from)))return {error:'invalid'};
  if(from===to)return {text};
  if(Buffer.byteLength(text)>3000)return {error:'length'};
  const pieces=segments(text);
  const output=[];
  let detected;
  for(const part of pieces){
    const input=part.trim();
    if(!input){output.push(part);continue;}
    const url=new URL('https://api.mymemory.translated.net/get');
    url.searchParams.set('q',input);
    url.searchParams.set('langpair',codes(detected||from)+'|'+codes(to));
    const {data,error}=await readJson(fetcher,url,signal);
    if(error)return {error};
    const status=Number(data?.responseStatus),value=data?.responseData?.translatedText;
    if(status===429||data?.quotaFinished===true)return {error:'quota'};
    if(status!==200||typeof value!=='string'||!value.trim()||value.length>8000)return {error:'language'};
    const lang=String(data.responseData.detectedLanguage||'').toLowerCase().split('-')[0];
    if(from==='auto'&&languages.has(lang))detected=lang;
    output.push(part.slice(0,part.indexOf(input))+value.trim()+part.slice(part.trimEnd().length));
  }
  return {text:output.join(''),detected};
}
function addressKind(value){
  if(typeof value!=='string'||value.includes('%')||!isIP(value))return 'invalid';
  if(isIP(value)===4){
    const [a,b]=value.split('.').map(Number);
    if(a===127)return 'loopback';
    if(!a||a>=224||a===10||a===192&&b===168||a===172&&b>=16&&b<=31||
       /^(?:192\.0\.[02]|198\.51\.100|203\.0\.113)\./.test(value)||
       a===169&&b===254||a===100&&b>=64&&b<128||a===198&&[18,19].includes(b))return 'local';
    return 'public';
  }
  const host=new URL('http://['+value+']/').hostname.slice(1,-1);
  if(host==='::1')return 'loopback';
  if(!/^[23][0-9a-f]{3}:/.test(host)||host.startsWith('2001:db8:'))return 'local';
  return 'public';
}
async function lookup(ip,fetcher,signal){
  const kind=addressKind(ip);
  if(kind!=='public')return {kind};
  const url=new URL('https://uapis.cn/api/v1/network/ipinfo');
  url.searchParams.set('ip',ip);
  const {data,error}=await readJson(fetcher,url,signal);
  if(error)return {error};
  const row=data?.data||data;
  if(!row?.ip||!isIP(row.ip)||data?.code!=null&&Number(data.code)!==200)return {error:'offline'};
  const info={};
  for(const key of ['ip','region','isp','llc','asn','latitude','longitude','beginip','endip']){
    const val=row[key];
    if(typeof val==='string'||typeof val==='number')info[key]=String(val).slice(0,160);
  }
  return {info};
}
const imageTypes=['jpg','jpeg','png','webp','bmp','gif','svg'];
function validOutput(ext,bytes){
  if(!(bytes instanceof Uint8Array)||bytes.length<12||bytes.length>96*1024*1024)return false;
  const magic=Buffer.from(bytes.subarray(0,12)).toString('hex');
  return ext==='png'&&magic.startsWith('89504e470d0a1a0a')||
    ext==='jpg'&&magic.startsWith('ffd8ff')||
    ext==='bmp'&&magic.startsWith('424d')||
    ext==='webp'&&/^52494646.{8}57454250/.test(magic)||
    ext==='ico'&&magic.startsWith('00000100');
}
async function imagePicker(dialog,win,allowed){
  const pick=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'Image',extensions:imageTypes}]});
  if(pick.canceled||!pick.filePaths[0]||!allowed())return {canceled:true};
  const file=pick.filePaths[0],ext=path.extname(file).slice(1).toLowerCase();
  if(!imageTypes.includes(ext))return {error:'invalid'};
  const info=await fs.stat(file);
  if(!info.isFile()||info.size>24*1024*1024)return {error:'tooLarge'};
  const type=ext==='jpg'?'jpeg':ext==='svg'?'svg+xml':ext;
  const bytes=await fs.readFile(file);
  return {file,value:{name:path.basename(file),size:bytes.length,dataUrl:'data:image/'+type+';base64,'+bytes.toString('base64')}};
}
async function imageSave(dialog,win,{fileName,bytes},source,allowed){
  if(!source||typeof fileName!=='string'||path.basename(fileName)!==fileName)return fallback;
  const ext=path.extname(fileName).slice(1).toLowerCase();
  if(!validOutput(ext,bytes))return {error:'invalid'};
  const result=await dialog.showSaveDialog(win,{defaultPath:path.join(path.dirname(source),fileName),
    filters:[{name:ext.toUpperCase(),extensions:[ext]}]});
  if(result.canceled||!result.filePath||!allowed())return {canceled:true};
  const target=result.filePath;
  if(path.extname(target).toLowerCase()!=='.'+ext||target.toLowerCase()===source.toLowerCase())return {error:'invalid'};
  const existing=await fs.lstat(target).catch(err=>{if(err.code!=='ENOENT')throw err;});
  if(existing&&(!existing.isFile()||existing.nlink>1))return {error:'invalid'};
  await fs.writeFile(target,bytes,{flag:existing?'w':'wx'});
  return {outputPath:target};
}

const services={apps:'software',translate:'translate',ip:'networkService'};
function attach(wc,{win,tool,hidden,allowed}){
  const {net,shell,dialog}=require('electron');
  if(!tool||tool==='software')observe(wc);
  const requests=new Map();
  let pickedImage;
  const stop=()=>{pickedImage=undefined;for(const controller of requests.values())controller.abort();requests.clear();};
  wc.on('did-start-navigation',stop);
  wc.once('destroyed',stop);
  wc.ipc.handle('notch:utility',async(event,action,params)=>{
    const valid=()=>!wc.isDestroyed()&&!win.isDestroyed()&&event.sender===wc&&
      event.senderFrame===wc.mainFrame&&allowed()&&(hidden||win.isVisible()&&!win.isMinimized());
    if(!valid()||!params||typeof params!=='object')return fallback;
    try{
      if(action==='pickImage'||action==='saveImage'){
        if(hidden||tool&&tool!=='formatFactory')return fallback;
        if(action==='pickImage'){
          const picked=await imagePicker(dialog,win,valid);
          if(!valid())return fallback;
          if(picked.file)pickedImage=picked.file;
          return picked.value||picked;
        }
        return await imageSave(dialog,win,params,pickedImage,valid);
      }
      if(action==='website'){
        const key=params.id;
        if(typeof key!=='string'||!Object.hasOwn(catalog,key))return fallback;
        const owner=key==='translator'?'translate':key==='ffmpeg'?'formatFactory':'software';
        if(hidden||tool&&tool!==owner)return fallback;
        await shell.openExternal(catalog[key]);
        return {opened:true};
      }
      if(!Object.hasOwn(services,action)||tool&&tool!==services[action])return fallback;
      if(action==='apps'){
        if(hidden&&['open','add','folder'].includes(params.operation))return fallback;
        const result=await localApps().run(params,win,valid);
        if(result.items&&params.operation!=='list'){
          for(const other of observers){
            if(other!==wc&&!other.isDestroyed())other.send('notch:apps-changed');
          }
        }
        return valid()?result:fallback;
      }
      if(requests.has(action))return {error:'busy'};
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),action==='translate'?24000:10000);
      const fetcher=(...args)=>{
        if(hidden||!valid())throw Error('offline');
        return net.fetch(...args);
      };
      requests.set(action,controller);
      try{
        const result=action==='translate'?await translate(params,fetcher,controller.signal):
          await lookup(params.ip,fetcher,controller.signal);
        return valid()?result:fallback;
      }finally{
        clearTimeout(timer);
        if(requests.get(action)===controller)requests.delete(action);
      }
    }catch{return {error:'offline'};}
  });
}
module.exports={attach,observe,widgetApps,translate,segments,addressKind,lookup,imagePicker,imageSave,validOutput};
