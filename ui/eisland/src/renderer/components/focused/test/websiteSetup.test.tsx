/* NotchShare · GPL-3.0-or-later */
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import type {CandidateState,PublicSite} from '@notchshare/../sdk/candidate';
import {elements,findElement,hookMocks,invoke,resetState,rewindState,textContent} from '../../test/elementHarness';
import WebsiteStatus,{PublicSiteList} from '../WebsiteStatus';
import WebsiteConnections from '../WebsiteConnections';
import {WebsiteFeedManagement,WebsiteImport} from '../WebsiteImport';
import {MonitorPanel} from '../MonitorPanel';
import {HookLinks,HookStatus,WebsiteApprovalDemo,WebsiteEmpty,WebsiteSetup} from '../WebsiteSetup';
import {websiteCopy,websiteLanguages} from '../websiteSetupStrings';

vi.mock('react',async load=>({...await load<typeof import('react')>(),...hookMocks}));
vi.mock('react-i18next',()=>({useTranslation:()=>({t:(key:string)=>key})}));
vi.mock('../../states/maxExpand/components/notchShare/useNotchShare',()=>({
  useNotchShare:()=>({state:{siteV2:{locked:false,sources:[]},webhook:{secure:true,online:true,links:[]}}}),
}));
const action=vi.fn(),add=vi.fn();
const copy=websiteCopy('zh-CN');
const view={secure:true,online:true,links:[{id:'id1',name:'Example',online:true}]};
type HookView=NonNullable<CandidateState['webhook']>;
const renderHooks=(state:HookView=view,muted=false)=>{
  rewindState();
  return HookLinks({view:state,copy,muted});
};
const click=async (operation:string,state:HookView=view)=>{
  const button=findElement(renderHooks(state),e=>e.props['data-hook']===operation);
  expect(button.props.disabled).toBeFalsy();
  invoke(button,'onClick');
  await Promise.resolve();
};
beforeEach(()=>{
  resetState();
  action.mockReset().mockResolvedValue({ok:true,result:{ok:true}});
  add.mockReset().mockResolvedValue({ok:true,result:true});
  vi.stubGlobal('window',{notchCandidate:{action,publicSites:{add}}});
});
afterEach(()=>vi.unstubAllGlobals());

it('shows three choices, with legacy settings and connections both reachable only after opening developer options',()=>{
  const page=WebsiteStatus({mode:'settings',language:'zh-CN',children:<div data-legacy-proxy/>});
  resetState();
  const render=()=>{rewindState();return WebsiteSetup(page.props);};
  const screen=render();
  expect(elements(screen).filter(e=>e.props['data-web-choice']).map(e=>e.props['data-web-choice'])).toEqual(['url','webhook','advanced']);
  const advanced=findElement(screen,e=>e.props['data-web-choice']==='advanced');
  expect(advanced.props.open).toBeFalsy();
  const legacy=[WebsiteConnections,WebsiteImport,WebsiteFeedManagement,MonitorPanel];
  expect(elements(screen).some(e=>legacy.includes(e.type as typeof WebsiteImport))).toBe(false);
  expect(elements(screen).some(e=>'data-legacy-proxy' in e.props)).toBe(false);
  invoke(advanced,'onToggle',{currentTarget:{open:true}});
  const children=elements(render());
  for (const expected of legacy) expect(children.some(e=>e.type===expected)).toBe(true);
  expect(children.some(e=>'data-legacy-proxy' in e.props)).toBe(true);
  expect(children.filter(e=>e.type===PublicSiteList).map(e=>e.props.variant)).toEqual(['url','json']);
});

