/* eIsland · GPL-3.0-or-later. */
import {build} from 'esbuild';
import {chromium,type Page} from 'playwright';
import {expect,it} from 'vitest';

async function withFixture(run:(page:Page)=>Promise<void>){
  const browser=await chromium.launch({headless:true,executablePath:process.env.NOTCH_QA_BROWSER||undefined});
  try{
    const page=await browser.newPage({viewport:{width:720,height:460}});
    const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
    const bundle=await build({bundle:true,write:false,outfile:'fixture.js',jsx:'automatic',platform:'browser',
      stdin:{loader:'tsx',resolveDir:process.cwd(),contents:`
        import {createRoot} from 'react-dom/client';import {flushSync} from 'react-dom';
        import {PairCodeConfirmation} from './src/renderer/components/focused/PairCodeConfirmation';
        import {NotchShareTab} from './src/renderer/components/states/maxExpand/components/notchShare/NotchShareTab';
        import './src/renderer/styles/settings/modules/settings-layout.css';
        import './src/renderer/components/focused/native-additions.css';
        import './src/renderer/components/focused/wisland.css';
        window.fixture={id:'non-public-identity',error:'',persistent:true,peers:[],transfers:[],pairs:[],nearbyDevices:[],
          system:{platform:'win32',cpu_percent:12,memory_total:100,memory_used:70}};
        const model={state:window.fixture,error:'',act:()=>{},report:()=>{}};window.model=model;
        window.writes=0;Storage.prototype.setItem=()=>{window.writes++;throw Error('unexpected renderer storage write')};
        window.decisions=[];window.finishDecision={};window.calls=[];window.api={expandWindowSettings:()=>{}};
        window.notchCandidate={action:async(name,fields)=>{
          window.calls.push(name);
          if(name==='pair_code_view')return {ok:true,result:{id:'012345678'}};
          if(name==='pair_code_reveal')return {ok:true,result:{id:'012345678',code:'000123',expires:Math.floor(Date.now()/1000)+30}};
          if(name==='pair_code_decide'){
            window.decisions.push(fields);
            return new Promise(r=>{window.finishDecision[fields.id]=r});
          }
          if(name==='pair_code_connect'){
            if(fields.device_id!=='012345679'||fields.code!=='000124')throw Error('incorrect fields');
            return new Promise(r=>{window.complete=()=>r({ok:false,error:'pair_code_not_found'})});
          }
          throw Error('unexpected action');
        }};
        const root=createRoot(document.getElementById('root'));window.draw=()=>flushSync(()=>root.render(<><NotchShareTab focused/><PairCodeConfirmation state={window.fixture}/></>));window.draw();
      `},plugins:[{name:'local-fixture',setup(b){
        b.onResolve({filter:/^@notchshare\/|useNotchShare$|store\/isLandStore$|^react-i18next$/},({path})=>({path,namespace:'fixture'}));
        b.onLoad({filter:/.*/,namespace:'fixture'},({path})=>({resolveDir:process.cwd(),contents:
          path==='react-i18next'?"import zh from './i18n/zh-CN.json';export const useTranslation=()=>({t:(k,args={})=>Object.entries(args).reduce((s,[key,val])=>s.replaceAll('{{'+key+'}}',String(val)),k.split('.').reduce((v,p)=>v?.[p],zh)??k)})":
          path.endsWith('useNotchShare')?"export const useNotchShare=()=>window.model,useNotchInputFocus=()=>()=>{}":
          path.endsWith('isLandStore')?"export default {getState:()=>({state:'maxExpand'})}":
          path.endsWith('island-file-drop')?"const empty={};export const islandFileDrop={subscribe:()=>()=>{},getSnapshot:()=>empty,selectPeer:()=>{}}":
          "export const labels={},states={},errorText=()=>'',RemotePanel=()=>null,ServerStatus=()=>null,Expanded=()=>null,Settings=()=>null"}));
      }}]});
    await page.setContent('<style>*{box-sizing:border-box}body{margin:0}.island-shell{color:white}.notch-retained-pages{height:100%}</style><div class="island-shell notch-side-top maxExpand"><div class="notch-retained-pages"><div class="settings-content"><div class="max-expand-tab-content"><div class="max-expand-tab-transition" id="root"></div></div><nav class="settings-nav-dots wi-nav" aria-hidden="true"></nav></div></div></div>');
    await page.addStyleTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.css'))!.text});
    await page.addScriptTag({content:bundle.outputFiles.find(f=>f.path.endsWith('.js'))!.text});
    await run(page);
    expect(await page.evaluate('window.writes')).toBe(0);expect(errors).toEqual([]);
  }finally{await browser.close();}
}
const browserTest=it.runIf(process.env.NOTCH_QA_DEVICE_PAIR==='1');
browserTest('pairs from the existing WIsland tile without changing shell dimensions or storing codes',()=>withFixture(async page=>{
    const sel=(s:string)=>page.locator(s),pair=(s:string)=>sel('[data-pair-'+s+']');
    await page.getByText('012345678',{exact:true}).waitFor();
    expect(await page.evaluate('window.calls')).toEqual(['pair_code_view']);
    expect(await pair('code').innerText()).toBe('••••••');
    const shell=sel('.island-shell'),initial=await shell.boundingBox();expect(initial?.height).toBe(306);expect(initial?.width).toBe(666);
    const footer=await sel('.wi-home-footer').boundingBox(),tile=await pair('home').boundingBox();
    expect(tile!.y+tile!.height).toBeLessThanOrEqual(footer!.y+1);
    await pair('eye').focus();await page.keyboard.press('Enter');await pair('code').filter({hasText:'000123'}).waitFor();
    await page.getByRole('button',{name:'隐藏授权码'}).click();expect(await pair('code').innerText()).toBe('••••••');
    expect(await shell.boundingBox()).toEqual(initial);
    await sel('.wi-home [data-notch-nav=devices]').click();
    const devices=sel('[data-notch-view=devices]');await devices.locator('[data-pair-connect-form]').waitFor();
    expect(await pair('fallback').evaluate(e=>(e as HTMLDetailsElement).open)).toBe(false);
    await pair('peer-id').fill('012345679');await pair('peer-code').fill('00012');expect(await pair('submit').isDisabled()).toBe(true);
    await pair('peer-code').fill('000124');await pair('submit').click();expect(await pair('peer-code').inputValue()).toBe('');
    expect(await pair('submit').isDisabled()).toBe(true);await page.evaluate('window.complete()');
    await pair('feedback').filter({hasText:'同一局域网'}).waitFor();
    const guidance=await pair('feedback').innerText();
    expect(guidance).toContain('邀请');expect(guidance).toContain('Tailscale');
    expect(guidance).not.toContain('注册服务');
    await pair('peer-code').fill('123456');await sel('.wi-back').click();
    await sel('.wi-home [data-notch-nav=devices]').click();expect(await pair('peer-code').inputValue()).toBe('');
    await page.evaluate("window.fixture.peers=[{id:'other',name:'Saved offline',online:false}];window.draw()");
    await sel('.wi-back').click();await page.getByText('Saved offline',{exact:true}).waitFor();
    expect(await pair('home').count()).toBe(0);expect(await shell.boundingBox()).toEqual(initial);
}),30000);

