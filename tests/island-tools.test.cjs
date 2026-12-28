'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {Preferences,validate,muteDeadline,quiet}=require('../ui/app/workspace-settings.cjs');
const {ToolSources,searchURL,imageURI}=require('../ui/app/tool-sources.cjs');
const {workspaceView}=require('../ui/app/island-studio/island-view.cjs');
const {apps,widgets,catalog,engines,tile,initialGrid,cells,validGrid,place,placement,firstFit,timerText}=require('../ui/app/island-studio/tool-model.mjs');
const {tileHTML,mailRows}=require('../ui/app/island-studio/tool-view.mjs');
const {mountBoard,toolTitle}=require('../ui/app/island-studio/tool-board.mjs');
const {tilt,facePoint,eyeL,eyeR}=require('../ui/app/island-studio/cat.js');

function profile(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'notch-tool-test-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('upright original art, neck-relative tilt points away and stops at 45 degrees',()=>{
  const eyes=angle=>{
    const [l,r]=[eyeL,eyeR].map(e=>facePoint(e.scx,e.scy,angle));
    return Math.atan2(r[1]-l[1],r[0]-l[0]);
  };
  const cap=Math.PI/4;
  for(const [x,y,target] of [[0,10,0],[-1,1,0],[-10,10,cap],[10,10,-cap],[-400,1,cap],[20,40,-Math.atan(0.5)],[100,2,-cap]]){
    assert.ok(Math.abs(eyes(tilt(x,y))-target)<1e-9);
  }
  assert.equal(tilt(-2,-200,-cap),-cap);
  assert.equal(tilt(5,0,cap),cap);
  assert.equal(tilt(100,-10),0);
});

test('temporary quiet mode has six precise durations, never changes permanent quiet mode',()=>{
  const start=1700000000000;
  for(const minutes of [5,30,60,360,720,1440]){
    const muteUntil=muteDeadline(minutes,start),end=start+minutes*60000;
    assert.equal(muteUntil,end);
    assert.equal(quiet({muteUntil},end-1),true);
    assert.equal(quiet({muteUntil},end),false);
    assert.equal(quiet({muteUntil,quiet:true},end),true);
    assert.equal(quiet({muteUntil:muteDeadline(0,start)},start),false);
  }
  for(const duration of ['5',-1,15,120,0.5,Infinity,null,undefined])assert.throws(()=>muteDeadline(duration),/invalid_request/);
  for(const muteUntil of [-1,'0',Infinity,1.9,Number.MAX_SAFE_INTEGER])assert.throws(()=>validate({muteUntil}),/invalid_request/);
});

test('old profiles get defaults, moves, engine and mute survive restart without resetting visibility',t=>{
  const dir=profile(t);
  fs.writeFileSync(path.join(dir,'workspace-settings.json'),JSON.stringify({theme:'night',hide:['ai'],todoNotices:false}));
  const p=new Preferences(dir);
  assert.equal(p.error,'');
  assert.deepEqual(p.value.toolGrid,initialGrid());
  const toolGrid=firstFit(p.value.toolGrid,'clock2');
  const muteUntil=muteDeadline(720);
  p.save({toolGrid,searchEngine:'baidu',muteUntil});
  const again=new Preferences(dir);
  assert.equal(again.error,'');
  assert.deepEqual(again.value.toolGrid,toolGrid);
  assert.equal(again.value.searchEngine,'baidu');
  assert.equal(again.value.theme,'night');
  assert.equal(again.value.todoNotices,false);
  assert.deepEqual(again.value.hide,['ai']);
  assert.equal(again.value.muteUntil,muteUntil);
  again.save({toolGrid:[],muteUntil:0});
  assert.deepEqual(new Preferences(dir).value.toolGrid,[]);
  assert.throws(()=>again.save({toolGrid:[{id:'clock2',x:3,y:0}]}),/invalid_request/);
  assert.throws(()=>again.save({searchEngine:'file'}),/invalid_request/);
});

