/* eIsland - https://github.com/JNTMTMTM/eIsland
 * Copyright (C) 2026 JNTMTMTM and pyisland.com. GPL-3.0-or-later.
 */
/** @file publicSites.test.tsx @description Verify the public panel on an unpaired desktop and its narrow actions. @author Codex */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';
import type { PublicSitesView } from '@notchshare/../sdk/candidate';
import { elements, findElement, hookMocks, invoke, resetState, rewindState, textContent } from '../../test/elementHarness';
import WebsiteStatus, {PublicSiteList} from '../WebsiteStatus';
import WebsitePage from '../WebsitePage';

const model = vi.hoisted(() => ({
  state:{modules:{items:[{id:'server-ops',enabled:true}],views:{'server-ops':{servers:[] as {id:string;allowed:boolean}[]}}, siteError:'private-error'}},
  error:'private-error', act:vi.fn(),
}));
vi.mock('react', async load => ({...await load<typeof import('react')>(), ...hookMocks}));
vi.mock('react-i18next', () => ({useTranslation:() => ({t:(key:string, values?:{ms?:number;status?:string}) =>
  [key, values?.ms, values?.status].filter(value => value !== undefined).join(' ')})}));
vi.mock('../../states/maxExpand/components/notchShare/useNotchShare', () => ({useNotchShare:() => model}));
const ok = async () => ({ok:true, result:true});
const api = {add:vi.fn(ok), check:vi.fn(ok), remove:vi.fn(ok)};
beforeEach(() => {
  vi.clearAllMocks(); resetState();
  model.state.modules.views['server-ops'].servers = [];
  vi.stubGlobal('window', {notchCandidate:{publicSites:api}});
});
afterEach(() => vi.unstubAllGlobals());

it('keeps site status, verification and its history reachable without exposing agent settings',()=>{
  const render=()=>{rewindState();return WebsitePage()};
  for(const enabled of [false,true]){
    model.state.modules.items[0].enabled=enabled;
    const tabs=(tree:ReactNode)=>elements(tree).filter(e=>'data-site-tab' in e.props);
    expect(tabs(render()).map(e=>e.props['data-site-tab'])).toEqual(['status','requests']);
    expect(tabs(render()).map(textContent)).toEqual(['wiSite.runtime','wiSite.verify']);
    invoke(findElement(render(),e=>e.props['data-site-tab']==='requests'),'onClick');
    const history=findElement(render(),e=>'data-verification-history' in e.props);
    expect(history.type).toBe('section');
    expect(textContent(history)).toContain('notchVerification.records');
    expect(findElement(render(),e=>'data-verification-pending' in e.props).type).toBe('section');
    expect(elements(render()).some(e=>'data-site-history' in e.props)).toBe(false);
    expect(findElement(render(),e=>'data-site-section' in e.props).props['data-site-section']).toBe('requests');
    invoke(findElement(render(),e=>e.props['data-site-tab']==='status'),'onClick');
    expect(findElement(render(),e=>'data-site-section' in e.props).props['data-site-section']).toBe('status');
    expect(model.act).not.toHaveBeenCalled();
  }
});

it('keeps both groups in place as providers and requests change',()=>{
  const view=model.state.modules.views['server-ops'];
  Object.assign(view,{servers:[{id:'native',allowed:true},{id:'feed-local',allowed:true,manualOnline:true}],requests:[{server:'feed-local'}]});
  const render=()=>{rewindState();return WebsitePage();};
  try{
    invoke(findElement(render(),e=>e.props['data-site-tab']==='requests'),'onClick');
    expect(findElement(render(),e=>'data-verification-history' in e.props).type).toBe('section');
    Object.assign(view,{requests:[{server:'feed-local'},{server:'native'}]});
    expect(findElement(render(),e=>'data-verification-history' in e.props).type).toBe('section');
  }finally{invoke(findElement(render(),e=>e.props['data-site-tab']==='status'),'onClick');Reflect.deleteProperty(view,'requests');}
});

it('separates unconfigured and offline evidence from incidents and defers generic management until opened', () => {
  for (const servers of [[], [{id:'pending',allowed:false}]]) {
    model.state.modules.views['server-ops'].servers = servers;
    rewindState();
    const page = WebsiteStatus();
    expect(textContent(page)).toContain(servers.length?'wiSite.gap.unauthorized':'wiSite.gap.unconfigured');
    expect(elements(page).some(e=>e.type===PublicSiteList)).toBe(false);
    for (const hidden of ['notchSites.search','notchSites.bridgeError','notchSites.description','private-error']) {
      expect(textContent(page)).not.toContain(hidden);
    }
    expect(elements(page).some(e => e.type === 'input')).toBe(false);
  }
  model.state.modules.views['server-ops'].servers = [{id:'authorized',allowed:true}];
  rewindState();
  const render=()=>{rewindState();return WebsiteStatus();};
  expect(textContent(render())).toContain('wiSite.gap.offline');
  const management=findElement(render(),e=>'data-site-management' in e.props);
  expect(management.props.open).toBeUndefined();
  invoke(management,'onToggle',{currentTarget:{open:true}});
  expect(elements(render()).some(e=>e.type===PublicSiteList)).toBe(true);
});

