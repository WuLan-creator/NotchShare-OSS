'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const request = (action,a,b) => ipcRenderer.invoke('studio:request',action,a,b);
const live = process.argv.includes('--notch-studio-live');

contextBridge.exposeInMainWorld('studio', {
  startCompact: process.argv.includes('--notch-start-compact'),
  release: process.argv.includes('--notch-island-release'),
  lite: process.platform==='linux',
  live: live ? {
    ai:{
      profile:()=>request('ai-profile'),
      send:(text,revision)=>request('ai-send',text,revision),
      cancel:()=>request('ai-cancel'),
      clear:()=>request('ai-clear'),
      onProfileChanged(fn){
        if(typeof fn!=='function')return;
        const listen=()=>fn();
        ipcRenderer.on('studio:ai-profile-changed',listen);
        return ()=>ipcRenderer.removeListener('studio:ai-profile-changed',listen);
      },
      onText(fn){
        if(typeof fn!=='function')return;
        const listen=(_event,data)=>fn(data);
        ipcRenderer.on('studio:ai-text',listen);
        return ()=>ipcRenderer.removeListener('studio:ai-text',listen);
      }
    },
    todos:{
      read:()=>request('todo-read'),
      migrate:rows=>request('todo-migrate',rows),
      add:(text,dueAt=0)=>request('todo-add',text,dueAt),
      update:(id,operation)=>request('todo-update',id,operation),
      copy:id=>request('todo-copy',id),
      subscribe(fn){
        if (typeof fn!=='function') return;
        const listener=(_event,snapshot)=>fn(snapshot);
        ipcRenderer.on('studio:todos',listener);
        return ()=>ipcRenderer.removeListener('studio:todos',listener);
      }
    },
    sites:{
      action:fields=>request('site_v2_action',fields),
      image:({sourceId,taskId,revision})=>request('site_v2_image',{sourceId,taskId,revision}),
      open:fields=>request('site_v2_open_notice',fields),
      snooze:fields=>request('site_v2_snooze',fields)
    },
    history:{
      list:page=>request('history-list',page),
      image:(id,mode)=>request('history-image',id,mode),
      copy:id=>request('history-copy',id),
      remove:id=>request('history-remove',id),
      clear:()=>request('history-clear'),
      onChanged(fn){
        const listener=(_event,locked)=>fn(locked===true);
        ipcRenderer.on('studio:history',listener);
        return ()=>ipcRenderer.removeListener('studio:history',listener);
      }
    },
    read:()=>request('snapshot'),
    subscribe(fn){ ipcRenderer.on('studio:snapshot',(_event,data)=>fn(data)); },
    choose:folder=>request('choose',folder),
    stage:files=>request('stage',Array.from(files,file=>webUtils.getPathForFile(file))),
    send:(ticket,peer)=>request('send',ticket,peer),
    decide:(id,accept)=>request('decide',id,accept),
    open:id=>request('open',id),
    recheck:id=>request('recheck',id),
    tool:(name,value)=>request('tool',name,value),
    mail:async(op,fields={})=>{
      const {result}=await request('mail',op,fields)
      return result||{ok:false,error:'mail_locked'}
    },
    onToolAppsChanged(callback) {
      if(typeof callback!=='function')return;
      const listener=()=>callback();
      ipcRenderer.on('notch:apps-changed',listener);
      return ()=>ipcRenderer.removeListener('notch:apps-changed',listener);
    },
    onToolEvent(callback) {
      if(typeof callback!=='function')return;
      const listener=(_event,payload)=>callback(payload);
      ipcRenderer.on('studio:tool-event',listener);
      return ()=>ipcRenderer.removeListener('studio:tool-event',listener);
    },
    pauseNotices:minutes=>request('notices-pause',minutes),
    latencyNotice:(operation,ref)=>request('latency-notice',operation,ref),
    desktop:page=>request('desktop',page)
  } : null,
  onDock(fn) {
    if(typeof fn!=='function') return;
    const listen=(_event,data)=>fn(data);
    ipcRenderer.on('studio:dock', listen);
    return ()=>ipcRenderer.removeListener('studio:dock', listen);
  },
  dockReady:()=>ipcRenderer.send('studio:window','dock-ready'),
  onPeek(fn){ipcRenderer.on('studio:peek',(_event,mode)=>fn(mode));},
  resize: (width, height) => ipcRenderer.send('studio:window', 'resize', width, height),
  togglePin: () => ipcRenderer.send('studio:window', 'toggle-pin'),
  moveStart: () => ipcRenderer.send('studio:window', 'start'),
  moveEnd: () => ipcRenderer.send('studio:window', 'end'),
  quit: () => ipcRenderer.send('studio:window', 'quit'),
  onResume(callback) {
    if (typeof callback !== 'function') return;
    const listener = () => callback();
    ipcRenderer.on('studio:resume', listener);
    return () => ipcRenderer.removeListener('studio:resume', listener);
  },
  onCollapse(callback) {
    if (typeof callback !== 'function') return;
    const listener = () => callback();
    ipcRenderer.on('studio:collapse', listener);
    return () => ipcRenderer.removeListener('studio:collapse', listener);
  }
});
