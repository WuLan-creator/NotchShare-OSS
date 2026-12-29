'use strict';
// Real application, native core and sandboxed renderer. Disposable profile,
// no access to the installed instance, no screen capture outside our window.
const {app,BrowserWindow,screen}=require('electron');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const source=path.resolve(__dirname,'../..');
const root=process.env.NOTCH_QA_ROOT?fs.realpathSync(process.env.NOTCH_QA_ROOT):source;
const dir=path.resolve(process.env.NOTCH_SHOTS||path.join(source,'.local','workspace-shots'));
const tmp=process.platform==='win32'?os.tmpdir():'/tmp';
const profile=fs.realpathSync(process.env.NOTCH_QA_PROFILE);
if(path.dirname(profile)!==fs.realpathSync(tmp)||!/^ns-work-[\w-]{6}$/.test(path.basename(profile))||fs.readdirSync(profile).length)throw Error('test_profile_required');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const log={steps:[],problems:[],platform:process.platform,sandbox:false};
fs.mkdirSync(dir,{recursive:true});
const store=path.join(profile,'eIsland_store');
fs.mkdirSync(store);
const legacy=process.env.NOTCH_QA_LEGACY_LAYOUT==='1';
if(legacy)fs.writeFileSync(path.join(store,'notchshare-page-layout.json'),JSON.stringify([{id:'todo',visible:true}]));
Object.assign(process.env,{NOTCH_CANDIDATE_DATA:profile,NOTCH_WORKSPACE:'1',NOTCH_QA_HIDDEN:'1',NOTCH_QA_RELEASE:'1',NOTCH_EISLAND_TEST:'1',NOTCH_RELEASE_VERSION:process.env.NOTCH_QA_VERSION||'100'});
delete process.env.NOTCH_INSTALL_ROOT;delete process.env.NOTCH_UPDATE_HEALTH_FILE;delete process.env.NOTCH_UPDATE_HEALTH_TOKEN;
delete process.env.NOTCH_TEST_LAN;
delete process.env.NOTCH_STUDIO_ATTACHED;
delete process.env.NOTCH_BACKGROUND;
process.env.NOTCH_TEST_NEARBY_PORT='disabled';
process.env.NOTCH_CORE_EXECUTABLE=require('./qa-core.cjs').installedCore();
if(process.env.NOTCH_QA_ROOT){
  const packaged=path.join(root,'target/release',process.platform==='win32'?'notchd.exe':'notchd');
  if(!fs.lstatSync(packaged).isFile()||!fs.readFileSync(packaged).equals(fs.readFileSync(process.env.NOTCH_CORE_EXECUTABLE)))
    throw Error('desktop_test_build_mismatch');
}
const layout=process.env.NOTCH_QA_SCREEN_SET==='1'?require('./workspace-arrangement.cjs'):null;
layout?.prepare();
const check=(v,label)=>{if(!v)throw Error(label);};
const file=path.join(dir,'result.json');
const expectIsland=Number(process.env.NOTCH_RELEASE_VERSION)>=103;
const islandURL=require('node:url').pathToFileURL(path.join(root,'ui/app/island-studio/index.html')).href;
let main,island,unexpectedShow=false;
function checkWindows(desktop,label){
  const windows=BrowserWindow.getAllWindows();
  check(!unexpectedShow&&windows.every(w=>!w.isVisible()),'qa_window_must_remain_hidden');
  check(windows.length===Number(desktop)+Number(expectIsland)&&
    (!desktop||windows.includes(main))&&(!expectIsland||
      (windows.includes(island)&&island!==main&&island.webContents.getURL()===islandURL)),label);
}
async function checkIsland(){
  await until(()=>{
    island=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL()===islandURL);
    return island&&!island.webContents.isLoadingMainFrame();
  },'missing_release_island');
  checkWindows(true,'startup_windows');
  const ok=await island.webContents.executeJavaScript(`(async()=>{
    const find=s=>document.querySelector(s);
    if(window.require||window.process||!window.studio?.release||!window.studio.live||
       !find('[data-act=live-desktop]')||!find('input.text')||!find('[data-act=theme]'))return false;
    for(const pane of ['alerts','files','tasks','clip']){
      const tab=find('.nav [data-act='+pane+']');
      if(!tab)return false;
      tab.click();
      if(tab.getAttribute('aria-pressed')!=='true'||!find('.hero h1').textContent||
         /试用|trial/i.test(find('.hero p').textContent))return false;
      if((pane==='alerts'||pane==='files')&&!find('.events:not([hidden])')?.textContent)return false;
    }
    const list=await window.studio.live.history.list(0);
    if(!find('.clip-pocket:not([hidden])')||list.result?.rows?.length!==0)return false;
    find('[data-act=small]').click();
    return !!find('.strip:not([hidden])');
  })()`,true);
  check(ok,'island_content_or_history');
  log.island={hidden:true,sandbox:true,tabs:legacy?4:6,history:true};
}
const evaluate=js=>main.webContents.executeJavaScript(js,true);
async function fill(selector,value){
  await until(()=>query(selector),'missing input '+selector,5000);
  await evaluate('('+function(sel,value){
    const el=document.querySelector(sel);
    const t=el instanceof HTMLInputElement?HTMLInputElement:HTMLTextAreaElement;
    Object.getOwnPropertyDescriptor(t.prototype,'value').set.call(el,value);
    el.dispatchEvent(new Event('input',{bubbles:true}));el.blur();
  }.toString()+')('+JSON.stringify(selector)+','+JSON.stringify(value)+')');
  await delay(170);
}
const query=async selector=>evaluate('Boolean(document.querySelector('+JSON.stringify(selector)+'))');
async function until(condition,label,timeout=20000){
  const end=Date.now()+timeout;
  while(Date.now()<end){if(await condition())return;await delay(75);}
  throw Error(label);
}
async function click(selector){
  await until(()=>query(selector),'missing '+selector,6000);
  await evaluate('document.querySelector('+JSON.stringify(selector)+').click()');
  await delay(160);
}
async function capture(name){
  await delay(230);
  await evaluate('document.fonts.ready.then(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true)))))');
  check(!main.isVisible(),'qa_window_must_remain_hidden');
  const d=await evaluate('('+function(){
    const page=document.querySelector('#page'),modal=document.querySelector('dialog[open]');
    const shown=n=>n&&n.getClientRects().length&&getComputedStyle(n).visibility!=='hidden';
    const alerts=Array.from(document.querySelectorAll('[role=alert]')).filter(shown).map(x=>x.textContent.trim().slice(0,70));
    const value=(modal||page||document.body).innerText.trim();
    return {width:innerWidth,height:innerHeight,overflow:page?Math.max(0,page.scrollWidth-page.clientWidth):0,
      label:document.querySelector('h1')?.innerText,alerts,chars:value.length,interactive:Array.from((modal||page||document.body).querySelectorAll('button,select,input,textarea')).filter(shown).length,
      sandbox:!window.require&&!window.process&&!!window.notchCandidate};
  }.toString()+')()');
  log.steps.push({name,...d});log.sandbox=d.sandbox;
  if(!d.sandbox||d.overflow>2||d.chars===0||d.alerts.some(a=>/页面载入失败|Page could not load|頁面載入失敗|ページを読み込めません/.test(a)))log.problems.push(name);
  const picture=await main.webContents.capturePage();
  check(!picture.isEmpty(),'empty picture '+name);
  fs.writeFileSync(path.join(dir,name+'.png'),picture.toPNG());
  const preview=picture.resize({width:448,quality:'good'});fs.writeFileSync(path.join(dir,name+'-small.png'),preview.toPNG());
  fs.writeFileSync(file,JSON.stringify(log,null,2));
}
function nav(name){return click('[data-nav="'+name+'"]');}
async function run(){
  await until(()=>query('#window[data-app-window]'),'no desktop',30000);
  if(expectIsland)await checkIsland();
  if(exerciseServers){
    // Hidden Electron windows can return the previous frame when throttled.
    main.webContents.setBackgroundThrottling(false);
    main.setContentSize(1080,940);
    const paint=()=>main.webContents.capturePage(undefined,{stayHidden:true});
    await exerciseServers({evaluate,nav,capture,paint,click,fill,query,until,check,delay});
    checkWindows(true,'server_windows');
    log.singleWindow=true;
    if(log.problems.length)throw Error('server_geometry');
    return;
  }
  if(expectIsland&&exerciseHistory){
    await exerciseHistory({evaluate,island,until,nav,click,check,capture,delay,dir,log});
    checkWindows(true,'history_windows');
    log.singleWindow=true;
    return;
  }
  const dragTool=require('./tool-layout-smoke.cjs').dragDriver({main,evaluate,check,delay,until,capture});
  if(expectIsland&&(process.env.NOTCH_QA_ONLY_TOOLS==='1'||process.env.NOTCH_QA_ONLY_DRAG==='1')){
    await evaluate("window.notchCandidate.action('workspace_settings',{hide:[],locale:'zh-CN',theme:'night'})");
    await until(()=>query('[data-nav=tools]'),'tools_settings');
    await nav('tools');
    await capture('tools-desktop');
    if(process.env.NOTCH_QA_ONLY_DRAG==='1'){
      await dragTool.inspect();
      checkWindows(true,'layout_windows');
      log.singleWindow=true;
      return;
    }
    const islandRun=js=>island.webContents.executeJavaScript(js,true);
    await until(()=>islandRun("!!document.querySelector('.nav [data-act=tools]')"),'tools_enabled');
    await islandRun("document.querySelector('.strip')?.click();document.querySelector('.nav [data-act=tools]').click();true");
    await until(()=>islandRun("!!document.querySelector('.tg-query')"),'loaded_tools',5500);
    await require('./island-tools-smoke.cjs').exercise({evaluate,island,islandRun,until,delay,query,log,dir,check,checkWindows});
    checkWindows(true,'tools_windows');
    log.singleWindow=true;
    return;
  }
  if(layout&&process.env.NOTCH_QA_ONLY_LAYOUT==='1'){
    await nav('settings');await nav('sharing');
    await layout.exercise({capture,query,until,click,evaluate,delay,log});
    checkWindows(true,'layout_windows');
    log.singleWindow=true;
    if(log.problems.length)throw Error('audit_geometry_or_content');
    return;
  }
  await capture('01-home');
  await nav('settings');
  if(expectIsland){
      await nav('island');await capture('24-island');
      const area=screen.getPrimaryDisplay().workArea;
      const centered=r=>Math.abs(r.x+r.width/2-area.x-area.width/2)<=2;
      const edge=(r,left)=>Math.abs(r.y+r.height/2-area.y-area.height/2)<=2&&
        Math.abs(r.x+(left?0:r.width)-area.x-(left?0:area.width))<=2&&Math.abs(r.width-76)<=2;
      const dockButton=n=>'#main[data-page=island] .choices button:nth-child('+n+')';
      log.positions={area};
      // Windows clamps the outer HWND height. The native hit area is the part
      // that can actually intercept browser tabs behind the transparent window.
      const assertStrip=(height,width=132)=>{
        if(process.platform!=='win32')return;
        const handle=island.getNativeWindowHandle().readBigUInt64LE().toString();
        const powershell=path.join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe');
        const result=require('node:child_process').execFileSync(powershell,[
          '-NoProfile','-NonInteractive','-File',path.join(__dirname,'island-hit-area.ps1'),'-WindowHandle',handle
        ],{encoding:'utf8',windowsHide:true,timeout:12000});
        const [w,h]=result.trim().split(',').map(Number),scale=screen.getPrimaryDisplay().scaleFactor;
        log.positions['hit'+height]=[w,h];
        check(Math.abs(w/scale-width)<2&&Math.abs(h/scale-height)<2,'input_region_'+height);
      };
      const fits=async (name,predicate)=>until(()=>{
        const current=island.getContentBounds();
        log.positions[name]=current;
        return predicate(current);
      },'island_position_'+name,5000);
      await click(dockButton(2));await fits('left',r=>edge(r,true));await capture('24-left');
      await click(dockButton(3));await fits('right',r=>edge(r,false));
      await click(dockButton(4));await fits('floating',r=>centered(r)&&r.y>area.y+2&&Math.abs(r.width-132)<=2);assertStrip(12);
      await click('#main[data-page=island] .box .row:nth-child(2) .btn');
      await fits('restore',r=>centered(r)&&Math.abs(r.y-area.y)<=1&&Math.abs(r.width-132)<=2);assertStrip(6);
      check(await query(dockButton(1)+'[aria-pressed=true]'),'restore_top_not_selected');
      log.docked=true;
    }
  await nav('general');
  const changeLanguage=async locale=>{
    await evaluate("(()=>{const el=document.querySelector('[data-language]');el.value="+JSON.stringify(locale)+";el.dispatchEvent(new Event('change',{bubbles:true}));})()");
    await until(()=>evaluate('document.documentElement.lang==='+JSON.stringify(locale)),'language '+locale,4000);
  };
  await changeLanguage('en-US');
  check(await evaluate("document.querySelector('#main').textContent.includes('Launch at startup')"),'english_labels');
  await capture('01-english');
  await changeLanguage('ja-JP');await changeLanguage('zh-TW');await changeLanguage('zh-CN');
  check(await evaluate("document.querySelector('#main').textContent.includes('开机启动')"),'chinese_labels');
  await nav('todoSettings');await capture('01-task-settings');
  await evaluate("(()=>{const m=document.querySelector('[data-todo-default]');m.value='min10';m.dispatchEvent(new Event('change',{bubbles:true}));})()");
  if(expectIsland)await until(()=>island.webContents.executeJavaScript("document.querySelector('.times [data-act=min10]')?.getAttribute('aria-pressed')==='true'"),'reminder_not_synced',4000);
  if(expectIsland){
    const peek=code=>island.webContents.executeJavaScript(code);
    const includes=id=>peek("!!document.querySelector('.times [data-act="+id+"]')");
    const add=async minutes=>{
      await fill('.addTime input',String(minutes));await click('.addTime button');
      await until(()=>includes('min'+minutes),'preset_not_added_'+minutes,3500);
    };
    await add(15);await add(30);
    await click('[data-time-option=none] [role=switch]');
    await until(async()=>!await includes('none'),'preset_not_hidden',3500);
    // Separate drag events, as in Chromium, so React can render the insertion target.
    await evaluate("window.dragTime=new DataTransfer();document.querySelector('[data-time-option=min30]').dispatchEvent(new DragEvent('dragstart',{bubbles:true,dataTransfer:dragTime}))");
    await delay(90);
    for(const ev of ['dragover','drop']){
      await evaluate("document.querySelector('[data-time-option=min10]').dispatchEvent(new DragEvent('"+ev+"',{bubbles:true,cancelable:true,dataTransfer:dragTime}))");
      await delay(90);
    }
    await until(()=>peek("Array.from(document.querySelectorAll('.times button'),e=>e.dataset.act).join(',')==='min1,min30,min10,tomorrow,custom,min15'"),'preset_order_not_synced',3500);
    await capture('01-task-custom');
    await click('[data-time-option=min10] [role=switch]');
    await until(()=>peek("!!document.querySelector('.times .on[data-act=min1]')"),'preset_default_not_recovered',3500);
    await click('[data-time-option=min30] [aria-label^=移除]');
    await until(async()=>!await includes('min30'),'custom_preset_not_removed',3500);
    check(!await query('.timeChoices [aria-label=到点未完成的待办]'),'duplicate_todo_alert_setting');
  }
  await nav('layout');
  check((await query('[data-nav=models]'))===!legacy&&(await query('[data-nav=siteSettings]'))===!legacy&&!await query('[data-nav=sshSettings]'),'initial_settings');
  check(await evaluate("document.querySelectorAll('[data-module][data-enabled=true]').length")===(legacy?4:6),'initial_module_count');
  await capture('01-layout-default');
  if(!legacy)for(const id of ['ai','site'])await click('[data-module='+id+'] [role=switch]');
  await until(async()=>!await query('[data-nav=models],[data-nav=siteSettings]'),'disabled_settings');
  for(const [id,section] of [['ai','models'],['site','siteSettings'],['ssh','sshSettings'],['tools',null]]){
    await click('[data-module='+id+'] [role=switch]');
    if(section)await until(()=>query('[data-nav='+section+']'),'missing_module_settings '+section);
  }
  if(expectIsland){
    await until(()=>island.webContents.executeJavaScript("document.querySelectorAll('.nav [data-act]').length===8"),'island_did_not_grow',4500);
    log.island.tabs=8;
  }
  await click('#rail .settingsBrand button');

  await click('#head button');
  await until(()=>query('[data-pair-numbers] [data-pair-connect-form]'),'wait_pair_form');
  await capture('02-pair');
  check(await query('.pairMethods button:nth-child(1)[aria-pressed=true]'),'default_id');
  await until(()=>query('[data-pair-numbers] [data-pair-connect-form]'),'missing_numbers');
  await click('.pairMethods button:nth-child(2)');await capture('02-lan');
  await click('.pairMethods button:nth-child(3)');
  await until(()=>query('.tailCard .tailState'),'tailscale_missing');
  check(await evaluate("document.querySelector('.tailCard').textContent.includes('Tailscale')"),'tailscale_label');
  check(await query('.pairMethods button:nth-child(3)[aria-pressed=true]'),'wrong_pair_tab');
  await capture('02-tailscale');
  await click('.pairMethods button:nth-child(1)');
  await until(()=>query('[data-pair-invite] textarea[data-pair-ticket]'),'missing_invite');
  await capture('03-invite');
  await click('dialog .dialogTop button');
  await nav('transfer');await capture('05-files');
  await click('#page .choices button:nth-child(2)');await capture('06-incoming');
  await click('#page .choices button:nth-child(3)');await capture('07-history');
  await nav('clip');await capture('08-clipboard');
  await nav('alerts');await capture('09-alerts');
  await click('[data-page-settings=bell]');
  await until(()=>query('[data-reminder-types]'),'notification_settings_shortcut',3500);
  check(await evaluate("document.querySelectorAll('[data-reminder-types] [role=switch][aria-checked=true]').length===7"),'missing_default_switch');
  for(let i=1;i<=7;i++)await click('[data-reminder-types] .row:nth-child('+i+') [role=switch]');
  await until(()=>evaluate("document.querySelectorAll('[data-reminder-types] [role=switch][aria-checked=false]').length===7"),'notification_switch_not_saved',3500);
  await capture('09-alerts-off');
  for(let i=1;i<=7;i++)await click('[data-reminder-types] .row:nth-child('+i+') [role=switch]');
  await click('#rail .settingsBrand button');
  await nav('todo');await capture('09-todo');
  await fill('input.expand-todo-input','测试提醒');
  await click('button.expand-todo-add');await until(()=>query('[data-deadline-picker]'),'deadline',4000);
  await capture('09-deadline');
  await click('[data-deadline-picker] button.settings-button:not([data-confirm-deadline])');
  await nav('ai');await capture('10-ai');
  check(await evaluate("document.querySelector('.max-expand-chat').clientWidth>document.querySelector('#page').clientWidth*0.74"),'chat_width');
  await nav('site');await capture('11-site');
  await click('[data-site-tab=requests]');await capture('12-requests');
  await nav('ssh');await capture('13-ssh');
  await nav('alerts');await capture('14-alerts');
  await nav('tools');await capture('14-tools');
  check(!await query('#head [data-page-settings]'),'tools_should_not_open_page_management');
  await until(()=>query('.tg-editor [data-item=search4]'),'tool_board');
  const placed=id=>'.tg-editor [data-item='+id+']';
  await dragTool.move('[data-available=clock2] .tg-launch',10,15);
  await until(()=>query(placed('clock2')),'clock_drag');
  check(!await query('[data-available=clock2]'),'unplaced_only');
  await capture('14-tools-placed');
  await click('[data-remove=clock2]');
  await until(()=>query('[data-available=clock2]'),'clock_back');
  await dragTool.move(placed('timer')+' .tg-grab',11);
  await until(()=>evaluate("document.querySelector('[data-item=timer]').style.gridColumnStart==='4'"),'move_timer');
  await click('[data-undo]');
  await until(()=>evaluate("document.querySelector('[data-item=timer]').style.gridColumnStart==='2'"),'undo_move');
  await click('[data-add=note2]');
  await until(()=>query(placed('note2')),'add_note');
  if(expectIsland){
    await until(()=>island.webContents.executeJavaScript("document.querySelector('.small .strip')?.click();document.querySelector('.nav [data-act=tools]')?.click();true"),'select_tools');
    await until(()=>island.webContents.executeJavaScript("!!document.querySelector('[data-item=note2] .tg-sheet')"),'tool_mirror');
    const favorite=[{id:'first',url:'https://sample.test/path?private=1',title:'QA',note:'Island sample',folder:''}];
    const storeFavorites=rows=>evaluate("window.api.storeWrite('url-favorites',"+JSON.stringify(rows)+")");
    await storeFavorites(favorite);
    await until(()=>query('.tg-editor [data-bookmark]'),'store_to_desktop');
    await until(()=>island.webContents.executeJavaScript("document.querySelector('[data-bookmark]')?.textContent.includes('Island sample')"),'store_to_island');
    check(await island.webContents.executeJavaScript("!document.querySelector('[data-bookmark]').outerHTML.includes('private=1')"),'hidden_query');
    await storeFavorites([]);
    await until(()=>island.webContents.executeJavaScript("!document.querySelector('[data-bookmark]')"),'forget_bookmark');
    const islandTool=sel=>island.webContents.executeJavaScript("document.querySelector("+JSON.stringify(sel)+").click();true");
    await islandTool('.tg-shortcut[data-tool-open=worldClock]');
    await until(async()=>{
      const child=island.contentView.children[0]?.webContents;
      return child&&!child.isLoadingMainFrame()&&child.executeJavaScript("!!document.querySelector('.world-clock-add-btn')");
    },'clock_in_island',7500);
    check(await query('.tg-editor'),'clock_changed_desktop');
    await islandTool('[data-module=tool-home]');
    await until(()=>island.webContents.executeJavaScript("!!document.querySelector('.tg-board')"),'back_to_grid');
    await nav('todo');
    await islandTool('[data-act=tool-page]');
    await until(()=>query('.tg-editor'),'layout_from_island');
    log.island.tools=true;
  }
  await click('[data-reset-grid]');
  await until(()=>query('[data-available=note2]'),'grid_reset');
  const ids=['calculator','worldClock','urlFavorites','toolbox','note','timer','encodingService'];
  for(const [i,id] of ids.entries()){
    await click(placed(id)+' .tg-grab,[data-available='+id+'] .tg-launch');
    await until(()=>query('#main[data-page='+id+']'),'enter_'+id);
    await capture((15+i)+'-tool');
    await click('#head button');
    await until(()=>query('.tg-editor'),'return_to_layout');
  }
  await nav('settings');await capture('22-general');
  let index=23;
  for(const name of ['look','island','layout','sharing','bell','siteSettings','sshSettings','models','updates','help']){
    await nav(name);await capture(index+++'-'+name);
    if(name==='sharing'&&layout)await layout.exercise({capture,query,until,click,evaluate,delay,log});
    if(name==='help'){
      await fill('[data-issue-title]','Layout test');await fill('[data-issue-body]','Synthetic test with no user data');
      check(await query('form.feedbackForm [type=submit]:disabled'),'requires_consent');
      await click('.feedbackForm input[type=checkbox]');
      await click('.feedbackForm [type=submit]');
      await until(()=>query('.feedbackNotice'),'missing_feedback_notice');
      check(await evaluate("document.querySelector('.feedbackNotice').textContent.includes('草稿')"),'issue_preview_failed');
      await fill('[data-issue-title]','');await fill('[data-issue-body]','');
    }
    if(name==='updates'){
      const product=require(path.join(root,'ui/app/product-version.cjs'));
      const expected='NotchShare V'+product.productVersion.replace(/\.0$/,'');
      check(await evaluate("document.querySelector('[data-updates]').textContent.includes("+JSON.stringify(expected)+")"),'product_version');
      check(!await query('#releaseKey'),'unrequested_credential');
      const automatic=()=>evaluate("document.querySelector('[data-updates] [role=switch]').getAttribute('aria-checked')");
      check(await automatic()==='true','automatic_default');
      await click('[data-updates] [role=switch]');
      await until(async()=>await automatic()==='false','disable_automatic');
      await click('[data-updates] [role=switch]');
      await until(async()=>await automatic()==='true','restore_automatic');
      if(await query('[data-release-access]')){
      await click('[data-release-access]');
      check(await query('input#releaseKey[type=password][autocomplete=off]'),'access_missing');
      await capture('30-authorization');
      await click('[data-release-access]');
      check(!await query('#releaseKey'),'access_still_open');
      }else{
        check(await evaluate("document.querySelector('[data-updates]').textContent.includes('NotchShare-OSS')"),'public_channel_missing');
        await capture('30-public-update');
      }
      log.updateControls=true;
    }
    if(name==='models'){
      await until(()=>query('[data-model-trial-check]'),'ai_trial_loaded');
      check(await query('[data-model-trial]') && await query('[data-model-account-state]') &&
        await query('details[data-model-developer]:not([open])'),'ai_trial_account_advanced');
      await click('[data-model-local-use]');
      await until(()=>query('[data-model-local-use][aria-pressed=true]'),'ai_local_selected');
      await click('[data-model-trial-use]');
      await until(()=>query('[data-model-trial-use][aria-pressed=true]'),'ai_trial_selected');
      await click('[data-model-developer] > summary');
      await click('[data-model-provider-custom]');await capture('29-provider');
      await click('.notch-provider-back');
    }
    if(name==='siteSettings'){
      check(await query('[data-web-choice=url] form')&&await query('[data-web-choice=webhook]')&&
        !await query('[data-web-choice=advanced][open]'),'quick_connect_first');
      await capture('28-website-quick');
      await click('[data-demo=approve]');await until(()=>query('[data-demo-state=approved]'),'approve_demo');
      await click('[data-demo=replay]');await click('[data-demo=decline]');
      await until(()=>query('[data-demo-state=declined]'),'decline_demo');
      await click('[data-demo=replay]');
      if(process.env.NOTCH_QA_HOOK_LIVE==='1'){
        // Hidden QA uses an isolated clipboard. The real user's clipboard is never modified.
        await click('[data-hook=connect]');
        await until(()=>query('[data-hook-feedback=copied]'),'hook_copy');
        await until(()=>query('[data-hook-state=waiting]'),'hook_link_unavailable');
        const hookName=await evaluate("document.querySelector('[data-hook-link] .web-name').textContent");
        const hookId=await evaluate("window.notchCandidate.action('site_v2_hook_connect',{}).then(r=>r.result.id)");
        // The previous step opened Tools. An open editor deliberately keeps
        // focus, so exercise the notification from the collapsed island.
        if(expectIsland)await island.webContents.executeJavaScript("document.querySelector('[data-act=small]').click();true");
        check(await evaluate("window.notchCandidate.action('site_v2_hook_test',{id:"+JSON.stringify(hookId)+"}).then(r=>r.ok&&r.result.ok)"),'hook_receipt');
        check(await query('[data-hook-state=waiting]'),'local_test_must_not_verify_website');
        await capture('28-website-receipt');
        if(expectIsland){
          await until(()=>island.webContents.executeJavaScript("document.querySelector('.peek-body:not([hidden]) strong')?.textContent.includes("+JSON.stringify(hookName)+")"),'hook_island_delivery',12000);
          await island.webContents.executeJavaScript("document.querySelector('.peek-body').click();true");
          await until(()=>island.webContents.executeJavaScript("document.querySelector('.page.active')?.textContent.includes("+JSON.stringify(hookName)+")"),'hook_card_visible',4000);
          await island.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
          await delay(700);
          await island.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
          await delay(350);
          fs.writeFileSync(path.join(dir,'28-island-delivered.png'),(await island.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true})).toPNG());
        }
        await click('[data-hook=more]');await click('[data-hook=remove]');await click('[data-hook=confirm]');
        await until(()=>evaluate("!document.querySelector('[data-hook-link]')"),'hook_remove');
      }else check(await query('[data-web-choice=webhook] .web-note'),'hook_storage_message');
      await click('[data-site-management] > details:last-of-type > summary');
      await capture('28-addresses');
      await click('.secondaryServices>summary');await capture('28-service');
    }
    if(name==='sshSettings'){
      await capture('28-hosts');
      await until(()=>query('[data-ssh-page] [data-ssh-open-setup]'),'ssh_dashboard_ready');
      await click('[data-ssh-page] [data-ssh-open-setup]');await capture('28-add-host');
      await until(()=>query('[data-ssh-setup]'),'ssh_setup_form');
      await evaluate("(()=>{const m=document.querySelector('[data-ssh-method]');m.value='password';m.dispatchEvent(new Event('change',{bubbles:true}));})()");
      await until(async()=>!await query('[data-ssh-key]'),'password_mode');
      check(!await query('[data-ssh-setup] input[type=password]'),'password_before_host_review');
      await capture('28-password-mode');
      await click('[data-ssh-close-setup]');

    }
  }
  await nav('look');await click('#page .box .row:first-child .choices button:last-child');await capture('32-dark');
  await click('#rail .settingsBrand button');await nav('devices');await capture('33-home-dark');
  main.setSize(790,565);await capture('34-small');
  await nav('settings');await nav('layout');
  await click('[data-module=todo] [role=switch]');
  check(!await query('[data-nav=todoSettings]'),'hidden_todo_settings');
  await click('#rail .settingsBrand button');
  check(!await query('[data-nav="todo"]'),'visibility');
  await nav('settings');await nav('layout');await click('[data-module=todo] [role=switch]');await click('#rail .settingsBrand button');
  check(await query('[data-nav="todo"]'),'re-enable');
  checkWindows(true,'extra_window');
  await nav('ssh');await capture('35-shrink-ssh');
  await nav('todo');await fill('input.expand-todo-input','保留未保存输入');
  await evaluate("window.notchCandidate.action('workspace_hide')");
  await delay(1450);
  check(!main.isDestroyed()&&await evaluate("document.querySelector('input.expand-todo-input').value==='保留未保存输入'"),'draft_lost');
  log.draftRetained=true;
  await fill('input.expand-todo-input','');
  await nav('transfer');
  const old=main;
  await evaluate("window.notchCandidate.action('workspace_hide')");
  await until(()=>old.isDestroyed(),'release',5000);
  checkWindows(false,'retained_window');
  const created=new Promise(resolve=>app.once('browser-window-created',(_,win)=>resolve(win)));
  app.emit('activate');
  main=await Promise.race([created,delay(5000).then(()=>null)]);
  check(!!main&&main!==old,'no_new_window');
  await until(()=>query('main[data-page=transfer]'),'restore_page',12000);
  checkWindows(true,'duplicate_restore');
  await main.webContents.capturePage();
  await delay(650);
  await capture('36-restored');
  check(await query('main[data-page=transfer]'),'unstable_restore');
  log.restored=true;
  log.singleWindow=true;
  if(log.problems.length)throw Error('audit_geometry_or_content');
}
app.on('browser-window-created',(_,win)=>{
  win.once('show',()=>{unexpectedShow=true;});
  if(main)return;main=win;
  layout?.observe(win);
  win.webContents.on('console-message',event=>{if(event.level==='error')console.error('renderer:',event.message.replace(/file:\/\/[^\s]+/g,'[app]').slice(0,200));});
  win.webContents.once('did-finish-load',()=>{
    run().then(()=>{log.ok=true;}).catch(async e=>{
      log.failure=e.message.slice(0,120);
      try{await capture('error');}catch{}
    }).finally(()=>{
      fs.writeFileSync(file,JSON.stringify(log,null,2));
      console.log(JSON.stringify({ok:!!log.ok,steps:log.steps.length,problems:log.problems,error:log.failure}));
      app.quit();
    });
  });
});
setTimeout(()=>{log.timeout=true;fs.writeFileSync(file,JSON.stringify(log,null,2));app.exit(2);},135000).unref();
process.on('uncaughtException',error=>{console.error('qa failure',error.message.slice(0,150),String(error.stack).split('\n')[1]);app.exit(1);});
const exerciseHistory=process.env.NOTCH_QA_ONLY_HISTORY==='1'?require('./clipboard-history-smoke.cjs').fixture(root):null;
const exerciseServers=process.env.NOTCH_QA_ONLY_SERVERS==='1'?require('./server-dashboard-smoke.cjs').fixture(root):null;
require(path.join(root,'ui/app/candidate.cjs'));