test('all tile sizes fit exactly within the 4 by 4 board at valid origins only',()=>{
  assert.equal(apps.length,15);
  assert.equal(Object.keys(widgets).length,12);
  assert.equal(tile('wallpaperMarket'),null);
  for(const id of catalog){
    const {w,h}=tile(id);
    for(let x=-1;x<=4;x++)for(let y=-1;y<=4;y++){
      const expected=x>=0&&y>=0&&x+w<=4&&y+h<=4;
      const spots=cells({id,x,y});
      assert.equal(new Set(spots).size,expected?w*h:0);
      assert.equal(validGrid([{id,x,y}]),expected);
      assert.ok(spots.every(n=>n>=0&&n<16));
    }
  }
  for(const bad of [null,{},[null],[{id:'constructor',x:0,y:0}],[{id:'note',x:0.3,y:1}],[{id:'note',x:1,y:1,w:2}],
    [{id:'note',x:1,y:1},{id:'note',x:1,y:2}],[{id:'noteTall',x:1,y:0},{id:'clock2',x:2,y:2}]]){
    assert.equal(validGrid(bad),false);
  }
});
test('moves and equal-size swaps preserve tiles, oversized or occupied drops cannot evict anything',()=>{
  const grid=initialGrid(),full=firstFit(grid,'timer2');
  assert.deepEqual(full.find(x=>x.id==='timer2'),{id:'timer2',x:2,y:2});
  assert.equal(full.flatMap(cells).length,16);
  assert.equal(firstFit(full,'toolbox'),null);
  assert.equal(firstFit(grid,'search4'),null);
  assert.equal(place(grid,'calculator2',0,2),null);
  assert.equal(place(grid,'timer',1,0),null);
  const moved=place(grid,'timer',0,2);
  assert.deepEqual(moved.find(x=>x.id==='calculator'),{id:'calculator',x:1,y:3});
  assert.deepEqual(moved.find(x=>x.id==='timer'),{id:'timer',x:0,y:2});
  assert.deepEqual(grid,initialGrid());
  const halves=firstFit(firstFit([],'noteTall'),'favorites2');
  assert.ok(place(halves,'noteTall',0,0));
  assert.equal(place(halves,'noteTall',1,0),null);
});

test('widget data comes from the desktop store, deduplicated, current and limited to the selected tiles',t=>{
  const dir=profile(t),store=new ToolSources(dir);
  fs.mkdirSync(store.dir);
  const write=(name,data)=>fs.writeFileSync(path.join(store.dir,name+'.json'),JSON.stringify(data));
  const url='https://www.example.com/a?secret=hidden#value';
  write('url-favorites',[null,{url:'file:///bad'},{url:'https://user:password@example.com/'},
    {url:'javascript:alert(0)'},{url,title:'My title',note:' My note '},{url},
    ...[1,2,3,4].map(i=>({url:'https://demo'+i+'.example.com/'}))]);
  write('worldClockCities',[{timezone:'Asia/Tokyo',label:'Tokyo',order:2},{timezone:'invalid'},
    {timezone:'UTC',order:1},{timezone:'UTC',order:3},{timezone:'Europe/London',order:4}]);
  const sources=store.snapshot();
  assert.equal(sources.links.length,4);
  const first=sources.links[0];
  assert.equal(first.name,'My note');
  assert.equal(first.host,'example.com');
  assert.equal(store.resolve(first.key),url);
  assert.doesNotMatch(JSON.stringify(sources),/secret|password|demo4|https:/);
  assert.deepEqual(sources.cities.map(x=>x.label),['UTC','Tokyo']);
  const prefs={pages:['tools'],toolGrid:initialGrid(),toolSources:sources,searchEngine:'google'};
  const data={note:'private',timer:{deadline:2000,remaining:0,completed:false}};
  assert.deepEqual(workspaceView(prefs,false,data).toolData,{links:sources.links,...data});
  assert.deepEqual(workspaceView({...prefs,toolGrid:firstFit([],'search4')},false,data).toolData,{links:sources.links});
  assert.equal(workspaceView(prefs,true,data).toolData,undefined);
  assert.equal(workspaceView({...prefs,pages:['todo']},false,data).toolGrid,undefined);
  assert.deepEqual(workspaceView({...prefs,toolGrid:firstFit([],'noteTall')},false,data).toolData,{note:'private'});
  write('url-favorites',[]);
  assert.throws(()=>store.resolve(first.key),/invalid_request/);
  assert.equal(store.invalidate('unrelated'),false);
  assert.equal(store.invalidate('url-favorites'),true);
  assert.deepEqual(store.snapshot().links,[]);
});

