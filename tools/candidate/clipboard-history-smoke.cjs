'use strict';
// Set up before candidate.cjs is loaded, in workspace-smoke's disposable profile.
// Simulate clipboard notifications and clipboard IO, keeping the real IPC,
// nativeImage, local history, app state and both sandboxed renderers.
const path=require('node:path'),fs=require('node:fs');
const {nativeImage}=require('electron');
function fixture(root){
  let client,changed,text='',image,restored;
  const api=require(path.join(root,'ui/app/clipboard-sync.cjs'));
  const clipboard={
    availableFormats:()=>image?['image/png']:['text/plain'],
    readText:()=>text,readImage:()=>image,
    writeText:value=>{restored=value;},writeImage:value=>{restored=value.toPNG();}
  };
  api.ClipboardSync=class extends api.ClipboardSync{
    constructor(options){
      super({...options,clipboard,watcher(fn){
        changed=fn;
        return {ready:Promise.resolve(),stop(){changed=null;}};
      }});
      client=this;
    }
  };
  return async function exercise({evaluate,island,until,nav,click,check,capture,delay,dir,log}){
    const run=js=>island.webContents.executeJavaScript(js,true);
    const both=async js=>(await evaluate(js))&&(await run(js));
    const count=n=>both("document.querySelectorAll('.clip-row').length==="+n);
    check(client&&!client.connected()&&!client.state.enabled&&!client.online?.size,'local_only_required');
    await client.startLocal();
    // Hidden windows never touch a user's clipboard. Simulate the frontmost
    // document lifecycle within this fixture so visibility guards stay intact.
    const visible="Object.defineProperty(document,'hidden',{value:false,configurable:true});document.dispatchEvent(new Event('visibilitychange'));true";
    await evaluate(visible);
    await run(visible);
    await nav('clip');
    await run("document.querySelector('.strip').click();document.querySelector('.island').dispatchEvent(new PointerEvent('pointerenter'));document.querySelector('.nav [data-act=clip]').click();true");
    await until(()=>both("!!document.querySelector('.clip-status')"),'local_status',3800);
    text='NotchShare · 本机剪贴板测试';changed('Test');
    await until(()=>count(1),'text_list',3800);
    check(await both("document.querySelector('.clip-body').textContent.includes('NotchShare')"),'text_content');
    image=nativeImage.createFromBitmap(Buffer.alloc(24*24*4,0xff),{width:24,height:24});
    changed('Test');
    await until(()=>count(2),'image_list',3800);
    await until(()=>both("!!document.querySelector('.clip-thumb:not([hidden])')"),'image_decode',4000);
    await capture('local-history');
    const shot=await island.webContents.capturePage(undefined,{stayHidden:true,stayAwake:true});
    fs.writeFileSync(path.join(dir,'local-island.png'),shot.toPNG());
    await run("document.querySelectorAll('.clip-pick')[1].click();true");
    await until(()=>restored===text,'restore_locally',2000);
    await click('.clip-image .clip-thumb');
    await until(()=>Buffer.isBuffer(restored)&&restored.equals(image.toPNG()),'restore_image',2500);
    await run("document.querySelector('.clip-delete').click();true");
    await until(()=>count(1),'remove_island',2500);
    await click('.clip-delete');
    await until(()=>count(0),'remove_desktop',2500);
    check(!client.state.enabled&&!client.connected(),'unexpected_sync');
    await evaluate("window.notchCandidate.action('clipboard_history_config',{enabled:false})");
    await delay(110);
    check(!client.recording,'history_off');
    await evaluate("window.notchCandidate.action('clipboard_history_config',{enabled:true})");
    await until(()=>client.recording&&!!changed,'history_on',2500);
    image=undefined;text='本机历史已继续';changed('Test');
    await until(()=>count(1),'resume_history',2500);
    log.localClipboard=true;
  };
}
module.exports={fixture};
