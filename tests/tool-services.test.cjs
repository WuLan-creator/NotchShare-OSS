'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path');
const {createLauncher,validPath,validFolder,defaults}=require('../ui/app/tool-launcher.cjs');
const {translate,segments,lookup,addressKind,imagePicker,imageSave,validOutput}=require('../ui/app/tool-services.cjs');

async function temp(t){
  const dir=await fs.mkdtemp(path.join(os.tmpdir(),'notch-tool-test-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  return dir;
}
const ok=value=>new Response(JSON.stringify(value));
const translation=(text,from='zh')=>ok({responseStatus:200,responseData:{translatedText:text,detectedLanguage:from}});
const ask={text:'你好',from:'auto',to:'en'};

test('launcher starts local, accepts only native picks and remembers additions, removals and reset',async t=>{
  const directory=await temp(t);
  let chosen='C:\\Tools\\Editor.lnk',started='';
  const builtin='C:\\Windows\\explorer.exe',selected='C:\\Tools\\Editor.exe';
  const installed=new Set([builtin,selected]);
  const config={directory,app:{},installed:file=>installed.has(file),stock:[['files',builtin],['missing','C:\\gone.exe']],
    dialog:{showOpenDialog:()=>({filePaths:[chosen],canceled:!chosen})},platform:'win32',
    shell:{readShortcutLink:()=>({target:selected,args:'ignored'}),openPath:file=>{started=file;return '';}}};
  const launcher=createLauncher(config);
  const {items}=await launcher.run({operation:'list'});
  assert.equal(items.length,1);
  assert.equal(items[0].label,'files');
  assert.ok(!JSON.stringify(items).includes('Windows'));
  assert.equal((await launcher.run({operation:'open',id:selected})).error,'missing');
  assert.equal(started,'');
  const next=await launcher.run({operation:'add',file:'other'});
  const id=next.items[0].id;
  assert.equal((await launcher.run({operation:'add'})).error,'duplicate');
  assert.deepEqual(await createLauncher(config).run({operation:'open',id}),{opened:true});
  assert.equal(started,selected);
  chosen='';
  assert.ok((await launcher.run({operation:'add'})).canceled);
  chosen='C:\\Tools\\script.cmd';
  assert.equal((await launcher.run({operation:'add'})).error,'unsupported');
  installed.delete(selected);
  assert.equal((await launcher.run({operation:'open',id})).error,'missing');
  assert.equal((await launcher.run({operation:'list'})).items[0].available,false);
  assert.equal((await launcher.run({operation:'remove',id})).items.length,1);
  assert.equal((await launcher.run({operation:'remove',id:items[0].id})).items.length,0);
  assert.equal((await createLauncher(config).run({operation:'list'})).items.length,0);
  assert.equal((await launcher.run({operation:'reset'})).items.length,1);
  assert.equal((await launcher.run({operation:'open',id:items[0].id},null,()=>false)).error,'unavailable');
});

test('macOS resolves bundle art once for concurrent requests without exporting paths',async t=>{
  const directory=await temp(t),stock=defaults('darwin').slice(0,4);
  const icons=stock.map((_,i)=>'iVBORw0KGgo'+i+'AA==');
  let launches=0,reads=0;
  const launcher=createLauncher({directory,platform:'darwin',stock,installed:async()=>true,
    app:{getFileIcon(){launches++;}},readMacIcons:async files=>{
      reads++;
      assert.deepEqual(files,stock.map(row=>row[1]));
      await new Promise(resolve=>setImmediate(resolve));
      return icons;
    }});
  const requests=await Promise.all([1,2].map(()=>launcher.run({operation:'list'})));
  assert.deepEqual(requests[0],requests[1]);
  assert.deepEqual(requests[0].items.map(x=>x.icon),icons.map(x=>'data:image/png;base64,'+x));
  assert.ok(!JSON.stringify(requests).includes('/System/'));
  assert.deepEqual(await launcher.run({operation:'list'}),requests[0]);
  assert.equal(reads,1);
  assert.equal(launches,0);
});

test('macOS widgets keep four different icons if native icons repeat, fail or are invalid',async t=>{
  const directory=await temp(t),stock=defaults('darwin').slice(0,4);
  const {tileHTML,shortcutIcon}=await import('../ui/app/island-studio/tool-view.mjs');
  const generic='iVBORw0KGgoAAA==';
  for(const mode of ['unavailable','invalid','generic']){
    let reads=0;
    const launcher=createLauncher({directory,platform:'darwin',stock,installed:async()=>true,readMacIcons:async()=>{
      reads++;
      if(mode==='unavailable')throw Error('unavailable');
      if(mode==='generic')return Array(4).fill(generic);
      return [null,'http://invalid','iVBORw0KGgo'+'a'.repeat(100000),'<svg onload=alert(1)>'];
    }});
    const {items}=await launcher.run({operation:'list'});
    assert.equal(new Set(items.map(shortcutIcon)).size,4);
    for(const id of ['software2','software4']){
      const html=tileHTML(id,'zh-CN',{shortcuts:items});
      assert.equal((html.match(/data:image\/svg\+xml,/g)||[]).length,4);
      assert.doesNotMatch(html,/onload|http:\/\/invalid|iVBORw0KGgo/);
    }
    await launcher.run({operation:'list'});
    assert.equal(reads,1);
  }
  assert.equal(shortcutIcon({label:'__proto__',icon:'data:image/svg+xml,<script>'}),undefined);
});

test('a picked folder is a local shortcut, survives restart and is never deleted on removal',async t=>{
  const directory=await temp(t),folder=path.join(directory,'Team documents');
  await fs.mkdir(folder);
  const note=path.join(folder,'note.txt');
  await fs.writeFile(note,'keep');
  let target=folder,opened;
  const config={directory,stock:[],app:{},shell:{openPath:file=>{opened=file;return '';}},
    dialog:{showOpenDialog:(_win,options)=>{
      assert.deepEqual(options.properties,['openDirectory']);
      return {filePaths:[target],canceled:!target};
    }}};
  const add=()=>createLauncher(config).run({operation:'folder',file:'/ignored'});
  const result=await add();
  assert.equal(result.items[0].folder,true);
  assert.equal(result.items[0].name,'Team documents');
  assert.equal(JSON.stringify(result).includes('notch-tool-test-'),false);
  assert.equal((await add()).error,'duplicate');
  target=note;
  assert.equal((await add()).error,'unsupportedFolder');
  target='';
  assert.equal((await add()).canceled,true);
  const {id}=result.items[0],again=createLauncher(config);
  assert.deepEqual(await again.run({operation:'open',id}),{opened:true});
  assert.equal(opened,folder);
  assert.equal((await again.run({operation:'remove',id})).items.length,0);
  assert.equal(await fs.readFile(note,'utf8'),'keep');
  assert.equal((await again.run({operation:'open',id})).error,'missing');
  for(const invalid of ['https://example.org/','C:\\folder:stream','\\\\remote\\share','relative','C:\\ab\u202ecd'])
    assert.equal(validFolder(invalid,'win32'),false);
  assert.equal(validFolder('/Applications/Foo.app','darwin'),false);
});

test('the two widget sizes expose only the first 4 or 8 ordered targets',async t=>{
  const directory=await temp(t),opened=[];
  const stock=Array.from({length:9},(_,i)=>['program'+i,'C:\\Apps\\app'+i+'.exe']);
  const config={directory,platform:'win32',stock,app:{},installed:()=>true,
    shell:{openPath:file=>{opened.push(file);return '';}}};
  const launcher=createLauncher(config);
  const {items}=await launcher.run({operation:'list'});
  for(const limit of [4,8]){
    const run=(operation,id)=>launcher.run({operation,id},null,()=>true,limit);
    assert.equal((await run('list')).items.length,limit);
    assert.equal((await run('open',items[limit].id)).error,'missing');
    assert.deepEqual(await run('open',items[limit-1].id),{opened:true});
  }
  assert.deepEqual(opened,[stock[3][1],stock[7][1]]);
  await launcher.run({operation:'down',id:items[0].id});
  const again=createLauncher(config);
  assert.equal((await again.run({operation:'list'})).items[0].id,items[1].id);
  await again.run({operation:'up',id:items[0].id});
  assert.equal((await again.run({operation:'list'})).items[0].id,items[0].id);
});

test('local app entries support platform defaults without shell arguments or network shares',()=>{
  for(const os of ['win32','linux','darwin']){
    for(const [,file] of defaults(os,{}))assert.equal(validPath(file,os),true);
  }
  for(const file of ['\\\\server\\bin.exe','http://example.org/a.exe','file.exe','C:\\file.cmd','C:\\test.exe /foo','C:\\file:alt.exe'])
    assert.equal(validPath(file,'win32'),false);
  assert.equal(validPath('/Applications/TextEdit.app','darwin'),true);
  assert.equal(validPath('/usr/bin/file','linux'),false);
});

test('translation does not read accounts, POST, follow redirects or forward cookies',async()=>{
  const result=await translate({...ask,text:'a&b?= + 你好'},async(raw,options)=>{
    const url=new URL(raw);
    assert.equal(url.origin+url.pathname,'https://api.mymemory.translated.net/get');
    assert.equal(url.searchParams.get('langpair'),'autodetect|en');
    assert.equal(url.searchParams.get('q'),'a&b?= + 你好');
    assert.equal(url.searchParams.size,2);
    assert.equal(options.method,'GET');assert.equal(options.cache,'no-store');
    assert.equal(options.credentials,'omit');assert.equal(options.redirect,'error');
    return translation('Hello');
  });
  assert.deepEqual(result,{text:'Hello',detected:'zh'});
});

test('translation segments UTF-8 without losing text and rejects bad or oversized input',async()=>{
  for(const value of ['请。'.repeat(365),'test 🚀 '.repeat(256),'Привет '.repeat(199),'漢字'.repeat(310)]){
    const chunks=segments(value);
    assert.equal(chunks.join(''),value);
    assert.ok(chunks.every(chunk=>Buffer.byteLength(chunk)<=500&&!chunk.includes('\ufffd')));
  }
  const text='你好'.repeat(180)+'\n\nend.';
  const translated=await translate({...ask,text},url=>translation(new URL(url).searchParams.get('q')));
  assert.equal(translated.text,text);
  const no=()=>assert.fail('unnecessary request');
  assert.equal((await translate({...ask,from:'en'},no)).text,ask.text);
  assert.equal((await translate({...ask,text:'你'.repeat(1001)},no)).error,'length');
  for(const change of [{text:''},{from:'xx'},{to:'auto'},{to:'constructor'}])
    assert.equal((await translate({...ask,...change},no)).error,'invalid');
});

test('no log-in, quota or provider errors are exposed as translated text',async()=>{
  for(const [reply,reason] of [[new Response('',{status:429}),'quota'],[ok({quotaFinished:true,responseStatus:200}),'quota'],
    [new Response('',{status:502}),'offline'],[ok({responseStatus:400,responseData:{translatedText:'error'}}),'language'],
    [ok({responseStatus:200,responseData:{}}),'language']]){
    assert.deepEqual(await translate(ask,()=>reply),{error:reason});
  }
});

test('local and invalid addresses never leave the computer, public ones support both response shapes',async()=>{
  for(const ip of ['::1','127.0.0.1','10.0.0.1','100.64.10.1','172.20.0.1','192.168.3.1','::ffff:192.168.0.2','fe80::12','fd00::1','198.18.0.1','bad','1.2.3.4?x']){
    const answer=await lookup(ip,()=>assert.fail('should not access network'));
    assert.ok(['loopback','local','invalid'].includes(answer.kind));
  }
  assert.equal(addressKind('2001:4860:4860::8888'),'public');
  const row={ip:'8.8.8.8',latitude:0,longitude:0};
  for(const response of [row,{code:200,data:row}]){
    const result=await lookup(row.ip,raw=>{assert.equal(raw,'https://uapis.cn/api/v1/network/ipinfo?ip=8.8.8.8');return ok(response);});
    assert.deepEqual(result.info,{ip:row.ip,latitude:'0',longitude:'0'});
  }
  for(const bad of [{},{code:500,data:row},{data:{ip:'wrong'}}])
    assert.ok((await lookup(row.ip,()=>ok(bad))).error);
});

test('choosing, canceling and saving an image requires a matching file type and never replaces the source',async t=>{
  const dir=await temp(t),source=path.join(dir,'source.png'),out=path.join(dir,'converted.png');
  const bytes=Buffer.from('89504e470d0a1a0a11111111','hex');
  await fs.writeFile(source,bytes);
  const allowed=()=>true,params={fileName:'converted.png',bytes};
  const pick=await imagePicker({showOpenDialog:()=>({filePaths:[source]})},null,allowed);
  assert.equal(pick.value.size,bytes.length);assert.equal(pick.value.name,'source.png');
  assert.ok(pick.value.dataUrl.startsWith('data:image/png;base64,'));
  const saveTo=filePath=>imageSave({showSaveDialog:()=>({filePath})},null,params,source,allowed);
  assert.ok((await saveTo(null)).canceled);
  assert.ok((await saveTo(source)).error);
  assert.ok((await saveTo(out+'.exe')).error);
  assert.equal((await saveTo(out)).outputPath,out);
  assert.deepEqual(await fs.readFile(out),bytes);
  assert.ok(!validOutput('bmp',bytes));
  assert.ok(!validOutput('png',Buffer.alloc(0)));
});
