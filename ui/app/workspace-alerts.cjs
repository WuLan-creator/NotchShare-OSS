'use strict';
// Keep alert identity independent of the changing reading. Snapshots are reused
// by the desktop and the island. This path never opens an SSH session itself.
const {createHash}=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {atomic}=require('../updater/common.cjs');
const limits = {cpu:90,ram:90,disk:90,latency:300};
// Match the same device across name changes and reordering, without saving
// pairing identifiers, labels or readings.
const sensorRef=id=>id?createHash('sha256').update(String(id)).digest('hex').slice(0,16):undefined;
const sensorName=(pref,name)=>pref.showName!==false&&typeof name==='string'?name.replace(/[\p{Cc}\p{Cf}]/gu,'').trim().slice(0,80):'';
const validRef=ref=>typeof ref==='string'&&/^[a-f0-9]{16}$/.test(ref);
const measured=peer=>peer?.online&&!peer.stale&&Number.isFinite(peer.rtt_ms)&&peer.rtt_ms>=0;

// This file is separate from workspace-settings so older builds can still
// read the user's preferences. Only explicit actions and recoveries write it.
class LatencyNotices {
  constructor(directory){
    this.file=path.join(directory,'latency-notices.json');
    this.entries=new Map();
    try{
      if(fs.statSync(this.file).size>65536)return;
      const rows=JSON.parse(fs.readFileSync(this.file,'utf8'));
      if(Array.isArray(rows))for(const row of rows){
        if(Array.isArray(row)&&validRef(row[0])&&['ack','mute'].includes(row[1]))this.entries.set(row[0],row[1]);
      }
    }catch{/* Missing or unreadable overrides must not hide alerts. */}
  }
  save(next){
    const rows=[...next];
    if(JSON.stringify(rows).length>65536)throw Error('storage_error');
    try{atomic(this.file,rows);}catch{throw Error('storage_error');}
    this.entries=next;
  }
  reset(){if(this.entries.size)this.save(new Map());}
  observe(state){
    if(!this.entries.size||!state||state.error==='core_unavailable'||state.siteV2?.locked)return;
    // Missing/offline samples are not evidence of recovery.
    let next;
    for(const peer of state.peers||[]){
      if(!measured(peer)||peer.rtt_ms>=limits.latency)continue;
      const ref=sensorRef(peer.id);
      if(this.entries.get(ref)==='ack'){
        next??=new Map(this.entries);
        next.delete(ref);
      }
    }
    if(next)try{this.save(next);}catch{this.entries=next;} // Re-arm even when storage is full.
  }
  muted(pref,state){
    if(!this.entries.size||!state||state.siteV2?.locked)return [];
    const rows=[];
    for(const [i,peer] of (state.peers||[]).entries()){
      const ref=sensorRef(peer?.id);
      if(this.entries.get(ref)==='mute')rows.push({ref,index:i+1,name:sensorName(pref,peer.name)});
    }
    return rows;
  }
  act(operation,ref,pref,state){
    if(!validRef(ref)||!state||state.siteV2?.locked)throw Error('invalid_request');
    const next=new Map(this.entries);
    if(operation==='restore'){
      if(next.get(ref)!=='mute')throw Error('invalid_request');
      next.delete(ref);
    }else{
      if(!['ack','mute'].includes(operation)||!sensorAlerts(pref,state,this).some(row=>
        row.metric==='latency'&&row.ref===ref))throw Error('invalid_request');
      next.set(ref,operation);
    }
    this.save(next);
    return true;
  }
}
function sensorAlerts(pref,state,latency){
  if(!state || state.siteV2?.locked)return [];
  const rows=[];
  function append(metric,n,name,index,id){
    if(!Number.isFinite(n)||n<limits[metric]||(metric!=='latency' && n>100))return;
    const ref=sensorRef(id);
    if(metric==='latency'&&latency?.entries.has(ref))return;
    rows.push({metric,value:Math.round(n),name:sensorName(pref,name),index:index+1,...(ref&&{ref})});
  }
  for(const [i,server] of (state.sshServers||[]).entries()){
    if(!server||server.stale||server.online===false)continue;
    for(const metric of ['cpu','ram','disk']){
      if(pref[metric+'Notices']!==false)append(metric,server[metric],server.name,i,server.id);
    }
  }
  if(pref.latencyNotices!==false && state.error!=='core_unavailable'){
    for(const [i,peer] of (state.peers||[]).entries()){
      if(measured(peer))append('latency',peer.rtt_ms,peer.name,i,peer.id);
    }
  }
  return rows;
}
const builtins=['none','min1','min10','tomorrow','custom'];
const defaultTimes=()=>builtins.map(id=>({id,enabled:true}));
const validTime=id=>typeof id==='string' && (builtins.includes(id)||(/^min[1-9]\d{0,4}$/.test(id)&&Number(id.slice(3))<=43200));
function validOptions(items){
  return Array.isArray(items)&&items.length<=12&&items.every(item=>item && typeof item==='object' &&
    Object.keys(item).length===2 && validTime(item.id)&&typeof item.enabled==='boolean') &&
    items.some(item=>item.enabled)&&new Set(items.map(item=>item.id)).size===items.length &&
    builtins.every(id=>items.some(item=>item.id===id));
}
function reconcile(prefs){
  if(!prefs.todoOptions.some(item=>item.enabled && item.id===prefs.todoPreset))
    prefs.todoPreset=prefs.todoOptions.find(item=>item.enabled).id;
  return prefs;
}
module.exports={LatencyNotices,sensorAlerts,limits,defaultTimes,validTime,validOptions,reconcile};
