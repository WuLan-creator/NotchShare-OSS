'use strict';
// Keep alert identity independent of the changing reading. Snapshots are reused
// by the desktop and the island. This path never opens an SSH session itself.
const {createHash}=require('node:crypto');
const limits = {cpu:90,ram:90,disk:90,latency:300};
function sensorAlerts(pref,state){
  if(!state || state.siteV2?.locked)return [];
  const rows=[];
  function append(metric,n,name,index,id){
    if(!Number.isFinite(n)||n<limits[metric]||(metric!=='latency' && n>100))return;
    const label=pref.showName!==false&&typeof name==='string'?name.replace(/[\p{Cc}\p{Cf}]/gu,'').trim().slice(0,80):'';
    // The same machine may change display names or move in the peer list.
    // Do not expose its pairing identifier or connection details to the island.
    const ref=id?createHash('sha256').update(String(id)).digest('hex').slice(0,16):undefined;
    rows.push({metric,value:Math.round(n),name:label,index:index+1,...(ref&&{ref})});
  }
  for(const [i,server] of (state.sshServers||[]).entries()){
    if(!server||server.stale||server.online===false)continue;
    for(const metric of ['cpu','ram','disk']){
      if(pref[metric+'Notices']!==false)append(metric,server[metric],server.name,i,server.id);
    }
  }
  if(pref.latencyNotices!==false && state.error!=='core_unavailable'){
    for(const [i,peer] of (state.peers||[]).entries()){
      if(peer?.online && !peer.stale)append('latency',peer.rtt_ms,peer.name,i,peer.id);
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
module.exports={sensorAlerts,limits,defaultTimes,validTime,validOptions,reconcile};