it('renders local response time and calls only add, check and remove with bounded arguments', async () => {
  const PublicPanel=PublicSiteList;
  const view:PublicSitesView = {storageError:false,sites:[{id:'unit',url:'https://public.example/',mode:'http',status:'healthy',
    code:200,checked:1000,responseMs:24,failures:0,alerted:false,checking:false,observed:null,expires:null,event:null,lastValid:null}]};
  resetState();
  const render = () => { rewindState(); return PublicPanel({view}); };
  let tree = render();
  expect(textContent(tree)).toContain('publicSites.latency 24');
  expect(textContent(tree)).toContain('HTTP 200');
  invoke(findElement(tree, el => el.type === 'input'), 'onChange', {target:{value:'https://new.example/health'}});
  invoke(findElement(tree, el => el.type === 'select'), 'onChange', {target:{value:'json'}});
  tree = render();
  await invoke(findElement(tree, el => el.type === 'form'), 'onSubmit', {preventDefault:vi.fn()});
  expect(api.add).toHaveBeenCalledWith('https://new.example/health','json');
  for (const action of ['check','remove'] as const) {
    invoke(findElement(tree, el => el.type === 'button' && textContent(el) === 'publicSites.' + action), 'onClick');
    expect(api[action]).toHaveBeenCalledWith('unit');
  }
  expect(model.act).not.toHaveBeenCalled();
  Object.assign(view.sites[0], {status:'local_offline',code:null,responseMs:null,
    lastValid:{status:'healthy',code:200,responseMs:24,checked:1000,observed:null,expires:null}});
  const offline = textContent(render());
  expect(offline).toContain('publicSites.current publicSites.status.local_offline');
  expect(offline).toContain('publicSites.previous 24 publicSites.status.healthy');
  expect(offline).not.toContain('publicSites.latency 24');
});

it('shows local HTTP timing for the homepage and terminal login redirects, including a zero millisecond measurement', async () => {
  const view:PublicSitesView={storageError:false,sites:[{id:'home',url:'https://example.org/',mode:'http',status:'healthy',
    code:200,checked:1000,responseMs:0,failures:0,alerted:false,checking:false,observed:null,expires:null,event:null,lastValid:null}]};
  const render=()=>{rewindState();return PublicSiteList({view,variant:'url'});};
  const pill=()=>findElement(render(),el=>el.props.className==='web-pill');
  expect(textContent(pill())).toBe('publicSites.online · 0 ms');
  expect(pill().props['data-online']).toBe(true);
  expect(textContent(render())).not.toContain('publicSites.loginRedirect');
  invoke(findElement(render(),el=>el.type==='input'),'onChange',{target:{value:' example.org '}});
  await invoke(findElement(render(),el=>el.type==='form'),'onSubmit',{preventDefault:vi.fn()});
  expect(api.add).toHaveBeenCalledWith('https://example.org','http');
  Object.assign(view.sites[0],{code:302,loginRedirect:true,responseMs:196});
  expect(textContent(pill())).toBe('publicSites.online · 196 ms');
  expect(textContent(render())).toContain('HTTP 302');
  expect(textContent(render())).toContain('publicSites.loginRedirect');
  expect(textContent(render())).not.toContain('publicSites.status.auth');
  view.sites[0].checking=true;
  expect(textContent(pill())).toBe('publicSites.checking');
  expect(textContent(render())).not.toContain('publicSites.loginRedirect');
  Object.assign(view.sites[0],{checking:false,status:'local_offline'});
  expect(textContent(pill())).toBe('publicSites.status.local_offline');
  expect(pill().props['data-online']).toBe(false);
  expect(textContent(render())).not.toContain('publicSites.loginRedirect');
});

it('distinguishes restricted HTTP responses from outages and leaves JSON checks unchanged',()=>{
  const view:PublicSitesView={storageError:false,sites:[{id:'home',url:'https://example.org/',mode:'http',status:'auth',
    code:401,checked:1000,responseMs:52,failures:0,alerted:true,checking:false,observed:null,expires:null,lastValid:null,
    event:{kind:'failure',id:'prior',at:900,openedAt:900}}]};
  for(const code of [401,403,407]){
    view.sites[0].code=code;
    rewindState();
    const tree=PublicSiteList({view,variant:'url'});
    const pill=findElement(tree,el=>el.props.className==='web-pill');
    expect(textContent(pill)).toBe('publicSites.restricted · 52 ms');
    expect(pill.props['data-alert']).toBe(false);
    expect(pill.props['data-online']).toBe(false);
    expect(textContent(tree)).toContain('HTTP '+code);
    expect(textContent(tree)).toContain('publicSites.restrictionNote');
    expect(textContent(tree)).not.toContain('publicSites.failure');
  }
  resetState();
  view.sites[0].mode='json';
  const json=textContent(PublicSiteList({view,variant:'json'}));
  expect(json).toContain('publicSites.status.auth');
  expect(json).not.toContain('publicSites.restricted');
  expect(json).toContain('publicSites.failure');
});
