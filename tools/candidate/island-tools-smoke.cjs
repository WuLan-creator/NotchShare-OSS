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
  await until(()=>islandRun("document.querySelectorAll('.tg-shortcut').length===14"),'all_tools');
  island.webContents.setBackgroundThrottling(false);
  await islandRun("document.querySelector('.island').dispatchEvent(new PointerEvent('pointerenter'));true");
  await capture(island.webContents,'grid');
  for(const name of apps){
    await click('.tg-shortcut[data-tool-open="'+name+'"]');
    await until(()=>exists('[data-module=tool-home]'),'no_back_'+name,4500);
    const local={calculator:'.formula',timer:'.tg-digits',note:'.tg-sheet',toolbox:'.tg-board[data-full=toolbox]'};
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
      }else if(name==='translate'){
        await tap('.translate-lang-dropdown-trigger');
        await until(()=>run("!!document.querySelector('.translate-lang-dropdown-item')"),'languages',2000);
        await capture(wc,'languages');
      }else if(name==='encodingService'){
        await type('textarea','NotchShare');
        await tap('.settings-hotkey-row button');
        await until(()=>run("document.querySelector('.translate-textarea-result').value===JSON.stringify('NotchShare')"),'encode',2000);
      }
    }
    check(await query('.tg-editor'),'desktop_changed_'+name);
    checkWindows(true,'opened_window_'+name);
    await click('[data-module=tool-home]');
    await until(async()=>!child()&&await exists('.tg-shortcut[data-tool-open=worldClock]'),'return_'+name,3500);
    log.toolPanels.push(name);
  }
  check(suites.every(id=>log.toolPanels.includes(id)),'missing_suite');
}
module.exports={exercise};