test('only supported provider URLs open, with a single correctly encoded parameter',()=>{
  const q='cat & 猫 #1?/ =+';
  for(const engine of engines){
    const url=new URL(searchURL(engine,' '+q+' '));
    assert.equal(url.protocol,'https:');
    assert.equal(url.searchParams.size,1);
    assert.equal(url.searchParams.get(engine==='baidu'?'wd':'q'),q);
    assert.equal(url.hash,'');
  }
  for(const engine of ['constructor','file:','https://localhost',false])assert.throws(()=>searchURL(engine,q));
  for(const text of [null,' ',12,'a'.repeat(501)])assert.throws(()=>searchURL('google',text));
});

test('desktop and island share localized markup, escape user content and show correct timer values',()=>{
  const text='</textarea><img src=x onerror=alert(1)>';
  const data={note:text,links:[{name:text,host:'example.com',key:'k'}],cities:[{label:text,timezone:'UTC'}]};
  for(const locale of ['zh-CN','zh-TW','en-US','ja-JP'])for(const id of catalog){
    const html=tileHTML(id,locale,data);
    assert.doesNotMatch(html,/undefined|<img|<script/i);
    assert.ok(html.includes('<button'));
  }
  assert.match(tileHTML('noteTall','zh-CN',data),/&lt;img/);
  assert.equal(timerText({deadline:60000},100),'01:00');
  assert.equal(timerText({deadline:60000},60001),'00:00');
  assert.equal(timerText({remaining:1500000}),'25:00');
});

test('software widgets render real folder and app targets, safe names and empty slots',()=>{
  const entries=Array.from({length:10},(_,i)=>({id:String(i).padStart(32,'0'),available:true,
    name:i===0?'Team <Plan>':('app'+i),folder:i===0,icon:i===1?'data:image/png;base64,AQ==':'https://external.example/'}));
  for(const [id,slots] of [['software2',4],['software4',8]]){
    const html=tileHTML(id,'zh-CN',{shortcuts:entries});
    assert.equal((html.match(/data-shortcut=/g)||[]).length,slots);
    assert.match(html,/Team &lt;Plan&gt;/);
    assert.ok(html.includes('data:image/png;base64,AQ=='));
    assert.doesNotMatch(html,/https:|app8|<Plan>/);
    const empty=tileHTML(id,'en-US',{shortcuts:[]});
    assert.equal((empty.match(/tg-book-add/g)||[]).length,slots);
    assert.match(empty,/Add shortcut/);
  }
});

