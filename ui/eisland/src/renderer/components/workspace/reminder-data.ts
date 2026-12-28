import type {Preferences,State} from './shared';

// One selection feeds both the navigation count and the reminder page.
// DND suppresses popups, not the list. Source switches affect both.
export function reminders(state:State,pref:Preferences,now=Date.now()){
  const locked=state.siteV2?.locked===true;
  const due=locked||pref.todoNotices===false?[]:
    state.desktop?.todos.filter(item=>!item.done && state.desktop?.prompts.includes(item.id))??[];
  const sensors=locked?[]:pref.sensors??[];
  const mail=locked||state.clipboard?.locked===true||pref.mailNotices===false?[]:
    state.mailAlerts?.filter(message=>message.unread)??[];
  const sites:{id:string;name:string;message:string}[]=[];
  if(!locked && pref.siteNotices!==false){
    for(const item of state.webhook?.alerts??[]){
      if(item.kind!=='recovered')sites.push({id:'hook/'+item.id,name:item.name,
        message:[item.title+(item.count>1?' × '+item.count:''),item.detail].filter(Boolean).join(' · ')});
    }
    const terminal=new Set(['accepted','rejected','refreshed','expired','handled_elsewhere']);
    for(const source of state.siteV2?.sources??[]){
      if(source.availability!=='online')continue;
      for(const task of source.tasks){
        const receipt=source.receipt;
        const result=task.result||(receipt?.task_id===task.id&&receipt.revision===task.revision?receipt.state:'');
        if(Date.parse(task.expires_at)>now && !terminal.has(result))
          sites.push({id:source.id+'/task/'+task.id,name:source.name,message:task.title});
      }
      for(const n of source.notices){
        if(n.kind!=='incident'||n.archived||n.acknowledged||(n.mutedUntil??0)>now||(n.expiresAt??Infinity)<=now)continue;
        sites.push({id:source.id+'/issue/'+n.id,name:n.name,message:n.reason||source.name});
      }
    }
    for(const site of state.publicSites?.sites??[]){
      if(site.mode==='http'&&(site.status==='auth'||site.loginRedirect))continue;
      if(!site.alerted||!site.checked||site.checked>now||now-site.checked>75000||(site.expires??Infinity)<=now)continue;
      try{
        const url=new URL(site.url);
        if(['http:','https:'].includes(url.protocol))sites.push({id:'url/'+site.id,name:url.hostname,message:''});
      }catch{ /* Discard malformed entries instead of displaying the raw URL. */ }
    }
  }
  return {due,sites,sensors,mail,total:due.length+sites.length+sensors.length+mail.length};
}