it('checks bare domains over HTTPS and keeps JSON-based monitors in their own list',async()=>{
  const site:PublicSite={id:'a',mode:'http',url:'https://example.org/',code:200,responseMs:17,status:'healthy',checked:10,observed:null,
    expires:null,alerted:false,checking:false,lastValid:null,failures:0,event:null};
  const sites:PublicSite[]=[site,{...site,id:'b',mode:'json',url:'https://example.org/health'}];
  for (const variant of ['url','json'] as const) {
    resetState();
    const render=()=>{rewindState();return PublicSiteList({view:{storageError:false,sites},variant});};
    const rows=elements(render()).filter(e=>'data-public-site-state' in e.props);
    expect(rows).toHaveLength(1);
    expect(textContent(rows[0])).toContain(sites[variant==='url'?0:1].url);
    if (variant==='url') {
      expect(textContent(render())).not.toContain('publicSites.protocol');
      expect(textContent(render())).not.toContain('/health');
      expect(elements(render()).some(e=>e.type==='select')).toBe(false);
    }
    invoke(findElement(render(),e=>e.type==='input'),'onChange',{target:{value:variant==='url'?' example.com ':'https://example.net/health'}});
    await invoke(findElement(render(),e=>e.type==='form'),'onSubmit',{preventDefault:vi.fn()});
  }
  expect(add.mock.calls).toEqual([['https://example.com','http'],['https://example.net/health','json']]);
});

it('uses one button without requiring a name, reuses the selected ID and waits for the clipboard receipt',async()=>{
  const empty={...view,online:false,links:[]};
  const first=renderHooks(empty);
  expect(elements(first).some(e=>e.type==='input'||e.type==='form')).toBe(false);
  expect(elements(first).filter(e=>e.type==='button').map(e=>textContent(e))).toEqual([copy.connect]);
  expect(textContent(first)).toContain(copy.scope);
  const connect=findElement(first,e=>e.props['data-hook']==='connect');
  action.mockResolvedValueOnce({ok:true,result:{ok:true,id:'id1',secret:'never-show-this-value'}});
  invoke(connect,'onClick');invoke(connect,'onClick');
  expect(action.mock.calls).toEqual([['site_v2_hook_connect',{}]]);
  expect(textContent(renderHooks(empty))).toContain(copy.connecting);
  expect(textContent(renderHooks(empty))).not.toContain(copy.copied);
  await Promise.resolve();
  const copied=renderHooks();
  expect(textContent(findElement(copied,e=>e.props.role==='status'))).toBe(copy.copied);
  expect(textContent(copied)).not.toContain('never-show-this-value');
  expect(textContent(copied)).toContain(copy.waiting);
  expect(textContent(copied)).not.toContain(copy.delivered);
  await click('connect');
  expect(action).toHaveBeenLastCalledWith('site_v2_hook_connect',{id:'id1'});
  expect(elements(renderHooks()).filter(e=>e.props['data-hook']).map(e=>e.props['data-hook'])).toEqual(['connect','more']);
});

it('reuses existing links, allows switching by opaque ID, and clears a pending confirmation when the target changes',async()=>{
  const both={...view,links:[...view.links,{id:'id2',name:'Blog',online:true}]};
  await click('connect',both);
  expect(action.mock.calls).toEqual([['site_v2_hook_connect',{id:'id1'}]]);
  await click('more',both);
  await click('reset',both);
  const choose=findElement(renderHooks(both),e=>e.props['data-hook']==='select');
  invoke(choose,'onChange',{target:{value:'id2'}});
  const changed=renderHooks(both);
  expect(textContent(changed)).not.toContain(copy.askReset);
  expect(textContent(changed)).not.toContain(copy.copied);
  expect(elements(changed).some(e=>['copy','guide','test','confirm'].includes(String(e.props['data-hook'])))).toBe(false);
  await click('connect',both);
  expect(action.mock.calls).toEqual([['site_v2_hook_connect',{id:'id1'}],['site_v2_hook_connect',{id:'id2'}]]);
  expect(textContent(renderHooks(both))).toContain('Blog');
});

it('keeps named creation inside link management and selects the new link before allowing another copy',async()=>{
  await click('more');await click('add');
  const name=findElement(renderHooks(),e=>e.type==='input');
  expect(name.props.maxLength).toBe(40);
  invoke(name,'onChange',{target:{value:' New website '}});
  action.mockResolvedValueOnce({ok:true,result:{ok:true,id:'id2'}});
  invoke(findElement(renderHooks(),e=>e.type==='form'),'onSubmit',{preventDefault:vi.fn()});
  await Promise.resolve();
  expect(action.mock.calls).toEqual([['site_v2_hook_create',{name:'New website'}]]);
  expect(findElement(renderHooks(),e=>e.props['data-hook']==='connect').props.disabled).toBe(true);
  const updated={...view,links:[...view.links,{id:'id2',name:'New website',online:true}]};
  expect(textContent(renderHooks(updated))).toContain(copy.created);
  await click('connect',updated);
  expect(action).toHaveBeenLastCalledWith('site_v2_hook_connect',{id:'id2'});
});

