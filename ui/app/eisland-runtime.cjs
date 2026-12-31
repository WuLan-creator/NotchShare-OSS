'use strict';
// Original NotchShare services hosted by eIsland's single application/window.
const {app,ipcMain,dialog,screen,shell,Notification,safeStorage,clipboard,ClipboardItem,nativeImage,powerSaveBlocker,powerMonitor,net,systemPreferences}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {startCore}=require('./core-client.cjs');
const {coreExecutable}=require('./core-executable.cjs');
const {Updates,health,updateNotification}=require('./updates.cjs');
const {GitHubUpdateSource}=require('./github-updates.cjs');
const {ClipboardSync}=require('./clipboard-sync.cjs');
const {ClipboardPort}=require('./clipboard-port.cjs');
const {Kvm}=require('./kvm.cjs');
const {Receive}=require('./receive.cjs');
const {Sharing}=require('./sharing.cjs');
const {Remote}=require('./remote.cjs');
const {HostAwake}=require('./host-awake.cjs');
const {RuntimeHealth}=require('./runtime-health.cjs');
const {ProfileRecovery}=require('./profile-recovery.cjs');
const {Kimi}=require('./kimi.cjs');
const {ModelProfiles}=require('./model-profiles.cjs');
const {CodexAccount}=require('./codex-account.cjs');
const {CaptchaAssistant}=require('./captcha-assistant.cjs');
const {SiteAlerts}=require('./site-ops.cjs');
const {siteVerification,openSiteBrowser}=require('./site-verification.cjs');
const {PublicSites}=require('./public-sites.cjs');
const {MonitorDemo}=require('./monitor-demo.cjs');
const {SshStatus}=require('./ssh-status.cjs');
const {SshInteraction}=require('./ssh-interaction.cjs');
const {MonitorSources}=require('./monitor-sources.cjs');
const {parseConnection,parseSnapshot}=require('./monitor-contract.cjs');
const {SiteRepairBridge}=require('./site-repair.cjs');
const {Widgets,SystemStatus}=require('./widget-state.cjs');
const {FocusedDesktop}=require('./focused-desktop.cjs');
const {ModuleHost,notificationText:moduleText}=require('./module-host.cjs');
const {websiteFeedIpc}=require('./website-feed-ipc.cjs');
const startup=require('./startup.cjs'),text=require('./candidate-messages.cjs');
let instance;
async function start({window:win,open=()=>{},hold=()=>{},quit=()=>app.quit(),directory=app.getPath('userData'),test=false,setBounds,workspace}){
 if(instance)throw Error('runtime_already_started');
 workspace?.bind(next=>{win=next;});
 const awakeUI=()=>!!win&&!win.isDestroyed();
 const {canRestart}=require('./workspace-settings.cjs');
 let applying=false,lastRecovery=0,installRetry=0;
 const idle=()=>!!workspace&&workspace.economy&&!workspace.visible()&&!workspace.editing()&&!held.size&&!remote?.suspended&&!modules?.deadline;
 const selections=new Map(),notices=new Map(),handlers=[];
 const locks=new Set();
 const sshClipboard=new (require('./ssh-clipboard.cjs').SshClipboard)({clipboard,ClipboardItem,getSync:()=>clip});
 const lockEvents=Object.fromEntries(['lock-screen','suspend','unlock-screen','resume'].map(name=>[name,()=>{
   if(name==='lock-screen'||name==='suspend')locks.add(name);
   else locks.delete(name==='resume'?'suspend':'lock-screen');
   if(sharing)sharing.locked=locks.size>0;
   if(clip){clip.locked=locks.size>0;if(clip.locked)workspace?.studio?.parent?.webContents.send('studio:collapse');}
   tailscale?.lock();siteCenter.reset();
   if(locks.size)webhooks.pause();else webhooks.start();
   if(locks.size){mail.pause();void sshClipboard.clear();}else mail.start();
   publish();
   if(locks.size){
     void kvm?.pause().catch(()=>{});
     void remote?.lock?.(true).catch(()=>{});
   }else{
     if(sharing)sharing.lastAttempt=0;
     void remote?.lock?.(false).catch(()=>{});
     void poll();
   }
 }]));
 // One authenticated waiter covers input ownership, clipboard, pairing and files.
 async function waitForChanges(){
   while(!closed&&core?.desktopWake){
     try{
       const result=await core.call('desktop_wait');
       if(closed||!result.changed)continue;
       kvm.wake();if(!persistent)void kvm.monitor().catch(()=>kvm.fail('kvm_connection_failed'));
       clip.wake();void poll();
     }catch{
       if(!closed)await new Promise(resolve=>setTimeout(resolve,3000).unref());
     }
   }
 }
 let readyResolve;const ready=new Promise(resolve=>{readyResolve=resolve;});
 let tailscale,closed=false,polling=false,page='home',lastState,core,updates,clip,kvm,sharing,remote,awake,modules,captchaAssistant,siteRepair,receive,timer,desktop,recovery,reminderHoldTimer,lastSystemPublish=0;
 const persistent=!test;
 const hiddenQA=test&&process.env.NOTCH_QA_HIDDEN==='1';
 const kimi=new Kimi({directory,storage:test?{isEncryptionAvailable:()=>false}:safeStorage});
 const modelUpdate=status=>{workspace?.studio?.modelsChanged?.();if(awakeUI())win.webContents.send('candidate:models-update',status);};
 const account=new CodexAccount({directory,enabled:!test,openExternal:url=>shell.openExternal(url),
   changed:()=>{try{modelUpdate(models.status());}catch{/* Keep independently stored profiles usable. */}}});
 const aiLocale=()=>require('./workspace-settings.cjs').languageFor(workspace?.language,app.getLocale());
 const trial=new (require('./ai-trial.cjs').AiTrial)({directory,locale:aiLocale,
   fetch:test?null:(url,options)=>net.fetch(url,options)});
 const local=require('./island-studio/local-chat.cjs').createLocalChat({
   context:()=>({...lastState?.workspace,language:aiLocale()}),discover:!test});
 const models=new ModelProfiles({directory,storage:kimi.storage,kimi,codex:account,trial,local,changed:modelUpdate});
 const held=new Set();
 const ownedHold=owner=>value=>{if(value)held.add(owner);else held.delete(owner);hold(held.size>0);};
 let pairCodePrompt='';
 const holdPairCode=ownedHold('pair-code-switch');
 const valid=e=>awakeUI()&&e.sender===win.webContents&&e.senderFrame===win.webContents.mainFrame;
 const expand=(value,activate=false)=>{if(value)open({page,activate});};
 const backgroundRoute=fn=>{if(!modules?.deadline&&!pairCodePrompt)fn();};
 const showPairCodeRequest=request=>{
   const pending=request&&typeof request.id==='string'&&request.expires>Date.now()/1000?request.id:'';
   if(!pending){
     if(pairCodePrompt)holdPairCode(false);
     pairCodePrompt='';
     return;
   }
   if(!modules?.deadline&&pending!==pairCodePrompt){
     pairCodePrompt=pending;
     holdPairCode(true);
     page='devices';
     open({page,view:'devices',activate:false});
   }
 };
 const notify=(title,body,id,route)=>{if(test||!Notification.isSupported())return;
   if(workspace?.studio?.enabled && (route?.page==='files' || ['website-status','website-verification','public-sites'].includes(id))) return;
   const kind=route?.page==='server'?'siteNotices':route?.page==='files'?'fileNotices':route?.page==='settings'?'updateNotices':route?.page==='home'?'todoNotices':'remoteNotices';
   if(workspace&&!workspace.allowed(kind))return;const n=new Notification({title,body,silent:true});n.on('click',()=>backgroundRoute(()=>{
   const issue=route?.siteIssue;
   if(issue&&verificationPortal.isMuted(issue.server,issue.site))return;
   if(route){page=route.page;open({...route,activate:true});}else expand(true,true);
 }));n.show();notices.set(id,n);};
 const widgets=new Widgets(directory,()=>notify(text.timerTitle,text.timerComplete,'timer')),system=new SystemStatus();
 const verificationPortal=siteVerification({
   file:path.join(directory,'site-verification-portals.json'),
   state:()=>modules?.state,isOnline:()=>net.isOnline(),openBrowser:url=>openSiteBrowser(url,target=>shell.openExternal(target)),
   openDesktop:request=>modules.activate(JSON.stringify([request.server,request.id,request.revision]),true),
 });
 const siteAlerts=new SiteAlerts({file:path.join(directory,'site-alerts.json'),isMuted:verificationPortal.isMuted,alert:siteIssue=>{
   const manual=verificationPortal.tasks(modules?.state).find(r=>r.source===siteIssue.server&&r.site===siteIssue.site);
   if(manual){notify(text.siteManualTitle,text.siteManualBody,'website-verification',{page:'server',view:'requests',siteIssue});return;}
   const route={page:'server',view:'sites'};
   notify(text.siteAlertTitle,text.siteAlertBody,'website-status',{...route,siteIssue});
 }});
 const handler=(name,fn)=>{handlers.push(name);ipcMain.handle(name,async(e,...args)=>{if(!valid(e))return {ok:false,error:'ipc_not_authorized'};try{return {ok:true,result:await fn(...args)};}catch(error){return {ok:false,error:/^[a-z_]+$/.test(error.message)?error.message:'operation_failed'};}});};
 const stage=(paths,remember=true)=>{
  if(!Array.isArray(paths)||!paths.length||paths.length>64)throw Error('too_many_files');
  const files=paths.map(file=>{if(typeof file!=='string'||!path.isAbsolute(file))throw Error('invalid_selection');const stat=fs.lstatSync(file);if((!stat.isFile()&&!stat.isDirectory())||stat.isSymbolicLink())throw Error('files_only');return {path:file,name:path.basename(file),size:stat.isDirectory()?0:stat.size,folder:stat.isDirectory()};});
  const id=crypto.randomUUID();if(remember)selections.set(id,{files,expires:Date.now()+3600000});while(selections.size>20)selections.delete(selections.keys().next().value);
  return {id,files:files.map(({name,size,folder})=>({name,size,folder}))};
 };
 const publish=()=>{if((workspace||awakeUI())&&lastState){
   lastState.verificationOpen=!!modules?.deadline;
   lastState.interactionHeld=held.size>0;
   lastState.websiteFeeds=feedIpc.view();
   if(modules)lastState.modules=modules.state;
   lastState.websiteVerification=verificationPortal.view(modules?.state);
   lastState.websiteManualTasks=verificationPortal.tasks(modules?.state);
   if(workspace&&awakeUI())lastState.mutedSites=verificationPortal.mutedSites();
   lastState.publicSites=publicSites.view();
   lastState.webhook=webhooks.view();
   lastState.mailAlerts=mail.view().alerts;
   try{lastState.monitorSources=monitorSources.view();lastState.monitorSourcesError='';}
   catch{lastState.monitorSources={sources:[]};lastState.monitorSourcesError='storage_error';}
   lastState.localNetworkOffline=!net.isOnline();
   if(tailscale)lastState.tailscale=tailscale.view();
   lastState.siteV2=siteCenter.view(lastState,verificationPortal.isMuted);
   workspace?.onState(lastState);
   if(awakeUI())win.webContents.send('candidate:update',lastState);
 }};
 const publicSites=new PublicSites({directory,isOnline:()=>net.isOnline(),
   changed:publish,
   alert:kind=>{
     const locale=(workspace?.language||app.getLocale());
     const language=locale.startsWith('zh')?(/TW|HK|MO|Hant/i.test(locale)?'zh-TW':'zh-CN'):locale.split('-')[0];
     const message=text.publicSites[language]||text.publicSites.en;
     notify(message.title,message[kind],'public-sites',{page:'server',view:'sites'});
   },
 });
 const storage=test?{isEncryptionAvailable:()=>false,getSelectedStorageBackend:()=> 'basic_text'}:safeStorage;
 const hookDemo=hiddenQA&&!process.env.NOTCH_INSTALL_ROOT&&process.env.NOTCH_QA_HOOK_LIVE==='1';
 const webhooks=new (require('./website-hooks.cjs').WebsiteHooks)({
   directory,storage:hookDemo?safeStorage:storage,clipboard:hookDemo?{writeText(){}}:clipboard,changed:publish,
   locked:()=>closed||locks.size>0||!!clip?.locked,language:()=>workspace?.language||app.getLocale()
 });
 const mailLocked=()=>closed||locks.size>0||clip?.locked!==false;
 // The interactive Windows preview owns its own profile. Hidden QA never touches real credentials.
 const previewMail=test&&!hiddenQA&&process.platform==='win32'&&workspace?.studio?.preview===true&&
   !process.env.NOTCH_INSTALL_ROOT&&path.resolve(directory)===path.resolve(__dirname,'../../.local/island-preview');
 const mail=new (require('./mail-service.cjs').MailService)({
   directory,storage:previewMail?safeStorage:storage,locked:mailLocked,online:()=>net.isOnline(),changed:publish,
   // Use the same system proxy as the desktop without sharing browser cookies.
   mailFetch:!test||previewMail?(url,options)=>net.fetch(url,options):undefined,
   notices:()=>workspace?.preferences?.mailNotices!==false,
   ...require('./mail-desktop.cjs').desktopOptions({
     dialog,shell,parent:()=>workspace?.studio?.parent,language:aiLocale,locked:mailLocked,downloads:()=>app.getPath('downloads'),
     preview:previewMail?{directory,storage:safeStorage}:undefined
   })
 });
 // The desktop may navigate to a current reminder, never request an arbitrary
 // message or account. Only an explicit open can enable a hidden Tools page.
 const openMail=fields=>{
   const item=mail.view().alerts.find(m=>m.accountId===fields?.accountId&&m.id===fields?.id);
   if((fields&&!item)||mailLocked()||!workspace?.studio||!lastState)return false;
   if(workspace.preferences.hide.includes('tools')){
     workspace.action('workspace_settings',{hide:workspace.preferences.hide.filter(page=>page!=='tools')});
     publish();
   }
   workspace.studio.peek({page:'mail',accountId:item?.accountId,id:item?.id},lastState);
   return true;
 };
 const {SiteCenter}=require('./site-center.cjs');
 const localSiteDemo=process.env.NOTCH_SITE_V2_DEMO==='1'&&test&&!process.env.NOTCH_INSTALL_ROOT;
 const siteCenter=new SiteCenter({directory,storage:localSiteDemo?safeStorage:storage,localDemo:localSiteDemo,
   locked:()=>locks.size>0||!!clip?.locked,online:()=>localSiteDemo||net.isOnline(),changed:publish});
 const invitations=test?null:require('./site-invitation.cjs').bind({app,dialog,center:siteCenter,open,locked:()=>closed||locks.size>0||!!clip?.locked});
 const siteV2=(action,fields,island=false)=>{
   if(!fields||typeof fields!=='object'||Array.isArray(fields)||JSON.stringify(fields).length>4096)throw Error('invalid_request');
   if(locks.size||clip?.locked)throw Error('site_unavailable');
   if(!island&&action.startsWith('site_v2_hook_')&&awakeUI()&&
      ((win.isVisible()&&!win.isMinimized())||hookDemo))
     return webhooks.act(action.slice('site_v2_hook_'.length),fields);
   switch(action){
    case 'site_v2_import':if(!island&&invitations&&awakeUI()&&win.isVisible())return invitations.connect();break;
    case 'site_v2_help':if(!island)return shell.openExternal('https://github.com/WuLan-creator/NotchShare-OSS/blob/main/docs/website.md');break;
    case 'site_v2_preview':if(!island)return siteCenter.preview(fields);break;
    case 'site_v2_save':if(!island)return siteCenter.save(fields);break;
    case 'site_v2_remove':if(!island)return siteCenter.remove(fields);break;
    case 'site_v2_snooze':return siteCenter.snooze(fields);
    case 'site_v2_action':return siteCenter.submit(fields);
    case 'site_v2_image':return siteCenter.image(fields);
    case 'site_v2_open_notice':return shell.openExternal(siteCenter.noticeURL(fields));
   }
   throw Error('invalid_request');
 };
 const {WebsiteFeeds}=require('./website-feeds.cjs');
 const feeds=new WebsiteFeeds({directory,safeStorage:storage});
 const feedIpc=websiteFeedIpc({feeds,hold:ownedHold('website-import'),changed:()=>modules?.refreshFeeds(),
   choose:()=>dialog.showOpenDialog(win,{properties:['openFile','multiSelections'],filters:[{name:'JSON',extensions:['json']}]})});
 const demo=new MonitorDemo();
 const monitorSources=new MonitorSources({directory,storage,isOnline:()=>net.isOnline(),changed:publish});
 const sshInteraction=new SshInteraction(ownedHold('ssh-setup'));
 const sshStatus=new SshStatus({directory,storage,language:aiLocale,choose:async()=>{
  const result=await dialog.showOpenDialog(win,{properties:['openFile']});
  return result.canceled?null:result.filePaths[0];
 }});
 async function poll(){
  if(closed||polling||applying)return;polling=true;
  try{
   const status=await core.call('status');
   clip.setPeers(status.peers);
   if(tailscale?.link.pending.size)status.pairs=status.pairs.filter(pair=>!tailscale.link.pending.has(pair.peer));
   updates?.observePeers(status.peers);await remote.update(status);
   awake?.update((remote.state.rdp_ready??remote.state.host_ready)===true||
     !!(remote.state.console_enabled&&remote.state.console_grants?.length));
   if(sharing)await sharing.update(status);
   let login;try{login=startup.get(app,process.env.NOTCH_INSTALL_ROOT||'');}catch{login={available:false,enabled:false,error:'startup_conflict'};}
   if(!idle()||Date.now()-lastRecovery>30000){lastRecovery=Date.now();recovery?.save();}
   lastState={...status,page,expanded:true,motion:{active:false,phase:'idle',id:0},persistent:core.persistent,widgets:widgets.read(),system:{...system.sample(),platform:process.platform},desktop:desktop?.state(),modules:modules.state,power:awake?.state,remote:remote.state,sharing:sharing?.state,kvm:kvm.state,clipboard:clip.state,startup:login,updates:updates.state,error:status.error||receive.error||recovery?.error||''};
   if(Date.now()-lastSystemPublish>=5000){lastSystemPublish=Date.now();try{await core.call('system_publish',{sample:lastState.system});}catch{lastState.system.error='system_unavailable';}}
   const hasAgentMetrics=modules.state.views['server-ops']?.servers.some(server=>
     server.allowed&&server.online&&server.telemetry?.sample&&['ok','partial'].includes(server.telemetry.status));
   const config=workspace?.preferences;
   const showServers=config&&(!config.hide.includes('ssh')||['left','right'].includes(config.dock));
   const needSamples=config&&(showServers||config.cpuNotices||config.ramNotices||config.diskNotices);
   const sshOverview=(!workspace||showServers)&&locks.size===0?sshStatus.overview():null;
   lastState.sshServers=needSamples&&locks.size===0?sshStatus.indicators():[];
   lastState.sshOverview=hasAgentMetrics?null:sshOverview;
   showPairCodeRequest(status.pairCodeRequest);
   workspace?.onState(lastState);
   instance.health?.update(lastState);await receive.opened(status.transfers);
   for(const pair of status.pairs||[])if(!notices.has('pair-'+pair.id)){
     notices.set('pair-'+pair.id,null);notify('NotchShare',text.pairRequest,'pair-'+pair.id,{page:'devices',view:'devices'});
   }
   for(const transfer of status.transfers){const key=transfer.id+':'+transfer.state;if(notices.has(key))continue;notices.set(key,null);if(transfer.direction==='receive'&&transfer.state==='offered')notify(text.receiveTitle,transfer.names.slice(0,3).join('、')+' · '+text.receiveSuffix,key,{page:'files',view:'incoming'});if(transfer.direction==='receive'&&transfer.state==='completed')notify(text.completeTitle,transfer.names.length+' '+text.completeSuffix,key,{page:'files',view:'files'});}
   publish();
   if(persistent&&workspace?.preferences.autoUpdate&&updates.staged&&!updates.state.auto_blocked&&
      Date.now()>installRetry&&Date.now()-updates.stagedAt>=15000&&restartAllowed(true)){
     void install(true).catch(e=>{
       installRetry=Date.now()+60000;
       if(e.message!=='update_busy'){
         updates.autoBlocked=updates.staged.version;
         updates.state={...updates.state,error:'update_prepare_failed',auto_blocked:true};
       }
     });
   }
  }catch{clip?.setPeers([]);showPairCodeRequest(null);lastState={...lastState,pairCodeRequest:null,error:'core_unavailable',expanded:true};instance.health?.update(lastState);publish();}finally{polling=false;}
 }
 function restartAllowed(automatic){
   return (!automatic||(workspace.preferences.autoUpdate&&workspace.idle()))&&
      canRestart({state:lastState,active:kvm.state.active||kvm.starting||remote.suspended||remote.setting||pairCodePrompt||clip.sending||clip.applying||sharing?.busy,
        editing:workspace?.editing(),held:held.size>0,automatic,visible:workspace?.visible(),
        restorePrompts:()=>desktop?.canRestorePrompts()});
 }
 async function install(automatic){
   if(applying||!restartAllowed(automatic))throw Error('update_busy');
   applying=true;
   try{
     await updates.ensureIdle();
     if(!restartAllowed(automatic))throw Error('update_busy');
     sharing?.close();await kvm.pause();await clip.pause();
     await updates.apply(()=>restartAllowed(automatic));
   }catch(e){
     applying=false;if(sharing)sharing.closed=false;
     void poll();throw e;
   }
   setTimeout(quit,200);return true;
 }
 function schedule(){
   if(closed)return;
   const interval=idle()?4000:1000;
   timer=setTimeout(()=>{void poll().finally(schedule);},interval);
 }
 instance={stop,stage,health:null,startup:enabled=>typeof enabled==='boolean'?startup.set(app,process.env.NOTCH_INSTALL_ROOT||'',enabled):startup.get(app,process.env.NOTCH_INSTALL_ROOT||'')};
 if(previewMail)instance.previewMailbox=()=>openMail();
 handler('candidate:ready',()=>ready);
 handler('candidate:models-status',checkTrial=>models.prepare(checkTrial===true));
 handler('candidate:models-account-login',async()=>{await account.login();return models.status();});
 handler('candidate:models-account-cancel',async()=>{await account.cancel();return models.status();});
 handler('candidate:models-account-logout',async()=>{await account.logout();return models.status();});
 handler('candidate:models-account-link',provider=>{
   const sites=new Map([
     ['codex','https://openai.com/codex/'],
     ['claude','https://claude.ai/login'],['copilot','https://github.com/settings/copilot'],['grok','https://grok.com/'],
   ]);
   const url=sites.get(provider);
   if(!url)throw Error('model_config');
   return shell.openExternal(url);
 });
 handler('candidate:models-save',fields=>models.save(fields));
 handler('candidate:models-remove',id=>models.remove(id));
 handler('candidate:models-select',selection=>{models.select(selection);return models.prepare();});
 handler('candidate:models-discover',fields=>models.discover(fields));
 handler('candidate:models-abort',id=>models.abort(id));
 handler('candidate:models-chat',fields=>models.chat(fields,event=>{if(awakeUI())win.webContents.send('candidate:models-event',event);}));
 async function stop(){
  if(closed)return;closed=true;
  webhooks.close();
  mail.close();
  await sshClipboard.clear();
  showPairCodeRequest(null);
  tailscale?.stop();feedIpc.close();feeds.close();sshInteraction.close();sshStatus.close();demo.close();monitorSources.close();publicSites.close();invitations?.close();siteCenter.close();
  for(const [name,fn] of Object.entries(lockEvents))powerMonitor.removeListener(name,fn);
  clearTimeout(timer);updates?.stop();clearTimeout(reminderHoldTimer);for(const name of handlers)ipcMain.removeHandler(name);
  recovery?.save();
  modules?.close();sharing?.close();awake?.close();widgets.close?.();desktop?.close();
  captchaAssistant?.close();siteRepair?.close();models.close();account.close();kimi.close();
  await Promise.allSettled([remote?.close(),kvm?.pause(),clip?.pause()]);kvm?.close();clip?.close();core?.child.kill();
  const lease=workspace?.studio?.lease;
  if(lease?.restore){
    const child=core?.child;
    if(child&&child.exitCode===null&&child.signalCode===null)await new Promise(resolve=>{
      const timer=setTimeout(resolve,3000);
      child.once('exit',()=>{clearTimeout(timer);resolve();});
    });
    for(let i=0;i<10;i++){
      try{lease.restore();break;}
      catch{if(i===9)console.warn('studio_runtime_restore_failed');else await new Promise(r=>setTimeout(r,100));}
    }
  }
  await workspace?.studio?.history.close();
 }
 try{
  workspace?.studio?.lease.activate?.();
  const executable=coreExecutable(path.resolve(__dirname,'../..'),{loopback:test});
  // A side-by-side preview may share the profile but never manage the installation.
  const managed=persistent&&!!process.env.NOTCH_INSTALL_ROOT&&!require('./island-studio/mode.cjs').isTrial();
  recovery=new ProfileRecovery({directory,installRoot:managed?process.env.NOTCH_INSTALL_ROOT||'':'',storage});
  recovery.restore();
  core=await startCore({directory,executable,name:test&&process.env.NOTCH_TEST_LAN==='1'?({darwin:'Intel Mac',linux:'UOS',win32:'Windows'}[process.platform]||'NotchShare'):os.hostname(),safeStorage:storage,loopback:test});
  core.desktopWake=core.supportsDesktopWake;
  if(!test) {
    const {Tailscale}=require('./tailscale.cjs');
    tailscale=new Tailscale({directory,core,shell,request:(url,opts)=>net.fetch(url,opts),
      locked:()=>closed||!!locks.size||!!clip?.locked,changed:publish});
    tailscale.start();
  }
  updates=new Updates(managed?process.env.NOTCH_INSTALL_ROOT||'':'',core,{
    github:managed?new GitHubUpdateSource(directory,storage):undefined,
    onStaged:(version,product)=>{
      const automatic=workspace?.preferences.autoUpdate&&!updates.state.auto_blocked;
      const message=updateNotification((workspace?.language||app.getLocale()),version,automatic,product);
      notify(message.title,message.body,'software-update',{page:'settings',view:'updates'});
    },
  });
  clip=new ClipboardSync({core,clipboard:new ClipboardPort({clipboard,ClipboardItem,nativeImage}),nativeImage,
    history:workspace?.studio?.history,group:workspace?.studio?.group,preferred:workspace?.studio?.lease.preferred,
    onHistoryChange(){
      if(closed||!lastState)return;
      const previous=lastState.clipboard;
      lastState.clipboard=clip.state;
      // Plain history updates have their own island event. Don't rebuild
      // the entire workspace for every copy while both windows are hidden.
      if(previous?.historyRevision!==clip.state.historyRevision&&previous?.persistent===clip.state.persistent){
        if(awakeUI()&&(hiddenQA||win.isVisible()))win.webContents.send('candidate:update',lastState);
      }else publish();
    },
    revokeGroup:workspace?.studio?.lease.revoke});
  clip.setPeers([]);
  const {MacPermissions}=require('./mac-permissions.cjs');
  const permissions=process.platform==='darwin'&&persistent?new MacPermissions({systemPreferences,shell}):null;
  if(permissions)await permissions.refresh();
  kvm=new Kvm({core,scale:()=>process.platform==='darwin'?1:screen.getPrimaryDisplay().scaleFactor});
  if(persistent)sharing=new Sharing({core,kvm,clip,permissions,file:path.join(directory,'sharing-settings.json')});
  else await kvm.listen();
  let moduleHolds=0;
  const holdModule=ownedHold('module');
  modules=new ModuleHost({core,feeds,pollDelay:()=>idle()?5000:1000,expand:(_value,activate)=>open({page:'server',view:'requests',verification:'open',activate}),
   restore:close=>open({verification:'restore',close}),hold:value=>{moduleHolds+=value?1:-1;holdModule(moduleHolds>0);},
   canCollapse:()=>held.size===0,
   changed:(state,native)=>{captchaAssistant?.update(native);if(!test){siteAlerts.update(state);siteRepair?.update(native,lastState?.id);state.siteError=siteAlerts.error||siteRepair?.error||'';}if(lastState){lastState={...lastState,modules:state};publish();}},notify:({count},action)=>{if(test||workspace&&!workspace.allowed('siteNotices'))return;const n=new Notification({title:moduleText.title,body:moduleText.body(count),silent:false});n.on('click',action);n.show();}});
  if(!test)siteRepair=new SiteRepairBridge({core,file:path.join(directory,'site-repair.json')});
  captchaAssistant=new CaptchaAssistant({host:modules,kimi,changed:version=>{if(awakeUI())win.webContents.send('candidate:verification-changed',version);}});
  receive=new Receive({core,dialog,shell,window:()=>workspace?.studio?.parent||win,hold:ownedHold('receive'),defaultPath:app.getPath('downloads')});const initial=await core.call('status');receive.seed(initial.transfers);
  clip.locked=locks.size>0;
  const saveWidget=(fields,previous)=>{
    if(previous!==undefined&&widgets.read().note!==previous)throw Error('note_changed');
    if(locks.size)throw Error('clipboard_locked');
    const saved=widgets.save(fields);
    if(lastState){lastState.widgets=saved;publish();}
    return saved;
  };
  workspace?.studio?.bind({core,clip,models,saveWidget,stage:paths=>stage(paths,false),receive,isMuted:verificationPortal.isMuted,check:id=>publicSites.check(id),
   mail,openMail,siteV2:(action,fields)=>siteV2(action,fields,true)});
  if(persistent||workspace?.studio?.preview){
    for(const [name,fn] of Object.entries(lockEvents))powerMonitor.on(name,fn);
    // Native change notifications work without a peer, even with sync off.
    // Hidden QA and scripted tests never start the local clipboard watcher.
    void clip.startLocal().catch(()=>{}); // The history view reports listener errors.
  }
  let consoleGrants;
  if(workspace?.studio&&persistent&&process.platform==='win32'){
    const {ConsoleGrants,confirmLocal}=require('./island-studio/console-grants.cjs');
    consoleGrants=new ConsoleGrants(path.join(app.getPath('appData'),'notchshare-island-studio'),storage,
      device=>confirmLocal({owner:win,dialog,device,lang:(workspace?.language||app.getLocale())}));
  }
  remote=new Remote({core,directory,storage,permissions,consoleGrants,display:()=>screen.getPrimaryDisplay(),attention:()=>backgroundRoute(()=>{page='devices';open({page,view:'remote',activate:true});}),hold:ownedHold('remote'),suspend:async value=>{if(sharing)sharing.remoteSuspended=value;if(value)await kvm.pause();}});await remote.initialize();
  if(persistent){awake=new HostAwake({powerSaveBlocker,powerMonitor});instance.health=new RuntimeHealth(directory,Number(process.env.NOTCH_RELEASE_VERSION||27));try{if(managed)startup.menu(app,shell,process.env.NOTCH_INSTALL_ROOT||'');}catch{/* Current startup status remains visible. */}}
  const holdReminder = ownedHold('todo-reminder');
  desktop=new FocusedDesktop({manageWindow:false,todosChanged:rows=>awakeUI()&&win.webContents.send('settings:changed','store:todos',rows),directory,window:win,screen,setBounds,
   changed:state=>{workspace?.studio?.todosChanged?.();if(!state.prompts.length)holdReminder(false);if(lastState){lastState={...lastState,desktop:state};publish();}},
   attention:()=>{
    if(workspace?.studio?.enabled||(workspace&&!workspace.allowed('todoNotices')))return;
    backgroundRoute(()=>{
     clearTimeout(reminderHoldTimer);
     holdReminder(true);
     reminderHoldTimer=setTimeout(()=>holdReminder(false),5000);
     open({page:'home',view:'todo',activate:false});
    });
    notify('待办到期','请填写完成或未完成状态','todo-reminder',{page:'home',view:'todo'});
   },
  });
  workspace?.studio?.bindTodos?.(desktop);
  instance.writeTodos=rows=>desktop.replaceTodos(rows);
  handler('candidate:action',async(action,fields={})=>{
   if(!fields||typeof fields!=='object'||Array.isArray(fields)||JSON.stringify(fields).length>16384)throw Error('invalid_request');
   if(typeof action==='string'&&action.startsWith('tailscale_')){
     if(!tailscale||!awakeUI()||!win.isVisible())throw Error('invalid_request');
     if(action==='tailscale_enable'){
       if(tailscale.confirming||locks.size||clip?.locked||!core.persistent)throw Error('invalid_request');
       tailscale.confirming=true;
       const zh=(workspace?.language||app.getLocale()).startsWith('zh'),install=!tailscale.view().installed;
       try{
         const caption=zh?(install?'安装并连接':'允许连接'):(install?'Install and connect':'Allow connection');
         const {response}=await dialog.showMessageBox(win,{type:'question',title:'NotchShare · Tailscale',
           message:zh?(install?'要安装 Tailscale 并自动配对自己的设备吗？':'允许通过 Tailscale 自动配对自己的设备吗？'):
             (install?'Install Tailscale and pair your devices automatically?':'Automatically pair your own devices over Tailscale?'),
           detail:(install?(zh?'将下载并校验官方安装包，再打开系统安装程序和官方登录页。':'The official installer will be downloaded and verified before setup and sign-in. '):'')+
             (zh?'开启后，同一 Tailscale 账号下也启用此功能的电脑可自动成为受信任设备。请只在个人账号上使用。不会授予免确认远控权限。':
               'Other computers on this Tailscale account that also enable this feature can become trusted devices. Use a personal account only. This does not grant unattended remote control.'),
           buttons:[caption,zh?'取消':'Cancel'],defaultId:1,cancelId:1,noLink:true});
         if(response!==0||!awakeUI()||!win.isVisible())return false;
       }finally{tailscale.confirming=false;}
     }
     return tailscale.action(action);
   }
   if(typeof action==='string'&&action.startsWith('site_v2_'))return siteV2(action,fields);
   if(action==='mail_open'||action==='mail_dismiss'||action==='mail_launch'){
     if(mailLocked()||!awakeUI()||!win.isVisible()||win.isMinimized())return false;
     if(action==='mail_launch')return openMail();
     if(action==='mail_open')return openMail(fields);
     return (await mail.act('dismiss',fields)).ok;
   }
   if(workspace&&action.startsWith('workspace_')){
     if(action==='workspace_latency_notice'&&(mailLocked()||!awakeUI()||(!hiddenQA&&!win.isVisible())))return false;
     const result=workspace.action(action,fields);
     if(action==='workspace_reset'||action==='workspace_settings'){
       if(workspace.preferences.mailNotices===false)mail.clearNotices();
       publish();
     }
     return result;
   }
   if(action==='website_unmute'){const result=verificationPortal.unmute(fields.key);publish();return result;}
   if(action==='sharing_peer'&&sharing)return sharing.select(fields.peer);
   if(action==='sharing_arrange'&&sharing)return sharing.arrange(fields);
   if(action==='sharing_permissions'&&permissions){
     if(fields.pane)return permissions.open(fields.pane);
     const state=await permissions.refresh();
     await remote.refreshPermissions();
     if(sharing)sharing.lastAttempt=0;
     return state;
   }
   if(action==='desktop_expand'){const result=desktop.action(action,fields);open(fields.expanded?{resume:true}:{close:true});return result;}
   if(action.startsWith('desktop_')||action.startsWith('todo_'))return desktop.action(action,fields);
   if(action==='status')return lastState||initial;
   if(['module_list','module_view','module_action','module_config'].includes(action))return modules.action(action,fields);
   if(action==='widgets_get')return widgets.read();
   if(action==='widgets_save'){
     const {previous,...value}=fields;
     return saveWidget(value,previous);
   }
   if(action==='remote_status')return remote.state;if(action==='host_status')return core.call('host_status');
   if(action==='remote_console_grant'){
     if(!consoleGrants||locks.size||!awakeUI()||!win.isVisible()||
        (fields.enabled&&(kvm.state.active||kvm.starting||!win.isFocused())))throw Error('remote_local_required');
     try{return await remote.action(action,fields);}finally{await poll();}
   }
   if(['host_install','host_disable','host_bind','host_bind_confirm','host_bind_reject','remote_setup','remote_desktop_setup','remote_end_desktop','remote_connect','remote_login','remote_stop','remote_decide','remote_revoke','remote_forget'].includes(action)){const result=await remote.action(action,fields);recovery.save();return result;}
   if(action==='diagnostic'){let native;try{native=await kvm.diagnostic();}catch{native={error:'kvm_native_failed'};}return {...await core.call('diagnostic'),modules:modules.diagnostic(),kvm:native,health:instance.health?.diagnostic()};}
   if(action==='decide'&&fields.accept===true)return receive.accept(fields.id);if(action==='open_received')return receive.open(fields.id);
   if(action==='kvm_config')return sharing?sharing.set('keyboard',fields.enabled,fields.peer):kvm.sharing(fields.enabled,fields.peer,fields.side);
   if(action==='kvm_layout')return sharing?sharing.layout(fields.side):kvm.layout(fields.side,fields);
   if(action==='kvm_start')return kvm.start();if(action==='kvm_leave')return kvm.leave();
   if(typeof action==='string'&&action.startsWith('clipboard_history_')){
     const studio=workspace?.studio,owner=win;
     if(!studio?.historyAction)throw Error('clipboard_locked');
     const visible=()=>!closed&&!locks.size&&awakeUI()&&win===owner&&
       (hiddenQA||(win.isVisible()&&!win.isMinimized()));
     const op=action.slice('clipboard_history_'.length);
     const value=op==='list'?fields.page:op==='config'?fields.enabled:fields.id;
     return studio.historyAction('history-'+op,value,fields.mode,visible);
   }
   if(action==='clipboard_config')return sharing?sharing.set('clipboard',fields.enabled,fields.peer):clip.configure(fields.enabled,fields.peer);
   if(action==='startup_set')return startup.set(app,process.env.NOTCH_INSTALL_ROOT||'',fields.enabled);
   if(action==='update_check')return updates.check();
   if(action==='update_github_token')return updates.setGitHubToken(fields.token);
   if(action==='update_apply')return install(false);
   if(action==='revoke'){if(consoleGrants)await remote.revokeConsole(fields.peer);await kvm.pause();if(clip.state.enabled)await clip.pause();}
   if(['invite','join','pair_nearby','pair_code_connect','pair_code_reveal'].includes(action))tailscale?.manual();
   if(action==='revoke'&&lastState?.peers?.some(p=>p.id===fields.peer))tailscale?.forget(fields.peer);
   if(['pair_code_view','pair_code_reveal'].includes(action))return core.call(action);
   if(!['invite','join','pair_nearby','confirm_pair','pair_code_connect','pair_code_decide','decide','cancel','pause','revoke'].includes(action))throw Error('unknown_action');const result=await core.call(action,fields);if(action==='revoke')sharing?.forget(fields.peer);recovery.save();return result;
  });
  handler('candidate:public-sites-add',(url,mode)=>publicSites.add(url,mode));
  handler('candidate:website-manual-verification',async(source,site)=>{
   const result=await verificationPortal.open(source,site);
   publish();return result;
  });
  handler('candidate:website-mute-verification',(source,site)=>{
   const result=verificationPortal.mute(source,site);
   publish();return result;
  });
  for(const method of ['choose','connect','remove']){
   const channel='candidate:website-'+method;handlers.push(channel);
   ipcMain.handle(channel,(_e,...args)=>{if(!valid(_e))throw Error('无权访问网站连接。');return feedIpc[method](...args);});
  }
  handler('candidate:public-sites-remove',id=>publicSites.remove(id));
  handler('candidate:public-sites-check',id=>publicSites.check(id));
  handler('candidate:monitor-demo',async()=>parseConnection(await demo.start()));
  const sshVisible=()=>!closed&&!locks.size&&!clip?.locked&&awakeUI()&&(hiddenQA||(win.isVisible()&&!win.isMinimized()));
  handler('candidate:ssh-view',()=>sshStatus.view(true));
  handler('candidate:ssh-update',(id,fields)=>{
   if(!sshVisible())throw Error('ssh_expired');
   const saved=sshStatus.update(id,fields);
   publish();return saved;
  });
  handler('candidate:ssh-refresh',id=>{
   if(!sshVisible())throw Error('ssh_expired');
   return sshStatus.read(id,false,true);
  });
  handler('candidate:ssh-use',(id,action)=>{
   const owner=win;
   const active=()=>sshVisible()&&owner===win&&win.isFocused()&&!kvm?.active&&!kvm?.starting;
   if(!active())throw Error('ssh_expired');
   return sshInteraction.run(()=>sshStatus.use(id,action,{
    active,show:file=>shell.showItemInFolder(file),
    confirm:account=>sshClipboard.confirm(owner,dialog,aiLocale(),account),
    copy:value=>sshClipboard.copy(value,active)
   }));
  });
  handler('candidate:ssh-release-key',keyRef=>sshStatus.releaseKey(keyRef));
  handler('candidate:ssh-key',()=>sshInteraction.run(()=>sshStatus.chooseKey()));
  handler('candidate:ssh-inspect',fields=>sshInteraction.run(()=>sshStatus.inspect(fields)));
  handler('candidate:ssh-connect',ticket=>{
    if(locks.size||clip?.locked)throw Error('ssh_expired');
    return sshInteraction.run(()=>sshStatus.connect(ticket));
  });
  handler('candidate:ssh-read',id=>sshStatus.read(id,true));
  handler('candidate:ssh-remove',id=>sshStatus.remove(id));
  handler('candidate:monitor-offline',raw=>{
    if(typeof raw!=='string'||raw.length>131072)throw Error('invalid_snapshot');
    let doc;try{doc=JSON.parse(raw);}catch{throw Error('invalid_snapshot');}
    return parseSnapshot(doc);
  });
  handler('candidate:monitor-preview',(doc,token)=>monitorSources.preview(parseConnection(doc),token));
  handler('candidate:monitor-add',(doc,token,ids)=>monitorSources.add(parseConnection(doc),token,ids));
  handler('candidate:monitor-refresh',id=>monitorSources.refresh(id));
  handler('candidate:monitor-remove',id=>monitorSources.remove(id));
  handler('candidate:monitor-select',(id,ids)=>monitorSources.select(id,ids));
  monitorSources.start();
  publicSites.start();
  webhooks.start();
  mail.start();
  siteCenter.start();
  handler('candidate:kimi-status',()=>kimi.status());
  handler('candidate:verification-read',()=>captchaAssistant.conversation.read());
  handler('candidate:verification-clear',()=>captchaAssistant.conversation.clear());
  const updateKimi=run=>{const status=run();try{modelUpdate(models.status());}catch{}return status;};
  handler('candidate:kimi-save',fields=>updateKimi(()=>kimi.save(fields)));
  handler('candidate:kimi-clear',()=>updateKimi(()=>kimi.clear()));
  handler('candidate:kimi-test',()=>kimi.test());
  handler('candidate:kimi-abort',id=>kimi.abort(id));
  handler('candidate:kimi-chat',fields=>kimi.chat(fields,event=>{if(awakeUI())win.webContents.send('candidate:kimi-event',event);}));
  handler('candidate:select',async()=>{const r=await dialog.showOpenDialog(win,{properties:['openFile','multiSelections'],title:text.selectTitle});return r.canceled?null:stage(r.filePaths);});
  handler('candidate:select-folders',async()=>{const r=await dialog.showOpenDialog(win,{properties:['openDirectory'],title:text.selectFolder});return r.canceled?null:stage(r.filePaths);});
  handler('candidate:stage',stage);
  handler('candidate:send',async({peer,selection})=>{const saved=selections.get(selection);if(!saved||saved.expires<Date.now())throw Error('selection_expired');return core.call('send',{peer,paths:saved.files.map(f=>f.path)});});
  handler('candidate:open-inbox',async()=>{const status=await core.call('status');if(await shell.openPath(status.inbox))throw Error('open_folder_failed');return true;});
  handler('candidate:toggle',async value=>{if(value)expand(true,true);else win.webContents.send('notchshare:navigate',{close:true});return true;});
  handler('candidate:page',async value=>{if(!['home','files','devices','server','settings'].includes(value))throw Error('invalid_request');page=value;if(lastState)lastState={...lastState,page};publish();return true;});
  handler('candidate:module-focus',async value=>{modules.focus(value===true);return true;});
  handler('candidate:input-focus',async value=>{ownedHold('input')(value===true);return true;});
  handler('candidate:todo-deadline-focus',value=>{ownedHold('todo-deadline')(value===true);return true;});
  handler('candidate:drag',async()=>true);handler('candidate:quit',async()=>{quit();return true;});
  modules.start();await poll();readyResolve(true);void waitForChanges();schedule();if(persistent){health(process.env.NOTCH_INSTALL_ROOT||'',core,win).catch(()=>{updates.state={...updates.state,state:'failed',error:'update_health_failed'};});updates.start();}
  return instance;
 }catch(error){readyResolve(false);await stop();instance=undefined;throw error;}
}
module.exports={start,writeTodos:rows=>{if(!instance?.writeTodos)throw Error('runtime_not_ready');return instance.writeTodos(rows);}};
