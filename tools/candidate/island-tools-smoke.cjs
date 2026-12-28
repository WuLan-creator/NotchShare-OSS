'use strict';
// Exercise every launcher with real IPC in the hidden desktop test profile.
const fs=require('node:fs'),path=require('node:path');
const {apps,suites}=require('../../ui/app/island-studio/tool-model.mjs');

async function exercise({evaluate,island,islandRun,until,delay,query,log,dir,check,checkWindows}){
  const child=()=>island.contentView.children[0]?.webContents;
  const exists=s=>islandRun('!!document.querySelector('+JSON.stringify(s)+')');
  const click=s=>islandRun('document.querySelector('+JSON.stringify(s)+').click();true');
  async function capture(wc,id){
    await wc.capturePage(undefined,{stayHidden:true,stayAwake:true});
    await delay(120);
    const p=await wc.capturePage(undefined,{stayHidden:true,stayAwake:true});
    fs.writeFileSync(path.join(dir,'panel-'+id.toLowerCase()+'.png'),p.toPNG());
  }
  log.toolPanels=[];
  const toolGrid=apps.map((id,i)=>({id,x:i%4,y:Math.floor(i/4)}));
  await evaluate("window.notchCandidate.action('workspace_settings',{toolGrid:"+JSON.stringify(toolGrid)+"})");
  await until(()=>islandRun("document.querySelectorAll('.tg-shortcut').length==="+apps.length),'all_tools');
  island.webContents.setBackgroundThrottling(false);
  await islandRun("document.querySelector('.island').dispatchEvent(new PointerEvent('pointerenter'));true");
  await capture(island.webContents,'grid');
  for(const name of apps){
    await click('.tg-shortcut[data-tool-open="'+name+'"]');
    const back=name==='mail'?'[data-mail=home]':'[data-module=tool-home]';
    await until(()=>exists(back),'no_back_'+name,4500);
    const local={mail:'.mail-panel',calculator:'.formula',timer:'.tg-digits',note:'.tg-sheet',toolbox:'.tg-board[data-full=toolbox]'};
    if(local[name]){
      await until(()=>exists(local[name]),'local_'+name,2500);
      await capture(island.webContents,name);
      check(!child(),'unexpected_child_'+name);
    }else{
      await until(()=>!!child(),'no_child_'+name,4500);
      const wc=child();
      wc.setBackgroundThrottling(false);
      wc.on('console-message',e=>{
        if(e.level==='error')console.error(name,e.message.slice(0,160));
      });
      await until(()=>!wc.isDestroyed()&&!wc.isLoadingMainFrame()&&
        wc.executeJavaScript("!!document.querySelector('main[data-tool="+name+"] > div')"),'load_'+name,6000);
      const summary=await wc.executeJavaScript("({width:innerWidth,height:innerHeight,content:document.body.scrollWidth,safe:!window.electron&&!window.notchCandidate&&!window.require&&!!window.api})");
      console.log(name,JSON.stringify(summary));
      check(summary.safe&&summary.width>=300&&summary.height>140,'tool_frame_'+name);
      await capture(wc,name);
      const run=js=>wc.executeJavaScript(js,true);
      const tap=selector=>run('document.querySelector('+JSON.stringify(selector)+').click();true');
      async function type(selector,value){
        await run('('+function(selector,value){
          const el=document.querySelector(selector);
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el,value);
          el.dispatchEvent(new Event('input',{bubbles:true}));
        }.toString()+')('+JSON.stringify(selector)+','+JSON.stringify(value)+')');
        await delay(85);
      }
      if(name==='worldClock'){
        await wc.executeJavaScript("document.querySelector('.world-clock-add-btn').click();true");
        await until(()=>wc.executeJavaScript("document.querySelector('.world-clock-picker-sidebar--visible')?.getBoundingClientRect().width>120 && document.querySelectorAll('.world-clock-picker-item').length>1"),'clock_picker',3000);
        await capture(wc,'clockpicker');
        await type('.world-clock-picker-search','Europe/Paris');
        await until(()=>run("document.querySelector('.world-clock-picker-select:not(:disabled) .world-clock-picker-item-tz')?.textContent.trim()==='Europe/Paris'"),'city_filter',2000);
        await tap('.world-clock-picker-select:not(:disabled)');
        await until(()=>run("window.api.storeRead('worldClockCities').then(rows=>rows?.some(row=>row.timezone==='Europe/Paris'))"),'city_store',3500);
      }else if(name==='urlFavorites'){
        await type('.url-favorites-input','https://example.test/tools');
        await tap('.url-favorites-add');
        await until(()=>run("window.api.storeRead('url-favorites').then(rows=>rows?.some(row=>row.url==='https://example.test/tools'))"),'links_store',3200);
        await capture(wc,'bookmark');
      }else if(['download','fileCompression','formatFactory'].includes(name)){
        await tap('.settings-app-page-dot:last-child');
        await until(()=>run("!!document.querySelector('.settings-app-page-dot:last-child.active')"),'tab_'+name,2200);
        await capture(wc,name+'-tab');
      }else if(name==='software'){
        await until(()=>run("!!document.querySelector('.quick-add:not(:disabled)')&&!document.querySelector('.quick-error')"),'local_apps',4500);
        const count=()=>run("document.querySelectorAll('[data-quick],.quick-edit-row').length");
        const total=await count();
        if(process.platform==='win32')check(await run("!!document.querySelector('[data-quick=files]:not(:disabled)')"),'explorer_missing');
        await capture(wc,name);
        // This is a disposable QA profile. Removing a shortcut must be reversible.
        if(total){
          await tap('.quick-manage');
          await until(()=>run("!!document.querySelector('.quick-edit-row .quick-remove')"),'manage_apps',2000);
          await tap('.quick-remove');
          await until(async()=>await count()===total-1,'remove_shortcut',2500);
          await tap('.quick-reset');
          await until(async()=>await count()===total,'restore_shortcut',2500);
        }
        await tap('.quick-tabs button:last-child');
        await until(()=>run("document.querySelectorAll('.quick-links button[title]').length===6"),'official_downloads',2000);
        await capture(wc,'software-links');
      }else if(name==='networkService'){
        await type('.ipinfo-input','127.0.0.1');
        await tap('.ipinfo-btn-query');
        await until(()=>run("!!document.querySelector('.ipinfo-result-card[role=status]')?.textContent.trim()"),'local_ip',2000);
        await capture(wc,'local-ip');
      }else if(name==='translate'){
        await tap('.translate-lang-dropdown-trigger');
        await until(()=>run("!!document.querySelector('.translate-lang-dropdown-item')"),'languages',2000);
        await capture(wc,'languages');
        await tap('.translate-lang-dropdown-trigger');
        await type('.translate-textarea','你好');
        await tap('.download-start-btn-full');
        // The hidden profile forbids outgoing requests. An offline error must
        // offer a retry, never end up as copyable translated content.
        await until(()=>run("!!document.querySelector('.tool-problem[role=alert] button')"),'translation_offline',2500);
        check(await run("!document.querySelector('.translate-textarea-result').value && !!document.querySelector('.download-start-btn-full:not(:disabled)')"),'translation_retry');
        await capture(wc,'offline');
      }else if(name==='encodingService'){
        await type('textarea','NotchShare');
        await tap('.settings-hotkey-row button');
        await until(()=>run("document.querySelector('.translate-textarea-result').value===JSON.stringify('NotchShare')"),'encode',2000);
      }
    }
    check(await query('.tg-editor'),'desktop_changed_'+name);
    checkWindows(true,'opened_window_'+name);
    await click(back);
    await until(async()=>!child()&&await exists('.tg-shortcut[data-tool-open=worldClock]'),'return_'+name,3500);
    log.toolPanels.push(name);
  }
  check(suites.every(id=>log.toolPanels.includes(id)),'missing_suite');

  // Populate only the disposable profile. These are real directories, with
  // outgoing OS launches forbidden by the hidden workspace test mode.
  const profile=fs.realpathSync(process.env.NOTCH_QA_PROFILE);
  check(fs.realpathSync(require('electron').app.getPath('userData'))===profile&&
    /^ns-work-[\w-]{6}$/.test(path.basename(profile))&&process.env.NOTCH_QA_HIDDEN==='1','shortcut_sandbox');
  const folders=['Projects','Design'].map(label=>{
    const file=path.join(profile,label);
    fs.mkdirSync(file);
    return {file,folder:true};
  });
  const storage=path.join(profile,'tool-apps.json');
  const old=fs.existsSync(storage)?JSON.parse(fs.readFileSync(storage,'utf8')):[];
  fs.writeFileSync(storage,JSON.stringify([...folders,...old]));
  const duo=[{id:'software2',x:0,y:0},{id:'clock2',x:2,y:0},{id:'software4',x:0,y:2}];
  await evaluate("window.notchCandidate.action('workspace_settings',{toolGrid:"+JSON.stringify(duo)+"})");
  await until(()=>islandRun("document.querySelectorAll('.tg-shortcuts .tg-book').length===12 && document.querySelector('.tg-shortcuts [data-shortcut]')?.textContent.includes('Projects')"),'quick_widgets',5000);
  await capture(island.webContents,'shortcuts');
  await click('[data-item=software2] .tg-heading');
  await until(()=>!!child()&&!child().isLoadingMainFrame()&&child().executeJavaScript("!!document.querySelector('.quick-manage:not(:disabled)')"),'manage_widget',4000);
  child().setBackgroundThrottling(false);
  const edit=js=>child().executeJavaScript(js,true);
  await edit("document.querySelector('.quick-manage').click();true");
  await until(()=>edit("!!document.querySelector('.quick-down:not(:disabled)')"),'widget_order',2300);
  await edit("document.querySelector('.quick-down').click();true");
  await until(()=>edit("document.querySelector('.quick-edit-row')?.textContent.includes('Design')"),'reorder_widget',2500);
  await delay(150);
  await capture(child(),'shortcut-order');
  await click('[data-module=tool-home]');
  const synced="document.querySelectorAll('.tg-shortcuts').length===2&&[...document.querySelectorAll('.tg-shortcuts')].every(x=>x.querySelector('[data-shortcut]')?.textContent.includes('Design'))";
  await until(()=>islandRun(synced),'island_widget_order',3000);
  await until(()=>evaluate(synced),'desktop_widget_order',3000);
  check(folders.every(row=>fs.statSync(row.file).isDirectory()),'folder_removed');
  await capture(island.webContents,'updated-shortcuts');
  log.shortcuts=true;
}
module.exports={exercise};