it('requires explicit confirmation before reset and deletion',async()=>{
  for (const op of ['reset','remove']) {
    action.mockClear();
    await click('more');await click(op);
    expect(action).not.toHaveBeenCalled();
    expect(textContent(renderHooks())).toContain(op==='reset'?copy.askReset:copy.askRemove);
    await click('confirm');
    expect(action.mock.calls).toEqual([['site_v2_hook_'+op,{id:'id1'}]]);
    expect(textContent(renderHooks())).toContain(op==='reset'?copy.resetDone:copy.removed);
  }
});

it('reports offline and clipboard failures without displaying raw errors or claiming success',async()=>{
  for (const [code,expected] of [['offline',copy.disconnected],['clipboard',copy.clipboard],['timeout',copy.timeout],['secret-in-path',copy.unavailable]]) {
    action.mockResolvedValueOnce({ok:true,result:{ok:false,error:code}});
    await click('connect');
    const failed=renderHooks();
    expect(textContent(findElement(failed,e=>e.props.role==='alert'))).toBe(expected);
    expect(textContent(failed)).not.toContain('secret-in-path');
    expect(textContent(failed)).not.toContain(copy.copied);
  }
  action.mockRejectedValueOnce(new Error('secret-in-path'));
  await click('connect');
  expect(textContent(renderHooks())).not.toContain('secret-in-path');
  expect(textContent(renderHooks())).toContain(copy.unavailable);
});

it('distinguishes listening, AI tests, actual deliveries, offline channels and paused pop-ups in both views',()=>{
  const status=(state:HookView)=>textContent(HookStatus({view:state,copy,language:'zh-CN'}));
  const tested={...view,links:[{...view.links[0],verifiedAt:1000}]};
  const delivered={...view,links:[{...tested.links[0],receivedAt:2000}]};
  const offline={...view,links:[{...delivered.links[0],online:false}]};
  for (const read of [status,(state:HookView)=>textContent(renderHooks(state))]) {
    expect(read(view)).toContain(copy.waiting);
    expect(read(view)).not.toContain(copy.verified);
    expect(read(tested)).toContain(copy.verified);
    expect(read(tested)).toContain(copy.waiting);
    expect(read(tested)).not.toContain(copy.delivered);
    expect(read(delivered)).toContain(copy.delivered);
    expect(read(offline)).toContain(copy.offline);
    expect(read(offline)).not.toContain(copy.delivered);
    for (const sample of [view,tested,delivered,offline]) expect(read(sample)).not.toContain('已连接');
  }
  expect(textContent(renderHooks(tested))).toContain(copy.approvalHint);
  expect(textContent(renderHooks(tested,true))).toContain(copy.muted);
  expect(textContent(renderHooks(tested,true))).not.toContain(copy.offline);
});

it('keeps both approval choices and replay local, with an explicit simulation label',()=>{
  const setup=WebsiteSetup({copy,webhook:view,addresses:null,children:null});
  expect(elements(setup).some(e=>e.type===WebsiteApprovalDemo)).toBe(true);
  resetState();
  const render=()=>{rewindState();return WebsiteApprovalDemo({copy});};
  const press=(op:string)=>{
    const button=findElement(render(),e=>e.props['data-demo']===op);
    expect(button.type).toBe('button');
    expect(button.props.type).toBe('button');
    invoke(button,'onClick');
  };
  for(const choice of ['approve','decline']){
    for(const label of [copy.demo,copy.inbox,copy.person,copy.request,copy.approve,copy.decline])expect(textContent(render())).toContain(label);
    const initial=findElement(render(),e=>e.props['data-demo-state']==='request').key;
    press(choice);
    expect(textContent(render())).toContain(choice==='approve'?copy.approved:copy.declined);
    expect(elements(render()).some(e=>e.props['data-demo']==='approve')).toBe(false);
    press('replay');
    expect(findElement(render(),e=>e.props['data-demo-state']==='request').key).not.toBe(initial);
  }
  expect(action).not.toHaveBeenCalled();
  expect(add).not.toHaveBeenCalled();
});