browserTest('shows local credentials beside the paired form, masks consumed codes and defers confirmation during verification',()=>withFixture(async page=>{
  const pair=(key:string)=>page.locator('[data-pair-'+key+']');
  await page.evaluate("window.fixture.peers=[{id:'saved',name:'原电脑',online:false}];window.draw()");
  await page.locator('.wi-home [data-notch-nav=devices]').click();
  await pair('id').filter({hasText:'012345678'}).waitFor();
  expect(await pair('switch-warning').innerText()).toContain('“原电脑”');
  const local=await pair('disclosure').boundingBox(),form=await pair('connect-form').boundingBox();
  expect(local!.x+local!.width).toBeLessThan(form!.x);
  await pair('eye').click();await pair('code').filter({hasText:'000123'}).waitFor();
  await page.evaluate("window.fixture.peers.unshift({id:'active',name:'当前电脑',online:true});window.draw()");
  expect(await pair('code').innerText()).toBe('••••••');
  await pair('eye').click();await pair('code').filter({hasText:'000123'}).waitFor();
  await page.evaluate("window.fixture.verificationOpen=true;window.fixture.pairCodeRequest={id:'A',name:'新电脑',previousName:'当前电脑',expires:Math.floor(Date.now()/1000)+30};window.draw()");
  expect(await pair('request').count()).toBe(0);expect(await pair('code').innerText()).toBe('••••••');
  await page.evaluate('window.fixture.verificationOpen=false;window.draw()');
  await page.getByRole('dialog',{name:'“新电脑”尝试连接'}).waitFor();
  expect(await pair('decline').evaluate(e=>e===document.activeElement)).toBe(true);
  expect(await pair('request').innerText()).toContain('远控和文件传输会中断');
  await pair('deadline').waitFor();await page.keyboard.press('Escape');
  await page.waitForFunction("window.decisions.length===1");
  expect(await page.evaluate('window.decisions')).toEqual([{id:'A',accept:false}]);
  expect(await pair('accept').isDisabled()).toBe(true);
  await page.evaluate("window.finishDecision.A({ok:true,result:true})");
  await pair('request').waitFor({state:'detached'});await page.evaluate('window.draw()');
  expect(await pair('request').count()).toBe(0);
  expect(await pair('switch-warning').innerText()).toContain('当前电脑');
  expect(await page.evaluate('window.calls')).not.toContain('revoke');
}),30000);