const sampleMail = () => ({
  secure:true,accounts:[{id:'private-id',email:'not-for-preview@example.org',provider:'imap'}],
  items:[1,3,2].map(i=>({accountId:'private-id',id:'91:'+i,subject:'Subject '+i,from:'A <sender@example.org>',
    snippet:'Preview '+i+' <img onerror=secret>',body:'do not forward',date:Date.UTC(2026,11,15,10,i),unread:i===3})),
  alerts:[],
});
test('mail launchers and widgets share four languages, keep the old grid and project only the newest previews',t=>{
  const old=initialGrid(),dir=profile(t);
  new Preferences(dir).save({toolGrid:old});
  assert.deepEqual(new Preferences(dir).value.toolGrid,old);
  assert.equal(apps[0],'mail');
  assert.deepEqual(tile('mail'),{app:'mail',w:1,h:1});
  assert.deepEqual(tile('mail2'),{app:'mail',w:2,h:2});
  assert.deepEqual(tile('mail4'),{app:'mail',w:4,h:2});
  assert.deepEqual(firstFit(old,'mail2').find(row=>row.id==='mail2'),{id:'mail2',x:2,y:2});
  assert.equal(firstFit(old,'mail4'),null);
  const mail=sampleMail();
  assert.deepEqual(mailRows(mail).map(x=>x.id),['91:3','91:2']);
  assert.deepEqual(mail.items.map(x=>x.id),['91:1','91:3','91:2']);
  for(const [locale,name,add] of [['zh-CN','邮箱','添加邮箱'],['zh-TW','信箱','新增信箱'],
    ['en-US','Mail','Add account'],['ja-JP','メール','アカウントを追加']]){
    assert.equal(toolTitle('mail',locale),name);
    const launcher=tileHTML('mail',locale,{mail});
    assert.match(launcher,/data-tool-open="mail"/);
    assert.match(launcher,/tg-mail-dot/);
    assert.doesNotMatch(launcher,/Subject|Preview|private-id/);
    for(const id of ['mail2','mail4']){
      const html=tileHTML(id,locale,{mail});
      assert.match(html,/Subject 3.*Preview 3.*Subject 2.*Preview 2/);
      assert.match(html,/&lt;img/);
      assert.doesNotMatch(html,/private-id|not-for-preview|91:3|do not forward|<img|<script|Subject 1|undefined/);
      assert.equal((html.match(/data-mail-index=/g)||[]).length,2);
      assert.ok(tileHTML(id,locale,{mail:{...mail,accounts:[]}}).includes(add));
      assert.doesNotMatch(tileHTML(id,locale,{mail:{...mail,secure:false}}),/Subject|Preview|data-mail-index/);
      assert.doesNotMatch(tileHTML(id,locale),/Subject|Preview|data-mail-index/);
    }
  }
});

test('new mail refreshes only its own tile and clicking the selected letter forwards its bound IDs',t=>{
  const prior=Object.getOwnPropertyDescriptor(globalThis,'document');
  const doc=new EventTarget();
  doc.createElement=()=>({dataset:{},style:{},setAttribute(){}});
  Object.defineProperty(globalThis,'document',{value:doc,configurable:true});
  t.after(()=>{if(prior)Object.defineProperty(globalThis,'document',prior);else delete globalThis.document;});
  const listeners={},children=[],opened=[];
  const board={append:node=>children.push(node),insertAdjacentHTML(_where,html){this.suggested=html;}};
  const note={value:'',matches:sel=>sel==='.tg-sheet'};
  const root={
    addEventListener:(name,handler)=>{listeners[name]=handler;},
    querySelector:sel=>sel==='.tg-board'?board:null,
    querySelectorAll:sel=>sel==='.tg-sheet'?[note]:sel.includes('data-app="mail"')?children.filter(n=>n.dataset.app==='mail'):[],
  };
  const workspace={language:'en-US',toolGrid:[{id:'mail2',x:0,y:0},{id:'note2',x:2,y:0}],
    toolData:{note:'old'},mail:sampleMail()};
  const actions={api:{},openTool:(...args)=>opened.push(args)};
  const ui=mountBoard(root,workspace,actions);
  t.after(()=>ui.stop(true));
  assert.match(children[0].innerHTML,/Subject 3/);
  note.value='unfinished input';
  listeners.input({target:note});
  const incoming={...workspace.mail.items[0],date:Date.now()+1e12,id:'91:4',subject:'Fresh'};
  const updated={...workspace,mail:{...workspace.mail,items:[incoming]}};
  ui.update(updated);
  assert.equal(children.length,2);
  assert.equal(note.value,'unfinished input');
  assert(ui.editing);
  assert.match(children[0].innerHTML,/Fresh/);
  assert.doesNotMatch(children[0].innerHTML,/Subject 3/);
  const click=dataset=>listeners.click({target:{closest:()=>({dataset})}});
  click({mailIndex:'0'});
  click({toolOpen:'mail'});
  assert.deepEqual(opened,[['mail',{accountId:'private-id',id:'91:4'}],['mail']]);
  ui.update({...updated,locked:true});
  assert.doesNotMatch(children[0].innerHTML,/Fresh|data-mail-index/);
  ui.stop(true);
  const home=mountBoard(root,{language:'en-US'},actions);
  assert.match(board.suggested,/data-tool-open="mail"/);
  assert.match(board.suggested,/data-tool-open="settings"/);
  home.stop(true);
});