it('hides credentials controls while locked or insecure and caps links at eight',async()=>{
  const unsafe=renderHooks({...view,secure:false});
  expect(textContent(unsafe)).toContain(copy.storage);
  expect(elements(unsafe).some(e=>e.type==='button')).toBe(false);
  const setup=WebsiteSetup({copy,locked:'locked',webhook:view,addresses:null,children:null});
  expect(elements(setup).some(e=>e.type===HookLinks)).toBe(false);
  expect(textContent(setup)).toContain('locked');
  resetState();
  const capped={...view,links:Array.from({length:8},(_,i)=>({...view.links[0],id:String(i)}))};
  await click('more',capped);
  const full=renderHooks(capped);
  expect(textContent(full)).toContain(copy.limit);
  expect(elements(full).some(e=>e.type==='form')).toBe(false);
});

it('opens one settings path from the empty website page and hides unrelated legacy setup states',()=>{
  const configure=vi.fn();
  const page=WebsiteStatus({mode:'status',language:'zh-CN',configure});
  expect(textContent(page)).not.toContain('wiSite.gap.unconfigured');
  expect(elements(page).some(e=>e.type===WebsiteConnections)).toBe(false);
  const empty=WebsiteEmpty(findElement(page,e=>e.type===WebsiteEmpty).props as Parameters<typeof WebsiteEmpty>[0]);
  expect(textContent(empty)).toContain(copy.emptyHint);
  invoke(findElement(empty,e=>e.type==='button'),'onClick');
  expect(configure).toHaveBeenCalledOnce();
});

it('presents named endpoints, the last delivery time and merged totals without showing link tokens',()=>{
  const delivered=Date.UTC(2026,11,28,9,30,0);
  const active={id:'id1',kind:'issue' as const,at:delivered,since:delivered-6000,count:23,name:'sender-controlled',
    title:'23 errors',detail:'Failed at https://hook.example.org/v1/should-not-render'};
  const state={...view,links:[{id:'id2',name:'Blog',online:false},...view.links],
    alerts:[active,{...active,id:'removed',title:'Not for this profile'}]};
  const list=HookStatus({view:state,copy,language:'zh-CN'});
  const labels=textContent(list);
  expect(labels.indexOf('Example')).toBeLessThan(labels.indexOf('Blog'));
  for(const text of [copy.waiting,copy.offline,copy.merged.replace('{n}','23'),copy.issue,active.title])expect(labels).toContain(text);
  for(const text of ['sender-controlled','should-not-render','Not for this profile'])expect(labels).not.toContain(text);
  expect(findElement(list,e=>e.type==='time').props.dateTime).toBe(new Date(delivered).toISOString());
  const disconnected=HookStatus({view:{...state,online:false},copy,language:'zh-CN'});
  expect(textContent(disconnected)).not.toContain(copy.waiting);
  const info={...active,id:'id1-info',kind:'info' as const,at:delivered+1000,title:'Daily summary'};
  const test={...info,id:'id1-test',at:delivered+2000,title:'Test delivered'};
  const render=(alerts: (typeof info|typeof active)[])=>textContent(HookStatus({view:{...state,alerts},copy,language:'zh-CN'}));
  expect(render([test,info])).toContain(test.title);
  expect(render([info])).toContain(info.title);
  expect(render([test,active,info])).toContain(active.title);
  expect(render([active,test])).not.toContain(test.title);
});

it('provides every label in the four desktop languages',()=>{
  for (const locale of ['zh-CN','zh-TW','en-US','ja-JP'] as const) {
    const messages=websiteCopy(locale);
    expect(messages).toBe(websiteLanguages[locale]);
    expect(messages.approvalHint).toContain('.notchshare');
    expect(messages.linksHint).toContain('AI');
    expect(messages.copied).toContain('AI');
    expect(Object.keys(messages).sort()).toEqual(Object.keys(copy).sort());
    for(const label of Object.values(messages)) expect(label.trim().length).toBeGreaterThan(0);
  }
});