browserTest('sends decisions only for the current request, handles expiry and leaves failures available for retry',()=>withFixture(async page=>{
  const pair=(key:string)=>page.locator('[data-pair-'+key+']');
  await page.evaluate("window.fixture.pairCodeRequest={id:'A',name:'一号',expires:null};window.draw()");
  await pair('accept').click();expect(await pair('accept').isDisabled()).toBe(true);
  await page.evaluate("window.fixture.pairCodeRequest={id:'B',name:'<二号>'};window.draw();window.finishDecision.A({ok:false,error:'late'})");
  await page.getByRole('dialog',{name:'“<二号>”尝试连接'}).waitFor();
  expect(await pair('decision-error').count()).toBe(0);expect(await pair('deadline').count()).toBe(0);
  await pair('accept').click();await page.evaluate("window.finishDecision.B({ok:false,error:'private-error-details'})");
  await pair('decision-error').filter({hasText:'未能处理请求'}).waitFor();
  expect(await pair('request').innerText()).not.toContain('private-error-details');
  await pair('accept').click();await page.evaluate("window.finishDecision.B({ok:false,error:'pair_code_expired'})");
  await pair('expired').waitFor();expect(await pair('accept').isDisabled()).toBe(true);await pair('decline').click();
  expect(await page.evaluate('window.decisions')).toEqual([{id:'A',accept:true},{id:'B',accept:true},{id:'B',accept:true}]);
  await page.evaluate("window.fixture.verificationOpen=true;window.fixture.pairCodeRequest={id:'C',name:'三号',expires:Math.floor(Date.now()/1000)-1};window.draw()");
  expect(await pair('request').count()).toBe(0);await page.evaluate("window.fixture.verificationOpen=false;window.draw()");
  await pair('expired').waitFor();expect(await pair('accept').isDisabled()).toBe(true);
  await page.evaluate("window.fixture.pairCodeRequest={id:'D',name:'四号',expires:Math.floor(Date.now()/1000)+2};window.draw()");
  await pair('deadline').waitFor();await pair('expired').waitFor();expect(await pair('accept').isDisabled()).toBe(true);
  await page.evaluate("window.fixture.pairCodeRequest=null;window.draw()");
  expect(await pair('request').count()).toBe(0);expect(await page.evaluate('window.decisions.length')).toBe(3);
}),30000);
