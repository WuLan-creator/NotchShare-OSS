'use strict';
// The renderer sees a label, icon and opaque id. Only the native file picker
// can add a new target. Never run arguments supplied by a shortcut or WebView.
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {promisify}=require('node:util');
const execFile=promisify(require('node:child_process').execFile);
const MAX=32;
function defaults(platform=process.platform,env=process.env){
  if(platform==='win32'){
    const root=env.SystemRoot||'C:\\Windows',programs=env.ProgramFiles||'C:\\Program Files';
    const x86=env['ProgramFiles(x86)']||programs;
    return [
      ['files',path.win32.join(root,'explorer.exe')],
      ['notepad',path.win32.join(root,'System32','notepad.exe')],
      ['calc',path.win32.join(root,'System32','calc.exe')],
      ['paint',path.win32.join(root,'System32','mspaint.exe')],
      ['edge',path.win32.join(x86,'Microsoft','Edge','Application','msedge.exe')],
      ['chrome',path.win32.join(programs,'Google','Chrome','Application','chrome.exe')],
      ['firefox',path.win32.join(programs,'Mozilla Firefox','firefox.exe')]
    ];
  }
  if(platform==='darwin')return [
    ['finder','/System/Library/CoreServices/Finder.app'],['editor','/System/Applications/TextEdit.app'],
    ['calc','/System/Applications/Calculator.app'],['preview','/System/Applications/Preview.app'],
    ['safari','/Applications/Safari.app'],['chrome','/Applications/Google Chrome.app']
  ];
  return [
    ['files','dde-file-manager'],['editor','deepin-editor'],['calc','deepin-calculator'],
    ['files','org.gnome.Nautilus'],['editor','org.gnome.TextEditor'],['calc','org.gnome.Calculator'],
    ['firefox','firefox'],['chrome','google-chrome']
  ].map(([key,app])=>[key,'/usr/share/applications/'+app+'.desktop']);
}
function validPath(file,platform=process.platform){
  if(typeof file!=='string'||file.length>2048||/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(file))return false;
  if(platform==='win32')return /^[a-z]:[\\/][^:]+\.exe$/i.test(file);
  if(platform==='darwin')return file.startsWith('/')&&/\.app$/i.test(file);
  return file.startsWith('/')&&file.endsWith('.desktop');
}
function validFolder(file,platform=process.platform){
  if(typeof file!=='string'||file.length>2048||/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/.test(file))return false;
  if(platform==='win32')return /^[a-z]:[\\/][^:]*$/i.test(file)&&!/[<>|"?*]/.test(file);
  return file.startsWith('/')&&!file.startsWith('//')&&!(platform==='darwin'&&/\.app\/?$/i.test(file));
}
async function directoryExists(file){
  try{return (await fs.stat(file)).isDirectory();}catch{return false;}
}
async function exists(file){
  if(!validPath(file))return false;
  try{
    const info=await fs.stat(file);
    if(process.platform==='darwin')return info.isDirectory();
    if(!info.isFile())return false;
    if(process.platform==='linux'){
      const system='/usr/share/applications/';
      return file.startsWith(system)&&(await fs.realpath(file)).startsWith(system)&&info.uid===0&&!(info.mode&0o022);
    }
    return true;
  }catch{return false;}
}
// Electron can return the same generic ".app" document icon for every bundle.
// Ask Launch Services for the actual app artwork in a single, bounded pass.
// No Apple events, application launches, shell interpolation or temporary files.
const macIconScript = [
  "ObjC.import('AppKit')",
  'function run(paths) {',
  '  const workspace = $.NSWorkspace.sharedWorkspace',
  '  function png(image) {',
  '    const rect = $.NSMakeRect(0, 0, 64, 64)',
  '    const canvas = $.NSImage.alloc.initWithSize($.NSMakeSize(64, 64))',
  '    canvas.lockFocus',
  '    try {',
  '      image.drawInRectFromRectOperationFraction(rect, $.NSMakeRect(0, 0, 0, 0), 2, 1)',
  '      const bitmap = $.NSBitmapImageRep.alloc.initWithFocusedViewRect(rect)',
  '      const data = bitmap.representationUsingTypeProperties(4, $({}))',
  '      return ObjC.unwrap(data.base64EncodedStringWithOptions(0))',
  '    } finally { canvas.unlockFocus }',
  '  }',
  '  let generic = null',
  "  try { generic = png(workspace.iconForFileType('app')) } catch (_) {}",
  '  return JSON.stringify(paths.map(function (path) {',
  '    try {',
  '      const icon = png(workspace.iconForFile(path))',
  '      return icon === generic ? null : icon',
  '    } catch (_) { return null }',
  '  }))',
  '}'
].join('\n');
async function macBundleIcons(files){
  const {stdout}=await execFile('/usr/bin/osascript',['-l','JavaScript','-e',macIconScript,...files],
    {timeout:4000,maxBuffer:MAX*100000,encoding:'utf8'});
  return JSON.parse(stdout);
}
function createLauncher({directory,app,shell,dialog,platform=process.platform,installed=exists,folderExists=directoryExists,stock=defaults(platform),openDesktop,readMacIcons=macBundleIcons}){
  const filename=path.join(directory,'tool-apps.json');
  const paths=platform==='win32'?path.win32:path.posix;
  const idFor=file=>createHash('sha256').update(platform==='win32'?file.toLowerCase():file).digest('hex').slice(0,32);
  const available=entry=>entry.folder?folderExists(entry.file):installed(entry.file);
  const icons=new Map(),labels=new Map(stock.map(([key,file])=>[idFor(file),key]));
  let editing=false;
  async function initial(){
    const candidates=await Promise.all(stock.map(async([,file])=>await installed(file)?file:null));
    return Array.from(new Set(candidates.filter(Boolean)),file=>({file}));
  }
  async function load(){
    try{
      const saved=JSON.parse(await fs.readFile(filename,'utf8'));
      if(!Array.isArray(saved)||saved.length>MAX)throw Error('storage');
      return saved.map(entry=>{
        const file=typeof entry==='string'?entry:entry?.file;
        if(entry?.folder===true&&validFolder(file,platform))return {file,folder:true};
        if(!entry?.folder&&validPath(file,platform))return {file};
        throw Error('storage');
      });
    }catch(err){
      if(err.code==='ENOENT')return initial();
      throw Error('storage');
    }
  }
  async function save(files){
    const temp=filename+'.'+randomUUID()+'.tmp';
    try{
      await fs.writeFile(temp,JSON.stringify(files),{flag:'wx',mode:0o600});
      await fs.rename(temp,filename);
    }finally{await fs.unlink(temp).catch(()=>{});}
  }
  function remember(id,icon){
    if(icons.size>=MAX)icons.delete(icons.keys().next().value);
    icons.set(id,icon);
  }
  async function fileIcon(file){
    try{
      const icon=await app.getFileIcon(file,{size:'normal'});
      if(!icon.isEmpty())return icon.toDataURL();
    }catch{}
  }
  let loading;
  async function bundleIcons(entries){
    if(loading)await loading;
    const missing=entries.filter(({available,folder,id})=>available&&!folder&&!icons.has(id));
    if(!missing.length)return;
    loading=(async()=>{
      let values;
      try{values=await readMacIcons(missing.map(row=>row.file));}catch{}
      for(const [i,row] of missing.entries()){
        const png=Array.isArray(values)&&values[i];
        const valid=typeof png==='string'&&png.length<99970&&/^iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(png);
        // Cache negative results too. A refresh must never start a polling loop.
        remember(row.id,valid?'data:image/png;base64,'+png:row.label?undefined:await fileIcon(row.file));
      }
    })();
    try{await loading;}finally{loading=undefined;}
  }
  async function describe(entry){
    const {file,folder}=entry,id=idFor(file);
    const label=folder?undefined:labels.get(id);
    const base=paths.basename(file)||paths.parse(file).root;
    const name=(folder?base:base.replace(/\.(exe|app|desktop)$/i,'')).slice(0,100);
    const present=await available(entry);
    if(platform!=='darwin'&&present&&!folder&&!icons.has(id)){
      const icon=await fileIcon(file);
      if(icon)remember(id,icon);
    }
    return {id,name,label,folder:!!folder,available:present,icon:folder?undefined:icons.get(id)};
  }
  async function pick(win,folder){
    const extensions=platform==='win32'?['exe','lnk']:platform==='darwin'?['app']:['desktop'];
    const options={properties:['openFile'],filters:[{name:extensions.map(s=>'*.'+s).join(', '),extensions}]};
    if(platform==='darwin')options.defaultPath='/Applications';
    if(platform==='linux')options.defaultPath='/usr/share/applications';
    const result=await dialog.showOpenDialog(win,folder?{properties:['openDirectory']}:options);
    let file=result.filePaths?.[0];
    if(result.canceled||!file)return null;
    if(folder){
      if(!validFolder(file,platform)||!await folderExists(file))throw Error('unsupportedFolder');
      return {file,folder:true};
    }
    if(platform==='win32'&&/\.lnk$/i.test(file)){
      if(!/^[a-z]:[\\/][^:]+\.lnk$/i.test(file))throw Error('unsupported');
      try{file=shell.readShortcutLink(file).target;}catch{throw Error('unsupported');}
    }
    if(!validPath(file,platform)||!await installed(file))throw Error('unsupported');
    return {file};
  }
  async function run({operation,id},win,allowed=()=>true,limit=MAX){
    if(!['list','open','add','folder','up','down','remove','reset'].includes(operation))return {error:'invalid'};
    const change=operation!=='list';
    if(change&&editing)return {error:'busy'};
    if(change)editing=true;
    try{
      const files=await load();
      if(operation==='reset'){
        for(const item of await initial()){
          if(files.length<MAX&&!files.some(entry=>idFor(item.file)===idFor(entry.file)))files.push(item);
        }
      }
      if(!allowed())return {error:'unavailable'};
      const index=files.findIndex(entry=>idFor(entry.file)===id);
      if(operation==='open'){
        const entry=files[index];
        if(!entry||index>=limit||!await available(entry))return {error:'missing'};
        const {file,folder}=entry;
        if(!allowed())return {error:'unavailable'};
        if(platform==='linux'&&!folder){
          const launch=openDesktop||(file=>execFile('/usr/bin/gio',['launch',file],{timeout:7000,windowsHide:true}));
          await launch(file);
        }else if(await shell.openPath(file))return {error:'launch'};
        return {opened:true};
      }
      if(operation==='add'||operation==='folder'){
        if(files.length>=MAX)return {error:'full'};
        const selected=await pick(win,operation==='folder');
        if(!allowed())return {error:'unavailable'};
        if(!selected)return {canceled:true};
        if(files.some(row=>idFor(selected.file)===idFor(row.file)))return {error:'duplicate'};
        files.unshift(selected);
      }
      if(operation==='up'||operation==='down'){
        if(index<0)return {error:'missing'};
        const next=index+(operation==='up'?-1:1);
        if(next>=0&&next<files.length)files.splice(next,0,files.splice(index,1)[0]);
      }
      if(operation==='remove'){
        if(index<0)return {error:'missing'};
        files.splice(index,1);
      }
      if(change)await save(files);
      const visible=files.slice(0,limit);
      const items=await Promise.all(visible.map(describe));
      if(platform==='darwin'){
        await bundleIcons(items.map((item,i)=>({...item,file:visible[i].file})));
        for(const item of items)if(item.available&&!item.folder){
          const icon=icons.get(item.id);
          // Older systems can supply one placeholder even for unrelated apps.
          const duplicate=item.label&&icon&&items.some(other=>other.label&&other.label!==item.label&&icons.get(other.id)===icon);
          item.icon=duplicate?undefined:icon;
        }
      }
      return {items};
    }catch(err){
      return {error:['unsupported','unsupportedFolder','storage'].includes(err.message)?err.message:operation==='open'?'launch':'storage'};
    }finally{if(change)editing=false;}
  }
  return {run};
}
module.exports={createLauncher,validPath,validFolder,defaults};