test('optional favicon requests are restricted to the origin and shared across both layouts',async t=>{
  const calls=[],store=new ToolSources(profile(t),async origin=>{calls.push(origin);return 'data:image/png;base64,AQ==';});
  fs.mkdirSync(store.dir);
  fs.writeFileSync(path.join(store.dir,'url-favorites.json'),JSON.stringify([
    {url:'https://example.org/p?details=do-not-send#private'},
    {url:'https://example.org/second'},{url:'http://example.net'},{url:'https://www.baidu.com/'}
  ]));
  const [icons,mirror]=await Promise.all([store.icons(),store.icons()]);
  assert.deepEqual(calls,['https://example.org']);
  assert.deepEqual(icons,mirror);
  assert.equal(Object.keys(icons).length,2);
  const data={...store.snapshot(),icons};
  assert.match(tileHTML('favorites2','en-US',data),/<img [^>]*src="data:image\/png;base64,AQ=="/);
  assert.doesNotMatch(tileHTML('search4','en-US',{...data,icons:{[data.links[0].key]:'https://remote'}}),/<img /);
  assert.equal(imageURI(Buffer.alloc(70000)),'');
  assert.equal(imageURI(Buffer.from('<svg width="1234"></svg>')),'');
  const png=Buffer.from('89504e470d0a1a0a0000000d494844520000001000000010','hex');
  assert.match(imageURI(png),/^data:image\/png;/);
  png.writeUInt32BE(50000,16);
  assert.equal(imageURI(png),'');
});

test('4 x 2 notes show their full area and only mark occupied cells as blockers',()=>{
  const grid=initialGrid(),before=JSON.stringify(grid);
  const target=placement(grid,'noteWide',0,2);
  assert.equal(target.next,null);
  assert.deepEqual(target.spots,[8,9,10,11,12,13,14,15]);
  assert.deepEqual(target.blocked.sort((a,b)=>a-b),[8,9,12,13]);
  assert.equal(target.collisions.length,4);
  assert.deepEqual(placement(grid,'note2',2,2).blocked,[]);
  const swap=placement(grid,'calculator',1,2);
  assert.deepEqual(swap.blocked,[]);
  assert.equal(swap.collisions[0].id,'worldClock');
  assert.equal(swap.next.find(i=>i.id==='worldClock').x,0);
  assert.equal(JSON.stringify(grid),before);
});

test('1:1 drag feedback and release share placement rules for every tile and cell',()=>{
  const grid=initialGrid();
  for(const id of catalog){
    for(let n=0;n<16;n++){
      const x=n%4,y=Math.floor(n/4),p=placement(grid,id,x,y);
      assert.deepEqual(place(grid,id,x,y),p.next);
      if(p.next){
        assert.ok(validGrid(p.next));
        assert.equal(p.blocked.length,0);
      }else for(const k of p.blocked)assert.ok(p.spots.includes(k));
    }
  }
});
